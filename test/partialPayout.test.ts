import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  allowedEvents,
  buildTaskSettlementReport,
  isSettlementComplete,
  payoutMismatch,
  remainingOwed,
  summarizeTaskSettlements,
  totalPaidOut,
  transition,
  type TaskLifecycleOptions,
} from "../src/index.js";

/**
 * Installment payouts (backlog #1635): `PARTIAL_PAYOUT` records part of
 * the quote being paid while the task stays `PAYOUT_PENDING`, so a
 * milestone / multi-tranche payout can be audited installment by
 * installment and closed with a final `PAYOUT_COMPLETE`. The settlement
 * readers sum every installment plus the final payment as the
 * cumulative settled amount.
 */

/** Drive a fresh task to PAYOUT_PENDING with the given quote. */
function toPayoutPending(
  id: string,
  quote = 100,
  opts?: TaskLifecycleOptions,
): TaskLifecycle {
  const task = new TaskLifecycle(id, opts);
  task.dispatch("PUBLISH", { actor: "researcher" });
  task.dispatch("ACCEPT", { actor: "worker", quotedAmount: quote });
  task.dispatch("START_CAPTURE", { actor: "worker" });
  task.dispatch("SUBMIT", { actor: "worker" });
  task.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  task.dispatch("APPROVE", { actor: "reviewer" });
  task.dispatch("REQUEST_PAYOUT", { actor: "worker" });
  return task;
}

test("PARTIAL_PAYOUT is a self-loop on PAYOUT_PENDING", () => {
  assert.equal(transition("PAYOUT_PENDING", "PARTIAL_PAYOUT"), "PAYOUT_PENDING");
  assert.deepEqual(allowedEvents("PAYOUT_PENDING"), [
    "PAYOUT_COMPLETE",
    "PARTIAL_PAYOUT",
    "EXPIRE",
  ]);
  const task = toPayoutPending("partial-loop");
  const state = task.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    payoutAmount: 30,
    payoutRef: "xfer-part-1",
  });
  assert.equal(state, "PAYOUT_PENDING");
  assert.equal(task.history.length, 8);
  const entry = task.history[7]!;
  assert.equal(entry.event, "PARTIAL_PAYOUT");
  assert.equal(entry.from, "PAYOUT_PENDING");
  assert.equal(entry.to, "PAYOUT_PENDING");
  assert.equal(entry.payoutAmount, 30);
  assert.equal(entry.payoutRef, "xfer-part-1");
});

test("two installments plus a closing payment settle exactly as quoted", () => {
  const task = toPayoutPending("partial-two-plus-close", 100);
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  // Still pending after installments: the balance shrinks, but the
  // settlement is not complete until the closing entry lands.
  assert.deepEqual(remainingOwed(task), {
    quoted: 10000,
    paid: 6000,
    remaining: 4000,
  });
  assert.equal(isSettlementComplete(task), false);
  task.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutAmount: 40,
    payoutRef: "xfer-final",
  });
  assert.equal(task.state, "PAID");
  assert.deepEqual(remainingOwed(task), {
    quoted: 10000,
    paid: 10000,
    remaining: 0,
  });
  assert.equal(payoutMismatch(task), undefined);
  assert.equal(isSettlementComplete(task), true);
  assert.equal(isSettlementComplete(task, { exact: true }), true);
  assert.equal(totalPaidOut([task]), 100);
});

test("three installments can pay the quote in full before the closing entry", () => {
  const task = toPayoutPending("partial-three-exact", 100);
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 50 });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 25 });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 25 });
  assert.deepEqual(remainingOwed(task), {
    quoted: 10000,
    paid: 10000,
    remaining: 0,
  });
  // Fully paid is not complete: only the PAYOUT_COMPLETE entry closes
  // the settlement, and a zero closing payment is a legal settlement.
  assert.equal(isSettlementComplete(task), false);
  assert.equal(isSettlementComplete(task, { exact: true }), false);
  task.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutAmount: 0,
    payoutRef: "xfer-close-zero",
  });
  assert.equal(task.state, "PAID");
  assert.equal(isSettlementComplete(task), true);
  assert.equal(isSettlementComplete(task, { exact: true }), true);
  assert.equal(payoutMismatch(task), undefined);
});

test("settlement stays incomplete after installments until the closing entry", () => {
  const task = toPayoutPending("partial-incomplete", 100);
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 99.99 });
  assert.equal(task.state, "PAYOUT_PENDING");
  assert.equal(isSettlementComplete(task), false);
  assert.equal(isSettlementComplete(task, { exact: true }), false);
  // The report agrees: paid is cumulative, complete is presence-only.
  const report = buildTaskSettlementReport(task);
  assert.equal(report.paid, 9999);
  assert.equal(report.remaining, 1);
  assert.equal(report.complete, false);
  assert.equal(report.mismatch, undefined);
});

test("no-installment flow is unchanged (last-wins reading preserved)", () => {
  const task = toPayoutPending("partial-no-installment", 100);
  task.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutAmount: 90,
    payoutRef: "xfer-90",
  });
  assert.deepEqual(remainingOwed(task), {
    quoted: 10000,
    paid: 9000,
    remaining: 1000,
  });
  assert.deepEqual(payoutMismatch(task), {
    quoted: 100,
    paid: 90,
    delta: -10,
  });
  assert.equal(totalPaidOut([task]), 90);
  assert.equal(isSettlementComplete(task), true);
  assert.equal(isSettlementComplete(task, { exact: true }), false);
});

test("PARTIAL_PAYOUT without an amount is rejected and consumes nothing", () => {
  const task = toPayoutPending("partial-no-amount", 100);
  assert.throws(
    () =>
      task.dispatch("PARTIAL_PAYOUT", {
        actor: "system",
        idempotencyKey: "partial-k1",
      }),
    /payout amount required: PARTIAL_PAYOUT must carry a payoutAmount/,
  );
  assert.equal(task.history.length, 7);
  // The rejected dispatch consumed no idempotency key: the same key
  // retries cleanly with an amount.
  const state = task.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    payoutAmount: 30,
    idempotencyKey: "partial-k1",
  });
  assert.equal(state, "PAYOUT_PENDING");
  assert.equal(task.history.length, 8);
});

test("PARTIAL_PAYOUT of 0, negative, or sub-cent amounts is rejected", () => {
  const task = toPayoutPending("partial-bad-amounts", 100);
  assert.throws(
    () => task.dispatch("PARTIAL_PAYOUT", { payoutAmount: 0 }),
    /payout amount must be positive: PARTIAL_PAYOUT payoutAmount 0 must be greater than 0/,
  );
  assert.throws(
    () => task.dispatch("PARTIAL_PAYOUT", { payoutAmount: -5 }),
    /invalid dispatch options: payoutAmount must be a non-negative finite number/,
  );
  assert.throws(
    () => task.dispatch("PARTIAL_PAYOUT", { payoutAmount: 10.005 }),
    /invalid dispatch options: payoutAmount must be a minor-unit amount/,
  );
  assert.equal(task.history.length, 7);
});

test("PARTIAL_PAYOUT is rejected outside PAYOUT_PENDING", () => {
  const task = new TaskLifecycle("partial-wrong-state");
  task.dispatch("PUBLISH", { actor: "researcher" });
  assert.throws(
    () => task.dispatch("PARTIAL_PAYOUT", { payoutAmount: 10 }),
    /invalid transition: PARTIAL_PAYOUT from OPEN/,
  );
  const paid = toPayoutPending("partial-after-paid", 100);
  paid.dispatch("PAYOUT_COMPLETE", { payoutAmount: 100 });
  assert.throws(
    () => paid.dispatch("PARTIAL_PAYOUT", { payoutAmount: 10 }),
    /invalid transition: PARTIAL_PAYOUT from PAID/,
  );
});

test("every installment keeps its own payoutRef in the audit history", () => {
  const task = toPayoutPending("partial-refs", 100);
  task.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    payoutAmount: 30,
    payoutRef: "xfer-part-a",
  });
  task.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    payoutAmount: 30,
    payoutRef: "xfer-part-b",
  });
  task.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutAmount: 40,
    payoutRef: "xfer-final",
  });
  const refs = task.history
    .filter((e) => e.payoutRef !== undefined)
    .map((e) => [e.event, e.payoutRef]);
  assert.deepEqual(refs, [
    ["PARTIAL_PAYOUT", "xfer-part-a"],
    ["PARTIAL_PAYOUT", "xfer-part-b"],
    ["PAYOUT_COMPLETE", "xfer-final"],
  ]);
  // The single-task report still names the closing transfer only.
  assert.equal(buildTaskSettlementReport(task).payoutRef, "xfer-final");
});

test("payoutMismatch and totalPaidOut read the cumulative settled amount", () => {
  const task = toPayoutPending("partial-mismatch", 100);
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  task.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutAmount: 30 });
  assert.deepEqual(payoutMismatch(task), {
    quoted: 100,
    paid: 90,
    delta: -10,
  });
  assert.equal(totalPaidOut([task]), 90);
  assert.deepEqual(remainingOwed(task), {
    quoted: 10000,
    paid: 9000,
    remaining: 1000,
  });
  const summary = summarizeTaskSettlements([task]);
  assert.equal(summary.paid, 1);
  assert.equal(summary.quotedTotal, 10000);
  assert.equal(summary.paidTotal, 9000);
  assert.equal(summary.gap, 1000);
  assert.equal(summary.mismatched, 1);
});

test("overpayment by installments is reported, not blocked, by default", () => {
  const task = toPayoutPending("partial-overpay", 100);
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 60 });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 50 });
  assert.deepEqual(remainingOwed(task), {
    quoted: 10000,
    paid: 11000,
    remaining: -1000,
  });
  task.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutAmount: 0,
    payoutRef: "xfer-overpay-close",
  });
  assert.deepEqual(payoutMismatch(task), {
    quoted: 100,
    paid: 110,
    delta: 10,
  });
  assert.equal(isSettlementComplete(task), true);
  assert.equal(isSettlementComplete(task, { exact: true }), false);
});

test("requireExactPayout compares the cumulative amount at closing", () => {
  const task = toPayoutPending("partial-exact-close", 100, {
    requireExactPayout: true,
  });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 60 });
  // A 40 closing payment is exact in cumulative terms (60 + 40).
  task.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutAmount: 40 });
  assert.equal(task.state, "PAID");

  const under = toPayoutPending("partial-exact-under", 100, {
    requireExactPayout: true,
  });
  under.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 60 });
  assert.throws(
    () => under.dispatch("PAYOUT_COMPLETE", { payoutAmount: 50 }),
    /payout amount mismatch: cumulative payout 110 \(PARTIAL_PAYOUT 60 \+ PAYOUT_COMPLETE 50\) does not match quotedAmount 100 from the last ACCEPT entry when requireExactPayout is enabled/,
  );
  assert.equal(under.state, "PAYOUT_PENDING");
  assert.equal(under.history.length, 8);
});

test("requireExactPayout refuses an installment that overshoots the quote", () => {
  const task = toPayoutPending("partial-exact-overshoot", 100, {
    requireExactPayout: true,
  });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 60 });
  assert.throws(
    () => task.dispatch("PARTIAL_PAYOUT", { payoutAmount: 50 }),
    /payout amount mismatch: PARTIAL_PAYOUT payoutAmount 50 would take the cumulative payout to 110, exceeding quotedAmount 100 from the last ACCEPT entry when requireExactPayout is enabled/,
  );
  assert.equal(task.history.length, 8);
  // The exact settlement stays reachable: a 40 installment still lands.
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 40 });
  assert.deepEqual(remainingOwed(task), {
    quoted: 10000,
    paid: 10000,
    remaining: 0,
  });
});

test("maxPayoutAmount caps the cumulative payout, not each installment", () => {
  const task = toPayoutPending("partial-cap", 200, { maxPayoutAmount: 100 });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 60 });
  // 60 + 50 = 110 clears the cap even though each leg is under it.
  assert.throws(
    () => task.dispatch("PARTIAL_PAYOUT", { payoutAmount: 50 }),
    /payout amount exceeds maxPayoutAmount: cumulative payout 110 \(PARTIAL_PAYOUT 50 on top of 60 already paid in PARTIAL_PAYOUT installments\) exceeds maxPayoutAmount 100/,
  );
  assert.equal(task.history.length, 8);
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 40 });
  // The closing payment is capped cumulatively too: 100 + 1 > 100.
  assert.throws(
    () => task.dispatch("PAYOUT_COMPLETE", { payoutAmount: 1 }),
    /payout amount exceeds maxPayoutAmount: cumulative payout 101 \(PAYOUT_COMPLETE 1 on top of 100 already paid in PARTIAL_PAYOUT installments\) exceeds maxPayoutAmount 100/,
  );
  task.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutAmount: 0 });
  assert.equal(task.state, "PAID");
});

test("maxPayoutAmount without installments keeps its exact legacy error", () => {
  const task = toPayoutPending("partial-cap-legacy", 200, {
    maxPayoutAmount: 100,
  });
  assert.throws(
    () => task.dispatch("PAYOUT_COMPLETE", { payoutAmount: 150 }),
    /payout amount exceeds maxPayoutAmount: PAYOUT_COMPLETE payoutAmount 150 exceeds maxPayoutAmount 100/,
  );
  assert.equal(task.history.length, 7);
});

test("requireExactPayout without installments keeps its exact legacy error", () => {
  const task = toPayoutPending("partial-exact-legacy", 100, {
    requireExactPayout: true,
  });
  assert.throws(
    () => task.dispatch("PAYOUT_COMPLETE", { payoutAmount: 90 }),
    /payout amount mismatch: PAYOUT_COMPLETE payoutAmount 90 does not match quotedAmount 100 from the last ACCEPT entry when requireExactPayout is enabled/,
  );
  assert.equal(task.history.length, 7);
});

test("installments survive snapshot and history round-trips", () => {
  const task = toPayoutPending("partial-roundtrip", 100);
  task.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    payoutAmount: 30,
    payoutRef: "xfer-part-1",
  });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  const restored = TaskLifecycle.fromJSON(task.toJSON());
  assert.deepEqual([...restored.history], [...task.history]);
  assert.deepEqual(remainingOwed(restored), {
    quoted: 10000,
    paid: 6000,
    remaining: 4000,
  });
  restored.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutAmount: 40 });
  assert.equal(restored.state, "PAID");
  assert.equal(totalPaidOut([restored]), 100);

  const rebuilt = TaskLifecycle.fromHistory("partial-roundtrip", task.history);
  assert.equal(rebuilt.state, "PAYOUT_PENDING");
  assert.deepEqual(remainingOwed(rebuilt), {
    quoted: 10000,
    paid: 6000,
    remaining: 4000,
  });
});

test("single-task report with installments only (no quote) still shows paid", () => {
  const task = new TaskLifecycle("partial-no-quote");
  task.dispatch("PUBLISH", { actor: "researcher" });
  task.dispatch("ACCEPT", { actor: "worker" });
  task.dispatch("START_CAPTURE", { actor: "worker" });
  task.dispatch("SUBMIT", { actor: "worker" });
  task.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  task.dispatch("APPROVE", { actor: "reviewer" });
  task.dispatch("REQUEST_PAYOUT", { actor: "worker" });
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 25 });
  const report = buildTaskSettlementReport(task);
  assert.equal(report.paid, 2500);
  assert.equal(report.quoted, undefined);
  assert.equal(report.remaining, undefined);
  assert.equal(report.complete, false);
});

test("a task can still EXPIRE from PAYOUT_PENDING after installments", () => {
  const task = toPayoutPending("partial-expire", 100);
  task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  task.dispatch("EXPIRE", { actor: "system" });
  assert.equal(task.state, "EXPIRED");
  // The installments stay in the audit trail; the balance is still
  // readable from the history even though the task never settled.
  assert.deepEqual(remainingOwed(task), {
    quoted: 10000,
    paid: 3000,
    remaining: 7000,
  });
});

test("summarizeTaskSettlements counts cumulative paid across a batch", () => {
  const a = toPayoutPending("partial-batch-a", 100);
  a.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
  a.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutAmount: 70 });
  const b = toPayoutPending("partial-batch-b", 50);
  b.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutAmount: 50 });
  const c = toPayoutPending("partial-batch-c", 80);
  c.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 10 });
  // c is still pending: only PAID tasks enter the summary.
  const summary = summarizeTaskSettlements([a, b, c]);
  assert.equal(summary.tasks, 3);
  assert.equal(summary.paid, 2);
  assert.equal(summary.quotedTotal, 15000);
  assert.equal(summary.paidTotal, 15000);
  assert.equal(summary.gap, 0);
  assert.equal(summary.mismatched, 0);
  assert.equal(totalPaidOut([a, b, c]), 150);
});
