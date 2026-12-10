/**
 * `diffTaskSettlementReport(a, b)` — single-task settlement report
 * diff (backlog #1650).
 *
 * The single-task mirror of escrow's `diffSettlementReports`
 * (backlog #1292): compare two reports of the same task and report
 * only what moved, as `{ <field>Changed: { from, to } }` per moved
 * field, `{}` when nothing moved.
 *
 * Rules under test:
 *  - two identical reports diff to `{}` — no phantom moves
 *  - every field moves on its own: `state`, `quoted`, `paid`,
 *    `remaining`, `payoutRef`, `mismatch`, `complete`
 *  - a field present on one side only is a move (a quote that
 *    appeared, a payout reference that arrived, a `mismatch` that
 *    appeared or vanished) — presence itself is a change
 *  - `mismatch` compares by its three carried figures: a delta that
 *    moved by a cent reports, a mismatch rebuilt with identical
 *    figures does not
 *  - the installment story end to end: two reports of one
 *    PAYOUT_PENDING task, before and after the second installment,
 *    diff to exactly the paid / remaining moves (the JSDoc example)
 *  - reports of different tasks throw, naming both ids — diffing
 *    across tasks can never report nonsense as one task's evolution
 *  - a non-report throws instead of diffing as "no change"
 *    (`undefined === undefined`) or as a phantom move: `{}`, a
 *    missing `complete`, an unknown field, a bad state, a string
 *    amount, a `NaN` mismatch figure all fail with the
 *    `invalid task settlement report diff` prefix
 *  - consistency is deliberately NOT checked (escrow #1292口径):
 *    a shape-valid report whose `remaining` disagrees with
 *    `quoted - paid` still diffs — the arithmetic stays the
 *    builders' / parsers' job
 *  - pure: the diff never mutates either report, and every object
 *    it carries is a detached copy — mutating a carried `mismatch`
 *    never touches the compared reports
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  buildTaskSettlementReport,
  diffTaskSettlementReport,
} from "../src/index.js";
import type { TaskSettlementReport } from "../src/index.js";

const PREFIX = "invalid task settlement report diff";

/** A shape-valid, arithmetically consistent exact-settlement report. */
function exactReport(): TaskSettlementReport {
  return {
    taskId: "diff-base",
    state: "PAID",
    quoted: 10000,
    paid: 10000,
    remaining: 0,
    payoutRef: "xfer-1",
    complete: true,
  };
}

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

/** DRAFT → … → PAYOUT_PENDING, with a quote and installments landed. */
function toPayoutPending(
  id: string,
  quoted: number,
  installments: number[],
): TaskLifecycle {
  const t = toApproved(id, quoted);
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  for (const amount of installments) {
    t.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: amount });
  }
  assert.equal(t.state, "PAYOUT_PENDING");
  return t;
}

test("identical reports diff to {}", () => {
  assert.deepEqual(
    diffTaskSettlementReport(exactReport(), exactReport()),
    {},
  );
});

test("state moves on its own", () => {
  const before = exactReport();
  const after: TaskSettlementReport = { ...before, state: "APPROVED" };
  assert.deepEqual(diffTaskSettlementReport(before, after), {
    stateChanged: { from: "PAID", to: "APPROVED" },
  });
});

test("quoted moves on its own", () => {
  const before = exactReport();
  const after: TaskSettlementReport = { ...before, quoted: 12000 };
  assert.deepEqual(diffTaskSettlementReport(before, after), {
    quotedChanged: { from: 10000, to: 12000 },
  });
});

test("paid moves on its own", () => {
  const before = exactReport();
  const after: TaskSettlementReport = { ...before, paid: 9000 };
  assert.deepEqual(diffTaskSettlementReport(before, after), {
    paidChanged: { from: 10000, to: 9000 },
  });
});

test("remaining moves on its own", () => {
  const before = exactReport();
  const after: TaskSettlementReport = { ...before, remaining: 1000 };
  assert.deepEqual(diffTaskSettlementReport(before, after), {
    remainingChanged: { from: 0, to: 1000 },
  });
});

test("payoutRef changes, appears, and disappears", () => {
  const before = exactReport();
  assert.deepEqual(
    diffTaskSettlementReport(before, { ...before, payoutRef: "xfer-2" }),
    { payoutRefChanged: { from: "xfer-1", to: "xfer-2" } },
  );
  const { payoutRef: _dropped, ...noRef } = before;
  void _dropped;
  assert.deepEqual(diffTaskSettlementReport(noRef, before), {
    payoutRefChanged: { from: undefined, to: "xfer-1" },
  });
  assert.deepEqual(diffTaskSettlementReport(before, noRef), {
    payoutRefChanged: { from: "xfer-1", to: undefined },
  });
});

test("mismatch appears and disappears", () => {
  // Real tasks, same id: exact settlement vs underpayment.
  const exact = buildTaskSettlementReport(toPaid("diff-mismatch", 100, 100, "xfer-1"));
  const under = buildTaskSettlementReport(toPaid("diff-mismatch", 100, 90, "xfer-1"));
  assert.deepEqual(diffTaskSettlementReport(exact, under), {
    paidChanged: { from: 10000, to: 9000 },
    remainingChanged: { from: 0, to: 1000 },
    mismatchChanged: {
      from: undefined,
      to: { quoted: 100, paid: 90, delta: -10 },
    },
  });
  assert.deepEqual(diffTaskSettlementReport(under, exact), {
    paidChanged: { from: 9000, to: 10000 },
    remainingChanged: { from: 1000, to: 0 },
    mismatchChanged: {
      from: { quoted: 100, paid: 90, delta: -10 },
      to: undefined,
    },
  });
});

test("mismatch moves when any one carried figure moves", () => {
  const withMismatch: TaskSettlementReport = {
    ...exactReport(),
    paid: 9000,
    remaining: 1000,
    mismatch: { quoted: 100, paid: 90, delta: -10 },
  };
  // Only the delta moves.
  assert.deepEqual(
    diffTaskSettlementReport(withMismatch, {
      ...withMismatch,
      mismatch: { quoted: 100, paid: 90, delta: -20 },
    }),
    {
      mismatchChanged: {
        from: { quoted: 100, paid: 90, delta: -10 },
        to: { quoted: 100, paid: 90, delta: -20 },
      },
    },
  );
  // Only the paid figure inside the mismatch moves.
  assert.deepEqual(
    diffTaskSettlementReport(withMismatch, {
      ...withMismatch,
      mismatch: { quoted: 100, paid: 95, delta: -5 },
    }),
    {
      mismatchChanged: {
        from: { quoted: 100, paid: 90, delta: -10 },
        to: { quoted: 100, paid: 95, delta: -5 },
      },
    },
  );
  // Rebuilt with identical figures: no move.
  assert.deepEqual(
    diffTaskSettlementReport(withMismatch, {
      ...withMismatch,
      mismatch: { quoted: 100, paid: 90, delta: -10 },
    }),
    {},
  );
});

test("complete flips on its own", () => {
  const before = exactReport();
  const after: TaskSettlementReport = { ...before, complete: false };
  assert.deepEqual(diffTaskSettlementReport(before, after), {
    completeChanged: { from: true, to: false },
  });
});

test("installment story: second installment moves only paid and remaining", () => {
  // The JSDoc example: one PARTIAL_PAYOUT of 70 has landed, a
  // second of 30 closes the quoted balance.
  const before = buildTaskSettlementReport(
    toPayoutPending("diff-installment", 100, [70]),
  );
  assert.deepEqual(before, {
    taskId: "diff-installment",
    state: "PAYOUT_PENDING",
    quoted: 10000,
    paid: 7000,
    remaining: 3000,
    complete: false,
  });
  const after = buildTaskSettlementReport(
    toPayoutPending("diff-installment", 100, [70, 30]),
  );
  assert.deepEqual(diffTaskSettlementReport(before, after), {
    paidChanged: { from: 7000, to: 10000 },
    remainingChanged: { from: 3000, to: 0 },
  });
});

test("quoted appearing moves quoted, remaining, and mismatch together", () => {
  // Real tasks, same id: quoteless settlement vs quoted underpayment.
  const quoteless = buildTaskSettlementReport(
    toPaid("diff-quoted", undefined, 100, "xfer-1"),
  );
  const quoted = buildTaskSettlementReport(
    toPaid("diff-quoted", 120, 100, "xfer-1"),
  );
  assert.deepEqual(diffTaskSettlementReport(quoteless, quoted), {
    quotedChanged: { from: undefined, to: 12000 },
    remainingChanged: { from: undefined, to: 2000 },
    mismatchChanged: {
      from: undefined,
      to: { quoted: 120, paid: 100, delta: -20 },
    },
  });
});

test("state, paid, ref, and complete move together across the lifecycle", () => {
  // Real tasks, same id: APPROVED (quoted, unsettled) vs PAID exact.
  const approved = buildTaskSettlementReport(toApproved("diff-life", 100));
  const paid = buildTaskSettlementReport(toPaid("diff-life", 100, 100, "xfer-1"));
  assert.deepEqual(diffTaskSettlementReport(approved, paid), {
    stateChanged: { from: "APPROVED", to: "PAID" },
    paidChanged: { from: undefined, to: 10000 },
    remainingChanged: { from: undefined, to: 0 },
    payoutRefChanged: { from: undefined, to: "xfer-1" },
    completeChanged: { from: false, to: true },
  });
});

test("reports of different tasks throw, naming both ids", () => {
  assert.throws(
    () =>
      diffTaskSettlementReport(exactReport(), {
        ...exactReport(),
        taskId: "diff-other",
      }),
    /task settlement report diff failed: cannot diff reports of different tasks \("diff-base" vs "diff-other"\)/,
  );
});

test("non-reports throw instead of diffing as 'no change'", () => {
  const good = exactReport();
  for (const bad of [
    null,
    "not-a-report",
    42,
    [],
    {},
  ] as unknown as TaskSettlementReport[]) {
    assert.throws(
      () => diffTaskSettlementReport(bad, good),
      new RegExp(`${PREFIX}: `),
    );
    assert.throws(
      () => diffTaskSettlementReport(good, bad),
      new RegExp(`${PREFIX}: `),
    );
  }
});

test("a missing or mistyped field throws, naming the fault", () => {
  const good = exactReport();
  const { complete: _dropped, ...missingComplete } = good;
  void _dropped;
  assert.throws(
    () =>
      diffTaskSettlementReport(
        missingComplete as unknown as TaskSettlementReport,
        good,
      ),
    new RegExp(`${PREFIX}: missing field "complete"`),
  );
  assert.throws(
    () =>
      diffTaskSettlementReport(good, {
        ...good,
        extra: 1,
      } as unknown as TaskSettlementReport),
    new RegExp(`${PREFIX}: unknown field "extra"`),
  );
  assert.throws(
    () =>
      diffTaskSettlementReport(good, {
        ...good,
        state: "NOT_A_STATE",
      } as unknown as TaskSettlementReport),
    new RegExp(`${PREFIX}: state must be a TaskState`),
  );
  assert.throws(
    () =>
      diffTaskSettlementReport(
        { ...good, quoted: "10000" } as unknown as TaskSettlementReport,
        good,
      ),
    new RegExp(`${PREFIX}: quoted must be a safe integer`),
  );
  assert.throws(
    () =>
      diffTaskSettlementReport(good, {
        ...good,
        mismatch: { quoted: 100, paid: 90, delta: Number.NaN },
      }),
    new RegExp(`${PREFIX}: mismatch\\.delta must be a finite number`),
  );
});

test("shape-valid but arithmetically inconsistent reports still diff", () => {
  // The #1292 contract: the diff is a comparison, not a validation.
  // A `remaining` that disagrees with `quoted - paid` reports its
  // own move; it is the builders' / parsers' job to reject it.
  const before = exactReport();
  const after: TaskSettlementReport = { ...before, remaining: 9999 };
  assert.deepEqual(diffTaskSettlementReport(before, after), {
    remainingChanged: { from: 0, to: 9999 },
  });
});

test("pure: inputs untouched and carried mismatch objects detached", () => {
  const a: TaskSettlementReport = {
    ...exactReport(),
    paid: 9000,
    remaining: 1000,
    mismatch: { quoted: 100, paid: 90, delta: -10 },
  };
  const b = exactReport();
  const aBefore = JSON.stringify(a);
  const bBefore = JSON.stringify(b);
  const diff = diffTaskSettlementReport(a, b);
  assert.deepEqual(diff, {
    paidChanged: { from: 9000, to: 10000 },
    remainingChanged: { from: 1000, to: 0 },
    mismatchChanged: {
      from: { quoted: 100, paid: 90, delta: -10 },
      to: undefined,
    },
  });
  // Mutating the carried mismatch must not touch the report.
  diff.mismatchChanged!.from!.quoted = 999;
  diff.mismatchChanged!.from!.delta = 999;
  assert.equal(JSON.stringify(a), aBefore);
  assert.equal(JSON.stringify(b), bBefore);
  // And a second diff over the same inputs is unaffected.
  assert.deepEqual(diffTaskSettlementReport(a, b), {
    paidChanged: { from: 9000, to: 10000 },
    remainingChanged: { from: 1000, to: 0 },
    mismatchChanged: {
      from: { quoted: 100, paid: 90, delta: -10 },
      to: undefined,
    },
  });
});
