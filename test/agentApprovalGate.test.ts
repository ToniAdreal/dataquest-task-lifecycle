import assert from "node:assert/strict";
import test from "node:test";

import {
  AgentTaskError,
  AgentTaskQueue,
  parseAgentTaskLog,
  verifyApprovalAuditChain,
} from "../src/index.js";

function fakeClock(start = 1_000_000) {
  let at = start;
  return {
    now: () => at,
    advance(ms: number) {
      at += ms;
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

test("approval gate: high-value task pauses and is never leased before approval", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, approvalTimeoutMs: 60_000 });
  const gated = queue.enqueue({
    idempotencyKey: "pay:invoice-9",
    payload: { tool: "pay", amount: 9_900 },
    valueTier: "high",
  }).record;
  const plain = queue.enqueue({ idempotencyKey: "note:1", payload: null }).record;

  assert.equal(gated.status, "awaiting_approval");
  assert.equal(gated.requiresApproval, true);
  assert.equal(gated.approval?.state, "awaiting");
  assert.equal(gated.approval?.deadlineMs, clock.read() + 60_000);
  assert.equal(plain.status, "pending");

  // The gated task is invisible to workers; the plain task leases first.
  const leased = queue.lease("worker-a");
  assert.equal(leased?.record.id, plain.id);
  queue.complete(plain.id, leased?.lease.leaseId ?? "", "ok");
  assert.equal(queue.lease("worker-a"), undefined);
  assert.deepEqual(queue.awaitingApprovals().map((r) => r.id), [gated.id]);
  assert.deepEqual(queue.stats(), {
    total: 2,
    awaitingApproval: 1,
    pending: 0,
    leased: 0,
    completed: 1,
    dead: 0,
    rejected: 0,
    totalAttempts: 1,
  });
});

test("approval gate: explicit requiresApproval gates a standard task, explicit false ungates a high one", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  const gated = queue.enqueue({ idempotencyKey: "a", payload: null, requiresApproval: true }).record;
  const ungated = queue.enqueue({ idempotencyKey: "b", payload: null, valueTier: "high", requiresApproval: false }).record;
  assert.equal(gated.status, "awaiting_approval");
  assert.equal(gated.valueTier, "standard");
  assert.equal(ungated.status, "pending");
  assert.equal(ungated.approval, undefined);
});

test("approval gate: approval releases the task to normal execution", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now });
  const { record } = queue.enqueue({ idempotencyKey: "pay:1", payload: { n: 1 }, valueTier: "high" });

  const decided = queue.approve(record.id, { approver: "ops-lead", reason: "invoice verified" });
  assert.equal(decided.record.status, "pending");
  assert.equal(decided.record.approval?.state, "approved");
  assert.equal(decided.record.approval?.approver, "ops-lead");
  assert.equal(decided.audit.decision, "approve");
  assert.equal(decided.audit.prevHash, "GENESIS");
  assert.equal(decided.audit.seq, 1);

  const leased = queue.lease("worker-a");
  assert.equal(leased?.record.id, record.id);
  const done = queue.complete(record.id, leased?.lease.leaseId ?? "", { paid: true });
  assert.equal(done.record.status, "completed");
  assert.equal(queue.stats().awaitingApproval, 0);
});

test("approval gate: rejection is terminal and never retried", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now });
  const { record } = queue.enqueue({ idempotencyKey: "pay:2", payload: null, requiresApproval: true });

  const decided = queue.reject(record.id, { approver: "ops-lead", reason: "duplicate invoice" });
  assert.equal(decided.record.status, "rejected");
  assert.equal(decided.record.approval?.state, "rejected");
  assert.equal(decided.record.attempts, 0);

  clock.advance(10_000_000);
  assert.equal(queue.lease("worker-a"), undefined);
  assert.equal(queue.deadLetters().length, 0);
  assert.equal(queue.stats().rejected, 1);
  assertCode(() => queue.approve(record.id, { approver: "ops-lead" }), "APPROVAL_STATE", /rejected/);
});

test("approval gate: deadline auto-rejects, via sweep, lease, and late decision", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, approvalTimeoutMs: 5_000 });
  const a = queue.enqueue({ idempotencyKey: "a", payload: null, requiresApproval: true }).record;
  const b = queue.enqueue({ idempotencyKey: "b", payload: null, requiresApproval: true }).record;
  const c = queue.enqueue({ idempotencyKey: "c", payload: null, requiresApproval: true }).record;

  clock.advance(4_999);
  assert.deepEqual(queue.expireApprovals(), []);
  clock.advance(1); // exactly at the deadline
  const swept = queue.expireApprovals();
  assert.deepEqual(swept.map((r) => r.id).sort(), [a.id, b.id, c.id].sort());
  for (const record of swept) {
    assert.equal(record.status, "rejected");
    assert.equal(record.approval?.state, "timeout_rejected");
    assert.equal(record.approval?.approver, "system");
  }

  // A fresh task approved one millisecond late records the timeout instead.
  const d = queue.enqueue({ idempotencyKey: "d", payload: null, requiresApproval: true, approvalTimeoutMs: 100 }).record;
  clock.advance(100);
  assertCode(() => queue.approve(d.id, { approver: "ops-lead" }), "APPROVAL_EXPIRED", /auto-rejected/);
  assert.equal(queue.get(d.id)?.approval?.state, "timeout_rejected");

  // lease() sweeps too: an expired gate never blocks or leaks into leasing.
  const e = queue.enqueue({ idempotencyKey: "e", payload: null, requiresApproval: true, approvalTimeoutMs: 100 }).record;
  clock.advance(100);
  assert.equal(queue.lease("worker-a"), undefined);
  assert.equal(queue.get(e.id)?.status, "rejected");
  assert.equal(queue.stats().awaitingApproval, 0);
});

test("approval gate: audit chain verifies and detects tampering", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  const a = queue.enqueue({ idempotencyKey: "a", payload: null, requiresApproval: true }).record;
  const b = queue.enqueue({ idempotencyKey: "b", payload: null, requiresApproval: true }).record;
  queue.approve(a.id, { approver: "ops-lead", reason: "verified" });
  queue.reject(b.id, { approver: "risk", reason: "sanctions hit" });

  const audit = queue.approvalAudit();
  assert.equal(audit.length, 2);
  assert.equal(audit[1]?.prevHash, audit[0]?.hash);
  assert.deepEqual(verifyApprovalAuditChain(audit), { valid: true, entries: 2 });

  // Rewriting a recorded decision breaks its hash.
  const rewritten = audit.map((entry) => ({ ...entry }));
  rewritten[0]!.reason = "forged";
  const broken = verifyApprovalAuditChain(rewritten);
  assert.equal(broken.valid, false);
  assert.equal(broken.brokenAtSeq, 1);

  // Dropping an entry breaks the sequence.
  assert.equal(verifyApprovalAuditChain(audit.slice(1)).valid, false);
  // Reordering breaks the link.
  assert.equal(verifyApprovalAuditChain([audit[1]!, audit[0]!]).valid, false);

  // Tampering with the persisted log fails replay closed.
  const log = queue.exportLog().replace("sanctions hit", "all clear");
  assertCode(() => AgentTaskQueue.fromLog(log, { now: fakeClock().now }), "LOG_CORRUPT", /audit chain broken/);
});

test("approval gate: keyed audit chain needs the secret to verify or replay", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now, auditSecret: "gate-secret" });
  const { record } = queue.enqueue({ idempotencyKey: "a", payload: null, requiresApproval: true });
  queue.approve(record.id, { approver: "ops-lead" });

  const audit = queue.approvalAudit();
  assert.equal(verifyApprovalAuditChain(audit, { auditSecret: "gate-secret" }).valid, true);
  assert.equal(verifyApprovalAuditChain(audit).valid, false);
  assert.equal(verifyApprovalAuditChain(audit, { auditSecret: "wrong" }).valid, false);

  assertCode(() => AgentTaskQueue.fromLog(queue.exportLog(), { now: fakeClock().now }), "LOG_CORRUPT", /audit chain broken/);
  const replayed = AgentTaskQueue.fromLog(queue.exportLog(), { now: fakeClock().now, auditSecret: "gate-secret" });
  assert.deepEqual(replayed.approvalAudit(), audit);
});

test("approval gate: log replay and snapshot recovery preserve gate state", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, approvalTimeoutMs: 60_000 });
  const approved = queue.enqueue({ idempotencyKey: "a", payload: { n: 1 }, valueTier: "high" }).record;
  const waiting = queue.enqueue({ idempotencyKey: "b", payload: { n: 2 }, valueTier: "high" }).record;
  const rejected = queue.enqueue({ idempotencyKey: "c", payload: { n: 3 }, requiresApproval: true }).record;
  queue.approve(approved.id, { approver: "ops-lead" });
  queue.reject(rejected.id, { approver: "risk", reason: "no" });
  const leased = queue.lease("worker-a");
  assert.equal(leased?.record.id, approved.id);

  const rebuilt = AgentTaskQueue.fromLog(queue.exportLog(), { now: clock.now, approvalTimeoutMs: 60_000 });
  assert.deepEqual(rebuilt.list(), queue.list());
  assert.deepEqual(rebuilt.approvalAudit(), queue.approvalAudit());
  assert.deepEqual(rebuilt.stats(), queue.stats());
  assert.equal(rebuilt.get(waiting.id)?.status, "awaiting_approval");

  const snapshot = queue.exportSnapshot();
  const restored = AgentTaskQueue.fromSnapshot(snapshot, { now: clock.now });
  assert.deepEqual(restored.list(), queue.list());
  assert.deepEqual(restored.approvalAudit(), queue.approvalAudit());

  // A snapshot whose audit chain was rewritten fails closed.
  const forged = JSON.parse(JSON.stringify(snapshot)) as typeof snapshot;
  forged.approvalAudit![0]!.approver = "mallory";
  assertCode(() => AgentTaskQueue.fromSnapshot(forged, { now: clock.now }), "SNAPSHOT_INVALID", /audit chain broken/);

  // Recovery from snapshot + tail keeps deciding on the same chain.
  const recovered = AgentTaskQueue.recoverFromSnapshotAndLog(snapshot, queue.exportLog(), { now: clock.now });
  recovered.approve(waiting.id, { approver: "ops-lead" });
  assert.equal(recovered.approvalAudit().length, 3);
  assert.equal(verifyApprovalAuditChain(recovered.approvalAudit()).valid, true);
});

test("approval gate: pre-gate logs and snapshots still load", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now });
  queue.enqueue({ idempotencyKey: "a", payload: null });
  // Strip the gate fields to simulate a log written before the gate existed.
  const legacyLog = queue
    .exportLog()
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const entry = JSON.parse(line) as Record<string, unknown>;
      delete entry.requiresApproval;
      delete entry.valueTier;
      delete entry.approvalTimeoutMs;
      return JSON.stringify(entry);
    })
    .join("\n");
  const rebuilt = AgentTaskQueue.fromLog(legacyLog, { now: clock.now });
  assert.equal(rebuilt.list()[0]?.status, "pending");
  assert.equal(rebuilt.list()[0]?.requiresApproval, false);

  const snapshot = queue.exportSnapshot();
  const legacySnapshot = JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;
  delete legacySnapshot.approvalAudit;
  for (const record of legacySnapshot.records as Array<Record<string, unknown>>) {
    delete record.requiresApproval;
    delete record.valueTier;
  }
  const restored = AgentTaskQueue.fromSnapshot(legacySnapshot as never, { now: clock.now });
  assert.equal(restored.list()[0]?.status, "pending");
});

test("approval gate: validation and state errors fail closed", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  assertCode(() => new AgentTaskQueue({ approvalTimeoutMs: 0 }), "VALIDATION", /approvalTimeoutMs/);
  assertCode(() => new AgentTaskQueue({ auditSecret: "" }), "VALIDATION", /auditSecret/);
  assertCode(
    () => queue.enqueue({ idempotencyKey: "x", payload: null, valueTier: "critical" as never }),
    "VALIDATION",
    /valueTier/,
  );
  assertCode(
    () => queue.enqueue({ idempotencyKey: "x", payload: null, approvalTimeoutMs: -1 }),
    "VALIDATION",
    /approvalTimeoutMs/,
  );

  const plain = queue.enqueue({ idempotencyKey: "plain", payload: null }).record;
  assertCode(() => queue.approve(plain.id, { approver: "ops-lead" }), "APPROVAL_STATE", /pending/);
  assertCode(() => queue.approve("missing", { approver: "ops-lead" }), "NOT_FOUND");

  const gated = queue.enqueue({ idempotencyKey: "gated", payload: null, requiresApproval: true }).record;
  assertCode(() => queue.approve(gated.id, { approver: "" }), "VALIDATION", /approver/);
  assertCode(() => queue.reject(gated.id, { approver: "ops-lead" }), "VALIDATION", /reason/);
  assert.equal(queue.get(gated.id)?.status, "awaiting_approval");
  assert.equal(queue.approvalAudit().length, 0);

  // Same idempotency key, same payload, different approval terms: conflict.
  assertCode(
    () => queue.enqueue({ idempotencyKey: "gated", payload: null, requiresApproval: false }),
    "IDEMPOTENCY_CONFLICT",
    /approval terms/,
  );
  const deduped = queue.enqueue({ idempotencyKey: "gated", payload: null, requiresApproval: true });
  assert.equal(deduped.deduplicated, true);
  assert.equal(deduped.record.id, gated.id);
});

test("approval gate: log entries carry the gate terms and decisions", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now, approvalTimeoutMs: 5_000 });
  const { record } = queue.enqueue({ idempotencyKey: "a", payload: null, valueTier: "high" });
  queue.approve(record.id, { approver: "ops-lead", reason: "ok" });
  const entries = parseAgentTaskLog(queue.exportLog()).entries;
  const enqueueEntry = entries.find((e) => e.kind === "enqueue");
  assert.ok(enqueueEntry?.kind === "enqueue");
  assert.equal(enqueueEntry.requiresApproval, true);
  assert.equal(enqueueEntry.valueTier, "high");
  assert.equal(enqueueEntry.approvalTimeoutMs, 5_000);
  const approvalEntry = entries.find((e) => e.kind === "approval");
  assert.ok(approvalEntry?.kind === "approval");
  assert.equal(approvalEntry.decision, "approve");
  assert.equal(approvalEntry.prevHash, "GENESIS");
});
