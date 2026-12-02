import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  TaskLifecycle,
  parseTaskSettlementsCsv,
  parseTaskSettlementsJson,
  renderTaskSettlementsCsv,
  renderTaskSettlementsJson,
  summarizeTaskSettlements,
  type TaskSettlementsSummary,
} from "../src/index.js";

/**
 * Task settlements CSV/JSON parser fuzz (backlog #1531): the two
 * settlement-summary parsers — `parseTaskSettlementsCsv` and
 * `parseTaskSettlementsJson` (`src/settlementSummary.ts:181/344/400/443`)
 * — are the first gate for untrusted reconciliation input (bookkeeping
 * CSVs, settlement exports, hand-edited files), but until now they were
 * only covered by hand-written corrupt samples. Following the
 * `historyParserFuzz` paradigm (backlog #182) and the escrow
 * settlement-report parser fuzz (backlog #1528), this file subjects
 * them to deterministic seeded structural mutations (fixed seed
 * 20261201, mulberry32 — the same generator as the sibling fuzz
 * corpora):
 *
 *   - summary CSV:   800 mutations of three golden CSV exports
 *                    (mixed batch with a negative gap, underpaid
 *                    batch with a positive gap, all-zero batch)
 *   - summary JSON:  800 mutations of the same three golden summaries
 *
 * The contract under fuzz is deliberately either/or, with the same
 * assertion calibre as #182/#1528: a mutated input is either accepted
 * AND is a sanitized fixed point (re-parsing the re-rendered value is
 * deep-equal, the re-render is idempotent, the gap identity
 * `gap === quotedTotal - paidTotal` holds and the four cross-field
 * consistencies hold), or it is rejected with a plain `Error` whose
 * message starts with the parser's documented
 * `cannot parse task settlements CSV:` / `cannot parse task settlements
 * JSON:` prefix. A TypeError / ReferenceError / SyntaxError escaping,
 * or a silently accepted broken book (gap ≠ quoted − paid, a count
 * contradicting another field, a non-integer or unsafe figure), fails
 * the run.
 *
 * Timing guard (backlog #246, same pre-emptive alignment as the
 * sibling fuzz files): the per-call 50ms wall-clock budget is
 * asserted on the corpus MEDIAN, plus a separate catastrophic
 * worst-case bound of 20x the budget, so a handful of scheduler
 * pauses cannot fail the run but one pathological input cannot hide
 * behind the median either. It is not a simple budget widening: an
 * injected fixed 60ms per-call delay raises the median above 50ms
 * and fails (mutation-verified in #182).
 *
 * One deliberate parser property this fuzz pins rather than
 * "fixing": the summary carries no per-task detail, so "summary and
 * detail agree" is exactly the gap identity plus the four
 * cross-field consistencies `assertSummaryShape` enforces — a
 * hand-built row with internally consistent fields parses, just as
 * it renders, and chain verification still belongs to
 * `verifyHistoryChain` over the tasks' own histories (the parsers'
 * documented honest limit, `settlementSummary.ts:331-335`).
 */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 20261201;
const MAX_MS = 50;
const CSV_CASES = 800;
const JSON_CASES = 800;
/** Catastrophic single-case bound: 20x the median budget (see header). */
const CATASTROPHIC_MS = MAX_MS * 20;

/**
 * Load-insensitive timing guard (backlog #241): assert the median
 * per-call time stays under MAX_MS and no single case exceeds
 * CATASTROPHIC_MS. Returns the stats for the run log.
 */
function assertTimingGuard(
  label: string,
  dts: readonly number[],
): { median: number; worst: number } {
  assert.ok(dts.length > 0, `${label}: no timing samples collected`);
  const sorted = [...dts].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const worst = sorted[sorted.length - 1]!;
  assert.ok(
    median < MAX_MS,
    `${label} median took ${median.toFixed(1)}ms (budget ${MAX_MS}ms)`,
  );
  assert.ok(
    worst < CATASTROPHIC_MS,
    `${label} worst case took ${worst.toFixed(1)}ms (catastrophic budget ${CATASTROPHIC_MS}ms)`,
  );
  return { median, worst };
}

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

/**
 * The demo-shaped mixed batch (same golden as
 * `test/settlementSummary.test.ts`): 6 tasks, 3 PAID — one quoteless
 * (settled 10098.5 with no recorded quote), one mismatched (quoted
 * 4300, settled 4050.5), one settled exactly as quoted (2200) — plus
 * one OPEN, one EXPIRED, and one DRAFT task that contribute only to
 * the task count. Gap is negative (overpaid).
 */
function mixedBatch(): TaskLifecycle[] {
  const expired = toOpen("DEMO-EXPIRED");
  expired.dispatch("EXPIRE", { actor: "system" });
  return [
    toPaid("DEMO-001", { paid: 10098.5 }),
    toPaid("DEMO-005", { quoted: 4300, paid: 4050.5 }),
    toPaid("DEMO-003", { quoted: 2200, paid: 2200 }),
    toOpen("DEMO-OPEN"),
    expired,
    new TaskLifecycle("DEMO-DRAFT"),
  ];
}

/**
 * Underpaid batch: gap positive. Two PAID tasks — one mismatched
 * (quoted 5000, settled 4000), one settled exactly as quoted (3000)
 * — plus one OPEN task that contributes only to the task count.
 */
function underpaidBatch(): TaskLifecycle[] {
  return [
    toPaid("UP-001", { quoted: 5000, paid: 4000 }),
    toPaid("UP-002", { quoted: 3000, paid: 3000 }),
    toOpen("UP-OPEN"),
  ];
}

const MIXED_SUMMARY: TaskSettlementsSummary = {
  tasks: 6,
  paid: 3,
  quotedTotal: 650000,
  paidTotal: 1634900,
  gap: -984900,
  mismatched: 1,
  unquotedPaid: 1,
  unquotedPaidTotal: 1009850,
};

const UNDERPAID_SUMMARY: TaskSettlementsSummary = {
  tasks: 3,
  paid: 2,
  quotedTotal: 800000,
  paidTotal: 700000,
  gap: 100000,
  mismatched: 1,
  unquotedPaid: 0,
  unquotedPaidTotal: 0,
};

const ZERO_SUMMARY: TaskSettlementsSummary = {
  tasks: 0,
  paid: 0,
  quotedTotal: 0,
  paidTotal: 0,
  gap: 0,
  mismatched: 0,
  unquotedPaid: 0,
  unquotedPaidTotal: 0,
};

const GOLDEN_SUMMARIES = [MIXED_SUMMARY, UNDERPAID_SUMMARY, ZERO_SUMMARY];
const GOLDEN_CSVS = GOLDEN_SUMMARIES.map((s) =>
  renderTaskSettlementsCsv(s),
);
const GOLDEN_JSONS = GOLDEN_SUMMARIES.map((s) =>
  renderTaskSettlementsJson(s),
);

type Rand = () => number;

function makePicker(rand: Rand) {
  const int = (n: number): number => Math.floor(rand() * n);
  const pick = <T>(arr: readonly T[]): T => arr[int(arr.length)]!;
  return { int, pick };
}

const WRONG_VALUES: readonly unknown[] = [
  null,
  42,
  "x",
  true,
  {},
  [],
  Number.NaN,
];

/** Bad integer spellings / values for one CSV data cell. */
const BAD_CELLS: readonly string[] = [
  "0",
  "-1",
  "abc",
  "1.5",
  "1.005",
  "999999999999999999999",
  "1e999",
  "NaN",
  "Infinity",
  "",
  "007",
  "5.0",
  "+5",
  " 5",
  "65000",
  "9007199254740993",
];

/** One structural mutation of summary CSV text (line- and cell-level). */
function mutateSummaryCsv(text: string, rand: Rand): string {
  const { int, pick } = makePicker(rand);
  const lines = text.split("\n");
  const op = int(10);
  switch (op) {
    case 0: {
      // delete a line (header or the single data row)
      lines.splice(int(lines.length), 1);
      break;
    }
    case 1: {
      // duplicate a line (a second data row, or a second header)
      const i = int(lines.length);
      lines.splice(i, 0, lines[i]!);
      break;
    }
    case 2: {
      // reorder: swap the header and the data row
      const i = int(lines.length);
      const j = int(lines.length);
      [lines[i]!, lines[j]!] = [lines[j]!, lines[i]!];
      break;
    }
    case 3: {
      // truncate the document at a random byte
      return text.slice(0, int(text.length));
    }
    case 4: {
      // corrupt one cell of the data row
      const cells = lines[1]!.split(",");
      cells[int(cells.length)] = pick(BAD_CELLS);
      lines[1] = cells.join(",");
      break;
    }
    case 5: {
      // inject an unknown column into the header and the data row
      lines[0] = lines[0] + ",bogus";
      lines[1] = lines[1] + ",1";
      break;
    }
    case 6: {
      // rename one header cell
      const header = lines[0]!.split(",");
      header[int(header.length)] = pick([
        "bogus",
        "amount",
        "task",
        "quotedtotal",
        "",
      ]);
      lines[0] = header.join(",");
      break;
    }
    case 7: {
      // char-level corruption: insert a quote/comma into the text
      const pos = int(text.length);
      const ch = pick('",:{}[]0123456789abz\\'.split(""));
      return text.slice(0, pos) + ch + text.slice(pos);
    }
    case 8: {
      // unterminated quoted field: open a quote that never closes
      const cells = lines[1]!.split(",");
      const i = int(cells.length);
      cells[i] = `"${cells[i]}`;
      lines[1] = cells.join(",");
      break;
    }
    case 9: {
      // benign line-ending variants: CRLF, trailing blank lines,
      // a UTF-8 BOM, or an RFC 4180 quoted integer cell — all must
      // still parse to the same summary.
      const variant = int(4);
      if (variant === 0) return text.replace(/\n/g, "\r\n");
      if (variant === 1) return text + "\n\n\n";
      if (variant === 2) return `\uFEFF${text}`;
      const cells = lines[1]!.split(",");
      const i = int(cells.length);
      cells[i] = `"${cells[i]}"`;
      lines[1] = cells.join(",");
      break;
    }
  }
  return lines.join("\n");
}

/** One structural mutation of a parsed summary object, re-stringified. */
function mutateSummaryJson(text: string, rand: Rand): string {
  const { int, pick } = makePicker(rand);
  const obj = JSON.parse(text) as Record<string, unknown>;
  const op = int(10);
  switch (op) {
    case 0: {
      // delete a random field
      const keys = Object.keys(obj);
      delete obj[pick(keys)];
      break;
    }
    case 1: {
      // retype a random field (NaN/Infinity stringify to null, so
      // they land as null — still a wrong type, still rejected)
      const keys = Object.keys(obj);
      obj[pick(keys)] = pick(WRONG_VALUES);
      break;
    }
    case 2: {
      // corrupt one figure: negative, fractional, string-typed,
      // unsafe-integer, or zero where the batch cannot be zero
      const field = pick([
        "tasks",
        "paid",
        "quotedTotal",
        "paidTotal",
        "gap",
        "mismatched",
        "unquotedPaid",
        "unquotedPaidTotal",
      ] as const);
      obj[field] = pick([
        -1,
        1.5,
        "650000",
        null,
        9007199254740993,
        0,
        Number.NaN,
        Number.POSITIVE_INFINITY,
      ]);
      break;
    }
    case 3: {
      // inject an unknown field — the parsers are fail-closed on
      // these (see `assertSummaryShape`)
      obj[pick(["bogus", "deadlline", "extra", "currency"])] = pick([
        1,
        "x",
        null,
      ]);
      break;
    }
    case 4: {
      // break the gap identity only: gap no longer equals
      // quotedTotal - paidTotal, everything else untouched
      const gap = obj.gap as number;
      obj.gap = pick([gap + 1, gap - 1, 0, obj.quotedTotal]);
      break;
    }
    case 5: {
      // break one cross-field consistency only: a count or total
      // that contradicts another field
      const which = int(4);
      if (which === 0) obj.paid = (obj.tasks as number) + 1;
      else if (which === 1) obj.mismatched = (obj.paid as number) + 1;
      else if (which === 2) obj.unquotedPaid = (obj.paid as number) + 1;
      else obj.unquotedPaidTotal = (obj.paidTotal as number) + 1;
      break;
    }
    case 6: {
      // text-level: truncate or inject a bad character
      if (rand() < 0.5) return text.slice(0, int(text.length));
      const pos = int(text.length);
      return text.slice(0, pos) + pick(["{", '"', "x", "}", ","]) + text.slice(pos);
    }
    case 7: {
      // non-object JSON document
      return pick(["null", "42", "[1,2]", '"x"', "{}", "[]"]);
    }
    case 8: {
      // benign: reorder the keys — JSON object order is not
      // meaningful, and the renderers always write canonical order
      const keys = Object.keys(obj);
      const shuffled = [...keys]!;
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = int(i + 1);
        [shuffled[i]!, shuffled[j]!] = [shuffled[j]!, shuffled[i]!];
      }
      const reordered: Record<string, unknown> = {};
      for (const k of shuffled) reordered[k] = obj[k];
      return JSON.stringify(reordered);
    }
    case 9: {
      // benign: pretty-print — whitespace is not meaningful
      return JSON.stringify(obj, null, 2);
    }
  }
  return JSON.stringify(obj);
}

function assertPlainInvalid(err: unknown, prefixes: readonly string[]): void {
  assert.ok(err instanceof Error, `expected an Error, got ${String(err)}`);
  assert.equal(
    (err as Error).constructor,
    Error,
    `expected a plain Error, got ${(err as Error).constructor?.name}: ${(err as Error).message}`,
  );
  assert.ok(
    prefixes.some((p) => (err as Error).message.startsWith(p)),
    `error message ${JSON.stringify((err as Error).message)} must start with one of ${prefixes.join(", ")}`,
  );
}

/**
 * Accepted summaries must be sanitized fixed points: re-rendering
 * and re-parsing is deep-equal, the re-render is idempotent, and
 * the summary's own consistency — the gap identity and the four
 * cross-field consistencies, re-asserted here independently of the
 * parser — still holds. The renderers are the check: a value that
 * survives this function renders and parses back to itself.
 */
function assertSummaryFixedPoint(parsed: TaskSettlementsSummary): void {
  const csv = renderTaskSettlementsCsv(parsed);
  assert.deepEqual(parseTaskSettlementsCsv(csv), parsed);
  assert.equal(renderTaskSettlementsCsv(parseTaskSettlementsCsv(csv)), csv);
  const json = renderTaskSettlementsJson(parsed);
  assert.deepEqual(parseTaskSettlementsJson(json), parsed);
  assert.equal(renderTaskSettlementsJson(parseTaskSettlementsJson(json)), json);
  // Cross-format agreement: the same summary parses identically
  // from either text form.
  assert.deepEqual(parseTaskSettlementsJson(json), parseTaskSettlementsCsv(csv));
  // Amount conservation, re-asserted independently of the parser:
  // the gap identity and the four cross-field consistencies.
  assert.equal(
    parsed.gap,
    parsed.quotedTotal - parsed.paidTotal,
    "gap must equal quotedTotal - paidTotal",
  );
  assert.ok(parsed.paid <= parsed.tasks, "paid must not exceed tasks");
  assert.ok(
    parsed.mismatched <= parsed.paid,
    "mismatched must not exceed paid",
  );
  assert.ok(
    parsed.unquotedPaid <= parsed.paid,
    "unquotedPaid must not exceed paid",
  );
  assert.ok(
    parsed.unquotedPaidTotal <= parsed.paidTotal,
    "unquotedPaidTotal must not exceed paidTotal",
  );
  for (const field of [
    "tasks",
    "paid",
    "quotedTotal",
    "paidTotal",
    "gap",
    "mismatched",
    "unquotedPaid",
    "unquotedPaidTotal",
  ] as const) {
    assert.ok(
      Number.isSafeInteger(parsed[field]),
      `${field} must be a safe integer`,
    );
    if (field !== "gap") {
      assert.ok(parsed[field] >= 0, `${field} must not be negative`);
    }
  }
}

function buildCorpora() {
  const randC = mulberry32(SEED);
  const csv = Array.from({ length: CSV_CASES }, (_, i) =>
    mutateSummaryCsv(GOLDEN_CSVS[i % GOLDEN_CSVS.length]!, randC),
  );
  const randJ = mulberry32(SEED);
  const json = Array.from({ length: JSON_CASES }, (_, i) =>
    mutateSummaryJson(GOLDEN_JSONS[i % GOLDEN_JSONS.length]!, randJ),
  );
  return { csv, json };
}

test("fuzz: golden controls parse cleanly through every restore path", () => {
  assert.deepEqual(summarizeTaskSettlements(mixedBatch()), MIXED_SUMMARY);
  assert.deepEqual(summarizeTaskSettlements(underpaidBatch()), UNDERPAID_SUMMARY);
  assert.deepEqual(summarizeTaskSettlements([]), ZERO_SUMMARY);
  for (let i = 0; i < GOLDEN_SUMMARIES.length; i += 1) {
    const expected = GOLDEN_SUMMARIES[i];
    assertSummaryFixedPoint(parseTaskSettlementsCsv(GOLDEN_CSVS[i]!));
    assert.deepEqual(parseTaskSettlementsCsv(GOLDEN_CSVS[i]!), expected);
    assertSummaryFixedPoint(parseTaskSettlementsJson(GOLDEN_JSONS[i]!));
    assert.deepEqual(parseTaskSettlementsJson(GOLDEN_JSONS[i]!), expected);
  }
  // The mixed golden carries a negative gap (overpaid) and the
  // underpaid golden a positive one — both directions are pinned.
  assert.ok(MIXED_SUMMARY.gap < 0);
  assert.ok(UNDERPAID_SUMMARY.gap > 0);
});

test("fuzz: corpora are deterministic for the fixed seed and sized as documented", () => {
  const a = buildCorpora();
  const b = buildCorpora();
  const total = a.csv.length + a.json.length;
  assert.equal(total, CSV_CASES + JSON_CASES);
  assert.ok(total >= 1500, `only ${total} cases`);
  // JSON fingerprints (NaN/Infinity collapse identically on both runs).
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test("fuzz: parseTaskSettlementsCsv never throws a non-Error and never accepts a broken book", () => {
  const { csv } = buildCorpora();
  let accepted = 0;
  let rejected = 0;
  const dts: number[] = [];
  for (const mutated of csv) {
    const t0 = performance.now();
    try {
      const out = parseTaskSettlementsCsv(mutated);
      accepted++;
      assertSummaryFixedPoint(out);
    } catch (err) {
      rejected++;
      assertPlainInvalid(err, ["cannot parse task settlements CSV:"]);
    }
    dts.push(performance.now() - t0);
  }
  const { median, worst } = assertTimingGuard("parseTaskSettlementsCsv", dts);
  assert.ok(accepted > 0 && rejected > 0, `accepted=${accepted} rejected=${rejected}`);
  console.log(
    `fuzz parseTaskSettlementsCsv: ${csv.length} cases, ${accepted} accepted, ${rejected} rejected, median ${median.toFixed(2)}ms, worst ${worst.toFixed(1)}ms`,
  );
});

test("fuzz: parseTaskSettlementsJson never throws a non-Error and never accepts a broken book", () => {
  const { json } = buildCorpora();
  let accepted = 0;
  let rejected = 0;
  const dts: number[] = [];
  for (const mutated of json) {
    const t0 = performance.now();
    try {
      const out = parseTaskSettlementsJson(mutated);
      accepted++;
      assertSummaryFixedPoint(out);
    } catch (err) {
      rejected++;
      assertPlainInvalid(err, ["cannot parse task settlements JSON:"]);
    }
    dts.push(performance.now() - t0);
  }
  const { median, worst } = assertTimingGuard("parseTaskSettlementsJson", dts);
  assert.ok(accepted > 0 && rejected > 0, `accepted=${accepted} rejected=${rejected}`);
  console.log(
    `fuzz parseTaskSettlementsJson: ${json.length} cases, ${accepted} accepted, ${rejected} rejected, median ${median.toFixed(2)}ms, worst ${worst.toFixed(1)}ms`,
  );
});

test("fuzz: settlement parsers reject non-container inputs with a plain Error", () => {
  for (const bad of [null, undefined, 42, "x", true, {}, Number.NaN]) {
    assert.throws(
      () => parseTaskSettlementsCsv(bad as unknown as string),
      (err: unknown) => {
        assertPlainInvalid(err, ["cannot parse task settlements CSV:"]);
        return true;
      },
    );
    assert.throws(
      () => parseTaskSettlementsJson(bad as unknown as string),
      (err: unknown) => {
        assertPlainInvalid(err, ["cannot parse task settlements JSON:"]);
        return true;
      },
    );
  }
  // A JSON scalar document is not a summary, and an empty CSV is not
  // a summary either — both fail with the parser's own prefix.
  for (const scalar of ["null", "42", "[1,2]", '"x"']) {
    assert.throws(
      () => parseTaskSettlementsJson(scalar),
      (err: unknown) => {
        assertPlainInvalid(err, ["cannot parse task settlements JSON:"]);
        return true;
      },
    );
  }
  assert.throws(
    () => parseTaskSettlementsCsv(""),
    (err: unknown) => {
      assertPlainInvalid(err, ["cannot parse task settlements CSV:"]);
      return true;
    },
  );
});

test("fuzz: benign text variants still parse to the same summary", () => {
  for (let i = 0; i < GOLDEN_SUMMARIES.length; i += 1) {
    const expected = GOLDEN_SUMMARIES[i];
    // CSV: CRLF, trailing blank lines, a UTF-8 BOM, and RFC 4180
    // quoted integer cells are transport noise, not new data.
    assert.deepEqual(
      parseTaskSettlementsCsv(GOLDEN_CSVS[i]!.replace(/\n/g, "\r\n")),
      expected,
    );
    assert.deepEqual(
      parseTaskSettlementsCsv(`${GOLDEN_CSVS[i]}\n\n\n`),
      expected,
    );
    assert.deepEqual(
      parseTaskSettlementsCsv(`\uFEFF${GOLDEN_CSVS[i]}`),
      expected,
    );
    const quoted = GOLDEN_CSVS[i]!
      .split("\n")
      .map((line) =>
        line
          .split(",")
          .map((cell) => `"${cell}"`)
          .join(","),
      )
      .join("\n");
    assert.deepEqual(parseTaskSettlementsCsv(quoted), expected);
    // JSON: key order and whitespace are not meaningful; the
    // re-render is always the canonical bytes.
    const parsed = JSON.parse(GOLDEN_JSONS[i]!) as Record<string, unknown>;
    const keys = Object.keys(parsed).reverse();
    const reordered: Record<string, unknown> = {};
    for (const k of keys) reordered[k] = parsed[k];
    assert.deepEqual(
      parseTaskSettlementsJson(JSON.stringify(reordered)),
      expected,
    );
    assert.deepEqual(
      parseTaskSettlementsJson(JSON.stringify(parsed, null, 2)),
      expected,
    );
    assert.equal(
      renderTaskSettlementsJson(parseTaskSettlementsJson(GOLDEN_JSONS[i]!)),
      GOLDEN_JSONS[i],
    );
  }
});
