/**
 * `renderTaskSettlementReportJson` / `parseTaskSettlementReportJson` —
 * single-report JSON export / import (backlog #1649), the
 * single-report mirror of the batch NDJSON
 * (`taskSettlementReportsToNdjson` /
 * `taskSettlementReportsFromNdjson`, backlog #1638) and of escrow's
 * `renderReportJson` / `parseSettlementReportJson`.
 *
 * Rules under test:
 *  - every report shape built by `buildTaskSettlementReport`
 *    (exact / underpaid / overpaid / quoteless / unsettled /
 *    installment / legacy sub-cent) round-trips deep-equal, and
 *    re-renders byte-identically
 *  - the rendered text is canonical JSON: keys sorted recursively,
 *    whatever order the caller's object carried, and a reordered
 *    input still parses and re-renders to the same bytes
 *  - a tampered `remaining` or `mismatch.delta`, a dropped
 *    `mismatch` on an underpaid PAID task, and a spurious
 *    `mismatch` on an exactly-settled task are all rejected on
 *    import — the arithmetic recomputation catches them
 *  - bad JSON, a non-object JSON value, empty input, and a
 *    non-string input are all rejected; an unknown field, a string
 *    amount, and a missing `complete` are rejected on import, and
 *    an unknown field / tampered report is rejected on render too,
 *    before any text is produced
 *  - two parses of the same text yield independent copies
 *  - an explicit `undefined` optional field renders identically to
 *    the builder's report
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  buildTaskSettlementReport,
  parseTaskSettlementReportJson,
  renderTaskSettlementReportJson,
} from "../src/index.js";
import type {
  TaskEvent,
  TaskHistoryEntry,
  TaskSettlementReport,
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

/** DRAFT → … → PAID via one PARTIAL_PAYOUT installment + closing payment. */
function toPaidWithInstallment(
  id: string,
  quoted: number,
  installment: number,
  closing: number,
  ref?: string,
): TaskLifecycle {
  const t = toApproved(id, quoted);
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    payoutAmount: installment,
    payoutRef: "xfer-part",
  });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    ...(ref !== undefined ? { payoutRef: ref } : {}),
    payoutAmount: closing,
  });
  assert.equal(t.state, "PAID");
  return t;
}

/** A legacy sub-cent pair, built from history: dispatch() cannot write it. */
function toLegacySubCent(): TaskLifecycle {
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
  return TaskLifecycle.fromHistory("legacy", history);
}

/** The underpaid report every tamper test starts from. */
function underpaidReport(): TaskSettlementReport {
  return buildTaskSettlementReport(toPaid("under", 100, 90, "xfer-2"));
}

test("underpaid report round-trips deep-equal, re-renders byte-identical", () => {
  const report = underpaidReport();
  const text = renderTaskSettlementReportJson(report);
  const parsed = parseTaskSettlementReportJson(text);
  assert.deepEqual(parsed, report);
  assert.equal(renderTaskSettlementReportJson(parsed), text);
});

test("exact-settled report renders in canonical key order", () => {
  const report = buildTaskSettlementReport(
    toPaid("exact", 100, 100, "xfer-1"),
  );
  assert.equal(
    renderTaskSettlementReportJson(report),
    '{"complete":true,"paid":10000,"payoutRef":"xfer-1","quoted":10000,"remaining":0,"state":"PAID","taskId":"exact"}',
  );
});

test("reordered input parses and re-renders to the canonical bytes", () => {
  const report = underpaidReport();
  const canonical = renderTaskSettlementReportJson(report);
  const reordered =
    '{"taskId":"under","state":"PAID","quoted":10000,"paid":9000,' +
    '"remaining":1000,"payoutRef":"xfer-2",' +
    '"mismatch":{"quoted":100,"paid":90,"delta":-10},"complete":true}';
  assert.notEqual(reordered, canonical);
  const parsed = parseTaskSettlementReportJson(reordered);
  assert.deepEqual(parsed, report);
  assert.equal(renderTaskSettlementReportJson(parsed), canonical);
});

test("overpaid report round-trips", () => {
  const report = buildTaskSettlementReport(toPaid("over", 100, 110, "xfer-4"));
  assert.equal(report.remaining, -1000);
  assert.deepEqual(report.mismatch, { quoted: 100, paid: 110, delta: 10 });
  const text = renderTaskSettlementReportJson(report);
  assert.deepEqual(parseTaskSettlementReportJson(text), report);
  assert.equal(
    text,
    '{"complete":true,"mismatch":{"delta":10,"paid":110,"quoted":100},"paid":11000,"payoutRef":"xfer-4","quoted":10000,"remaining":-1000,"state":"PAID","taskId":"over"}',
  );
});

test("quoteless PAID report round-trips (paid + payoutRef only)", () => {
  const report = buildTaskSettlementReport(
    toPaid("quoteless", undefined, 50, "xfer-3"),
  );
  assert.equal(report.quoted, undefined);
  assert.equal(report.remaining, undefined);
  assert.equal(report.mismatch, undefined);
  const text = renderTaskSettlementReportJson(report);
  assert.equal(
    text,
    '{"complete":true,"paid":5000,"payoutRef":"xfer-3","state":"PAID","taskId":"quoteless"}',
  );
  assert.deepEqual(parseTaskSettlementReportJson(text), report);
});

test("unsettled quoted report round-trips (quoted only)", () => {
  const report = buildTaskSettlementReport(toApproved("unsettled", 100));
  assert.equal(report.state, "APPROVED");
  assert.equal(report.complete, false);
  const text = renderTaskSettlementReportJson(report);
  assert.equal(
    text,
    '{"complete":false,"quoted":10000,"state":"APPROVED","taskId":"unsettled"}',
  );
  assert.deepEqual(parseTaskSettlementReportJson(text), report);
});

test("installment settlement round-trips", () => {
  const report = buildTaskSettlementReport(
    toPaidWithInstallment("instal", 100, 30, 70, "xfer-close"),
  );
  assert.equal(report.paid, 10000);
  assert.equal(report.remaining, 0);
  const text = renderTaskSettlementReportJson(report);
  assert.deepEqual(parseTaskSettlementReportJson(text), report);
  assert.equal(renderTaskSettlementReportJson(
    parseTaskSettlementReportJson(text),
  ), text);
});

test("legacy sub-cent pair round-trips", () => {
  const report = buildTaskSettlementReport(toLegacySubCent());
  assert.equal(report.mismatch?.paid, 100.004);
  const text = renderTaskSettlementReportJson(report);
  assert.deepEqual(parseTaskSettlementReportJson(text), report);
  assert.equal(renderTaskSettlementReportJson(
    parseTaskSettlementReportJson(text),
  ), text);
});

test("tampered remaining is rejected on import", () => {
  const tampered = { ...underpaidReport(), remaining: 999 };
  assert.throws(
    () => parseTaskSettlementReportJson(JSON.stringify(tampered)),
    /cannot parse task settlement report JSON: remaining 999 does not match quoted 10000 minus paid 9000/,
  );
});

test("tampered mismatch.delta is rejected on import", () => {
  const report = underpaidReport();
  const tampered = {
    ...report,
    mismatch: { ...report.mismatch, delta: -9 },
  };
  assert.throws(
    () => parseTaskSettlementReportJson(JSON.stringify(tampered)),
    /cannot parse task settlement report JSON: mismatch\.delta -9 does not match/,
  );
});

test("dropped mismatch on an underpaid PAID task is rejected", () => {
  const { mismatch: _dropped, ...withoutMismatch } = underpaidReport();
  assert.throws(
    () => parseTaskSettlementReportJson(JSON.stringify(withoutMismatch)),
    /cannot parse task settlement report JSON: mismatch is missing/,
  );
});

test("spurious mismatch on an exactly-settled task is rejected", () => {
  const exact = buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1"));
  const tampered = {
    ...exact,
    mismatch: { quoted: 100, paid: 100, delta: 0 },
  };
  assert.throws(
    () => parseTaskSettlementReportJson(JSON.stringify(tampered)),
    /cannot parse task settlement report JSON: mismatch is present but quoted and paid are equal/,
  );
});

test("bad JSON, non-object JSON, and empty input are rejected", () => {
  assert.throws(
    () => parseTaskSettlementReportJson("{not json"),
    /cannot parse task settlement report JSON: invalid JSON/,
  );
  for (const value of ["[1, 2]", "42", '"x"', "null"]) {
    assert.throws(
      () => parseTaskSettlementReportJson(value),
      /cannot parse task settlement report JSON: report must be an object/,
    );
  }
  assert.throws(
    () => parseTaskSettlementReportJson(""),
    /cannot parse task settlement report JSON: invalid JSON/,
  );
  assert.throws(
    () => parseTaskSettlementReportJson("   "),
    /cannot parse task settlement report JSON: invalid JSON/,
  );
});

test("non-string input is rejected", () => {
  assert.throws(
    () => parseTaskSettlementReportJson(42 as unknown as string),
    /cannot parse task settlement report JSON: input must be a JSON string/,
  );
  assert.throws(
    () => parseTaskSettlementReportJson(undefined as unknown as string),
    /cannot parse task settlement report JSON: input must be a JSON string/,
  );
});

test("unknown field is rejected on import and on render", () => {
  const withExtra = {
    ...underpaidReport(),
    bogus: 1,
  } as unknown as TaskSettlementReport;
  assert.throws(
    () => parseTaskSettlementReportJson(JSON.stringify(withExtra)),
    /cannot parse task settlement report JSON: unknown field "bogus"/,
  );
  assert.throws(
    () => renderTaskSettlementReportJson(withExtra),
    /cannot render task settlement report JSON: unknown field "bogus"/,
  );
});

test("amount carried as a string is rejected", () => {
  const tampered = { ...underpaidReport(), quoted: "10000" };
  assert.throws(
    () =>
      parseTaskSettlementReportJson(
        JSON.stringify(tampered),
      ),
    /cannot parse task settlement report JSON: quoted must be a safe integer/,
  );
});

test("missing complete is rejected", () => {
  const { complete: _dropped, ...withoutComplete } = underpaidReport();
  assert.throws(
    () => parseTaskSettlementReportJson(JSON.stringify(withoutComplete)),
    /cannot parse task settlement report JSON: missing field "complete"/,
  );
});

test("two parses of the same text yield independent copies", () => {
  const text = renderTaskSettlementReportJson(underpaidReport());
  const first = parseTaskSettlementReportJson(text);
  const second = parseTaskSettlementReportJson(text);
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  (first as { paid: number }).paid = 1;
  assert.equal(second.paid, 9000);
  assert.equal(renderTaskSettlementReportJson(second), text);
});

test("render rejects a tampered report before producing any text", () => {
  const tampered = { ...underpaidReport(), remaining: 999 };
  assert.throws(
    () => renderTaskSettlementReportJson(tampered),
    /cannot render task settlement report JSON: remaining 999 does not match quoted 10000 minus paid 9000/,
  );
});

test("explicit undefined optional field renders like the builder's", () => {
  const quoteless = buildTaskSettlementReport(
    toPaid("quoteless", undefined, 50, "xfer-3"),
  );
  // Explicit `undefined` is not assignable under exactOptionalPropertyTypes,
  // so the caller-built shape arrives through `unknown`, as a real
  // caller passing a hand-built object would.
  const withExplicitUndefined = {
    ...quoteless,
    quoted: undefined,
    remaining: undefined,
    mismatch: undefined,
  } as unknown as TaskSettlementReport;
  assert.equal(
    renderTaskSettlementReportJson(withExplicitUndefined),
    renderTaskSettlementReportJson(quoteless),
  );
});
