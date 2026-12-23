import assert from "node:assert/strict";
import test from "node:test";

import { AgentTaskError, AgentTaskQueue } from "../src/index.js";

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

test("priority aging: higher base priority leases first, equal priority is enqueue-order FIFO", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, priorityAgingIntervalMs: 1_000 });
  queue.enqueue({ id: "low", idempotencyKey: "low", payload: null, priority: -2 });
  queue.enqueue({ id: "z-first", idempotencyKey: "z", payload: null, priority: 3 });
  queue.enqueue({ id: "a-second", idempotencyKey: "a", payload: null, priority: 3 });
  // Same effective priority: enqueue order wins, not id order.
  assert.equal(queue.lease("w")?.record.id, "z-first");
  assert.equal(queue.lease("w")?.record.id, "a-second");
  assert.equal(queue.lease("w")?.record.id, "low");
  assert.equal(queue.get("low")?.priority, -2);
});

test("priority aging: a long-waiting low-priority task overtakes newer high-priority work", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, priorityAgingIntervalMs: 1_000, maxPriorityAgingBonus: 10 });
  queue.enqueue({ id: "low", idempotencyKey: "low", payload: null, priority: 0 });
  clock.advance(4_999);
  queue.enqueue({ id: "high", idempotencyKey: "high", payload: null, priority: 5 });
  // 4 full intervals waited: bonus 4, still behind the fresh priority-5 task.
  assert.equal(queue.effectivePriority("low"), 4);
  assert.equal(queue.effectivePriority("high"), 5);
  clock.advance(1); // exactly 5 intervals: bonus 5, tie broken by enqueue order
  assert.equal(queue.effectivePriority("low"), 5);
  assert.equal(queue.lease("w")?.record.id, "low");
  assert.equal(queue.lease("w")?.record.id, "high");
});

test("priority aging: the bonus cap bounds aging and a wider gap can still starve", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, priorityAgingIntervalMs: 1_000, maxPriorityAgingBonus: 3 });
  queue.enqueue({ id: "low", idempotencyKey: "low", payload: null, priority: 0 });
  clock.advance(100_000);
  queue.enqueue({ id: "high", idempotencyKey: "high", payload: null, priority: 5 });
  assert.equal(queue.effectivePriority("low"), 3);
  assert.equal(queue.schedulingStats().maxAgingBonus, 3);
  assert.equal(queue.lease("w")?.record.id, "high");
});

test("priority aging: interval 0 disables aging; defaults are 60s per point capped at 10", () => {
  const clock = fakeClock();
  const disabled = new AgentTaskQueue({ now: clock.now, priorityAgingIntervalMs: 0 });
  disabled.enqueue({ id: "low", idempotencyKey: "low", payload: null, priority: 0 });
  clock.advance(10_000_000);
  disabled.enqueue({ id: "high", idempotencyKey: "high", payload: null, priority: 1 });
  assert.equal(disabled.effectivePriority("low"), 0);
  assert.equal(disabled.lease("w")?.record.id, "high");

  const clock2 = fakeClock();
  const defaults = new AgentTaskQueue({ now: clock2.now });
  defaults.enqueue({ id: "t", idempotencyKey: "t", payload: null });
  clock2.advance(59_999);
  assert.equal(defaults.effectivePriority("t"), 0);
  clock2.advance(1);
  assert.equal(defaults.effectivePriority("t"), 1);
  clock2.advance(100 * 60_000);
  assert.equal(defaults.effectivePriority("t"), 10);
});

test("priority aging: approval-gated tasks neither lease nor age until approved", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, priorityAgingIntervalMs: 1_000 });
  queue.enqueue({
    id: "gated",
    idempotencyKey: "gated",
    payload: null,
    priority: 100,
    requiresApproval: true,
  });
  queue.enqueue({ id: "plain", idempotencyKey: "plain", payload: null, priority: 0 });
  clock.advance(50_000);
  // Gate time does not age the task, and aging never bypasses the gate.
  assert.equal(queue.effectivePriority("gated"), 100);
  assert.equal(queue.schedulingStats().leasable, 1);
  assert.equal(queue.lease("w")?.record.id, "plain");
  queue.approve("gated", { approver: "ops" });
  // Aging starts at approval: no bonus for the 50s spent in the gate.
  assert.equal(queue.effectivePriority("gated"), 100);
  clock.advance(2_000);
  assert.equal(queue.effectivePriority("gated"), 102);
});

test("priority aging: retry backoff time does not age a task", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, priorityAgingIntervalMs: 1_000, backoffMs: 10_000 });
  queue.enqueue({ id: "t", idempotencyKey: "t", payload: null, priority: 2 });
  const leased = queue.lease("w");
  assert.ok(leased !== undefined);
  queue.fail("t", leased.lease.leaseId, "boom");
  clock.advance(9_999);
  assert.equal(queue.effectivePriority("t"), 2);
  assert.equal(queue.schedulingStats().leasable, 0);
  clock.advance(1); // backoff boundary: leasable again, bonus still 0
  assert.equal(queue.effectivePriority("t"), 2);
  clock.advance(1_000);
  assert.equal(queue.effectivePriority("t"), 3);
});

test("priority aging: schedulingStats recomputes waits and bonuses over leasable tasks only", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, priorityAgingIntervalMs: 1_000, maxPriorityAgingBonus: 10 });
  assert.deepEqual(queue.schedulingStats(), {
    leasable: 0,
    longestWaitMs: 0,
    agedTasks: 0,
    totalAgingBonus: 0,
    maxAgingBonus: 0,
  });
  queue.enqueue({ id: "old", idempotencyKey: "old", payload: null, priority: 0 });
  clock.advance(3_500);
  queue.enqueue({ id: "mid", idempotencyKey: "mid", payload: null, priority: 0 });
  clock.advance(1_500);
  queue.enqueue({ id: "fresh", idempotencyKey: "fresh", payload: null, priority: 0 });
  queue.enqueue({ id: "gated", idempotencyKey: "gated", payload: null, requiresApproval: true });
  // Waits: old 5000 (bonus 5), mid 1500 (bonus 1), fresh 0 (bonus 0); gated excluded.
  assert.deepEqual(queue.schedulingStats(), {
    leasable: 3,
    longestWaitMs: 5_000,
    agedTasks: 2,
    totalAgingBonus: 6,
    maxAgingBonus: 5,
  });
});

test("priority aging: an expired lease ages from its expiry while reclaimable", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now, priorityAgingIntervalMs: 1_000, leaseMs: 5_000 });
  queue.enqueue({ id: "stuck", idempotencyKey: "stuck", payload: null, priority: 0 });
  assert.equal(queue.lease("w-a")?.record.id, "stuck");
  clock.advance(4_999); // lease still live: no aging
  assert.equal(queue.effectivePriority("stuck"), 0);
  clock.advance(1); // lease expires exactly here
  clock.advance(2_000); // reclaimable for 2 intervals: bonus 2
  queue.enqueue({ id: "new", idempotencyKey: "new", payload: null, priority: 2 });
  assert.equal(queue.effectivePriority("stuck"), 2);
  const reclaimed = queue.lease("w-b");
  assert.equal(reclaimed?.record.id, "stuck");
  assert.equal(reclaimed?.record.attempts, 2);
});

test("priority aging: invalid priorities and aging options fail closed", () => {
  const clock = fakeClock();
  const queue = new AgentTaskQueue({ now: clock.now });
  for (const priority of [1.5, Number.NaN, Number.POSITIVE_INFINITY, "3" as unknown as number]) {
    assertCode(
      () => queue.enqueue({ idempotencyKey: `k-${String(priority)}`, payload: null, priority }),
      "VALIDATION",
      /priority must be an integer/,
    );
  }
  assert.equal(queue.stats().total, 0);
  assertCode(() => new AgentTaskQueue({ priorityAgingIntervalMs: -1 }), "VALIDATION", /priorityAgingIntervalMs/);
  assertCode(
    () => new AgentTaskQueue({ priorityAgingIntervalMs: Number.NaN }),
    "VALIDATION",
    /priorityAgingIntervalMs/,
  );
  assertCode(() => new AgentTaskQueue({ maxPriorityAgingBonus: -1 }), "VALIDATION", /maxPriorityAgingBonus/);
  assertCode(() => new AgentTaskQueue({ maxPriorityAgingBonus: 2.5 }), "VALIDATION", /maxPriorityAgingBonus/);
  assertCode(() => queue.effectivePriority("nope"), "NOT_FOUND", /nope/);
});

test("priority aging: re-enqueue with a different priority is an idempotency conflict", () => {
  const queue = new AgentTaskQueue({ now: fakeClock().now });
  const first = queue.enqueue({ idempotencyKey: "k", payload: { n: 1 }, priority: 4 });
  const again = queue.enqueue({ idempotencyKey: "k", payload: { n: 1 }, priority: 4 });
  assert.equal(again.deduplicated, true);
  assert.equal(again.record.id, first.record.id);
  assertCode(
    () => queue.enqueue({ idempotencyKey: "k", payload: { n: 1 }, priority: 5 }),
    "IDEMPOTENCY_CONFLICT",
    /different priority/,
  );
  assert.equal(queue.stats().total, 1);
});

test("priority aging: log replay preserves priority and aging order; legacy logs read as priority 0", () => {
  const clock = fakeClock();
  const opts = { now: clock.now, priorityAgingIntervalMs: 1_000, maxPriorityAgingBonus: 10 };
  const queue = new AgentTaskQueue(opts);
  queue.enqueue({ id: "low", idempotencyKey: "low", payload: null, priority: 0 });
  clock.advance(5_000);
  queue.enqueue({ id: "high", idempotencyKey: "high", payload: null, priority: 5 });

  const rebuilt = AgentTaskQueue.fromLog(queue.exportLog(), opts);
  assert.equal(rebuilt.get("high")?.priority, 5);
  assert.equal(rebuilt.effectivePriority("low"), 5);
  assert.equal(rebuilt.lease("w")?.record.id, "low");

  // A log written before priority existed has no priority field.
  const legacy = queue
    .exportLog()
    .trim()
    .split("\n")
    .map((line) => {
      const entry = JSON.parse(line) as Record<string, unknown>;
      delete entry.priority;
      return JSON.stringify(entry);
    })
    .join("\n");
  const legacyQueue = AgentTaskQueue.fromLog(legacy, opts);
  assert.equal(legacyQueue.get("high")?.priority, 0);
  assert.equal(legacyQueue.get("low")?.priority, 0);

  // A corrupt priority in the log fails closed.
  const corrupt = legacy.replace('"kind":"enqueue"', '"kind":"enqueue","priority":1.5');
  assertCode(() => AgentTaskQueue.fromLog(corrupt, opts), "LOG_CORRUPT", /priority must be an integer/);
});

test("priority aging: snapshot round-trip preserves priority and FIFO order; corrupt priority rejected", () => {
  const clock = fakeClock();
  const opts = { now: clock.now, priorityAgingIntervalMs: 1_000 };
  const queue = new AgentTaskQueue(opts);
  queue.enqueue({ id: "z-first", idempotencyKey: "z", payload: null, priority: 3 });
  queue.enqueue({ id: "a-second", idempotencyKey: "a", payload: null, priority: 3 });
  queue.enqueue({ id: "low", idempotencyKey: "low", payload: null, priority: -1 });

  const restored = AgentTaskQueue.fromSnapshot(queue.exportSnapshot(), opts);
  assert.equal(restored.get("low")?.priority, -1);
  // A task enqueued after restore queues behind restored ties.
  restored.enqueue({ id: "b-third", idempotencyKey: "b", payload: null, priority: 3 });
  assert.equal(restored.lease("w")?.record.id, "z-first");
  assert.equal(restored.lease("w")?.record.id, "a-second");
  assert.equal(restored.lease("w")?.record.id, "b-third");

  const snapshot = queue.exportSnapshot();
  (snapshot.records[0] as { priority: unknown }).priority = "high";
  assertCode(() => AgentTaskQueue.fromSnapshot(snapshot, opts), "SNAPSHOT_INVALID", /priority must be an integer/);
});
