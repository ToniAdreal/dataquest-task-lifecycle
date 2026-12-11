import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  remainingOwed,
  totalRemainingOwed,
  type TaskHistoryEntry,
} from "../src/index.js";

/**
 * `totalRemainingOwed(tasks)` (backlog #1669): the batch form of
 * `remainingOwed`, completing the batch trio with `totalQuoted` and
 * `totalPaidOut`. Each task delegates to `remainingOwed` and its
 * `remaining` accumulates in integer minor units, so the result is
 * in minor units and the identity
 * `totalRemainingOwed(tasks) === Σ (remainingOwed(t)?.remaining ?? 0)`
 * holds by construction.
 *
 * Rules under test:
 *  - presence-based, not state-based: a mid-installment
 *    PAYOUT_PENDING task contributes its shrinking balance
 *  - quoteless or unpaid tasks contribute 0
 *  - overpayment contributes a negative balance (no clamping)
 *  - duplicate ids / non-array / non-task entries fail fast before
 *    any figure is summed, mirroring `totalPaidOut`
 *  - overflow (legacy giant or accumulation past MAX_SAFE_INTEGER
 *    minor units) throws instead of returning a rounded total
 *  - pure: never mutates or dispatches
 */

function toOpen(id: string): TaskLifecycle {
  const t = new TaskLifecycle(id);
  t.dispatch("PUBLISH", { actor: "researcher" });
  return t;
}

interface PaidOpts {
  quoted?: number;
  paid?: number;
}

/** DRAFT → … → PAID, quoting on ACCEPT and settling on PAYOUT_COMPLETE. */
function toPaid(id: string, opts: PaidOpts): TaskLifecycle {
  const t = toOpen(id);
  t.dispatch("ACCEPT", {
    actor: "contributor",
    ...(opts.quoted !== undefined ? { quotedAmount: opts.quoted } : {}),
  });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    ...(opts.paid !== undefined ? { payoutAmount: opts.paid } : {}),
  });
  return t;
}

/** Quoted 100, one 30 installment landed, still PAYOUT_PENDING. */
function midInstallment(id: string): TaskLifecycle {
  const t = toOpen(id);
  t.dispatch("ACCEPT", { actor: "contributor", quotedAmount: 100 });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  return t;
}

/**
 * Rehydrate a PAID task whose ACCEPT quote `dispatch()` would reject,
 * via the hashless-snapshot path (same technique as
 * `totalQuoted.test.ts`): the restore itself must succeed — the
 * overflow gate lives in the reader, not the snapshot parser.
 */
function legacyQuoted(id: string, quote: number): TaskLifecycle {
  const live = toPaid(id, { quoted: 100, paid: 100 });
  const snapshot = live.toJSON();
  for (const entry of snapshot.history) {
    delete (entry as Partial<TaskHistoryEntry>).prevHash;
    delete (entry as Partial<TaskHistoryEntry>).hash;
  }
  snapshot.history.find((e) => e.event === "ACCEPT")!.quotedAmount = quote;
  const revived = TaskLifecycle.fromJSON(snapshot);
  assert.equal(revived.state, "PAID");
  return revived;
}

const OVERFLOW = /total remaining owed computation overflowed: inputs too large/;

test("empty batch returns 0", () => {
  assert.equal(totalRemainingOwed([]), 0);
});

test("exactly-settled task contributes 0", () => {
  assert.equal(
    totalRemainingOwed([toPaid("exact", { quoted: 100, paid: 100 })]),
    0,
  );
});

test("underpaid task contributes its positive balance in minor units", () => {
  // Quoted 100.00, settled 90.50 → 950 minor units still owed.
  assert.equal(
    totalRemainingOwed([toPaid("under", { quoted: 100, paid: 90.5 })]),
    950,
  );
});

test("overpaid task contributes a negative balance, unclamped", () => {
  assert.equal(
    totalRemainingOwed([toPaid("over", { quoted: 100, paid: 120 })]),
    -2000,
  );
});

test("mid-installment PAYOUT_PENDING task contributes its shrinking balance", () => {
  const t = midInstallment("mid");
  assert.equal(t.state, "PAYOUT_PENDING");
  assert.equal(totalRemainingOwed([t]), 7000);
});

test("quoteless and unpaid tasks contribute 0", () => {
  const quoteless = toPaid("quoteless", { paid: 50 });
  const unpaid = toOpen("unpaid");
  unpaid.dispatch("ACCEPT", { actor: "contributor", quotedAmount: 80 });
  const noAmount = toPaid("no-amount", { quoted: 60 });
  assert.equal(totalRemainingOwed([quoteless, unpaid, noAmount]), 0);
});

test("mixed batch hand-reconciles and matches the per-task identity", () => {
  const batch = [
    toPaid("mix-exact", { quoted: 100, paid: 100 }), // 0
    toPaid("mix-under", { quoted: 100, paid: 90 }), // +1000
    toPaid("mix-over", { quoted: 100, paid: 120 }), // -2000
    midInstallment("mix-mid"), // +7000
    toPaid("mix-quoteless", { paid: 50 }), // 0
    toOpen("mix-unsettled"), // 0
  ];
  assert.equal(totalRemainingOwed(batch), 6000);
  const identity = batch.reduce(
    (sum, t) => sum + (remainingOwed(t)?.remaining ?? 0),
    0,
  );
  assert.equal(totalRemainingOwed(batch), identity);
});

test("duplicate task id throws before any figure is summed", () => {
  const a = toPaid("dup", { quoted: 100, paid: 90 });
  const b = toPaid("dup", { quoted: 100, paid: 90 });
  assert.throws(
    () => totalRemainingOwed([a, b]),
    /invalid totalRemainingOwed: duplicate task "dup"/,
  );
  // Same instance twice is also a duplicate.
  assert.throws(
    () => totalRemainingOwed([a, a]),
    /invalid totalRemainingOwed: duplicate task "dup"/,
  );
  // The duplicate error wins even when the batch also overflows.
  const giant = legacyQuoted("dup", 1e308);
  assert.throws(
    () => totalRemainingOwed([giant, a]),
    /invalid totalRemainingOwed: duplicate task "dup"/,
  );
});

test("non-array batch and non-task entries fail fast", () => {
  assert.throws(
    () => totalRemainingOwed("nope" as never),
    /invalid totalRemainingOwed: tasks must be an array/,
  );
  assert.throws(
    () => totalRemainingOwed(null as never),
    /invalid totalRemainingOwed: tasks must be an array/,
  );
  assert.throws(
    () => totalRemainingOwed([null] as never),
    /invalid totalRemainingOwed: tasks\[0\] must be a task object/,
  );
  const ok = toPaid("ok", { quoted: 100, paid: 100 });
  assert.throws(
    () => totalRemainingOwed([ok, { id: "x" }] as never),
    /invalid totalRemainingOwed: tasks\[1\] must be a task object/,
  );
});

test("legacy giant quote overflows fail-fast, never Infinity", () => {
  assert.throws(() => totalRemainingOwed([legacyQuoted("giant", 1e308)]), OVERFLOW);
});

test("accumulation past MAX_SAFE_INTEGER minor units throws", () => {
  // Each balance alone is a safe integer (9007199254740990 minor
  // units); together they pass the safe range.
  const a = legacyQuoted("big-a", 90071992547409.91);
  const b = legacyQuoted("big-b", 90071992547409.91);
  // Paid was 100 on each, so each remaining is quoted - 10000.
  assert.equal(remainingOwed(a)?.remaining, 9007199254740990 - 10000);
  assert.throws(() => totalRemainingOwed([a, b]), OVERFLOW);
});

test("pure: reading the batch mutates nothing and dispatches nothing", () => {
  const batch = [
    toPaid("pure-under", { quoted: 100, paid: 90 }),
    midInstallment("pure-mid"),
  ];
  const before = batch.map((t) => JSON.stringify(t.toJSON()));
  assert.equal(totalRemainingOwed(batch), 8000);
  assert.deepEqual(
    batch.map((t) => JSON.stringify(t.toJSON())),
    before,
  );
});
