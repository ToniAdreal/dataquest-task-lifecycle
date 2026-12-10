/**
 * `taskSettlementReportsFromNdjson` — envelope `taskId` / report
 * `taskId` cross-check (backlog #1651).
 *
 * The import used to validate each side on its own: a line whose
 * envelope said task-A and whose report said task-B imported
 * without complaint, and a caller filing by the envelope `taskId`
 * would silently attribute task-B's figures to task-A. The import
 * now rejects such a line at the boundary.
 *
 * Rules under test:
 *  - a mismatched line throws naming its 1-based physical line
 *    number and both ids (`envelope taskId "A" does not match
 *    report taskId "B"`)
 *  - the mismatch is caught even when the report's figures are
 *    otherwise consistent — the arithmetic recomputation alone
 *    would have passed it
 *  - a matching envelope/report pair imports, and a library-built
 *    batch (envelope and report ids equal by construction) still
 *    round-trips byte-identically
 *  - a failure entry (`{ taskId, error }`, no report) is
 *    unaffected — there is nothing to cross-check
 *  - blank lines and CRLF keep the physical line number in the
 *    rejection
 *  - the envelope check still runs first: a non-string or empty
 *    envelope `taskId` reports the envelope error, not the
 *    cross-check; a shape-invalid report reports the shape error
 *    before the cross-check is reached
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  buildTaskSettlementReport,
  taskSettlementReportsFromNdjson,
  taskSettlementReportsToNdjson,
} from "../src/index.js";
import type { TaskSettlementReportResult } from "../src/index.js";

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

/** One NDJSON line whose envelope names `envelopeId` and whose report is the exact-settlement report of `reportId`. */
function mismatchedLine(envelopeId: string, reportId: string): string {
  return JSON.stringify({
    taskId: envelopeId,
    report: buildTaskSettlementReport(toPaid(reportId, 100, 100, "xfer-1")),
  });
}

/** One NDJSON line whose envelope and report agree on `id`. */
function matchedLine(id: string): string {
  return JSON.stringify({
    taskId: id,
    report: buildTaskSettlementReport(toPaid(id, 100, 100, "xfer-1")),
  });
}

test("mismatch rejected: line number and both ids named", () => {
  const text = [matchedLine("exact"), mismatchedLine("other", "exact")].join(
    "\n",
  );
  assert.throws(
    () => taskSettlementReportsFromNdjson(text + "\n"),
    /invalid ndjson: line 2: envelope taskId "other" does not match report taskId "exact"/,
  );
});

test("mismatch on the first line reports line 1", () => {
  assert.throws(
    () => taskSettlementReportsFromNdjson(mismatchedLine("A", "B") + "\n"),
    /invalid ndjson: line 1: envelope taskId "A" does not match report taskId "B"/,
  );
});

test("mismatch caught even when the figures add up", () => {
  // The report is an exact settlement (quoted 10000, paid 10000,
  // remaining 0): shape and arithmetic both pass, so only the
  // cross-check can reject this line.
  const report = buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1"));
  assert.equal(report.remaining, 0);
  assert.equal(report.complete, true);
  assert.throws(
    () =>
      taskSettlementReportsFromNdjson(
        JSON.stringify({ taskId: "renamed", report }) + "\n",
      ),
    /envelope taskId "renamed" does not match report taskId "exact"/,
  );
});

test("matching envelope and report import", () => {
  const parsed = taskSettlementReportsFromNdjson(matchedLine("exact") + "\n");
  assert.deepEqual(parsed, [
    {
      taskId: "exact",
      report: buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1")),
    },
  ]);
});

test("failure entries are unaffected: no report, nothing to cross-check", () => {
  const batch: TaskSettlementReportResult[] = [
    {
      taskId: "exact",
      report: buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1")),
    },
    {
      taskId: "failed",
      error:
        "cannot build settlement report for failed: task is in DRAFT, no settlement has happened yet",
    },
  ];
  const text = taskSettlementReportsToNdjson(batch);
  assert.deepEqual(taskSettlementReportsFromNdjson(text), batch);
});

test("export round-trip unaffected: library-built batch stays byte-identical", () => {
  const batch: TaskSettlementReportResult[] = [
    {
      taskId: "exact",
      report: buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1")),
    },
    {
      taskId: "under",
      report: buildTaskSettlementReport(toPaid("under", 100, 90, "xfer-2")),
    },
    {
      taskId: "unsettled",
      report: buildTaskSettlementReport(toApproved("unsettled", 100)),
    },
  ];
  const text = taskSettlementReportsToNdjson(batch);
  const reparsed = taskSettlementReportsFromNdjson(text);
  assert.deepEqual(reparsed, batch);
  assert.equal(taskSettlementReportsToNdjson(reparsed), text);
});

test("blank lines: mismatch after two leading blanks reports line 4", () => {
  const lines = ["", "", matchedLine("exact"), mismatchedLine("other", "exact")];
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n") + "\n"),
    /invalid ndjson: line 4: envelope taskId "other" does not match report taskId "exact"/,
  );
});

test("CRLF input: mismatch reports the physical line", () => {
  const text = [matchedLine("exact"), mismatchedLine("other", "exact")].join(
    "\r\n",
  );
  assert.throws(
    () => taskSettlementReportsFromNdjson(text + "\r\n"),
    /invalid ndjson: line 2: envelope taskId "other" does not match report taskId "exact"/,
  );
});

test("envelope check still runs first: non-string envelope taskId", () => {
  const line = JSON.stringify({
    taskId: 42,
    report: buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1")),
  });
  assert.throws(
    () => taskSettlementReportsFromNdjson(line + "\n"),
    /invalid ndjson: line 1: taskId must be a non-empty string/,
  );
});

test("shape error wins over the cross-check", () => {
  const report = buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1"));
  const tampered = { ...report, paid: "10000" };
  const line = JSON.stringify({ taskId: "other", report: tampered });
  assert.throws(
    () => taskSettlementReportsFromNdjson(line + "\n"),
    /invalid ndjson: line 1: .*paid must be a safe integer/,
  );
  assert.doesNotMatch(
    (() => {
      try {
        taskSettlementReportsFromNdjson(line + "\n");
        return "";
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    })(),
    /does not match report taskId/,
  );
});
