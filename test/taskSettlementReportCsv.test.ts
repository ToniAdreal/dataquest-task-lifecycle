/**
 * `renderTaskSettlementReportCsv` / `parseTaskSettlementReportCsv` —
 * single-report CSV export / import (backlog #1660), the
 * bookkeeping-hop sibling of the single-report JSON
 * (`renderTaskSettlementReportJson`, backlog #1649) and the
 * single-report mirror of the summary CSV
 * (`renderTaskSettlementsCsv`).
 *
 * Rules under test:
 *  - every report shape built by `buildTaskSettlementReport`
 *    (exact / underpaid / overpaid / quoteless / unsettled /
 *    installment) round-trips deep-equal and re-renders
 *    byte-identically; absent optionals are empty cells, the
 *    mismatch flattens into three columns
 *  - a legacy sub-cent mismatch keeps its major-unit figures
 *    verbatim (`100.005` / `100.004`)
 *  - commas, quotes, and line breaks in `taskId` / `payoutRef`
 *    survive via RFC 4180 quoting
 *  - strict import: wrong header, extra row, non-canonical
 *    integer / decimal spellings, a partial mismatch trio, a
 *    non-boolean `complete`, tampered arithmetic, a dropped or
 *    spurious mismatch, and malformed quoting all throw
 *    `cannot parse task settlement report CSV: …`
 *  - BOM, CRLF, and trailing blank lines are transport noise
 *  - render rejects a tampered report before producing text;
 *    two parses yield independent copies
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  buildTaskSettlementReport,
  parseTaskSettlementReportCsv,
  renderTaskSettlementReportCsv,
} from "../src/index.js";
import type { TaskSettlementReport } from "../src/index.js";

const HEADER =
  "taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted,mismatchPaid,mismatchDelta,complete";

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

function roundTrip(report: TaskSettlementReport): string {
  const text = renderTaskSettlementReportCsv(report);
  const parsed = parseTaskSettlementReportCsv(text);
  assert.deepEqual(parsed, report);
  assert.equal(renderTaskSettlementReportCsv(parsed), text);
  return text;
}

test("underpaid report renders the documented row and round-trips", () => {
  const report = buildTaskSettlementReport(toPaid("DEMO-001", 100, 90, "xfer-88f2"));
  assert.equal(
    roundTrip(report),
    `${HEADER}\nDEMO-001,PAID,10000,9000,1000,xfer-88f2,100,90,-10,true`,
  );
});

test("exactly-settled report has empty mismatch cells", () => {
  const report = buildTaskSettlementReport(toPaid("exact", 50, 50, "xfer-1"));
  assert.equal(
    roundTrip(report),
    `${HEADER}\nexact,PAID,5000,5000,0,xfer-1,,,,true`,
  );
});

test("overpaid report carries a negative remaining and positive delta", () => {
  const report = buildTaskSettlementReport(toPaid("over", 50, 55.5, "xfer-2"));
  assert.equal(
    roundTrip(report),
    `${HEADER}\nover,PAID,5000,5550,-550,xfer-2,50,55.5,5.5,true`,
  );
});

test("quoteless paid report leaves quoted/remaining/mismatch empty", () => {
  const report = buildTaskSettlementReport(toPaid("quoteless", undefined, 25, "xfer-3"));
  assert.equal(
    roundTrip(report),
    `${HEADER}\nquoteless,PAID,,2500,,xfer-3,,,,true`,
  );
});

test("unsettled quoted report leaves paid-side cells empty, complete false", () => {
  const report = buildTaskSettlementReport(toApproved("pending", 75));
  assert.equal(
    roundTrip(report),
    `${HEADER}\npending,APPROVED,7500,,,,,,,false`,
  );
});

test("installment settlement round-trips through the cumulative paid", () => {
  const t = toApproved("inst", 100);
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    payoutAmount: 40,
    payoutRef: "xfer-part",
  });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutAmount: 60,
    payoutRef: "xfer-final",
  });
  const report = buildTaskSettlementReport(t);
  assert.equal(
    roundTrip(report),
    `${HEADER}\ninst,PAID,10000,10000,0,xfer-final,,,,true`,
  );
});

test("legacy sub-cent mismatch figures stay verbatim", () => {
  const report: TaskSettlementReport = {
    taskId: "legacy",
    state: "PAID",
    quoted: 10001,
    paid: 10000,
    remaining: 1,
    payoutRef: "xfer-legacy",
    mismatch: { quoted: 100.005, paid: 100.004, delta: -0.01 },
    complete: true,
  };
  assert.equal(
    roundTrip(report),
    `${HEADER}\nlegacy,PAID,10001,10000,1,xfer-legacy,100.005,100.004,-0.01,true`,
  );
});

test("commas, quotes, and line breaks in ids and refs survive quoting", () => {
  const report: TaskSettlementReport = {
    taskId: 'task,"A"\nline2',
    state: "PAID",
    quoted: 1000,
    paid: 1000,
    remaining: 0,
    payoutRef: 'xfer,"88"',
    complete: true,
  };
  const text = roundTrip(report);
  assert.ok(text.includes('"task,""A""\nline2"'));
  assert.ok(text.includes('"xfer,""88"""'));
});

test("BOM, CRLF, and trailing blank lines are transport noise", () => {
  const report = buildTaskSettlementReport(toPaid("noise", 10, 10, "xfer-4"));
  const text = renderTaskSettlementReportCsv(report);
  const noisy = `\uFEFF${text.replace("\n", "\r\n")}\r\n\r\n`;
  assert.deepEqual(parseTaskSettlementReportCsv(noisy), report);
});

test("two parses of the same text yield independent copies", () => {
  const text = renderTaskSettlementReportCsv(
    buildTaskSettlementReport(toPaid("fresh", 100, 90, "xfer-5")),
  );
  const a = parseTaskSettlementReportCsv(text);
  const b = parseTaskSettlementReportCsv(text);
  assert.notEqual(a, b);
  assert.notEqual(a.mismatch, b.mismatch);
  a.mismatch!.delta = 999;
  assert.equal(b.mismatch!.delta, -10);
});

test("wrong header and extra rows are rejected", () => {
  const row = "t,PAID,10000,9000,1000,xfer,100,90,-10,true";
  assert.throws(
    () => parseTaskSettlementReportCsv(`task,state\n${row}`),
    /cannot parse task settlement report CSV: header must be exactly/,
  );
  assert.throws(
    () => parseTaskSettlementReportCsv(`${HEADER}\n${row}\n${row}`),
    /cannot parse task settlement report CSV: expected 2 records/,
  );
  assert.throws(
    () => parseTaskSettlementReportCsv(""),
    /cannot parse task settlement report CSV: expected 2 records/,
  );
});

test("non-canonical integer and decimal spellings are rejected", () => {
  for (const bad of ["007", "5.0", "1e4", "+10000", " 10000", "-0"]) {
    assert.throws(
      () =>
        parseTaskSettlementReportCsv(
          `${HEADER}\nt,PAID,${bad},9000,1000,xfer,100,90,-10,true`,
        ),
      /quoted must be a canonical integer/,
      bad,
    );
  }
  for (const bad of ["1e2", "100.0", "+100", "NaN", "Infinity"]) {
    assert.throws(
      () =>
        parseTaskSettlementReportCsv(
          `${HEADER}\nt,PAID,10000,9000,1000,xfer,${bad},90,-10,true`,
        ),
      /mismatchQuoted must be a canonical decimal/,
      bad,
    );
  }
});

test("a partial mismatch trio is rejected", () => {
  assert.throws(
    () =>
      parseTaskSettlementReportCsv(
        `${HEADER}\nt,PAID,10000,9000,1000,xfer,100,,-10,true`,
      ),
    /must be all empty or all present/,
  );
});

test("complete must be true or false, state must be a TaskState", () => {
  assert.throws(
    () =>
      parseTaskSettlementReportCsv(
        `${HEADER}\nt,PAID,10000,10000,0,xfer,,,,yes`,
      ),
    /complete must be "true" or "false"/,
  );
  assert.throws(
    () =>
      parseTaskSettlementReportCsv(
        `${HEADER}\nt,SETTLED,10000,10000,0,xfer,,,,true`,
      ),
    /state must be a TaskState/,
  );
});

test("tampered arithmetic is rejected on import", () => {
  // remaining does not equal quoted - paid
  assert.throws(
    () =>
      parseTaskSettlementReportCsv(
        `${HEADER}\nt,PAID,10000,9000,999,xfer,100,90,-10,true`,
      ),
    /remaining 999 does not match/,
  );
  // underpaid PAID with the mismatch dropped
  assert.throws(
    () =>
      parseTaskSettlementReportCsv(
        `${HEADER}\nt,PAID,10000,9000,1000,xfer,,,,true`,
      ),
    /mismatch is missing/,
  );
  // exactly-settled with a spurious mismatch
  assert.throws(
    () =>
      parseTaskSettlementReportCsv(
        `${HEADER}\nt,PAID,10000,10000,0,xfer,100,100,0,true`,
      ),
    /exactly-settled task carries no mismatch/,
  );
  // mismatch delta tampered
  assert.throws(
    () =>
      parseTaskSettlementReportCsv(
        `${HEADER}\nt,PAID,10000,9000,1000,xfer,100,90,-9,true`,
      ),
    /mismatch\.delta -9 does not match/,
  );
});

test("malformed quoting and non-string input are rejected with the report prefix", () => {
  assert.throws(
    () => parseTaskSettlementReportCsv(`${HEADER}\n"t,PAID`),
    /cannot parse task settlement report CSV: unterminated quoted field/,
  );
  assert.throws(
    () => parseTaskSettlementReportCsv(42 as never),
    /cannot parse task settlement report CSV: input must be a CSV string/,
  );
});

test("render rejects a tampered or malformed report before producing text", () => {
  const report = buildTaskSettlementReport(toPaid("tamper", 100, 90, "xfer-6"));
  assert.throws(
    () => renderTaskSettlementReportCsv({ ...report, remaining: 0 }),
    /cannot render task settlement report as CSV: remaining 0 does not match/,
  );
  assert.throws(
    () =>
      renderTaskSettlementReportCsv({
        ...report,
        quoted: Number.NaN,
      } as TaskSettlementReport),
    /cannot render task settlement report as CSV: quoted must be a safe integer/,
  );
});
