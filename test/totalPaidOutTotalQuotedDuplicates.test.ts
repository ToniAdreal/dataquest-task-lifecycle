import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  totalPaidOut,
  totalQuoted,
  type TaskHistoryEntry,
} from "../src/index.js";

/**
 * `totalPaidOut` / `totalQuoted` duplicate-task guard (backlog #1459):
 * a task id appearing twice in the batch throws
 * `invalid totalPaidOut: duplicate task "<id>"` /
 * `invalid totalQuoted: duplicate task "<id>"` and returns no total —
 * the same task counted twice would double its settled / quoted
 * amount in the total.
 *
 * Rules under test (decided this round, aligned with the
 * `summarizeTaskSettlements` duplicate guard, backlog #1324, and this
 * repo's own `reconcilePayouts` duplicate-task pre-scan, backlog
 * #1253):
 *  - the check covers every task regardless of state — a duplicated
 *    non-`PAID` task is rejected too, because a duplicated id is a
 *    caller bug, not a total detail
 *  - the check runs before any figure is summed, so a batch carrying
 *    both a duplicate and an overflowing amount reports the
 *    duplicate, not the overflow
 *  - distinct tasks total exactly as before (regression)
 *  - an empty batch and a single task are unchanged
 */

/** Drive a task to OPEN (one step before ACCEPT). */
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

/** PUBLISH → EXPIRE: a non-PAID terminal task. */
function toExpired(id: string): TaskLifecycle {
  const t = toOpen(id);
  t.dispatch("EXPIRE", { actor: "system" });
  return t;
}

/**
 * Rehydrate a PAID task whose `PAYOUT_COMPLETE` entry carries a
 * legacy amount `dispatch()` would reject, via the hashless-snapshot
 * path (same technique as `totalPaidOutOverflow.test.ts`).
 */
function legacyPaidViaSnapshot(id: string, amount: number): TaskLifecycle {
  const live = toPaid(id, { quoted: 100, paid: 100 });
  const snapshot = live.toJSON();
  for (const entry of snapshot.history) {
    delete (entry as Partial<TaskHistoryEntry>).prevHash;
    delete (entry as Partial<TaskHistoryEntry>).hash;
  }
  snapshot.history[snapshot.history.length - 1]!.payoutAmount = amount;
  const revived = TaskLifecycle.fromJSON(snapshot);
  assert.equal(revived.state, "PAID");
  return revived;
}

/**
 * Rehydrate a PAID task whose `ACCEPT` entry carries a legacy quote
 * `dispatch()` would reject, via the hashless-snapshot path (same
 * technique as `summarizeTaskSettlementsDuplicates.test.ts`).
 */
function legacyQuotedViaSnapshot(id: string, quote: number): TaskLifecycle {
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

test("totalPaidOut: the same PAID task object passed twice throws, naming the id", () => {
  const t = toPaid("dup-a", { quoted: 100, paid: 100 });
  assert.throws(
    () => totalPaidOut([t, t]),
    /invalid totalPaidOut: duplicate task "dup-a"/,
  );
});

test("totalQuoted: the same PAID task object passed twice throws, naming the id", () => {
  const t = toPaid("dup-a", { quoted: 100, paid: 100 });
  assert.throws(
    () => totalQuoted([t, t]),
    /invalid totalQuoted: duplicate task "dup-a"/,
  );
});

test("totalPaidOut: two distinct PAID objects sharing one task id throw", () => {
  const a = toPaid("dup-a", { quoted: 100, paid: 100 });
  const b = toPaid("dup-a", { quoted: 100, paid: 100 });
  assert.notEqual(a, b);
  assert.throws(
    () => totalPaidOut([a, b]),
    /invalid totalPaidOut: duplicate task "dup-a"/,
  );
});

test("totalQuoted: two distinct PAID objects sharing one task id throw", () => {
  const a = toPaid("dup-a", { quoted: 100, paid: 100 });
  const b = toPaid("dup-a", { quoted: 100, paid: 100 });
  assert.notEqual(a, b);
  assert.throws(
    () => totalQuoted([a, b]),
    /invalid totalQuoted: duplicate task "dup-a"/,
  );
});

test("duplicate non-PAID tasks throw for both totals: a duplicated id is a caller bug", () => {
  // Neither task is PAID, so neither contributes money — but the
  // duplicate is still rejected, the same way a PAID duplicate is
  // (backlog #1324's "any state" rule, carried over here).
  const a = toOpen("dup-open");
  const b = toOpen("dup-open");
  assert.throws(
    () => totalPaidOut([a, b]),
    /invalid totalPaidOut: duplicate task "dup-open"/,
  );
  assert.throws(
    () => totalQuoted([a, b]),
    /invalid totalQuoted: duplicate task "dup-open"/,
  );
  const expiredA = toExpired("dup-expired");
  const expiredB = toExpired("dup-expired");
  assert.throws(
    () => totalPaidOut([expiredA, expiredB]),
    /invalid totalPaidOut: duplicate task "dup-expired"/,
  );
  assert.throws(
    () => totalQuoted([expiredA, expiredB]),
    /invalid totalQuoted: duplicate task "dup-expired"/,
  );
});

test("a duplicated PAID task is rejected even beside distinct tasks, for both totals", () => {
  const tasks = [
    toPaid("ok-a", { quoted: 100, paid: 100 }),
    toPaid("dup-a", { quoted: 50, paid: 50 }),
    toPaid("ok-b", { quoted: 200, paid: 200 }),
    toPaid("dup-a", { quoted: 50, paid: 50 }),
  ];
  assert.throws(
    () => totalPaidOut(tasks),
    /invalid totalPaidOut: duplicate task "dup-a"/,
  );
  assert.throws(
    () => totalQuoted(tasks),
    /invalid totalQuoted: duplicate task "dup-a"/,
  );
});

test("with two duplicated ids the first repeated id is named", () => {
  const tasks = [
    toPaid("dup-a", { quoted: 100, paid: 100 }),
    toPaid("dup-b", { quoted: 100, paid: 100 }),
    toPaid("dup-a", { quoted: 100, paid: 100 }),
    toPaid("dup-b", { quoted: 100, paid: 100 }),
  ];
  assert.throws(
    () => totalPaidOut(tasks),
    /invalid totalPaidOut: duplicate task "dup-a"/,
  );
  assert.throws(
    () => totalQuoted(tasks),
    /invalid totalQuoted: duplicate task "dup-a"/,
  );
});

test("distinct tasks total exactly as before (regression), for both totals", () => {
  const tasks = [
    toPaid("m-a", { quoted: 300, paid: 280 }),
    toPaid("m-b", { quoted: 250, paid: 260 }),
    toPaid("m-c", { quoted: 175, paid: 175 }),
  ];
  assert.equal(totalQuoted(tasks), 725);
  assert.equal(totalPaidOut(tasks), 715);
  // The quoted-vs-settled gap identity is unchanged: 725 - 715 = 10.
  assert.equal(totalQuoted(tasks) - totalPaidOut(tasks), 10);
});

test("empty batch and single task are unchanged, for both totals", () => {
  assert.equal(totalPaidOut([]), 0);
  assert.equal(totalQuoted([]), 0);
  const solo = toPaid("solo", { quoted: 100, paid: 90 });
  assert.equal(totalPaidOut([solo]), 90);
  assert.equal(totalQuoted([solo]), 100);
});

test("the duplicate check fires before the overflow check, for both totals", () => {
  // A duplicated PAID task whose settled amount overflows minor-unit
  // conversion (1e308) would throw the overflow error on its own —
  // but the duplicate pre-scan runs first, so the caller sees the
  // duplicate-task error instead.
  const giantPaid = legacyPaidViaSnapshot("dup-giant-paid", 1e308);
  assert.throws(
    () => totalPaidOut([giantPaid]),
    /total paid out computation overflowed: inputs too large/,
  );
  assert.throws(
    () => totalPaidOut([giantPaid, giantPaid]),
    /invalid totalPaidOut: duplicate task "dup-giant-paid"/,
  );
  // Same shape on the quoted half: a legacy 1e308 quote overflows on
  // its own, but the duplicate pre-scan reports first.
  const giantQuoted = legacyQuotedViaSnapshot("dup-giant-quoted", 1e308);
  assert.throws(
    () => totalQuoted([giantQuoted]),
    /total quoted computation overflowed: inputs too large/,
  );
  assert.throws(
    () => totalQuoted([giantQuoted, giantQuoted]),
    /invalid totalQuoted: duplicate task "dup-giant-quoted"/,
  );
});
