/**
 * `taskSettlementReportsToNdjson` / `taskSettlementReportsFromNdjson` —
 * NDJSON export / import of single-task settlement reports (backlog
 * #1638), the dataquest-side mirror of escrow's
 * `settlementReportsToNdjson` / `settlementReportsFromNdjson`
 * (backlog #1623).
 *
 * Rules under test:
 *  - a mixed batch (exact / underpaid / quoteless / unsettled /
 *    failure entries) round-trips deep-equal, and re-exports
 *    byte-identically
 *  - each line is canonical JSON: key order is sorted recursively,
 *    whatever order the caller's objects carried, and a reordered
 *    line still imports
 *  - a bad JSON line and a bad-shape line both throw naming their
 *    1-based physical line number (blank lines shift the entry
 *    index, never the line number)
 *  - CRLF input is accepted and blank lines are skipped
 *  - empty or whitespace-only input throws; a non-string input
 *    throws; an empty batch exports to the empty string; a
 *    non-array batch throws on export
 *  - a tampered `paid`, `remaining`, or `mismatch.delta` is rejected
 *    on import — the arithmetic recomputation catches it
 *  - a dropped `mismatch` on an underpaid PAID task is rejected,
 *    and a `mismatch` on an exactly-settled task is rejected
 *  - a legacy sub-cent pair (verbatim `mismatch.paid: 100.004`
 *    against minor-unit `paid: 10000`) still round-trips
 *  - a `remaining` without both amounts, an amount carried as a
 *    string, an unknown field, a bad state, and an empty failure
 *    `error` are all rejected; a bad report is rejected on export
 *    too, before any line is written
 *  - a repeated `taskId` is rejected, naming the line
 *  - a failure entry's `error` text round-trips verbatim
 *  - two parses of the same text yield independent copies
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  buildTaskSettlementReport,
  taskSettlementReportsFromNdjson,
  taskSettlementReportsToNdjson,
} from "../src/index.js";
import type {
  TaskEvent,
  TaskHistoryEntry,
  TaskSettlementReportResult,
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

/** The mixed batch every round-trip test starts from. */
function mixedBatch(): TaskSettlementReportResult[] {
  return [
    {
      taskId: "exact",
      report: buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1")),
    },
    {
      taskId: "under",
      report: buildTaskSettlementReport(toPaid("under", 100, 90, "xfer-2")),
    },
    {
      taskId: "quoteless",
      report: buildTaskSettlementReport(toPaid("quoteless", undefined, 50, "xfer-3")),
    },
    {
      taskId: "unsettled",
      report: buildTaskSettlementReport(toApproved("unsettled", 100)),
    },
    {
      taskId: "failed",
      error:
        "cannot build settlement report for failed: task is in DRAFT, no settlement has happened yet",
    },
  ];
}

test("mixed batch round-trips: success + failure entries, deep-equal", () => {
  const batch = mixedBatch();
  const text = taskSettlementReportsToNdjson(batch);
  assert.equal(text.split("\n").filter((l) => l !== "").length, 5);
  assert.ok(text.endsWith("\n"));
  const parsed = taskSettlementReportsFromNdjson(text);
  assert.deepEqual(parsed, batch);
});

test("export → import → export is byte-identical", () => {
  const batch = mixedBatch();
  const text = taskSettlementReportsToNdjson(batch);
  const reparsed = taskSettlementReportsFromNdjson(text);
  assert.equal(taskSettlementReportsToNdjson(reparsed), text);
});

test("canonical key order: scrambled input keys still export sorted", () => {
  // Keys deliberately in reverse declaration order on both levels.
  // (No `error: undefined` key: the canonicalizer rejects undefined
  // as a non-JSON value, the same rule its summary sibling keeps —
  // a result this library mints never carries the absent key.)
  const scrambled = {
    report: {
      complete: true,
      mismatch: { delta: -10, paid: 90, quoted: 100 },
      payoutRef: "xfer-2",
      remaining: 1000,
      paid: 9000,
      quoted: 10000,
      state: "PAID",
      taskId: "under",
    },
    taskId: "under",
  } as unknown as TaskSettlementReportResult;
  const text = taskSettlementReportsToNdjson([scrambled]);
  assert.equal(
    text,
    '{"report":{"complete":true,"mismatch":{"delta":-10,"paid":90,"quoted":100},"paid":9000,"payoutRef":"xfer-2","quoted":10000,"remaining":1000,"state":"PAID","taskId":"under"},"taskId":"under"}\n',
  );
  assert.deepEqual(taskSettlementReportsFromNdjson(text), [
    {
      taskId: "under",
      report: buildTaskSettlementReport(toPaid("under", 100, 90, "xfer-2")),
    },
  ]);
});

test("a reordered line imports: key order is the caller's, not the file's", () => {
  const line =
    '{"taskId":"exact","report":{"complete":true,"payoutRef":"xfer-1","remaining":0,"paid":10000,"quoted":10000,"state":"PAID","taskId":"exact"}}';
  const parsed = taskSettlementReportsFromNdjson(line + "\n");
  assert.deepEqual(parsed, [
    {
      taskId: "exact",
      report: buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1")),
    },
  ]);
  // And re-exporting that parse yields the canonical (sorted) bytes.
  assert.equal(
    taskSettlementReportsToNdjson(parsed),
    '{"report":{"complete":true,"paid":10000,"payoutRef":"xfer-1","quoted":10000,"remaining":0,"state":"PAID","taskId":"exact"},"taskId":"exact"}\n',
  );
});

test("bad JSON line throws naming its 1-based physical line", () => {
  const batch = mixedBatch();
  const lines = taskSettlementReportsToNdjson(batch).split("\n");
  lines[2] = "{not json";
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 3: not valid JSON/,
  );
});

test("bad shape line throws naming its 1-based physical line", () => {
  const text = taskSettlementReportsToNdjson(mixedBatch());
  const lines = text.split("\n");
  // Line 2: the underpaid report, with `paid` carried as a string.
  const tampered = JSON.parse(lines[1]!) as Record<string, unknown>;
  (tampered.report as Record<string, unknown>).paid = "9000";
  lines[1] = JSON.stringify(tampered);
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 2: .*paid must be a safe integer/,
  );
});

test("CRLF input and blank lines: accepted, line numbers stay physical", () => {
  const batch = mixedBatch();
  const text = taskSettlementReportsToNdjson(batch);
  const crlf = "\r\n" + text.replaceAll("\n", "\r\n") + "\r\n";
  assert.deepEqual(taskSettlementReportsFromNdjson(crlf), batch);
  // A bad line after two leading blank lines reports line 4, not 2.
  const lines = ["", "", ...text.split("\n")];
  lines[3] = "{broken";
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 4: not valid JSON/,
  );
});

test("empty input throws; whitespace-only throws; non-string throws", () => {
  assert.throws(
    () => taskSettlementReportsFromNdjson(""),
    /invalid ndjson: input is empty \(no task settlement reports\)/,
  );
  assert.throws(
    () => taskSettlementReportsFromNdjson("  \n\r\n  "),
    /invalid ndjson: input is empty/,
  );
  assert.throws(
    () => taskSettlementReportsFromNdjson(42 as unknown as string),
    /invalid ndjson: input must be a string/,
  );
});

test("empty batch exports to the empty string; non-array batch throws", () => {
  assert.equal(taskSettlementReportsToNdjson([]), "");
  assert.throws(
    () =>
      taskSettlementReportsToNdjson(
        "nope" as unknown as readonly TaskSettlementReportResult[],
      ),
    /invalid taskSettlementReportsToNdjson: results must be an array/,
  );
});

test("tampered paid is rejected: remaining no longer adds up", () => {
  const batch = mixedBatch();
  const lines = taskSettlementReportsToNdjson(batch).split("\n");
  const tampered = JSON.parse(lines[1]!) as Record<string, unknown>;
  (tampered.report as Record<string, unknown>).paid = 9001;
  lines[1] = JSON.stringify(tampered);
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 2: .*remaining 1000 does not match quoted 10000 minus paid 9001/,
  );
});

test("tampered remaining is rejected", () => {
  const batch = mixedBatch();
  const lines = taskSettlementReportsToNdjson(batch).split("\n");
  const tampered = JSON.parse(lines[1]!) as Record<string, unknown>;
  (tampered.report as Record<string, unknown>).remaining = 999;
  lines[1] = JSON.stringify(tampered);
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 2: .*remaining 999 does not match quoted 10000 minus paid 9000/,
  );
});

test("tampered mismatch.delta is rejected", () => {
  const batch = mixedBatch();
  const lines = taskSettlementReportsToNdjson(batch).split("\n");
  const tampered = JSON.parse(lines[1]!) as Record<string, unknown>;
  ((tampered.report as Record<string, unknown>).mismatch as Record<string, unknown>).delta = -9;
  lines[1] = JSON.stringify(tampered);
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 2: .*mismatch\.delta -9 does not match/,
  );
});

test("dropped mismatch on an underpaid PAID task is rejected", () => {
  const batch = mixedBatch();
  const lines = taskSettlementReportsToNdjson(batch).split("\n");
  const tampered = JSON.parse(lines[1]!) as Record<string, unknown>;
  delete (tampered.report as Record<string, unknown>).mismatch;
  lines[1] = JSON.stringify(tampered);
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 2: .*mismatch is missing/,
  );
});

test("mismatch on an exactly-settled task is rejected", () => {
  const batch = mixedBatch();
  const lines = taskSettlementReportsToNdjson(batch).split("\n");
  const tampered = JSON.parse(lines[0]!) as Record<string, unknown>;
  (tampered.report as Record<string, unknown>).mismatch = {
    quoted: 100,
    paid: 100,
    delta: 0,
  };
  lines[0] = JSON.stringify(tampered);
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 1: .*mismatch is present but quoted and paid are equal/,
  );
});

test("legacy sub-cent pair round-trips: verbatim mismatch against minor-unit paid", () => {
  const report = buildTaskSettlementReport(toLegacySubCent());
  assert.deepEqual(report.mismatch, {
    quoted: 100.005,
    paid: 100.004,
    delta: -0.01,
  });
  const batch: TaskSettlementReportResult[] = [
    { taskId: "legacy", report },
  ];
  const text = taskSettlementReportsToNdjson(batch);
  assert.deepEqual(taskSettlementReportsFromNdjson(text), batch);
});

test("installment settlement round-trips: cumulative paid, verbatim mismatch", () => {
  const task = toPaidWithInstallment("split-pay", 100, 40, 50, "xfer-9");
  const report = buildTaskSettlementReport(task);
  assert.equal(report.paid, 9000);
  assert.deepEqual(report.mismatch, {
    quoted: 100,
    paid: 90,
    delta: -10,
  });
  const batch: TaskSettlementReportResult[] = [
    { taskId: "split-pay", report },
  ];
  assert.deepEqual(
    taskSettlementReportsFromNdjson(taskSettlementReportsToNdjson(batch)),
    batch,
  );
});

test("remaining without both amounts is rejected", () => {
  const batch = mixedBatch();
  const lines = taskSettlementReportsToNdjson(batch).split("\n");
  // Quoteless entry (line 3): add a remaining with no quoted side.
  const tampered = JSON.parse(lines[2]!) as Record<string, unknown>;
  (tampered.report as Record<string, unknown>).remaining = 0;
  lines[2] = JSON.stringify(tampered);
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 3: .*remaining 0 is present without both quoted and paid/,
  );
});

test("amount carried as a string is a shape error", () => {
  const line =
    '{"taskId":"exact","report":{"taskId":"exact","state":"PAID","quoted":10000,"paid":"10000","remaining":0,"complete":true}}';
  assert.throws(
    () => taskSettlementReportsFromNdjson(line),
    /invalid ndjson: line 1: .*paid must be a safe integer/,
  );
});

test("unknown fields are rejected on import and on export", () => {
  const withUnknownField =
    '{"taskId":"exact","report":{"taskId":"exact","state":"PAID","quoted":10000,"paid":10000,"remaining":0,"complete":true,"auditor":"mallory"}}';
  assert.throws(
    () => taskSettlementReportsFromNdjson(withUnknownField),
    /invalid ndjson: line 1: .*unknown field "auditor"/,
  );
  const bad = JSON.parse(withUnknownField) as unknown as TaskSettlementReportResult;
  assert.throws(
    () => taskSettlementReportsToNdjson([bad]),
    /cannot render task settlement reports as NDJSON: .*unknown field "auditor"/,
  );
  const badEnvelope =
    '{"taskId":"exact","report":{"taskId":"exact","state":"PAID","quoted":10000,"paid":10000,"remaining":0,"complete":true},"note":"hi"}';
  assert.throws(
    () => taskSettlementReportsFromNdjson(badEnvelope),
    /invalid ndjson: line 1: .*unknown field "note"/,
  );
});

test("bad state and empty failure error are rejected", () => {
  const badState =
    '{"taskId":"exact","report":{"taskId":"exact","state":"SETTLED","complete":true}}';
  assert.throws(
    () => taskSettlementReportsFromNdjson(badState),
    /invalid ndjson: line 1: .*state must be a TaskState/,
  );
  const emptyError = '{"taskId":"failed","error":""}';
  assert.throws(
    () => taskSettlementReportsFromNdjson(emptyError),
    /invalid ndjson: line 1: .*error must be a non-empty string/,
  );
  assert.throws(
    () =>
      taskSettlementReportsToNdjson([
        { taskId: "failed", error: "" },
      ]),
    /cannot render task settlement reports as NDJSON: .*error must be a non-empty string/,
  );
});

test("export rejects a bad report before any line is written", () => {
  const good = buildTaskSettlementReport(toPaid("exact", 100, 100, "xfer-1"));
  const bad = { ...good, remaining: 5 };
  assert.throws(
    () =>
      taskSettlementReportsToNdjson([{ taskId: "exact", report: bad }]),
    /cannot render task settlement reports as NDJSON: .*remaining 5 does not match/,
  );
});

test("duplicate taskId is rejected, naming the line", () => {
  const batch = mixedBatch();
  const lines = taskSettlementReportsToNdjson(batch).split("\n");
  // Line 5 (the failure entry) repeats the first task's id.
  const dup = JSON.parse(lines[4]!) as Record<string, unknown>;
  dup.taskId = "exact";
  lines[4] = JSON.stringify(dup);
  assert.throws(
    () => taskSettlementReportsFromNdjson(lines.join("\n")),
    /invalid ndjson: line 5: duplicate taskId "exact"/,
  );
});

test("failure entry's error text round-trips verbatim", () => {
  const error =
    "cannot build settlement report for failed: task is in DRAFT, no settlement has happened yet";
  const batch: TaskSettlementReportResult[] = [
    { taskId: "failed", error },
  ];
  const parsed = taskSettlementReportsFromNdjson(
    taskSettlementReportsToNdjson(batch),
  );
  assert.deepEqual(parsed, batch);
  assert.equal(parsed[0]!.error, error);
});

test("two parses of the same text yield independent copies", () => {
  const text = taskSettlementReportsToNdjson(mixedBatch());
  const first = taskSettlementReportsFromNdjson(text);
  const second = taskSettlementReportsFromNdjson(text);
  ((first[1]!.report as unknown as Record<string, unknown>)
    .mismatch as Record<string, unknown>).delta = 999;
  assert.equal(second[1]!.report!.mismatch!.delta, -10);
  assert.equal(taskSettlementReportsToNdjson(second), text);
});
