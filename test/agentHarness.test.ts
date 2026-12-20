import assert from "node:assert/strict";
import test from "node:test";

import {
  AgentTaskError,
  AgentTaskQueue,
  TaskLifecycle,
  parseAgentTaskLog,
} from "../src/index.js";

function fakeClock(start = 1_000_000) {
  let at = start;
  return {
    now: () => at,
    advance(ms: number) {
      at += ms;
    },
    set(ms: number) {
      at = ms;
    },
    read: () => at,
  };
}

function assertCode(fn: () => unknown, code: string, pattern?: RegExp): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof AgentTaskError, `expected AgentTaskError, got ${String(err)}`);
    assert.equal(err.code, code);
    if (pattern !== undefined) assert.match(err.message, pattern);
    return true;
  });
}

test("agent harness: enqueue, lease, complete happy path with stats", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now });
  const { record, deduplicated } = queue.enqueue({
    idempotencyKey: "summarize:doc-1",
    payload: { tool: "summarize", doc: "doc-1" },
  });
  assert.equal(deduplicated, false);
  assert.equal(record.status, "pending");
  assert.equal(record.attempts, 0);

  const leased = queue.lease("worker-a");
  assert.ok(leased !== undefined);
  assert.equal(leased.record.id, record.id);
  assert.equal(leased.record.status, "leased");
  assert.equal(leased.record.attempts, 1);
  assert.equal(leased.lease.workerId, "worker-a");
  assert.equal(leased.lease.expiresAtMs, clock.read() + 30_000);

  const done = queue.complete(record.id, leased.lease.leaseId, { summary: "short" });
  assert.equal(done.deduplicated, false);
  assert.equal(done.record.status, "completed");
  assert.deepEqual(done.record.result, { summary: "short" });
  assert.equal(done.record.lease, undefined);

  assert.equal(queue.lease("worker-b"), undefined);
  assert.deepEqual(queue.stats(), { total: 1, awaitingApproval: 0, pending: 0, leased: 0, completed: 1, dead: 0, rejected: 0, totalAttempts: 1 });
});

test("agent harness: same idempotency key executes once", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now });
  const first = queue.enqueue({ idempotencyKey: "k-1", payload: { n: 1 } });
  const again = queue.enqueue({ idempotencyKey: "k-1", payload: { n: 1 } });
  assert.equal(again.deduplicated, true);
  assert.equal(again.record.id, first.record.id);
  assert.equal(queue.stats().total, 1);
  assert.equal(parseAgentTaskLog(queue.exportLog()).entries.filter((e) => e.kind === "enqueue").length, 1);

  // Key order in the payload object does not create a second execution.
  const reordered = queue.enqueue({ idempotencyKey: "k-2", payload: { a: 1, b: 2 } });
  const reorderedAgain = queue.enqueue({ idempotencyKey: "k-2", payload: { b: 2, a: 1 } });
  assert.equal(reorderedAgain.deduplicated, true);
  assert.equal(reorderedAgain.record.id, reordered.record.id);
});

test("agent harness: same key with a different payload is a conflict", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  queue.enqueue({ idempotencyKey: "k-1", payload: { n: 1 } });
  assertCode(() => queue.enqueue({ idempotencyKey: "k-1", payload: { n: 2 } }), "IDEMPOTENCY_CONFLICT", /k-1/);
  assert.equal(queue.stats().total, 1);
});

test("agent harness: duplicate completion replays the stored result", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  const { record } = queue.enqueue({ idempotencyKey: "k-1", payload: null });
  const leased = queue.lease("worker-a");
  assert.ok(leased !== undefined);
  queue.complete(record.id, leased.lease.leaseId, { answer: 42 });

  // The worker crashed before acknowledging and retries the completion.
  const replayed = queue.complete(record.id, leased.lease.leaseId, { answer: 42 });
  assert.equal(replayed.deduplicated, true);
  assert.deepEqual(replayed.record.result, { answer: 42 });
  assert.equal(parseAgentTaskLog(queue.exportLog()).entries.filter((e) => e.kind === "complete").length, 1);
});

test("agent harness: expired lease is reclaimed and the late completion is rejected", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, leaseMs: 5_000 });
  const { record } = queue.enqueue({ idempotencyKey: "k-1", payload: { job: "extract" } });
  const first = queue.lease("worker-a");
  assert.ok(first !== undefined);

  clock.advance(5_000); // exactly at expiry: the lease is lost
  assertCode(() => queue.complete(record.id, first.lease.leaseId, "late"), "LEASE_LOST", /expired/);

  const second = queue.lease("worker-b");
  assert.ok(second !== undefined);
  assert.equal(second.record.id, record.id);
  assert.equal(second.record.attempts, 2);
  assert.notEqual(second.lease.leaseId, first.lease.leaseId);

  assertCode(() => queue.complete(record.id, first.lease.leaseId, "late"), "LEASE_LOST");
  assertCode(() => queue.heartbeat(record.id, first.lease.leaseId), "LEASE_LOST");
  const done = queue.complete(record.id, second.lease.leaseId, { ok: true });
  assert.equal(done.record.status, "completed");
});

test("agent harness: heartbeat extends a live lease", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, leaseMs: 5_000 });
  const { record } = queue.enqueue({ idempotencyKey: "k-1", payload: null });
  const leased = queue.lease("worker-a");
  assert.ok(leased !== undefined);

  clock.advance(4_000);
  const beaten = queue.heartbeat(record.id, leased.lease.leaseId);
  assert.equal(beaten.lease?.expiresAtMs, clock.read() + 5_000);
  assert.equal(beaten.lease?.heartbeatAtMs, clock.read());

  clock.advance(4_000); // past the original expiry, inside the extended one
  const done = queue.complete(record.id, leased.lease.leaseId, "done");
  assert.equal(done.record.status, "completed");

  assertCode(() => queue.heartbeat("missing", "lease-1"), "NOT_FOUND");
});

test("agent harness: failures back off exponentially and respect availability", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, backoffMs: 1_000, maxAttempts: 5 });
  const { record } = queue.enqueue({ idempotencyKey: "k-1", payload: null });

  const delays: number[] = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const leased = queue.lease("worker-a");
    assert.ok(leased !== undefined, `attempt ${attempt} should lease`);
    const failed = queue.fail(record.id, leased.lease.leaseId, `boom ${attempt}`);
    assert.equal(failed.record.status, "pending");
    assert.ok(failed.nextDelayMs !== undefined);
    delays.push(failed.nextDelayMs);
    // Not leasable one millisecond before the backoff elapses...
    clock.advance(failed.nextDelayMs - 1);
    assert.equal(queue.lease("worker-a"), undefined);
    // ...and leasable exactly at the boundary.
    clock.advance(1);
  }
  assert.deepEqual(delays, [1_000, 2_000, 4_000]);
});

test("agent harness: backoff is capped and the attempt cap dead-letters", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, backoffMs: 1_000, maxBackoffMs: 2_500, maxAttempts: 4 });
  const { record } = queue.enqueue({ idempotencyKey: "k-1", payload: null });

  const delays: Array<number | undefined> = [];
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const leased = queue.lease("worker-a");
    assert.ok(leased !== undefined);
    const failed = queue.fail(record.id, leased.lease.leaseId, "boom");
    delays.push(failed.nextDelayMs);
    clock.advance(10_000);
  }
  assert.deepEqual(delays, [1_000, 2_000, 2_500, undefined]);
  const dead = queue.deadLetters();
  assert.equal(dead.length, 1);
  assert.equal(dead[0]?.id, record.id);
  assert.equal(dead[0]?.lastError, "boom");
  assert.equal(queue.lease("worker-a"), undefined);
  assert.deepEqual(queue.stats(), { total: 1, awaitingApproval: 0, pending: 0, leased: 0, completed: 0, dead: 1, rejected: 0, totalAttempts: 4 });
});

test("agent harness: log replay rebuilds the queue after a restart", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, leaseMs: 5_000 });
  const a = queue.enqueue({ idempotencyKey: "a", payload: { n: 1 } }).record;
  const b = queue.enqueue({ idempotencyKey: "b", payload: { n: 2 } }).record;
  const leasedA = queue.lease("worker-a");
  assert.ok(leasedA !== undefined);
  queue.complete(a.id, leasedA.lease.leaseId, { done: true });
  const leasedB = queue.lease("worker-a");
  assert.ok(leasedB !== undefined);
  queue.fail(b.id, leasedB.lease.leaseId, "transient");

  const rebuilt = AgentTaskQueue.fromLog(queue.exportLog(), { now: clock.now, leaseMs: 5_000 });
  assert.deepEqual(rebuilt.list(), queue.list());
  assert.deepEqual(rebuilt.stats(), queue.stats());
  assert.equal(rebuilt.exportLog(), queue.exportLog());

  // The rebuilt queue keeps working: sequence numbers continue, and the
  // backed-off task leases once its delay elapses.
  clock.advance(1_000);
  const resumed = rebuilt.lease("worker-b");
  assert.ok(resumed !== undefined);
  assert.equal(resumed.record.id, b.id);
  const seqs = parseAgentTaskLog(rebuilt.exportLog()).entries.map((e) => e.seq);
  assert.deepEqual(seqs, seqs.map((_, i) => i + 1));
});

test("agent harness: a half-written final log line is tolerated, mid-log corruption is not", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  const { record } = queue.enqueue({ idempotencyKey: "k-1", payload: { n: 1 } });
  const leased = queue.lease("worker-a");
  assert.ok(leased !== undefined);
  const intact = queue.exportLog();

  // Crash mid-append: the last line is truncated JSON.
  const crashed = `${intact}{"seq":3,"atMs":1000000,"kind":"complete","taskId":"${record.id}","lea`;
  const parsed = parseAgentTaskLog(crashed);
  assert.equal(parsed.droppedTailLines, 1);
  assert.equal(parsed.entries.length, 2);
  const recovered = AgentTaskQueue.fromLog(crashed, { now: fakeClock().now });
  assert.equal(recovered.get(record.id)?.status, "leased");

  // Corruption in the middle names its line and refuses recovery.
  const lines = intact.split("\n");
  const corrupted = [lines[0], "{not json", lines[1], ""].join("\n");
  assertCode(() => parseAgentTaskLog(corrupted), "LOG_CORRUPT", /line 2/);

  // A final line that parses but is not a valid entry is corruption too.
  assertCode(() => parseAgentTaskLog(`${intact}{"seq":3}\n`), "LOG_CORRUPT", /line 3/);
});

test("agent harness: snapshot plus log tail recovers the live state", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, leaseMs: 5_000 });
  const a = queue.enqueue({ idempotencyKey: "a", payload: { n: 1 } }).record;
  const leasedA = queue.lease("worker-a");
  assert.ok(leasedA !== undefined);
  const snapshot = queue.exportSnapshot();
  assert.equal(snapshot.v, 1);
  assert.equal(snapshot.lastSeq, 2);

  queue.complete(a.id, leasedA.lease.leaseId, "result-a");
  const b = queue.enqueue({ idempotencyKey: "b", payload: { n: 2 } }).record;

  // Snapshot alone restores the snapshot-time state.
  const fromSnapshot = AgentTaskQueue.fromSnapshot(snapshot, { now: clock.now });
  assert.equal(fromSnapshot.get(a.id)?.status, "leased");
  assert.equal(fromSnapshot.get(b.id), undefined);

  // Snapshot + full log replays only the tail and matches the live queue.
  const recovered = AgentTaskQueue.recoverFromSnapshotAndLog(snapshot, queue.exportLog(), { now: clock.now });
  assert.deepEqual(recovered.list(), queue.list());
  assert.equal(recovered.get(a.id)?.status, "completed");

  // A tail-only log (entries after the snapshot) recovers identically.
  const tailOnly = queue
    .exportLog()
    .split("\n")
    .filter((line) => line.trim().length > 0 && (JSON.parse(line) as { seq: number }).seq > snapshot.lastSeq)
    .join("\n");
  const recoveredFromTail = AgentTaskQueue.recoverFromSnapshotAndLog(snapshot, tailOnly, { now: clock.now });
  assert.deepEqual(recoveredFromTail.list(), queue.list());

  // Malformed snapshots fail closed.
  assertCode(() => AgentTaskQueue.fromSnapshot({ ...snapshot, v: 2 } as never), "SNAPSHOT_INVALID", /v must be 1/);
  assertCode(
    () => AgentTaskQueue.fromSnapshot({ ...snapshot, records: [{ id: "x" }] } as never),
    "SNAPSHOT_INVALID",
    /records\[0\]/,
  );
});

test("agent harness: validation fails closed on bad options and inputs", () => {
  assertCode(() => new AgentTaskQueue({ maxAttempts: 0 }), "VALIDATION", /maxAttempts/);
  assertCode(() => new AgentTaskQueue({ backoffMs: -1 }), "VALIDATION", /backoffMs/);
  assertCode(() => new AgentTaskQueue({ leaseMs: 0 }), "VALIDATION", /leaseMs/);
  assertCode(() => new AgentTaskQueue({ now: () => Number.NaN }).enqueue({ idempotencyKey: "k", payload: null }), "VALIDATION", /clock/);

  const queue = new AgentTaskQueue({ now: fakeClock().now });
  assertCode(() => queue.enqueue({ idempotencyKey: "", payload: null }), "VALIDATION", /idempotencyKey/);
  assertCode(() => queue.enqueue({ idempotencyKey: "k", payload: undefined as never }), "VALIDATION", /JSON value/);
  assertCode(() => queue.enqueue({ idempotencyKey: "k", payload: { n: 10n } as never }), "VALIDATION", /JSON value/);
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assertCode(() => queue.enqueue({ idempotencyKey: "k", payload: circular as never }), "VALIDATION", /circular/);
  assertCode(() => queue.lease(""), "VALIDATION", /workerId/);
  assertCode(() => queue.complete("nope", "lease-1", null), "NOT_FOUND", /nope/);
  assert.equal(queue.stats().total, 0);
});

test("agent harness: returned records are detached copies", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  const payload = { nested: { count: 1 } };
  const { record } = queue.enqueue({ idempotencyKey: "k-1", payload });
  payload.nested.count = 99;
  (record.payload as { nested: { count: number } }).nested.count = 42;
  assert.deepEqual(queue.get(record.id)?.payload, { nested: { count: 1 } });

  const leased = queue.lease("worker-a");
  assert.ok(leased !== undefined);
  leased.lease.expiresAtMs = 0;
  assert.notEqual(queue.get(record.id)?.lease?.expiresAtMs, 0);
});

test("agent harness: leases pick the earliest available task deterministically", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, backoffMs: 1_000 });
  const first = queue.enqueue({ idempotencyKey: "first", payload: null }).record;
  const second = queue.enqueue({ idempotencyKey: "second", payload: null }).record;

  const leasedFirst = queue.lease("worker-a");
  assert.equal(leasedFirst?.record.id, first.id);
  queue.fail(first.id, leasedFirst?.lease.leaseId ?? "", "boom");

  // The backed-off first task yields to the immediately available second.
  const leasedSecond = queue.lease("worker-a");
  assert.equal(leasedSecond?.record.id, second.id);
  queue.complete(second.id, leasedSecond?.lease.leaseId ?? "", "ok");

  clock.advance(1_000);
  const leasedAgain = queue.lease("worker-a");
  assert.equal(leasedAgain?.record.id, first.id);
  assert.equal(leasedAgain?.record.attempts, 2);
});

test("agent harness: a completed agent result feeds the business lifecycle", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  const lifecycle = new TaskLifecycle("task-42");
  lifecycle.dispatch("PUBLISH", { actor: "requester" });
  lifecycle.dispatch("ACCEPT", { actor: "agent-worker" });
  lifecycle.dispatch("START_CAPTURE", { actor: "agent-worker" });

  const { record } = queue.enqueue({
    idempotencyKey: "capture:task-42",
    payload: { tool: "capture", taskId: "task-42" },
  });
  const leased = queue.lease("agent-worker");
  assert.ok(leased !== undefined);
  const done = queue.complete(record.id, leased.lease.leaseId, { captured: ["row-1", "row-2"] });
  assert.equal(done.record.status, "completed");

  // The harness decided the execution; the lifecycle judges the result.
  lifecycle.dispatch("SUBMIT", { actor: "agent-worker", note: "agent result: 2 rows captured" });
  assert.equal(lifecycle.state, "SUBMITTED");
});
