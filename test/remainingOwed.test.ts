import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  payoutMismatch,
  remainingOwed,
  type TaskHistoryEntry,
} from "../src/index.js";

/**
 * `remainingOwed(task)` (backlog #1783): the per-task outstanding
 * balance reading — `{ quoted, paid, remaining }` in integer minor
 * units, or `undefined` when either amount was never recorded. The
 * behavior is exercised incidentally by `exactPayout.test.ts`,
 * `partialPayout.test.ts`, and `totalRemainingOwed.test.ts`; this
 * file pins the reading's shape and its boundary semantics directly.
 *
 * Rules under test:
 *  - exactly three fields, in `quoted` / `paid` / `remaining`
 *    order, all integer minor units — never float major units
 *  - `remaining = quoted - paid`: positive still owed, zero settled
 *    exactly, negative overpaid (reported, never clamped)
 *  - an exact settlement is a result (`remaining: 0`), not
 *    `undefined` — the boundary against `payoutMismatch`, which
 *    answers `undefined` on the same task
 *  - presence-based, not state-based: a `PAYOUT_PENDING` task with
 *    installments already reports its shrinking balance, including
 *    a negative one once installments pass the quote
 *  - installments sum in minor units, so `0.1 + 0.2` against a
 *    `0.3` quote settles to exactly zero
 *  - `undefined` when either amount was never recorded: no
 *    `ACCEPT` quote, or no settled amount (no installment and no
 *    `PAYOUT_COMPLETE` amount) — a recorded 0 is not an absence
 *  - the quote is the last `ACCEPT` entry's `quotedAmount`; a
 *    later quoteless `ACCEPT` replaces an earlier quote with "no
 *    quote"
 *  - a shape-valid stand-in reads (the guard is a shape check, not
 *    `instanceof`), and amountless payout entries contribute
 *    nothing to the cumulative sum
 *  - legacy sub-cent amounts round per entry through
 *    `toMinorUnits`; a legacy giant throws the converter's
 *    overflow error — payout entries convert during the history
 *    scan, the quote only after the absence check, so a giant
 *    quote with no payment still answers `undefined`
 *  - a non-task input fails fast with the named message, before
 *    any field is read
 *  - pure: a fresh detached object per call, the task untouched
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

/** Quoted, approved, payout requested — no installment landed yet. */
function toPending(id: string, quoted: number): TaskLifecycle {
  const t = toOpen(id);
  t.dispatch("ACCEPT", { actor: "contributor", quotedAmount: quoted });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  return t;
}

/**
 * Rehydrate a PAID task carrying amounts `dispatch()` would reject,
 * via the hashless-snapshot path (same technique as
 * `totalRemainingOwed.test.ts`): the restore itself must succeed —
 * the rounding and overflow gates live in the reader, not the
 * snapshot parser.
 */
function legacy(
  id: string,
  mutate: (snapshot: ReturnType<TaskLifecycle["toJSON"]>) => void,
): TaskLifecycle {
  const live = toPaid(id, { quoted: 100, paid: 100 });
  const snapshot = live.toJSON();
  for (const entry of snapshot.history) {
    delete (entry as Partial<TaskHistoryEntry>).prevHash;
    delete (entry as Partial<TaskHistoryEntry>).hash;
  }
  mutate(snapshot);
  const revived = TaskLifecycle.fromJSON(snapshot);
  assert.equal(revived.state, "PAID");
  return revived;
}

const OVERFLOW = /minor units conversion overflowed: /;

test("shape: exactly quoted/paid/remaining, in order, integer minor units", () => {
  const owed = remainingOwed(toPaid("shape", { quoted: 100.98, paid: 100.98 }));
  assert.deepEqual(Object.keys(owed!), ["quoted", "paid", "remaining"]);
  // 100.98 in major units reads as 10098 minor units on every field —
  // a float-major-unit reading would fail all three.
  assert.deepEqual(owed, { quoted: 10098, paid: 10098, remaining: 0 });
  for (const value of Object.values(owed!)) {
    assert.ok(Number.isInteger(value));
  }
});

test("exact settlement reports remaining 0 — a result, not undefined", () => {
  const t = toPaid("exact", { quoted: 100, paid: 100 });
  assert.deepEqual(remainingOwed(t), { quoted: 10000, paid: 10000, remaining: 0 });
  // The boundary: payoutMismatch has nothing to report on the same
  // task, while remainingOwed still answers the zero balance.
  assert.equal(payoutMismatch(t), undefined);
});

test("underpayment reports a positive balance", () => {
  assert.deepEqual(remainingOwed(toPaid("under", { quoted: 100, paid: 90.5 })), {
    quoted: 10000,
    paid: 9050,
    remaining: 950,
  });
});

test("overpayment reports a negative balance, unclamped", () => {
  assert.deepEqual(remainingOwed(toPaid("over", { quoted: 100, paid: 120.25 })), {
    quoted: 10000,
    paid: 12025,
    remaining: -2025,
  });
});

test("remaining is quoted minus paid on every reading", () => {
  const readings = [
    remainingOwed(toPaid("id-exact", { quoted: 100, paid: 100 })),
    remainingOwed(toPaid("id-under", { quoted: 77.77, paid: 11.11 })),
    remainingOwed(toPaid("id-over", { quoted: 5, paid: 9.99 })),
  ];
  for (const owed of readings) {
    assert.equal(owed!.remaining, owed!.quoted - owed!.paid);
  }
});

test("installments shrink the balance while still PAYOUT_PENDING", () => {
  const t = toPending("inst", 100);
  assert.equal(t.state, "PAYOUT_PENDING");
  // Presence-based: no settled amount yet, so no balance to report.
  assert.equal(remainingOwed(t), undefined);
  t.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  assert.deepEqual(remainingOwed(t), { quoted: 10000, paid: 3000, remaining: 7000 });
  t.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 40 });
  assert.deepEqual(remainingOwed(t), { quoted: 10000, paid: 7000, remaining: 3000 });
  t.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutAmount: 30 });
  assert.equal(t.state, "PAID");
  assert.deepEqual(remainingOwed(t), { quoted: 10000, paid: 10000, remaining: 0 });
});

test("installments past the quote report a negative balance before completion", () => {
  const t = toPending("inst-over", 100);
  t.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 60 });
  t.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 60 });
  assert.equal(t.state, "PAYOUT_PENDING");
  assert.deepEqual(remainingOwed(t), { quoted: 10000, paid: 12000, remaining: -2000 });
});

test("installments sum in minor units: 0.1 + 0.2 settles a 0.3 quote exactly", () => {
  const t = toPending("drift", 0.3);
  t.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 0.1 });
  t.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutAmount: 0.2 });
  // Binary floats would leave 0.30000000000000004 unsettled; the
  // minor-unit sum is exact.
  assert.deepEqual(remainingOwed(t), { quoted: 30, paid: 30, remaining: 0 });
});

test("undefined when no ACCEPT quote was recorded", () => {
  assert.equal(remainingOwed(toPaid("no-quote", { paid: 50 })), undefined);
});

test("undefined when no settled amount was recorded", () => {
  assert.equal(remainingOwed(new TaskLifecycle("fresh")), undefined);
  const accepted = toOpen("accepted");
  accepted.dispatch("ACCEPT", { actor: "contributor", quotedAmount: 80 });
  assert.equal(remainingOwed(accepted), undefined);
  // PAID, but the completion entry carries no amount and no
  // installment exists — nothing settled is observable.
  assert.equal(remainingOwed(toPaid("no-amount", { quoted: 60 })), undefined);
});

test("a recorded zero is not an absence", () => {
  assert.deepEqual(remainingOwed(toPaid("zero-paid", { quoted: 60, paid: 0 })), {
    quoted: 6000,
    paid: 0,
    remaining: 6000,
  });
  assert.deepEqual(remainingOwed(toPaid("zero-both", { quoted: 0, paid: 0 })), {
    quoted: 0,
    paid: 0,
    remaining: 0,
  });
});

test("the quote is the last ACCEPT entry's amount", () => {
  // Two ACCEPTs cannot arise through dispatch (ACCEPT fires from
  // OPEN only), so the scan semantics are pinned on a stand-in.
  const standIn = {
    id: "two-accept",
    state: "PAID",
    history: [
      { event: "ACCEPT", quotedAmount: 100 },
      { event: "ACCEPT", quotedAmount: 80 },
      { event: "PAYOUT_COMPLETE", payoutAmount: 80 },
    ],
  } as unknown as TaskLifecycle;
  assert.deepEqual(remainingOwed(standIn), { quoted: 8000, paid: 8000, remaining: 0 });
  // A later quoteless ACCEPT replaces the quote with "no quote",
  // not with the earlier figure.
  const quotelessLast = {
    id: "two-accept-noquote",
    state: "PAID",
    history: [
      { event: "ACCEPT", quotedAmount: 100 },
      { event: "ACCEPT" },
      { event: "PAYOUT_COMPLETE", payoutAmount: 80 },
    ],
  } as unknown as TaskLifecycle;
  assert.equal(remainingOwed(quotelessLast), undefined);
});

test("a shape-valid stand-in reads; amountless payout entries contribute nothing", () => {
  const standIn = {
    id: "stand-in",
    state: "PAID",
    history: [
      { event: "ACCEPT", quotedAmount: 42.5 },
      { event: "PARTIAL_PAYOUT" },
      { event: "PAYOUT_COMPLETE", payoutAmount: 40 },
    ],
  } as unknown as TaskLifecycle;
  assert.deepEqual(remainingOwed(standIn), { quoted: 4250, paid: 4000, remaining: 250 });
});

test("legacy sub-cent amounts round per entry through toMinorUnits", () => {
  const t = legacy("sub-cent", (snapshot) => {
    snapshot.history.find((e) => e.event === "ACCEPT")!.quotedAmount = 100.004;
    snapshot.history.find((e) => e.event === "PAYOUT_COMPLETE")!.payoutAmount = 90.005;
  });
  // 100.004 -> 10000 and 90.005 -> 9001, each rounded on its own
  // entry before the subtraction.
  assert.deepEqual(remainingOwed(t), { quoted: 10000, paid: 9001, remaining: 999 });
});

test("legacy giants throw the converter overflow, quote after the absence check", () => {
  const giantQuote = legacy("giant-quote", (snapshot) => {
    snapshot.history.find((e) => e.event === "ACCEPT")!.quotedAmount = 1e308;
  });
  assert.throws(() => remainingOwed(giantQuote), OVERFLOW);
  const giantPaid = legacy("giant-paid", (snapshot) => {
    snapshot.history.find((e) => e.event === "PAYOUT_COMPLETE")!.payoutAmount = 1e308;
  });
  assert.throws(() => remainingOwed(giantPaid), OVERFLOW);
  // The quote converts only after the absence check: a giant quote
  // with no settled amount still answers undefined.
  const giantNoPay = legacy("giant-no-pay", (snapshot) => {
    snapshot.history.find((e) => e.event === "ACCEPT")!.quotedAmount = 1e308;
    delete snapshot.history.find((e) => e.event === "PAYOUT_COMPLETE")!.payoutAmount;
  });
  assert.equal(remainingOwed(giantNoPay), undefined);
  // Payout entries convert during the scan, so a giant payout
  // throws even with no quote to compare against.
  const giantPaidNoQuote = legacy("giant-paid-no-quote", (snapshot) => {
    delete snapshot.history.find((e) => e.event === "ACCEPT")!.quotedAmount;
    snapshot.history.find((e) => e.event === "PAYOUT_COMPLETE")!.payoutAmount = 1e308;
  });
  assert.throws(() => remainingOwed(giantPaidNoQuote), OVERFLOW);
});

test("non-task inputs fail fast with the named message", () => {
  const message = /invalid remainingOwed: task must be a TaskLifecycle/;
  for (const bad of [
    null,
    undefined,
    "task",
    42,
    {},
    { id: "x", state: "PAID" },
    { id: "x", state: "PAID", history: {} },
    { id: 7, state: "PAID", history: [] },
    { id: "x", state: 3, history: [] },
  ]) {
    assert.throws(() => remainingOwed(bad as never), message);
  }
});

test("a split-settled task reports undefined: no payout amount is recorded", () => {
  const t = toOpen("split");
  t.dispatch("ACCEPT", { actor: "contributor", quotedAmount: 100 });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("REJECT", { actor: "reviewer" });
  t.dispatch("DISPUTE", { actor: "contributor" });
  t.dispatch("ARBITRATE_SPLIT", {
    actor: "moderator",
    splitCents: { workerCents: 7000, refundCents: 3000 },
  });
  assert.equal(t.state, "SPLIT_SETTLED");
  // The split division rides on the audit entry as splitCents, not
  // as a payout amount — presence-based reading finds nothing
  // settled to compare, exactly like an unpaid task.
  assert.equal(remainingOwed(t), undefined);
});

test("pure: a fresh detached object per call, the task untouched", () => {
  const t = toPaid("pure", { quoted: 100, paid: 90 });
  const before = JSON.stringify(t.toJSON());
  const first = remainingOwed(t)!;
  const second = remainingOwed(t)!;
  assert.notEqual(first, second);
  assert.deepEqual(first, second);
  first.remaining = -999;
  assert.equal(remainingOwed(t)!.remaining, 1000);
  assert.equal(JSON.stringify(t.toJSON()), before);
});
