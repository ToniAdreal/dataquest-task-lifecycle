/**
 * `buildTaskSettlementReport(task)` — single-task settlement report
 * (backlog #1629).
 *
 * The one-call form of the three settlement readers: `remainingOwed`
 * (the quoted / paid / remaining triple), `payoutMismatch` (the
 * discrepancy), and `isSettlementComplete` (the presence-only
 * completeness verdict), plus the payout reference the completion
 * entry carries. A finance caller gets the whole position of one task
 * without hand-scanning the audit history.
 *
 * Rules under test:
 *  - a PAID task settled exactly as quoted reports all eight fields,
 *    and the triple / mismatch / complete agree with the three
 *    helpers field for field
 *  - an under- or overpayment reports a negative / positive
 *    `remaining` and carries the `mismatch` object verbatim, while
 *    `complete` stays true: the report uses the default
 *    presence-only reading, the `{ exact: true }` variant is NOT
 *    folded in
 *  - a quoteless PAID task reports `paid` and `payoutRef` but no
 *    `quoted`, no `remaining`, and no `mismatch`
 *  - an unsettled quoted task reports `quoted` but no `paid`, no
 *    `remaining`, no `payoutRef`, and no `mismatch`, and is not
 *    complete
 *  - a non-PAID task is never complete, even mid payout flight
 *  - a payoutRef on REQUEST_PAYOUT alone never appears in the
 *    report: only the PAYOUT_COMPLETE entry evidences the settlement
 *  - a PAYOUT_COMPLETE entry without a payoutRef leaves `payoutRef`
 *    out and the task incomplete; without a payoutAmount it leaves
 *    `paid` out and the task incomplete
 *  - an amount of 0 still counts as recorded (a zero-value settlement
 *    is still a settlement); only `undefined` is missing
 *  - a legacy sub-cent pair compares in integer minor units, exactly
 *    as `payoutMismatch` does
 *  - a defensive stand-in — a PAID task-shaped object with no
 *    PAYOUT_COMPLETE entry at all — reports incomplete with no
 *    optional fields, the same shape-guard family behavior the three
 *    helpers have
 *  - pure: calling the report changes neither the task's state nor
 *    its history, and mutating the returned report (including its
 *    `mismatch`) cannot touch the task or a later call
 *  - a non-task input throws
 *    `invalid buildTaskSettlementReport: task must be a TaskLifecycle`
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  buildTaskSettlementReport,
  isSettlementComplete,
  payoutMismatch,
  remainingOwed,
} from "../src/index.js";
import type {
  TaskEvent,
  TaskHistoryEntry,
  TaskState,
} from "../src/index.js";

/** Drive a task from DRAFT to APPROVED, with an optional ACCEPT quote. */
function toApproved(id: string, quoted?: number): TaskLifecycle {
  const t = new TaskLifecycle(id);
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch("ACCEPT", {
    actor: "contributor",
    ...(quoted !== undefined ? { quotedAmount: quoted } : {}),
  });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  return t;
}

/** DRAFT → … → PAID, with an optional quote, settled amount, and ref. */
function toPaid(
  id: string,
  quoted?: number,
  paid?: number,
  ref?: string,
): TaskLifecycle {
  const t = toApproved(id, quoted);
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    ...(ref !== undefined ? { payoutRef: ref } : {}),
    ...(paid !== undefined ? { payoutAmount: paid } : {}),
  });
  assert.equal(t.state, "PAID");
  return t;
}

test("PAID exact settlement: all eight fields, agreeing with the three helpers", () => {
  const task = toPaid("exact", 100, 100, "xfer-1");
  const report = buildTaskSettlementReport(task);
  assert.deepEqual(report, {
    taskId: "exact",
    state: "PAID",
    quoted: 10000,
    paid: 10000,
    remaining: 0,
    payoutRef: "xfer-1",
    complete: true,
  });
  // Field for field: the triple is remainingOwed's, the mismatch is
  // payoutMismatch's (none here), the verdict is isSettlementComplete's.
  assert.deepEqual(
    { quoted: report.quoted, paid: report.paid, remaining: report.remaining },
    remainingOwed(task),
  );
  assert.equal(report.mismatch, undefined);
  assert.equal(report.mismatch, payoutMismatch(task));
  assert.equal(report.complete, isSettlementComplete(task));
});

test("PAID underpayment: negative remaining, mismatch carried, still complete", () => {
  const task = toPaid("under", 100, 90, "xfer-2");
  const report = buildTaskSettlementReport(task);
  assert.equal(report.quoted, 10000);
  assert.equal(report.paid, 9000);
  assert.equal(report.remaining, 1000);
  assert.deepEqual(report.mismatch, { quoted: 100, paid: 90, delta: -10 });
  assert.deepEqual(report.mismatch, payoutMismatch(task));
  assert.equal(report.complete, true);
});

test("PAID overpayment: negative remaining, positive mismatch delta", () => {
  const task = toPaid("over", 100, 110, "xfer-3");
  const report = buildTaskSettlementReport(task);
  assert.equal(report.remaining, -1000);
  assert.deepEqual(report.mismatch, { quoted: 100, paid: 110, delta: 10 });
  assert.equal(report.complete, true);
});

test("exact口径 is NOT folded in: a mismatched task still reports complete", () => {
  const task = toPaid("mismatched", 100, 90, "xfer-4");
  assert.equal(isSettlementComplete(task, { exact: true }), false);
  assert.equal(buildTaskSettlementReport(task).complete, true);
});

test("quoteless PAID task: paid and payoutRef present, quoted/remaining/mismatch absent", () => {
  const task = toPaid("quoteless", undefined, 10098.5, "xfer-5");
  const report = buildTaskSettlementReport(task);
  assert.equal("quoted" in report, false);
  assert.equal(report.paid, 1009850);
  assert.equal("remaining" in report, false);
  assert.equal(report.payoutRef, "xfer-5");
  assert.equal("mismatch" in report, false);
  assert.equal(report.complete, true);
  assert.equal(remainingOwed(task), undefined);
  assert.equal(payoutMismatch(task), undefined);
});

test("unsettled quoted task: quoted present, everything else absent", () => {
  const task = toApproved("unpaid", 100);
  const report = buildTaskSettlementReport(task);
  assert.equal(report.taskId, "unpaid");
  assert.equal(report.state, "APPROVED");
  assert.equal(report.quoted, 10000);
  assert.equal("paid" in report, false);
  assert.equal("remaining" in report, false);
  assert.equal("payoutRef" in report, false);
  assert.equal("mismatch" in report, false);
  assert.equal(report.complete, false);
});

test("non-PAID mid-flight task is never complete", () => {
  const task = new TaskLifecycle("capturing");
  task.dispatch("PUBLISH", { actor: "researcher" });
  task.dispatch("ACCEPT", { actor: "contributor", quotedAmount: 50 });
  task.dispatch("START_CAPTURE", { actor: "contributor" });
  const report = buildTaskSettlementReport(task);
  assert.equal(report.state, "CAPTURING");
  assert.equal(report.quoted, 5000);
  assert.equal(report.complete, false);
});

test("payoutRef on REQUEST_PAYOUT alone never appears in the report", () => {
  const task = toApproved("pending-ref", 100);
  task.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    payoutRef: "xfer-request-only",
  });
  const report = buildTaskSettlementReport(task);
  assert.equal(report.state, "PAYOUT_PENDING");
  assert.equal("payoutRef" in report, false);
  assert.equal("paid" in report, false);
  assert.equal(report.complete, false);
});

test("PAYOUT_COMPLETE without a payoutRef: paid present, ref absent, incomplete", () => {
  const task = toPaid("no-ref", 100, 100, undefined);
  const report = buildTaskSettlementReport(task);
  assert.equal(report.paid, 10000);
  assert.equal("payoutRef" in report, false);
  assert.equal(report.complete, false);
});

test("PAYOUT_COMPLETE without a payoutAmount: quoted and ref present, paid absent, incomplete", () => {
  const task = toPaid("no-amount", 100, undefined, "xfer-6");
  const report = buildTaskSettlementReport(task);
  assert.equal(report.quoted, 10000);
  assert.equal("paid" in report, false);
  assert.equal(report.payoutRef, "xfer-6");
  assert.equal(report.complete, false);
});

test("zero-value settlement counts as recorded", () => {
  const task = toPaid("zero", 0, 0, "xfer-0");
  const report = buildTaskSettlementReport(task);
  assert.equal(report.quoted, 0);
  assert.equal(report.paid, 0);
  assert.equal(report.remaining, 0);
  assert.equal(report.payoutRef, "xfer-0");
  assert.equal(report.mismatch, undefined);
  assert.equal(report.complete, true);
});

test("legacy sub-cent pair compares in integer minor units", () => {
  const steps: Array<[TaskEvent, TaskState, TaskState, string]> = [
    ["PUBLISH", "DRAFT", "OPEN", "2026-03-01T00:00:00.000Z"],
    ["ACCEPT", "OPEN", "ACCEPTED", "2026-03-01T00:01:00.000Z"],
    ["START_CAPTURE", "ACCEPTED", "CAPTURING", "2026-03-01T00:02:00.000Z"],
    ["SUBMIT", "CAPTURING", "SUBMITTED", "2026-03-01T00:03:00.000Z"],
    ["BEGIN_REVIEW", "SUBMITTED", "IN_REVIEW", "2026-03-01T00:04:00.000Z"],
    ["APPROVE", "IN_REVIEW", "APPROVED", "2026-03-01T00:05:00.000Z"],
    ["REQUEST_PAYOUT", "APPROVED", "PAYOUT_PENDING", "2026-03-01T00:06:00.000Z"],
    ["PAYOUT_COMPLETE", "PAYOUT_PENDING", "PAID", "2026-03-01T00:07:00.000Z"],
  ];
  const history: TaskHistoryEntry[] = steps.map(
    ([event, from, to, at], i) => ({
      seq: i + 1,
      event,
      from,
      to,
      at,
      actor: "system",
      ...(event === "ACCEPT" ? { quotedAmount: 100.005 } : {}),
      ...(event === "PAYOUT_COMPLETE"
        ? { payoutAmount: 100.004, payoutRef: "xfer-legacy" }
        : {}),
    }),
  );
  const task = TaskLifecycle.fromHistory("legacy", history);
  const report = buildTaskSettlementReport(task);
  // Quoted 100.005 -> 10001 minor units, paid 100.004 -> 10000: the
  // report's remaining and mismatch are the helpers' own figures.
  assert.equal(report.remaining, 1);
  assert.deepEqual(report.mismatch, {
    quoted: 100.005,
    paid: 100.004,
    delta: -0.01,
  });
  assert.deepEqual(report.mismatch, payoutMismatch(task));
  assert.equal(report.complete, true);
});

test("defensive stand-in: PAID with no PAYOUT_COMPLETE entry is incomplete with no optional fields", () => {
  const standIn = { id: "stand-in", state: "PAID", history: [] };
  const report = buildTaskSettlementReport(
    standIn as unknown as TaskLifecycle,
  );
  assert.deepEqual(report, {
    taskId: "stand-in",
    state: "PAID",
    complete: false,
  });
});

test("pure and detached: the report cannot touch the task or a later call", () => {
  const task = toPaid("detached", 100, 90, "xfer-7");
  const beforeState = task.state;
  const beforeHistory = task.history;
  const first = buildTaskSettlementReport(task);
  const second = buildTaskSettlementReport(task);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.notEqual(first.mismatch, second.mismatch);
  first.quoted = -1;
  first.paid = -1;
  first.remaining = -1;
  first.payoutRef = "tampered";
  first.mismatch!.delta = 999;
  first.complete = false;
  assert.equal(task.state, beforeState);
  assert.deepEqual(task.history, beforeHistory);
  assert.deepEqual(buildTaskSettlementReport(task), second);
});

test("non-task input throws a named error", () => {
  for (const bad of [null, undefined, {}, [], "x", 42, true]) {
    assert.throws(
      () => buildTaskSettlementReport(bad as unknown as TaskLifecycle),
      /invalid buildTaskSettlementReport: task must be a TaskLifecycle/,
    );
  }
});
