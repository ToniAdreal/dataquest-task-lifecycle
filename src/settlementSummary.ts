import { createHmac, timingSafeEqual } from "node:crypto";
import {
  formatMinorUnits,
  MAX_PAYOUT_REF_LENGTH,
  MAX_TASK_ID_LENGTH,
  toMinorUnits,
} from "./taskLifecycle.js";
import type {
  AuditChainOptions,
  AuditSecret,
  PayoutMismatch,
  TaskSettlementReport,
  TaskSettlementsSummary,
  TaskState,
} from "./taskLifecycle.js";

/**
 * The task settlements summary as carried by
 * {@link renderTaskSettlementsCsv} — the whole
 * {@link TaskSettlementsSummary}, nothing less. Unlike escrow's
 * `SettlementReportCsv`, which is a subset of its report (the CSV
 * drops the deposit breakdown, settlement parameters, and audit
 * window), the summary CSV carries all eight fields, so a parsed
 * value is the full summary and re-renders byte-identically; no
 * field is ever invented on import.
 */
export type TaskSettlementsSummaryCsv = TaskSettlementsSummary;

/**
 * The canonical field order for the CSV header and the JSON
 * rendering — the declaration order of
 * {@link TaskSettlementsSummary}. Both renderers write the fields
 * in this order and both parsers require them in this order, so a
 * summary rendered twice is byte-identical and a parsed summary
 * re-renders byte-identically.
 */
const SUMMARY_FIELDS = [
  "tasks",
  "paid",
  "quotedTotal",
  "paidTotal",
  "gap",
  "mismatched",
  "unquotedPaid",
  "unquotedPaidTotal",
] as const;

const CSV_HEADER = SUMMARY_FIELDS.join(",");

/**
 * The keyed (MAC-authenticated) form of a task settlements summary
 * as rendered by {@link renderTaskSettlementsJson} with an
 * `auditSecret`: the summary plus a version tag and an HMAC-SHA256
 * hex digest over the canonical JSON of the summary. The shape
 * mirrors the sibling signed-snapshot envelopes (`PayoutEventDedupe`,
 * `PayoutWebhookOutbox`, `TaskLifecycle`, and escrow's
 * `SettlementEventDedupe`): `{ v: 1, <payload>, mac }`, with the
 * version outside the MAC coverage and the secret never in the text.
 */
export interface KeyedTaskSettlementsSummaryJson {
  v: 1;
  summary: TaskSettlementsSummary;
  mac: string;
}

/** The envelope fields, in the order they are written. */
const KEYED_ENVELOPE_FIELDS = ["v", "summary", "mac"] as const;

/** A hex HMAC-SHA256 digest: exactly 64 lowercase hex characters. */
const MAC_HEX = /^[0-9a-f]{64}$/;

/**
 * Canonical JSON for summary MACing: object keys sorted
 * recursively (so a JSON round-trip that reorders keys still
 * verifies), array order preserved, primitives via
 * `JSON.stringify`. A non-JSON value (notably `undefined`, which
 * `JSON.stringify` would silently drop) throws instead of being
 * silently normalized — a MAC computed over a silently altered
 * document would be worse than no MAC. Same semantics as the
 * sibling `canonicalJsonForSnapshot` in `src/settlementWebhook.ts`
 * and the quorum signed snapshot's canonical form.
 */
function canonicalJsonForSummaryMac(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(
        "Task settlements summary: cannot canonicalize a non-finite number for MAC",
      );
    }
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJsonForSummaryMac(entry)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalJsonForSummaryMac(record[key])}`,
      )
      .join(",")}}`;
  }
  throw new Error(
    `Task settlements summary: cannot canonicalize a non-JSON value of type ${typeof value} for MAC`,
  );
}

/**
 * Validate a settlement-MAC secret: it must be a non-empty string or
 * Buffer (mirrors the hash-chain `assertAuditSecret` fail-fast style
 * in `src/taskLifecycle.ts` — an empty secret would silently provide
 * no MAC security at all, so it is a caller configuration error,
 * never a verification result).
 */
function assertSettlementMacSecret(
  secret: unknown,
  tag: string,
): asserts secret is AuditSecret {
  if (typeof secret !== "string" && !Buffer.isBuffer(secret)) {
    throw new Error(
      `${tag}: auditSecret must be a non-empty string or Buffer, got ${typeof secret}`,
    );
  }
  if (secret.length === 0) {
    throw new Error(
      `${tag}: auditSecret must not be empty (an empty secret provides no MAC security)`,
    );
  }
}

/**
 * HMAC-SHA256 (hex) over the canonical JSON of a summary, with the
 * secret as raw bytes — a string secret and a `Buffer` holding the
 * same bytes produce the same MAC, so the two secret shapes are
 * interchangeable on both sides of the envelope.
 */
function computeSummaryMac(
  summary: TaskSettlementsSummary,
  secret: AuditSecret,
): string {
  return createHmac("sha256", secret)
    .update(canonicalJsonForSummaryMac(summary), "utf8")
    .digest("hex");
}

/**
 * Compare a summary MAC in constant time.
 *
 * `timingSafeEqual` throws on length mismatch, and the envelope
 * check only requires `mac` to be a 64-character lowercase hex
 * string — so guard the decoded length first: a forged or truncated
 * digest is a mismatch, never a throw. Mirrors the comparison
 * discipline in the keyed hash chain (`src/taskLifecycle.ts`) and
 * `verifyPayoutWebhook` (`src/settlementWebhook.ts`).
 */
function constantTimeHexEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(actual, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Validate the structural shape of a task settlements summary
 * before it is serialized (or after it is parsed back). This is a
 * shape check plus the self-consistency the summary itself
 * carries — one amount identity, `gap === quotedTotal - paidTotal`,
 * and four count/amount consistencies a real
 * {@link summarizeTaskSettlements} output always satisfies:
 * `paid <= tasks`, `mismatched <= paid`, `unquotedPaid <= paid`,
 * and `unquotedPaidTotal <= paidTotal` — not a re-derivation of
 * the accounting: the figures are trusted as the caller's (normally
 * {@link summarizeTaskSettlements}'s output from
 * `taskLifecycle.ts`), but a value that is not a summary at all
 * must fail loudly here rather than silently degrading in transit.
 *
 * Every field must be a safe integer — `JSON.stringify` and
 * `Number` both lose precision past `Number.MAX_SAFE_INTEGER`, so
 * an unsafe integer would round-trip to a different number and
 * break the `parse(render(s)) === s` identity the renderers
 * promise. Every field must be non-negative except `gap`, which
 * may be negative (a batch that settled more than it was quoted).
 * Unknown or missing fields fail closed: a summary with a field
 * the renderers never write is not a summary this library can
 * carry, and a missing field would render as an empty column.
 * Every failure throws `<prefix>: …`, where the prefix names the
 * direction, so a failure's origin is unambiguous.
 *
 * `opts.checkConsistency` (default `true`) selects whether the
 * gap identity and the four cross-field consistencies are checked
 * at all. The renderers and parsers always check them: a value
 * that is not a self-consistent summary must fail loudly there
 * rather than silently degrading in transit. Callers that compare
 * rather than validate — `diffTaskSettlementsSummaries` — pass
 * `{ checkConsistency: false }`: the shape is still enforced (a
 * non-summary never reaches the field compares), but the gap
 * identity and the cross-field figures are the caller's figures
 * to compare, not this function's to re-derive (backlog #1094's
 * comparison-not-validation contract, backlog #1276).
 */
function assertSummaryShape(
  summary: unknown,
  prefix: string,
  opts?: { checkConsistency?: boolean },
): void {
  const fail = (reason: string): never => {
    throw new Error(`${prefix}: ${reason}`);
  };
  if (typeof summary !== "object" || summary === null || Array.isArray(summary)) {
    fail("summary must be an object");
  }
  const record = summary as Record<string, unknown>;
  for (const field of SUMMARY_FIELDS) {
    if (!(field in record)) {
      fail(`missing field ${JSON.stringify(field)}`);
    }
  }
  for (const key of Object.keys(record)) {
    if (!(SUMMARY_FIELDS as readonly string[]).includes(key)) {
      fail(`unknown field ${JSON.stringify(key)}`);
    }
  }
  for (const field of SUMMARY_FIELDS) {
    const value = record[field];
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      fail(
        `${field} must be a safe integer, got ${
          typeof value === "number" ? String(value) : JSON.stringify(value)
        }`,
      );
    }
    if (field !== "gap" && (value as number) < 0) {
      fail(`${field} must not be negative, got ${value}`);
    }
  }
  const typed = summary as TaskSettlementsSummary;
  if (opts?.checkConsistency === false) {
    return;
  }
  if (typed.gap !== typed.quotedTotal - typed.paidTotal) {
    fail(
      `gap ${typed.gap} does not equal quotedTotal ${typed.quotedTotal} minus paidTotal ${typed.paidTotal}`,
    );
  }
  // Cross-field consistency: a real summarizeTaskSettlements output
  // always satisfies these four, so a summary that breaks one is
  // self-contradictory, not merely unusual.
  if (typed.paid > typed.tasks) {
    fail(`paid ${typed.paid} exceeds tasks ${typed.tasks}`);
  }
  if (typed.mismatched > typed.paid) {
    fail(`mismatched ${typed.mismatched} exceeds paid ${typed.paid}`);
  }
  if (typed.unquotedPaid > typed.paid) {
    fail(`unquotedPaid ${typed.unquotedPaid} exceeds paid ${typed.paid}`);
  }
  if (typed.unquotedPaidTotal > typed.paidTotal) {
    fail(
      `unquotedPaidTotal ${typed.unquotedPaidTotal} exceeds paidTotal ${typed.paidTotal}`,
    );
  }
}

/** Escape one CSV field following RFC 4180. */
function csvField(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** The keyed summary-CSV MAC trailer line: `#mac:v1:` plus a hex digest. */
const SUMMARY_CSV_MAC_TRAILER = /^#mac:v1:([0-9a-f]{64})$/;

/** A MAC trailer of some other version, for the version error. */
const SUMMARY_CSV_MAC_TRAILER_VERSION = /^#mac:v([0-9]+):/;

/**
 * HMAC-SHA256 (hex) over the domain-separated keyed summary-CSV
 * input: the fixed tag `task-settlements-summary-csv:v1`, a
 * newline, then the plain CSV text exactly as
 * {@link renderTaskSettlementsCsv} renders it (header and data row
 * joined by `\n`, no trailing newline). The tag keeps this MAC
 * distinct from the keyed single-report CSV
 * (`task-settlement-report-csv:v1`) and from the keyed summary
 * JSON, whose MAC covers canonical JSON instead — a trailer lifted
 * from one document never verifies on the other. A string secret
 * and a `Buffer` holding the same bytes produce the same MAC.
 * Mirrors escrow's keyed summary CSV trailer (backlog #1680), with
 * this repo's `auditSecret` naming.
 */
function computeSummaryCsvMac(plainCsv: string, secret: AuditSecret): string {
  return createHmac("sha256", secret)
    .update(`task-settlements-summary-csv:v1\n${plainCsv}`, "utf8")
    .digest("hex");
}

/**
 * Render a task settlements summary as CSV — the text form of the
 * batch position {@link summarizeTaskSettlements} returns, for the
 * bookkeeping hop: a caller that exported a summary with this
 * function gets a row that pastes straight into a reconciliation
 * spreadsheet or a settlement statement.
 *
 * The output is a header row plus exactly one data row, in the
 * canonical field order:
 *
 * ```csv
 * tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal
 * 6,3,650000,1634900,-984900,1,1,1009850
 * ```
 *
 * All money figures are integer minor units (cents) — the same
 * convention as {@link summarizeTaskSettlements} — so no
 * binary-float error can leak into a reconciliation total, and no
 * field ever needs quoting: integers contain no comma, quote, or
 * line break. The renderer still runs every value through the
 * RFC 4180 escaper, so the escaping rule is stated once and holds
 * if a field ever stops being an integer.
 *
 * Before rendering, the summary is shape-checked with
 * {@link assertSummaryShape}: a non-object summary, a missing or
 * unknown field, a non-integer or unsafe-integer figure, a
 * negative count or total, a `gap` that does not equal
 * `quotedTotal - paidTotal`, or a count/total that contradicts
 * another field (`paid > tasks`, `mismatched > paid`,
 * `unquotedPaid > paid`, `unquotedPaidTotal > paidTotal`) throws
 * `cannot render task settlements summary as CSV: …` instead of
 * emitting a row that reads `Infinity` or `NaN`.
 *
 * Keyed mode: pass `{ auditSecret }` (`opts` is
 * {@link AuditChainOptions}, the same shape the hash-chain
 * functions and the keyed summary JSON take) and a MAC trailer
 * line is appended after the data row — `#mac:v1:<hex>`, where
 * `<hex>` is the HMAC-SHA256 digest over the domain-separated
 * input `task-settlements-summary-csv:v1\n` followed by the plain
 * CSV text exactly as rendered above (no trailing newline). The
 * plain rows stay byte-identical, so a human or spreadsheet can
 * still read the totals; the trailer is what makes a silent edit
 * to any total detectable at import. The secret is a non-empty
 * string or `Buffer` and is never written into the text; an empty
 * or mistyped secret is a configuration error, thrown before
 * anything is rendered. Without `auditSecret` the plain form
 * above is rendered, exactly as before. This is the CSV mirror of
 * the keyed summary JSON ({@link renderTaskSettlementsJson}): that
 * one MACs the canonical JSON document, this one MACs the CSV
 * text itself, because the CSV's bytes are already the
 * deterministic rendering — the same trailer format escrow's
 * keyed summary CSV uses (backlog #1680), with a domain tag
 * distinct from the single-report CSV's.
 *
 * Pure: the summary is only read, never mutated.
 */
export function renderTaskSettlementsCsv(
  summary: TaskSettlementsSummary,
  opts?: AuditChainOptions,
): string {
  const secret = opts?.auditSecret;
  if (secret !== undefined) {
    assertSettlementMacSecret(
      secret,
      "cannot render task settlements summary as CSV",
    );
  }
  assertSummaryShape(summary, "cannot render task settlements summary as CSV");
  const row = SUMMARY_FIELDS.map((field) => csvField(String(summary[field]))).join(",");
  const plain = `${CSV_HEADER}\n${row}`;
  if (secret === undefined) return plain;
  return `${plain}\n#mac:v1:${computeSummaryCsvMac(plain, secret)}`;
}

/**
 * Split CSV text into records, following RFC 4180: a field
 * containing a comma, a double quote, or a line break is wrapped in
 * double quotes, and each double quote inside it is doubled. A
 * quote anywhere else — a bare quote in the middle of an unquoted
 * field, a character other than a comma, a line break, or
 * end-of-input after a closing quote, or an unterminated quoted
 * field — is malformed and throws, because silently
 * re-interpreting a shifted column would corrupt a money import.
 * CRLF and LF line breaks are both accepted; a quoted field may
 * itself contain a line break, so records are parsed from the whole
 * text, not by splitting on newlines first. This is the same
 * parser shape escrow's `parseSettlementReportCsv` uses, adapted
 * to this module's error prefix.
 */
function parseCsvRecords(
  text: string,
  prefix = "cannot parse task settlements CSV",
): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let inQuotes = false;
  let afterClosingQuote = false;
  let i = 0;
  const pushField = () => {
    record.push(field);
    field = "";
  };
  const pushRecord = () => {
    pushField();
    records.push(record);
    record = [];
  };
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          afterClosingQuote = true;
          i += 1;
        }
      } else {
        field += c;
        i += 1;
      }
      continue;
    }
    if (afterClosingQuote) {
      if (c === ",") {
        pushField();
        afterClosingQuote = false;
        i += 1;
      } else if (c === "\r") {
        if (text[i + 1] === "\n") i += 1;
        pushRecord();
        afterClosingQuote = false;
        i += 1;
      } else if (c === "\n") {
        pushRecord();
        afterClosingQuote = false;
        i += 1;
      } else {
        throw new Error(
          `${prefix}: unexpected character after a closing quote: ${JSON.stringify(c)}`,
        );
      }
      continue;
    }
    if (c === '"' && field === "") {
      inQuotes = true;
      i += 1;
    } else if (c === ",") {
      pushField();
      i += 1;
    } else if (c === "\r") {
      if (text[i + 1] === "\n") i += 1;
      pushRecord();
      i += 1;
    } else if (c === "\n") {
      pushRecord();
      i += 1;
    } else {
      field += c;
      i += 1;
    }
  }
  if (inQuotes) {
    throw new Error(`${prefix}: unterminated quoted field`);
  }
  // A trailing newline already closed the last record; only push a final
  // record when the text ends mid-field or mid-record.
  if (afterClosingQuote || field !== "" || record.length > 0) {
    pushRecord();
  }
  return records;
}

/**
 * Canonical integer text: `0`, a positive integer with no leading
 * zeros, or a negative integer with no leading zeros. Anything else
 * — `5.0`, `1e3`, `007`, `-0`, `+5`, ` 5` — is rejected, so a
 * parsed summary re-renders byte-identically instead of silently
 * normalizing the spelling a caller wrote.
 */
const CSV_INTEGER = /^(0|-?[1-9]\d*)$/;

function parseCsvInteger(
  value: string,
  where: string,
  prefix = "cannot parse task settlements CSV",
): number {
  if (!CSV_INTEGER.test(value)) {
    throw new Error(
      `${prefix}: ${where} must be a canonical integer, got ${JSON.stringify(value)}`,
    );
  }
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    throw new Error(
      `${prefix}: ${where} must be a safe integer, got ${JSON.stringify(value)}`,
    );
  }
  return n;
}

/**
 * Parse a task settlements summary back from CSV — the inverse of
 * {@link renderTaskSettlementsCsv}, for the receiving end of the
 * bookkeeping hop: a caller that exported a summary with
 * `renderTaskSettlementsCsv` gets the summary back without
 * hand-writing a CSV parser for one row.
 *
 * The check is strict: the header must be exactly
 * `tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal`;
 * there must be exactly one data row; every field must be a
 * canonical integer (see {@link CSV_INTEGER}); every field except
 * `gap` must be non-negative; `gap` must equal
 * `quotedTotal - paidTotal`; and no count or total may contradict
 * another field (`paid > tasks`, `mismatched > paid`,
 * `unquotedPaid > paid`, `unquotedPaidTotal > paidTotal`). Any
 * violation throws
 * `cannot parse task settlements CSV: …` instead of returning a
 * plausible-looking half-summary. A UTF-8 byte-order mark is a
 * transport artifact, not a column, and is stripped; trailing
 * blank lines are line-ending noise, not extra rows.
 *
 * Honest limit, shared with `renderTaskSettlementsCsv`: this is
 * structural validation only. Importing a summary does not
 * re-verify the audit histories it claims to summarize — a
 * hand-built row with internally consistent fields parses, just
 * as it would render, and chain verification still belongs to
 * `verifyHistoryChain` over the tasks' own histories.
 *
 * Keyed mode: pass `{ auditSecret }` (`opts` is
 * {@link AuditChainOptions}, the same shape the hash-chain
 * functions and the keyed summary JSON take) and the input must
 * carry the MAC trailer {@link renderTaskSettlementsCsv} writes
 * with the same secret — a final `#mac:v1:<hex>` line. The
 * trailer is checked before any CSV parsing: transport noise the
 * plain parser already tolerates (a UTF-8 BOM, CRLF/CR line
 * endings, trailing blank lines) is normalized away first, then
 * the MAC is compared in constant time against the HMAC-SHA256
 * of the domain-separated plain text above the trailer, and only
 * then do the structural and arithmetic checks above run — so a
 * correctly-signed but arithmetically wrong CSV still reports
 * the arithmetic error, never a silent accept. A wrong secret, a
 * tampered total or MAC, a missing trailer, or a non-`v1`
 * trailer all throw `cannot parse task settlements CSV: …`. The
 * two forms never accept each other: a keyed document parsed
 * without a secret fails the record count (the trailer is a third
 * record), and a plain document parsed with a secret fails the
 * trailer check — a signed import cannot silently downgrade to
 * the unkeyed form. The MAC authenticates the CSV text; it does
 * not re-verify the audit histories the summary claims to
 * summarize.
 *
 * Pure: the input string is only read, never mutated, and the
 * returned value is a fresh object (a second parse of the same
 * text yields an independent copy).
 */
export function parseTaskSettlementsCsv(
  text: string,
  opts?: AuditChainOptions,
): TaskSettlementsSummary {
  const prefix = "cannot parse task settlements CSV";
  const secret = opts?.auditSecret;
  if (secret !== undefined) {
    assertSettlementMacSecret(secret, prefix);
    if (typeof text !== "string") {
      throw new Error(`${prefix}: input must be a CSV string`);
    }
    // Trailing blank lines are transport noise; strip them before
    // looking for the trailer, which must be the final line.
    const stripped = text.replace(/(?:\r\n|\r|\n)+$/, "");
    // Try the exact bytes first, then the transport-normalized
    // form (BOM stripped, CRLF/CR endings folded to LF) the plain
    // parser tolerates.
    const variants = [
      stripped,
      stripped.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"),
    ];
    let sawTrailer = false;
    let unsupportedVersion: string | undefined;
    for (const variant of new Set(variants)) {
      const trailerStart = variant.lastIndexOf("\n");
      const trailer =
        trailerStart === -1 ? variant : variant.slice(trailerStart + 1);
      const match = SUMMARY_CSV_MAC_TRAILER.exec(trailer);
      if (match === null) {
        const version = SUMMARY_CSV_MAC_TRAILER_VERSION.exec(trailer);
        if (version !== null && version[1] !== "1") {
          unsupportedVersion = `v${version[1]}`;
        }
        continue;
      }
      sawTrailer = true;
      const plain = variant.slice(0, trailerStart);
      if (
        match[1] !== undefined &&
        constantTimeHexEqual(computeSummaryCsvMac(plain, secret), match[1])
      ) {
        return parseTaskSettlementsCsv(plain);
      }
    }
    if (unsupportedVersion !== undefined && !sawTrailer) {
      throw new Error(
        `${prefix}: unsupported mac trailer version ${JSON.stringify(unsupportedVersion)}`,
      );
    }
    if (sawTrailer) {
      throw new Error(`${prefix}: mac mismatch`);
    }
    throw new Error(
      `${prefix}: keyed CSV must end with a #mac:v1:<hex> trailer line`,
    );
  }
  if (typeof text !== "string") {
    throw new Error("cannot parse task settlements CSV: input must be a CSV string");
  }
  // A UTF-8 byte-order mark is a transport artifact, not a column.
  const records = parseCsvRecords(text.replace(/^\uFEFF/, ""));
  // Trailing blank lines are line-ending noise, not extra rows; a blank
  // record anywhere else changes the record count and fails below.
  while (records.length > 0) {
    const last = records[records.length - 1]!;
    if (last.length === 1 && last[0] === "") records.pop();
    else break;
  }
  const fail = (reason: string): never => {
    throw new Error(`cannot parse task settlements CSV: ${reason}`);
  };
  if (records.length !== 2) {
    fail(
      `expected 2 records (header + 1 data row), got ${records.length}`,
    );
  }
  const header = records[0]!;
  if (header.join(",") !== CSV_HEADER) {
    fail(`header must be exactly ${JSON.stringify(CSV_HEADER)}`);
  }
  const row = records[1]!;
  if (row.length !== SUMMARY_FIELDS.length) {
    fail(`data row must have ${SUMMARY_FIELDS.length} columns, got ${row.length}`);
  }
  const summary = {} as Record<string, number>;
  for (let i = 0; i < SUMMARY_FIELDS.length; i += 1) {
    const field = SUMMARY_FIELDS[i]!;
    summary[field] = parseCsvInteger(row[i]!, field);
  }
  const parsed = summary as unknown as TaskSettlementsSummary;
  assertSummaryShape(parsed, "cannot parse task settlements CSV");
  return parsed;
}

/**
 * Render a task settlements summary as JSON — the text form for the
 * API/storage hop: a caller that stored a summary with this
 * function gets a document whose fields are numbers, not strings,
 * so a consumer parsing it gets `650000`, not `"650000"`. The
 * fields are written in the canonical order, so rendering the same
 * summary twice is byte-identical.
 *
 * Before rendering, the summary is shape-checked with
 * {@link assertSummaryShape} (see there): a malformed object never
 * becomes a plausible-looking JSON document — `JSON.stringify`
 * turns `Infinity`/`NaN` into `null` without complaint, so a
 * non-finite figure would otherwise leave this function as a
 * plausible-looking `null` and corrupt a downstream import.
 *
 * Keyed mode: pass `{ auditSecret }` (`opts` is
 * {@link AuditChainOptions}, the same shape the hash-chain functions
 * take) and the summary is wrapped in an HMAC-SHA256 envelope
 * instead — `{ v: 1, summary, mac }`, where `mac` is the hex digest
 * over the canonical JSON of the summary (keys sorted, so a
 * reordered document still carries the same MAC). The secret is a
 * non-empty string or `Buffer` and is never written into the text;
 * an empty or mistyped secret is a configuration error, thrown
 * before anything is rendered. Without `auditSecret` the plain form
 * above is rendered, exactly as before.
 *
 * Pure: the summary is only read, never mutated.
 */
export function renderTaskSettlementsJson(
  summary: TaskSettlementsSummary,
  opts?: AuditChainOptions,
): string {
  const secret = opts?.auditSecret;
  if (secret === undefined) {
    assertSummaryShape(summary, "cannot render task settlements summary as JSON");
    // Rebuild in canonical field order: a caller-built object may list
    // the keys in any order, but the rendered document is always the
    // same bytes for the same summary.
    const ordered = {} as Record<string, number>;
    for (const field of SUMMARY_FIELDS) {
      ordered[field] = summary[field];
    }
    return JSON.stringify(ordered);
  }
  assertSettlementMacSecret(secret, "cannot render task settlements summary as JSON");
  assertSummaryShape(summary, "cannot render task settlements summary as JSON");
  // Rebuild in canonical field order, as the plain form does, so the
  // envelope's summary is the same bytes for the same summary.
  const ordered = {} as Record<string, number>;
  for (const field of SUMMARY_FIELDS) {
    ordered[field] = summary[field];
  }
  const keyed: KeyedTaskSettlementsSummaryJson = {
    v: 1,
    summary: ordered as unknown as TaskSettlementsSummary,
    mac: computeSummaryMac(ordered as unknown as TaskSettlementsSummary, secret),
  };
  return JSON.stringify(keyed);
}

/**
 * Parse a task settlements summary back from JSON — the inverse of
 * {@link renderTaskSettlementsJson}, for the receiving end of the
 * API/storage hop: a caller that stored a summary with
 * `renderTaskSettlementsJson` gets a typed summary back without
 * hand-writing a parser for each field.
 *
 * The check is exactly the shape check `renderTaskSettlementsJson`
 * applies, in the other direction: unparseable text, a JSON value
 * that is not a summary object, a missing or unknown field, a
 * non-integer or unsafe-integer figure (including `null`, which is
 * what a non-finite figure becomes after a plain `JSON.stringify`,
 * and `1e999`, which `JSON.parse` reads as `Infinity`), a
 * negative count or total, a `gap` that does not equal
 * `quotedTotal - paidTotal`, or a count/total that contradicts
 * another field (`paid > tasks`, `mismatched > paid`,
 * `unquotedPaid > paid`, `unquotedPaidTotal > paidTotal`) all throw
 * `cannot parse task settlements JSON: …` instead of returning a
 * plausible-looking half-summary. A parsed summary re-renders
 * byte-identically through `renderTaskSettlementsJson`.
 *
 * Honest limit, shared with `renderTaskSettlementsJson`: this is
 * structural validation only. Importing a summary does not
 * re-verify the audit histories it claims to summarize.
 *
 * Keyed mode: pass `{ auditSecret }` (`opts` is
 * {@link AuditChainOptions}, the same shape the hash-chain functions
 * take) and the input must be the keyed envelope
 * `renderTaskSettlementsJson` writes with the same secret —
 * `{ v: 1, summary, mac }`. The envelope is checked before any
 * summary parsing (exactly the three fields, `v` exactly `1`, `mac`
 * a 64-character lowercase hex string), the MAC is compared in
 * constant time against the HMAC-SHA256 of the canonical JSON of
 * the enclosed summary, and only then is the enclosed summary run
 * through the shape check above — so a correctly-signed but
 * malformed summary still reports a shape error, never a silent
 * accept. A wrong secret, a missing secret, a tampered summary or
 * MAC, a non-`1` version, or any extra envelope field (including a
 * smuggled secret) all throw
 * `cannot parse task settlements JSON: …`. The two forms never
 * accept each other: a keyed document parsed without a secret fails
 * the shape check on its envelope fields, and a plain document
 * parsed with a secret fails the envelope check — a signed import
 * cannot silently downgrade to the unkeyed form. The MAC
 * authenticates the document; it does not re-verify the audit
 * histories the summary claims to summarize.
 *
 * Pure: the input string is only read, never mutated, and the
 * returned value is a fresh object (a second parse of the same
 * text yields an independent copy).
 */
export function parseTaskSettlementsJson(
  text: string,
  opts?: AuditChainOptions,
): TaskSettlementsSummary {
  const secret = opts?.auditSecret;
  if (secret === undefined) {
    if (typeof text !== "string") {
      throw new Error("cannot parse task settlements JSON: input must be a JSON string");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new Error(
        `cannot parse task settlements JSON: invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    assertSummaryShape(parsed, "cannot parse task settlements JSON");
    return parsed as TaskSettlementsSummary;
  }
  assertSettlementMacSecret(secret, "cannot parse task settlements JSON");
  if (typeof text !== "string") {
    throw new Error("cannot parse task settlements JSON: input must be a JSON string");
  }
  let envelope: unknown;
  try {
    envelope = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `cannot parse task settlements JSON: invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const fail = (reason: string): never => {
    throw new Error(`cannot parse task settlements JSON: ${reason}`);
  };
  if (!isRecord(envelope)) {
    throw new Error(
      "cannot parse task settlements JSON: keyed summary envelope must be an object",
    );
  }
  for (const field of KEYED_ENVELOPE_FIELDS) {
    if (!(field in envelope)) {
      fail(`keyed summary envelope is missing field ${JSON.stringify(field)}`);
    }
  }
  for (const key of Object.keys(envelope)) {
    if (!(KEYED_ENVELOPE_FIELDS as readonly string[]).includes(key)) {
      fail(`keyed summary envelope has unknown field ${JSON.stringify(key)}`);
    }
  }
  if (envelope.v !== 1) {
    fail(
      `unsupported keyed summary version ${JSON.stringify(envelope.v)}`,
    );
  }
  if (typeof envelope.mac !== "string" || !MAC_HEX.test(envelope.mac)) {
    throw new Error(
      "cannot parse task settlements JSON: keyed summary envelope mac must be a 64-character lowercase hex string",
    );
  }
  const expectedMac = computeSummaryMac(
    envelope.summary as TaskSettlementsSummary,
    secret,
  );
  if (!constantTimeHexEqual(expectedMac, envelope.mac)) {
    fail("mac mismatch");
  }
  assertSummaryShape(envelope.summary, "cannot parse task settlements JSON");
  return envelope.summary as TaskSettlementsSummary;
}

/**
 * Render a task settlements summary as plain human-readable text — the
 * form for a log line or a terminal paste during reconciliation: a
 * caller that wants to eyeball a batch's quoted-vs-settled position
 * no longer has to hand-build the string or paste a JSON document
 * into a chat.
 *
 * The layout is the dataquest-side mirror of escrow's `renderReport`
 * (backlog #1096): a title line, a counts line, the three money
 * lines, the two exception rows, and a units line, in that fixed
 * order — so the same summary always renders the same bytes, and a
 * reader scanning two batches can compare line by line:
 *
 * ```text
 * Task settlements summary
 * Tasks: 6 (paid: 3)
 * Quoted total: 6500.00
 * Paid total: 16349.00
 * Gap: -9849.00 (overpaid)
 * Mismatched payouts: 1
 * Unquoted paid tasks: 1
 * Unquoted paid total: 10098.50
 * Amounts are integer minor units (cents).
 * ```
 *
 * Money figures go through {@link formatMinorUnits}, so `650000`
 * reads `6500.00` and `-984900` reads `-9849.00`; the gap carries its
 * meaning in parentheses — `(overpaid)` when the batch settled more
 * than it was quoted, `(underpaid)` when it settled less, `(balanced)`
 * when the two totals agree — because a bare negative gap is easy to
 * read backwards at 2 a.m. The counts and the exception rows are
 * always present, even when zero, so a zero batch reads as an
 * explicit all-zero position rather than a missing section.
 *
 * Before rendering, the summary is shape-checked with
 * {@link assertSummaryShape}: a non-object summary, a missing or
 * unknown field, a non-integer or unsafe-integer figure, a negative
 * count or total, a `gap` that does not equal
 * `quotedTotal - paidTotal`, or a count/total that contradicts
 * another field (`paid > tasks`, `mismatched > paid`,
 * `unquotedPaid > paid`, `unquotedPaidTotal > paidTotal`) throws
 * `cannot render task settlements summary: …` instead of emitting a
 * plausible-looking document.
 *
 * Honest limit, shared with the CSV/JSON renderers' import note but
 * stronger here: this is a display form, not an interchange form.
 * There is no parser back — the CSV and JSON renderers are the
 * round-trippable text forms — and reading figures off this text
 * does not re-verify the audit histories the summary claims to
 * summarize.
 *
 * Pure: the summary is only read, never mutated.
 */
export function renderTaskSettlements(
  summary: TaskSettlementsSummary,
): string {
  assertSummaryShape(summary, "cannot render task settlements summary");
  const gapNote =
    summary.gap < 0 ? "overpaid" : summary.gap > 0 ? "underpaid" : "balanced";
  return [
    "Task settlements summary",
    `Tasks: ${summary.tasks} (paid: ${summary.paid})`,
    `Quoted total: ${formatMinorUnits(summary.quotedTotal)}`,
    `Paid total: ${formatMinorUnits(summary.paidTotal)}`,
    `Gap: ${formatMinorUnits(summary.gap)} (${gapNote})`,
    `Mismatched payouts: ${summary.mismatched}`,
    `Unquoted paid tasks: ${summary.unquotedPaid}`,
    `Unquoted paid total: ${formatMinorUnits(summary.unquotedPaidTotal)}`,
    "Amounts are integer minor units (cents).",
  ].join("\n");
}

/**
 * Field-level difference between two task settlements summaries.
 * Only fields that moved are present: two identical summaries diff
 * to `{}`. Every comparison is an exact integer comparison — all
 * eight fields are integer minor units or counts (see
 * {@link TaskSettlementsSummary}), so there is no float tolerance
 * to disagree about, unlike escrow's `diffSettlementReports`, which
 * compares money at integer-cent precision because its figures are
 * raw floats. `gap` is its own entry, reported separately from
 * `quotedTotal` / `paidTotal`: a re-run that moves both totals by
 * the same amount leaves `gap` untouched and reports no
 * `gapChanged`, while a move in the gap alone — the summary's own
 * figures disagreeing with each other — is still visible.
 */
export interface TaskSettlementsSummaryDiff {
  tasksChanged?: { from: number; to: number };
  paidChanged?: { from: number; to: number };
  quotedTotalChanged?: { from: number; to: number };
  paidTotalChanged?: { from: number; to: number };
  gapChanged?: { from: number; to: number };
  mismatchedChanged?: { from: number; to: number };
  unquotedPaidChanged?: { from: number; to: number };
  unquotedPaidTotalChanged?: { from: number; to: number };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** One field's move, or `undefined` when the field did not move. */
function fieldDiff(
  from: number,
  to: number,
): { from: number; to: number } | undefined {
  return from === to ? undefined : { from, to };
}

/**
 * Compare two task settlements summaries and report what changed
 * between them — the reconciliation question ("what moved since the
 * summary I stored last night?") without hand-written field compares
 * that disagree about the gap. This is the dataquest-side mirror of
 * escrow's `diffSettlementReports` (backlog #1092), with the same
 * diff shape — `{ <field>Changed: { from, to } }` per moved field,
 * `{}` when nothing moved — and the same contract: a comparison,
 * not a validation.
 *
 * Two deliberate differences from the escrow mirror, both forced by
 * what the summary carries:
 *  - There is no identity guard. A `SettlementReport` carries an
 *    `escrowId` the escrow diff refuses to cross; a
 *    `TaskSettlementsSummary` carries no batch id at all, so there
 *    is nothing to compare identity on. Diffing summaries of two
 *    different batches is the caller's responsibility — the diff
 *    answers "what moved", never "are these the same batch".
 *  - There is no float tolerance. Every field is already an integer
 *    (minor units or a count), so exact comparison is the rule and
 *    a sub-cent noise entry can never appear.
 *
 * Pure: reads both summaries, never mutates them, and the diff is a
 * fresh object (its entries hold numbers, so there is nothing to
 * detach). This is a comparison, not a validation — it does not
 * re-check that either summary's `gap` equals
 * `quotedTotal - paidTotal`, that its cross-field figures are
 * self-consistent, or that its figures match any audit history;
 * run an untrusted input through the renderers/parsers when the
 * input itself is untrusted. The shape check still runs, though:
 * both inputs must be summaries at all (all eight fields present,
 * no unknown fields, every field a non-negative safe integer
 * except `gap`), so `{}` against `{}` no longer reports a false
 * "no change" and a `NaN` field no longer reports a phantom move
 * — the gap identity and the cross-field consistencies are the
 * only checks the diff leaves to the renderers/parsers
 * (backlog #1276).
 *
 *   const before = { tasks: 6, paid: 3, quotedTotal: 650000,
 *     paidTotal: 1634900, gap: -984900, mismatched: 1,
 *     unquotedPaid: 1, unquotedPaidTotal: 1009850 };
 *   const after = { ...before, paidTotal: 1635000, gap: -985000 };
 *   diffTaskSettlementsSummaries(before, after);
 *   // { paidTotalChanged: { from: 1634900, to: 1635000 },
 *   //   gapChanged: { from: -984900, to: -985000 } }
 *   // (The gap entry is the gap's own move: 650000 - 1635000 is
 *   // -985000, and no other field moved.)
 */
export function diffTaskSettlementsSummaries(
  a: TaskSettlementsSummary,
  b: TaskSettlementsSummary,
): TaskSettlementsSummaryDiff {
  if (!isRecord(a) || !isRecord(b)) {
    throw new Error(
      "invalid task settlements summary diff: both summaries must be objects",
    );
  }
  // Shape first: a non-summary must fail here rather than diffing
  // as "no change" (`{}` vs `{}`) or as a phantom move (`NaN`
  // never equals itself). Consistency is deliberately not checked —
  // the gap identity and the cross-field figures stay the
  // renderers'/parsers' job (backlog #1094, #1276).
  assertSummaryShape(a, "invalid task settlements summary diff", {
    checkConsistency: false,
  });
  assertSummaryShape(b, "invalid task settlements summary diff", {
    checkConsistency: false,
  });
  const diff: TaskSettlementsSummaryDiff = {};
  const tasks = fieldDiff(a.tasks, b.tasks);
  if (tasks !== undefined) diff.tasksChanged = tasks;
  const paid = fieldDiff(a.paid, b.paid);
  if (paid !== undefined) diff.paidChanged = paid;
  const quotedTotal = fieldDiff(a.quotedTotal, b.quotedTotal);
  if (quotedTotal !== undefined) diff.quotedTotalChanged = quotedTotal;
  const paidTotal = fieldDiff(a.paidTotal, b.paidTotal);
  if (paidTotal !== undefined) diff.paidTotalChanged = paidTotal;
  const gap = fieldDiff(a.gap, b.gap);
  if (gap !== undefined) diff.gapChanged = gap;
  const mismatched = fieldDiff(a.mismatched, b.mismatched);
  if (mismatched !== undefined) diff.mismatchedChanged = mismatched;
  const unquotedPaid = fieldDiff(a.unquotedPaid, b.unquotedPaid);
  if (unquotedPaid !== undefined) diff.unquotedPaidChanged = unquotedPaid;
  const unquotedPaidTotal = fieldDiff(
    a.unquotedPaidTotal,
    b.unquotedPaidTotal,
  );
  if (unquotedPaidTotal !== undefined) {
    diff.unquotedPaidTotalChanged = unquotedPaidTotal;
  }
  return diff;
}

/**
 * Field-level difference between two single-task settlement reports
 * of the same task. Only fields that moved are present: two
 * identical reports diff to `{}`. Every amount is already an integer
 * in minor units (see {@link TaskSettlementReport}), so every money
 * comparison is exact — there is no float tolerance to disagree
 * about. A field present on one side only is a move: a quote that
 * appeared, a payout reference that arrived, a `mismatch` that
 * appeared or vanished are all changes, even when the figures that
 * stayed put agree. `mismatch` compares by its three carried
 * figures (`quoted` / `paid` / `delta`), so a mismatch whose delta
 * moved by a cent reports, while a mismatch rebuilt with identical
 * figures does not.
 */
export interface TaskSettlementReportDiff {
  stateChanged?: { from: TaskState; to: TaskState };
  quotedChanged?: { from: number | undefined; to: number | undefined };
  paidChanged?: { from: number | undefined; to: number | undefined };
  remainingChanged?: { from: number | undefined; to: number | undefined };
  payoutRefChanged?: { from: string | undefined; to: string | undefined };
  mismatchChanged?: {
    from: PayoutMismatch | undefined;
    to: PayoutMismatch | undefined;
  };
  completeChanged?: { from: boolean; to: boolean };
}

/** One optional field's move, or `undefined` when the field did not move — presence itself is a move. */
function optionalFieldDiff<T>(
  from: T | undefined,
  to: T | undefined,
): { from: T | undefined; to: T | undefined } | undefined {
  return from === to ? undefined : { from, to };
}

/** Two mismatches are the same when all three carried figures agree exactly. */
function sameMismatch(a: PayoutMismatch, b: PayoutMismatch): boolean {
  return a.quoted === b.quoted && a.paid === b.paid && a.delta === b.delta;
}

/**
 * Compare two single-task settlement reports of the same task and
 * report what changed between them — the reconciliation question
 * ("what moved since the report I stored last night — an installment
 * landing, a re-run after a correction?") without hand-written field
 * compares that disagree about presence or float tolerance.
 *
 * The single-task mirror of escrow's `diffSettlementReports`
 * (backlog #1292), with the same diff shape — `{ <field>Changed: { from, to } }`
 * per moved field, `{}` when nothing moved — and the same contract:
 * a comparison, not a validation.
 *
 * Only `taskId` itself is not reported: it is the identity the two
 * reports must share, and reports of different tasks throw
 * `task settlement report diff failed: cannot diff reports of different tasks …`
 * — the same fail-fast identity rule escrow's diff uses for
 * `escrowId`, so diffing across tasks can never report nonsense as
 * if it were one task's evolution.
 *
 * Pure: reads both reports, never mutates them, and every object the
 * diff carries is a detached copy — mutating a carried `mismatch`
 * never touches the compared reports. This is a comparison, not a
 * validation — it does not re-check that either report's `remaining`
 * equals `quoted - paid`, that its `mismatch` is present exactly
 * when the amounts differ, or that its figures match any audit
 * history; run a report through `buildTaskSettlementReport` (or its
 * history through `verifyHistoryChain`) when the input itself is
 * untrusted. Both inputs are shape-checked first (the single-report
 * mirror of escrow #1293): a non-report must fail here rather than
 * diffing as "no change" (`undefined === undefined`) or as a
 * phantom move, and a record-shaped but field-missing input must not
 * reach the field compares as a bare TypeError. Consistency is
 * deliberately not checked — the arithmetic stays the builders' /
 * parsers' job.
 *
 *   const before = buildTaskSettlementReport(task);
 *   // One PARTIAL_PAYOUT of 70 has already landed on this
 *   // PAYOUT_PENDING task; a second installment of 30 closes the
 *   // quoted balance.
 *   task.dispatch("PARTIAL_PAYOUT", { actor: "system", payoutAmount: 30 });
 *   const after = buildTaskSettlementReport(task);
 *   diffTaskSettlementReport(before, after);
 *   // { paidChanged: { from: 7000, to: 10000 },
 *   //   remainingChanged: { from: 3000, to: 0 } }
 *   // (The quote did not move; the second installment closed the
 *   // balance. `complete` did not move either — the task is still
 *   // `PAYOUT_PENDING` until the closing `PAYOUT_COMPLETE`.)
 */
export function diffTaskSettlementReport(
  a: TaskSettlementReport,
  b: TaskSettlementReport,
): TaskSettlementReportDiff {
  if (!isRecord(a) || !isRecord(b)) {
    throw new Error(
      "invalid task settlement report diff: both reports must be objects",
    );
  }
  // Shape first: a non-report must fail here rather than diffing
  // as "no change" (`undefined === undefined`) or as a phantom move,
  // and a record-shaped but field-missing input must not reach the
  // field compares as a bare TypeError. Consistency is deliberately
  // not checked — the arithmetic stays the builders' / parsers' job
  // (backlog #1292 mirror, #1293).
  assertTaskSettlementReportShape(a, "invalid task settlement report diff");
  assertTaskSettlementReportShape(b, "invalid task settlement report diff");
  if (a.taskId !== b.taskId) {
    throw new Error(
      `task settlement report diff failed: cannot diff reports of different tasks (${JSON.stringify(a.taskId)} vs ${JSON.stringify(b.taskId)})`,
    );
  }
  const diff: TaskSettlementReportDiff = {};
  if (a.state !== b.state) {
    diff.stateChanged = { from: a.state, to: b.state };
  }
  const quoted = optionalFieldDiff(a.quoted, b.quoted);
  if (quoted !== undefined) diff.quotedChanged = quoted;
  const paid = optionalFieldDiff(a.paid, b.paid);
  if (paid !== undefined) diff.paidChanged = paid;
  const remaining = optionalFieldDiff(a.remaining, b.remaining);
  if (remaining !== undefined) diff.remainingChanged = remaining;
  const payoutRef = optionalFieldDiff(a.payoutRef, b.payoutRef);
  if (payoutRef !== undefined) diff.payoutRefChanged = payoutRef;
  if (
    (a.mismatch === undefined) !== (b.mismatch === undefined) ||
    (a.mismatch !== undefined &&
      b.mismatch !== undefined &&
      !sameMismatch(a.mismatch, b.mismatch))
  ) {
    diff.mismatchChanged = {
      from: a.mismatch === undefined ? undefined : { ...a.mismatch },
      to: b.mismatch === undefined ? undefined : { ...b.mismatch },
    };
  }
  if (a.complete !== b.complete) {
    diff.completeChanged = { from: a.complete, to: b.complete };
  }
  return diff;
}

/**
 * Per-task outcome of a batch settlement-report transport: exactly one of
 * `report` / `error` is set — the dataquest-side mirror of escrow's
 * `SettlementReportResult` (backlog #1623), for the same reason: a batch
 * built by driving {@link buildTaskSettlementReport} per task records a
 * per-task failure as `{ taskId, error }` (the caught error's message)
 * instead of aborting the whole file, so one un-settleable task never
 * blocks the day-end batch.
 */
export type TaskSettlementReportResult =
  | { taskId: string; report: TaskSettlementReport; error?: undefined }
  | { taskId: string; report?: undefined; error: string };

/**
 * Canonical JSON for settlement-report NDJSON lines: object keys sorted
 * recursively (so a JSON round-trip that reorders keys still
 * re-exports byte-identically), array order preserved, primitives via
 * `JSON.stringify`. A non-JSON value (notably `undefined`, which
 * `JSON.stringify` would silently drop) throws instead of being
 * silently normalized — an export that silently altered a report
 * would be worse than no export. Same semantics as the sibling
 * {@link canonicalJsonForSummaryMac} and escrow's
 * `canonicalJsonForSettlementReports`.
 */
function canonicalJsonForTaskSettlementReports(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(
        "Task settlement reports: cannot canonicalize a non-finite number for NDJSON",
      );
    }
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJsonForTaskSettlementReports(entry)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalJsonForTaskSettlementReports(record[key])}`,
      )
      .join(",")}}`;
  }
  throw new Error(
    `Task settlement reports: cannot canonicalize a non-JSON value of type ${typeof value} for NDJSON`,
  );
}

/**
 * Envelope fields of one {@link TaskSettlementReportResult} line: exactly
 * `taskId` plus exactly one of `report` / `error`. Anything else is a
 * caller bug or a tampered line, never a result this library minted.
 */
const TASK_SETTLEMENT_REPORT_RESULT_FIELDS: ReadonlySet<string> = new Set([
  "taskId",
  "report",
  "error",
]);

/**
 * Fields of one {@link TaskSettlementReport}: the three always-present
 * fields (`taskId`, `state`, `complete`) plus the five optional ones
 * (`quoted`, `paid`, `remaining`, `payoutRef`, `mismatch`).
 */
const TASK_SETTLEMENT_REPORT_FIELDS: ReadonlySet<string> = new Set([
  "taskId",
  "state",
  "quoted",
  "paid",
  "remaining",
  "payoutRef",
  "mismatch",
  "complete",
]);

/** Fields of a {@link PayoutMismatch} carried on a report. */
const PAYOUT_MISMATCH_FIELDS: ReadonlySet<string> = new Set([
  "quoted",
  "paid",
  "delta",
]);

/** Every {@link TaskState} value, for the report shape check. */
const TASK_STATES: ReadonlySet<string> = new Set([
  "DRAFT",
  "OPEN",
  "ACCEPTED",
  "CAPTURING",
  "SUBMITTED",
  "IN_REVIEW",
  "APPROVED",
  "PAYOUT_PENDING",
  "PAID",
  "REJECTED",
  "DISPUTED",
  "SPLIT_SETTLED",
  "ABANDONED",
  "EXPIRED",
]);

/**
 * Validate one batch-result envelope: a record with only the
 * {@link TASK_SETTLEMENT_REPORT_RESULT_FIELDS} keys, a non-empty
 * `taskId` under the same cap the task constructor enforces, exactly
 * one of `report` / `error`, and — for a failure entry — a non-empty
 * string `error` (the caught error's message, as a batch builder
 * records it). Every failure throws `<prefix>: …`. The report
 * payload itself is checked by
 * {@link assertTaskSettlementReportShape} /
 * {@link assertTaskSettlementReportArithmetic}, not here.
 */
function assertTaskSettlementReportResultEnvelope(
  result: unknown,
  prefix: string,
): asserts result is TaskSettlementReportResult {
  const fail = (reason: string): never => {
    throw new Error(`${prefix}: ${reason}`);
  };
  if (!isRecord(result)) {
    fail(
      `result must be an object { taskId, report } or { taskId, error }, got ${result === null ? "null" : Array.isArray(result) ? "array" : typeof result}`,
    );
  }
  // TS does not narrow on the `never`-returning arrow `fail()` above
  // (the same quirk escrow's `assertSettlementReportResultEnvelope`
  // hits), so the record is cast explicitly, as `assertSummaryShape`
  // does.
  const r = result as Record<string, unknown>;
  for (const key of Object.keys(r)) {
    if (!TASK_SETTLEMENT_REPORT_RESULT_FIELDS.has(key)) {
      fail(`unknown field ${JSON.stringify(key)}`);
    }
  }
  // Direct `throw` here, not the `fail()` arrow: TS does not narrow
  // `unknown` across a `never`-returning arrow call, so the length
  // check below would not see `taskId` as a string.
  const taskId: unknown = r.taskId;
  if (typeof taskId !== "string" || taskId.length === 0) {
    throw new Error(`${prefix}: taskId must be a non-empty string`);
  }
  if (taskId.length > MAX_TASK_ID_LENGTH) {
    throw new Error(
      `${prefix}: taskId must be at most ${MAX_TASK_ID_LENGTH} characters, got ${taskId.length}`,
    );
  }
  const hasReport = r.report !== undefined;
  const hasError = r.error !== undefined;
  if (hasReport === hasError)
    fail("result must carry exactly one of report or error");
  const error: unknown = r.error;
  if (hasError && (typeof error !== "string" || error.length === 0)) {
    throw new Error(
      `${prefix}: error must be a non-empty string when present`,
    );
  }
}

/**
 * Validate the structural shape of one {@link TaskSettlementReport}
 * before it is serialized (or after it is parsed back): a record with
 * only the {@link TASK_SETTLEMENT_REPORT_FIELDS} keys, the three
 * always-present fields (`taskId`, `state`, `complete`) present and
 * well-typed, and every optional field well-typed when present —
 * `quoted` / `paid` / `remaining` safe integers in minor units
 * (`quoted` and `paid` never negative; `remaining` may be negative,
 * an overpayment), `payoutRef` a non-empty string under the same cap
 * `dispatch()` enforces, `mismatch` exactly `{ quoted, paid, delta }`
 * of finite numbers, `complete` a boolean. Unknown or missing fields
 * fail closed: a report with a field the builder never writes is not
 * a report this library can carry, and a missing `complete` would
 * leave the settlement verdict unstated. Every failure throws
 * `<prefix>: …`.
 *
 * This is shape only — the money figures are checked against each
 * other by {@link assertTaskSettlementReportArithmetic}, not here.
 */
function assertTaskSettlementReportShape(
  report: unknown,
  prefix: string,
): asserts report is TaskSettlementReport {
  const fail = (reason: string): never => {
    throw new Error(`${prefix}: ${reason}`);
  };
  if (!isRecord(report)) {
    fail(
      `report must be an object, got ${report === null ? "null" : Array.isArray(report) ? "array" : typeof report}`,
    );
  }
  const r = report as Record<string, unknown>;
  for (const key of Object.keys(r)) {
    if (!TASK_SETTLEMENT_REPORT_FIELDS.has(key)) {
      fail(`unknown field ${JSON.stringify(key)}`);
    }
  }
  for (const field of ["taskId", "state", "complete"] as const) {
    if (!(field in r)) {
      fail(`missing field ${JSON.stringify(field)}`);
    }
  }
  const taskId: unknown = r.taskId;
  if (typeof taskId !== "string" || taskId.length === 0) {
    throw new Error(`${prefix}: taskId must be a non-empty string`);
  }
  if (taskId.length > MAX_TASK_ID_LENGTH) {
    throw new Error(
      `${prefix}: taskId must be at most ${MAX_TASK_ID_LENGTH} characters, got ${taskId.length}`,
    );
  }
  const state: unknown = r.state;
  if (typeof state !== "string" || !TASK_STATES.has(state)) {
    throw new Error(
      `${prefix}: state must be a TaskState, got ${JSON.stringify(state)}`,
    );
  }
  for (const field of ["quoted", "paid", "remaining"] as const) {
    const value: unknown = r[field];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isSafeInteger(value)) {
      fail(
        `${field} must be a safe integer, got ${
          typeof value === "number" ? String(value) : JSON.stringify(value)
        }`,
      );
    }
    if (field !== "remaining" && (value as number) < 0) {
      fail(`${field} must not be negative, got ${value}`);
    }
  }
  const payoutRef: unknown = r.payoutRef;
  if (payoutRef !== undefined) {
    if (typeof payoutRef !== "string" || payoutRef.length === 0) {
      throw new Error(
        `${prefix}: payoutRef must be a non-empty string when present`,
      );
    }
    if (payoutRef.length > MAX_PAYOUT_REF_LENGTH) {
      throw new Error(
        `${prefix}: payoutRef must be at most ${MAX_PAYOUT_REF_LENGTH} characters, got ${payoutRef.length}`,
      );
    }
  }
  const mismatch: unknown = r.mismatch;
  if (mismatch !== undefined) {
    if (!isRecord(mismatch)) {
      fail(
        `mismatch must be an object { quoted, paid, delta }, got ${mismatch === null ? "null" : Array.isArray(mismatch) ? "array" : typeof mismatch}`,
      );
    }
    // TS does not narrow on the `never`-returning arrow `fail()` above
    // (the same quirk escrow's envelope check hits), so the record is
    // cast explicitly.
    const m = mismatch as Record<string, unknown>;
    for (const key of Object.keys(m)) {
      if (!PAYOUT_MISMATCH_FIELDS.has(key)) {
        fail(`mismatch has unknown field ${JSON.stringify(key)}`);
      }
    }
    for (const field of PAYOUT_MISMATCH_FIELDS) {
      if (!(field in m)) {
        fail(`mismatch is missing field ${JSON.stringify(field)}`);
      }
      const value: unknown = m[field];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail(
          `mismatch.${field} must be a finite number, got ${
            typeof value === "number" ? String(value) : JSON.stringify(value)
          }`,
        );
      }
    }
  }
  if (typeof r.complete !== "boolean") {
    fail(
      `complete must be a boolean, got ${JSON.stringify(r.complete)}`,
    );
  }
}

/**
 * Recompute the settlement arithmetic a {@link TaskSettlementReport}
 * carries and fail closed when the carried figures disagree with the
 * recomputation — the `remainingOwed()` identity, in the report's own
 * minor units: `remaining` is present exactly when both `quoted` and
 * `paid` are, and then it must equal `quoted - paid`; a `mismatch`
 * is present exactly when the task is `PAID`, both amounts were
 * recorded, and they differ — and then its `delta` must equal
 * `(paid - quoted) / 100` and its `quoted` / `paid` must convert
 * back to the report's minor-unit figures through the same
 * {@link toMinorUnits} rule the builder uses (so a legacy sub-cent
 * pair — `mismatch.paid: 100.004` against `paid: 10000` — still
 * passes, while a tampered cent does not). Every figure the builder
 * mints satisfies this by construction, so a report that fails here
 * was hand-built or tampered with, not built by this library.
 *
 * This is deliberately stricter than
 * {@link assertTaskSettlementReportShape} (and than
 * `parseTaskSettlementsJson`, which accepts any structurally
 * consistent summary): the NDJSON transport is the batch-audit hop,
 * and a batch file whose balances do not add up must fail at the
 * boundary instead of flowing into a reconciliation total as
 * plausible-looking figures. It is still structural, not a
 * re-verification of the audit chain — a hand-built report whose
 * figures happen to add up still imports, and chain verification
 * still belongs to `verifyHistoryChain` over the task's own history.
 * The import does additionally cross-check
 * the envelope `taskId` against the report's own `taskId` (in
 * `taskSettlementReportsFromNdjson`, after this recomputation):
 * a line whose envelope names one task and whose report names
 * another is rejected at the boundary instead of being filed
 * under the wrong task. Escrow's NDJSON still keeps the old
 * boundary — each side validated on its own (backlog #1652).
 *
 * Runs after {@link assertTaskSettlementReportShape}, so every field
 * read here is already known to be well-typed. Every failure throws
 * `<prefix>: …`.
 */
function assertTaskSettlementReportArithmetic(
  report: TaskSettlementReport,
  prefix: string,
): void {
  const fail = (reason: string): never => {
    throw new Error(`${prefix}: ${reason}`);
  };
  const hasQuoted = report.quoted !== undefined;
  const hasPaid = report.paid !== undefined;
  if (hasQuoted && hasPaid) {
    const expected = (report.quoted as number) - (report.paid as number);
    if (report.remaining === undefined) {
      fail(
        `remaining is missing: quoted ${report.quoted} and paid ${report.paid} were both recorded, so remaining must be ${expected}`,
      );
    }
    if (report.remaining !== expected) {
      fail(
        `remaining ${report.remaining} does not match quoted ${report.quoted} minus paid ${report.paid} (recomputed ${expected})`,
      );
    }
  } else if (report.remaining !== undefined) {
    fail(
      `remaining ${report.remaining} is present without both quoted and paid recorded (quoted is ${hasQuoted ? "recorded" : "missing"}, paid is ${hasPaid ? "recorded" : "missing"})`,
    );
  }
  if (report.mismatch !== undefined) {
    const mismatch = report.mismatch;
    if (report.state !== "PAID") {
      fail(
        `mismatch is present but the task is ${report.state}: only a PAID task carries a mismatch`,
      );
    }
    if (!hasQuoted || !hasPaid) {
      fail(
        "mismatch is present without both quoted and paid recorded: a mismatch compares two amounts",
      );
    }
    const quoted = report.quoted as number;
    const paid = report.paid as number;
    if (paid === quoted) {
      fail(
        "mismatch is present but quoted and paid are equal: an exactly-settled task carries no mismatch",
      );
    }
    const expectedDelta = (paid - quoted) / 100;
    if (mismatch.delta !== expectedDelta) {
      fail(
        `mismatch.delta ${mismatch.delta} does not match (paid ${paid} - quoted ${quoted}) / 100 (recomputed ${expectedDelta})`,
      );
    }
    for (const [field, minorUnits] of [
      ["quoted", quoted],
      ["paid", paid],
    ] as const) {
      // IIFE so the conversion failure becomes a prefixed validation
      // error without a try/catch assignment TS cannot prove definite.
      const converted = ((): number => {
        try {
          return toMinorUnits(mismatch[field] as number);
        } catch (err) {
          throw new Error(
            `${prefix}: mismatch.${field} ${JSON.stringify(mismatch[field])} cannot be converted to minor units: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      })();
      if (converted !== minorUnits) {
        fail(
          `mismatch.${field} ${mismatch[field]} converts to ${converted} minor units, not the reported ${field} ${minorUnits}`,
        );
      }
    }
  } else if (
    report.state === "PAID" &&
    hasQuoted &&
    hasPaid &&
    report.paid !== report.quoted
  ) {
    fail(
      `mismatch is missing: a PAID task with quoted ${report.quoted} and paid ${report.paid} always carries a mismatch`,
    );
  }
}

/**
 * Export a batch of task settlement-report results as NDJSON: one
 * canonical JSON object per line, line order = batch order — the
 * "one report per line" counterpart to the history NDJSON
 * (`historyToNdjson` / `historyFromNdjson`), for shipping a whole
 * day-end batch to a log pipeline or an auditor instead of one
 * report at a time. A success entry is `{ taskId, report }`, a
 * failure entry is `{ taskId, error }` — exactly the
 * {@link TaskSettlementReportResult} shape a batch built by driving
 * {@link buildTaskSettlementReport} per task returns, so a batch
 * built by the library exports without reshaping.
 *
 * Each line is canonical JSON (object keys sorted recursively), so
 * the export is byte-stable: export → import → export yields the
 * identical string, whatever key order the caller's objects happened
 * to carry. Every line ends with `\n`, including the last one. An
 * empty batch exports to the empty string, the same rule the history
 * NDJSON uses for an empty history.
 *
 * Before serializing, every entry is validated: the envelope by
 * {@link assertTaskSettlementReportResultEnvelope} and a success
 * entry's report by {@link assertTaskSettlementReportShape} plus the
 * settlement-arithmetic recomputation — a malformed or internally
 * inconsistent report throws
 * `cannot render task settlement reports as NDJSON: …` instead of
 * producing a file the import would refuse. The input batch is only
 * read, never mutated, and the caller keeps its own key order: the
 * canonical form is computed per line, not by reordering the input.
 */
export function taskSettlementReportsToNdjson(
  results: readonly TaskSettlementReportResult[],
): string {
  if (!Array.isArray(results)) {
    throw new Error(
      `invalid taskSettlementReportsToNdjson: results must be an array, got ${results === null ? "null" : typeof results}`,
    );
  }
  if (results.length === 0) return "";
  const lines: string[] = [];
  for (const result of results) {
    assertTaskSettlementReportResultEnvelope(
      result,
      "cannot render task settlement reports as NDJSON",
    );
    if (result.report !== undefined) {
      assertTaskSettlementReportShape(
        result.report,
        "cannot render task settlement reports as NDJSON",
      );
      assertTaskSettlementReportArithmetic(
        result.report,
        "cannot render task settlement reports as NDJSON",
      );
    }
    lines.push(canonicalJsonForTaskSettlementReports(result));
  }
  return lines.join("\n") + "\n";
}

/**
 * Parse NDJSON text back into a batch of task settlement-report
 * results — the inverse of {@link taskSettlementReportsToNdjson}, for
 * the receiving end of the batch-audit hop: an auditor that received
 * a day-end file gets the typed results back without hand-writing a
 * parser per line.
 *
 * Strict in the same way the history NDJSON import is:
 *  - empty or whitespace-only input throws — unlike an empty batch
 *    *value*, an empty NDJSON *document* is a truncated or missing
 *    file, not a file of zero reports (same choice as
 *    `historyFromNdjson`);
 *  - a line that is not valid JSON throws naming its 1-based physical
 *    line number (`invalid ndjson: line 7: not valid JSON`);
 *  - each parsed line is envelope-checked (unknown fields, a missing
 *    or overlong `taskId`, both or neither of `report` / `error`,
 *    a non-string `error`) and a success line's report goes through
 *    the same shape check the renderer applies plus the
 *    settlement-arithmetic recomputation — a tampered amount (a
 *    `paid` or `remaining` that no longer adds up, a `mismatch`
 *    whose delta no longer matches) throws
 *    `invalid ndjson: line N: …` instead of being repaired;
 *  - a repeated `taskId` throws naming the line — a batch never
 *    contains two reports for one task (the same rule the batch
 *    summarizers apply), so a duplicated line would double-count in
 *    summaries;
 *  - a success line's envelope `taskId` must match the report's
 *    own `taskId` — a line whose envelope names one task and whose
 *    report names another throws
 *    `invalid ndjson: line N: envelope taskId "A" does not match
 *    report taskId "B"` instead of filing the figures under the
 *    wrong task; a failure entry carries no report, so it is
 *    unaffected;
 *  - CRLF input is accepted: a trailing `\r` is stripped from each
 *    line before parsing. Blank lines are skipped, and line numbers
 *    always count physical lines.
 *
 * Honest limit, shared with `parseTaskSettlementsJson`: this is
 * structural validation plus settlement-arithmetic recomputation
 * only. Importing a report does not re-verify the audit chain it
 * claims to summarize — a hand-built document whose figures happen
 * to add up still parses — and chain verification still belongs to
 * `verifyHistoryChain` over the task's own history, not to this
 * import.
 *
 * Pure: the input string is only read, never mutated, and the
 * returned results are fresh objects (a second parse of the same
 * text yields independent copies).
 */
export function taskSettlementReportsFromNdjson(
  text: string,
): TaskSettlementReportResult[] {
  if (typeof text !== "string") {
    throw new Error("invalid ndjson: input must be a string");
  }
  const values: unknown[] = [];
  const lineOf: number[] = []; // lineOf[entryIndex] = 1-based line number
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    if (rawLine === undefined) continue;
    const line = rawLine.replace(/\r$/, "").trim();
    if (line === "") continue;
    try {
      values.push(JSON.parse(line));
    } catch {
      throw new Error(`invalid ndjson: line ${i + 1}: not valid JSON`);
    }
    lineOf.push(i + 1);
  }
  if (values.length === 0) {
    throw new Error(
      "invalid ndjson: input is empty (no task settlement reports)",
    );
  }
  const seen = new Set<string>();
  const results: TaskSettlementReportResult[] = [];
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    const lineNo = lineOf[i] ?? i + 1;
    const prefix = `invalid ndjson: line ${lineNo}`;
    assertTaskSettlementReportResultEnvelope(value, prefix);
    const result = value as TaskSettlementReportResult;
    if (seen.has(result.taskId)) {
      throw new Error(
        `${prefix}: duplicate taskId ${JSON.stringify(result.taskId)} in batch: taskIds must be unique within a batch (a repeated task would produce two identical reports and double-count in summaries)`,
      );
    }
    seen.add(result.taskId);
    if (result.report !== undefined) {
      assertTaskSettlementReportShape(result.report, prefix);
      assertTaskSettlementReportArithmetic(result.report, prefix);
      if (result.report.taskId !== result.taskId) {
        throw new Error(
          `${prefix}: envelope taskId ${JSON.stringify(result.taskId)} does not match report taskId ${JSON.stringify(result.report.taskId)}`,
        );
      }
    }
    results.push(result);
  }
  return results;
}

/**
 * The keyed (MAC-authenticated) form of one task's settlement report
 * as rendered by {@link renderTaskSettlementReportJson} with an
 * `auditSecret`: the report plus a version tag and an HMAC-SHA256
 * hex digest over the canonical JSON of the report. The shape
 * mirrors the keyed summary envelope
 * ({@link KeyedTaskSettlementsSummaryJson}) and escrow's keyed
 * single-report envelope: `{ v: 1, report, mac }`, with the version
 * outside the MAC coverage and the secret never in the text.
 */
export interface KeyedTaskSettlementReportJson {
  v: 1;
  report: TaskSettlementReport;
  mac: string;
}

/** The keyed report envelope fields, in the order they are written. */
const KEYED_REPORT_ENVELOPE_FIELDS = ["v", "report", "mac"] as const;

/**
 * HMAC-SHA256 (hex) over the canonical JSON of one report — the same
 * canonical form the plain renderer writes
 * ({@link canonicalJsonForTaskSettlementReports}), so a reordered
 * document still carries the same MAC. A string secret and a `Buffer`
 * holding the same bytes produce the same MAC.
 */
function computeReportMac(
  report: unknown,
  secret: AuditSecret,
): string {
  return createHmac("sha256", secret)
    .update(canonicalJsonForTaskSettlementReports(report), "utf8")
    .digest("hex");
}

/**
 * Render one task's settlement report as JSON — the text form for
 * the API/storage hop, the single-report mirror of the batch NDJSON
 * (`taskSettlementReportsToNdjson`) and of escrow's
 * `renderReportJson` (backlog #1649): a caller that stored a report
 * with this function gets a document whose fields are numbers, not
 * strings, so a consumer parsing it gets `9000`, not `"9000"`.
 *
 * The text is canonical JSON (object keys sorted recursively via
 * {@link canonicalJsonForTaskSettlementReports}), so rendering the
 * same report twice is byte-identical whatever key order the
 * caller's object carried — and a parsed report re-renders
 * byte-identically through this function. Before rendering, the
 * report is shape-checked with
 * {@link assertTaskSettlementReportShape} plus the settlement
 * arithmetic recomputation
 * ({@link assertTaskSettlementReportArithmetic}): a malformed or
 * internally inconsistent report throws
 * `cannot render task settlement report JSON: …` instead of
 * becoming a plausible-looking JSON document — `JSON.stringify`
 * turns `Infinity` / `NaN` into `null` without complaint, so a
 * non-finite figure would otherwise leave this function as a
 * plausible-looking `null` and corrupt a downstream import. An
 * explicit `undefined` optional field is dropped the way
 * `JSON.stringify` drops it, so a caller-built report with
 * `quoted: undefined` renders identically to the builder's.
 *
 * Keyed mode: pass `{ auditSecret }` (`opts` is
 * {@link AuditChainOptions}, the same shape the hash-chain functions
 * and the keyed summary take) and the report is wrapped in an
 * HMAC-SHA256 envelope instead — `{ v: 1, report, mac }`, where
 * `mac` is the hex digest over the canonical JSON of the report
 * (keys sorted, so a reordered document still carries the same
 * MAC). The secret is a non-empty string or `Buffer` and is never
 * written into the text; an empty or mistyped secret is a
 * configuration error, thrown before anything is rendered. Without
 * `auditSecret` the plain form above is rendered, exactly as
 * before. This is the keyed second step escrow went through
 * (`renderReportJson` plain first, keyed second, backlog #1634 →
 * #1646; here #1649 → #1657).
 *
 * Honest limit, shared with the NDJSON transport: this is
 * structural validation plus settlement-arithmetic recomputation
 * only. Importing a report does not re-verify the audit chain it
 * claims to summarize — a hand-built report whose figures happen
 * to add up still parses — and chain verification still belongs to
 * `verifyHistoryChain` over the task's own history, not to this
 * import.
 *
 * Pure: the report is only read, never mutated.
 */
export function renderTaskSettlementReportJson(
  report: TaskSettlementReport,
  opts?: AuditChainOptions,
): string {
  const secret = opts?.auditSecret;
  if (secret !== undefined) {
    assertSettlementMacSecret(
      secret,
      "cannot render task settlement report JSON",
    );
  }
  assertTaskSettlementReportShape(
    report,
    "cannot render task settlement report JSON",
  );
  assertTaskSettlementReportArithmetic(
    report,
    "cannot render task settlement report JSON",
  );
  // `JSON.parse(JSON.stringify(...))` drops explicit `undefined`
  // fields the way the plain renderer does, so a report the shape
  // check accepts never fails canonicalization here; the canonical
  // string is then deterministic regardless of the caller's key
  // order.
  const normalized = JSON.parse(JSON.stringify(report)) as unknown;
  if (secret === undefined) {
    return canonicalJsonForTaskSettlementReports(normalized);
  }
  // Rebuild the report in canonical key order, as the plain form
  // writes it, so the envelope is the same bytes for the same
  // report whatever key order the caller's object carried.
  const ordered = JSON.parse(
    canonicalJsonForTaskSettlementReports(normalized),
  ) as TaskSettlementReport;
  const keyed: KeyedTaskSettlementReportJson = {
    v: 1,
    report: ordered,
    mac: computeReportMac(ordered, secret),
  };
  return JSON.stringify(keyed);
}

/**
 * Parse one task's settlement report back from JSON — the inverse
 * of {@link renderTaskSettlementReportJson}, for the receiving end
 * of the API/storage hop: a caller that stored a report with
 * `renderTaskSettlementReportJson` gets a typed report back without
 * hand-writing a parser for each field.
 *
 * The check is exactly the shape check `renderTaskSettlementReportJson`
 * applies, in the other direction, plus the same settlement
 * arithmetic recomputation: unparseable text, a JSON value that is
 * not a report object, an unknown or missing field, a non-integer
 * or unsafe-integer figure (including `null`, which is what a
 * non-finite figure becomes after a plain `JSON.stringify`, and
 * `1e999`, which `JSON.parse` reads as `Infinity`), a `remaining`
 * that does not equal `quoted - paid`, or a `mismatch` whose
 * `delta` does not match `(paid - quoted) / 100` — or that is
 * present when it should not be, or missing when the task is an
 * under- or overpaid `PAID` task — all throw
 * `cannot parse task settlement report JSON: …` instead of
 * returning a plausible-looking half-report. A parsed report
 * re-renders byte-identically through
 * `renderTaskSettlementReportJson`.
 *
 * Honest limit, shared with `renderTaskSettlementReportJson`: this
 * is structural validation plus settlement-arithmetic recomputation
 * only. Importing a report does not re-verify the audit chain it
 * claims to summarize.
 *
 * Keyed mode: pass `{ auditSecret }` (`opts` is
 * {@link AuditChainOptions}, the same shape the hash-chain functions
 * and the keyed summary take) and the input must be the keyed
 * envelope `renderTaskSettlementReportJson` writes with the same
 * secret — `{ v: 1, report, mac }`. The envelope is checked before
 * any report parsing (exactly the three fields, `v` exactly `1`,
 * `mac` a 64-character lowercase hex string), the MAC is compared
 * in constant time against the HMAC-SHA256 of the canonical JSON
 * of the enclosed report, and only then is the enclosed report run
 * through the shape check and arithmetic recomputation above — so
 * a correctly-signed but arithmetically wrong report still reports
 * an arithmetic error, never a silent accept. A wrong secret, a
 * missing secret, a tampered report or MAC, a non-`1` version, or
 * any extra envelope field (including a smuggled secret) all throw
 * `cannot parse task settlement report JSON: …`. The two forms
 * never accept each other: a keyed document parsed without a
 * secret fails the shape check on its envelope fields, and a plain
 * document parsed with a secret fails the envelope check — a
 * signed import cannot silently downgrade to the unkeyed form. The
 * MAC authenticates the document; it does not re-verify the audit
 * chain the report claims to summarize.
 *
 * Pure: the input string is only read, never mutated, and the
 * returned report is a fresh object (a second parse of the same
 * text yields an independent copy).
 */
export function parseTaskSettlementReportJson(
  text: string,
  opts?: AuditChainOptions,
): TaskSettlementReport {
  const secret = opts?.auditSecret;
  if (secret !== undefined) {
    assertSettlementMacSecret(
      secret,
      "cannot parse task settlement report JSON",
    );
  }
  if (typeof text !== "string") {
    throw new Error(
      "cannot parse task settlement report JSON: input must be a JSON string",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(
      `cannot parse task settlement report JSON: invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (secret === undefined) {
    assertTaskSettlementReportShape(
      parsed,
      "cannot parse task settlement report JSON",
    );
    assertTaskSettlementReportArithmetic(
      parsed,
      "cannot parse task settlement report JSON",
    );
    return parsed;
  }
  const fail = (reason: string): never => {
    throw new Error(`cannot parse task settlement report JSON: ${reason}`);
  };
  if (!isRecord(parsed)) {
    fail("keyed report envelope must be an object");
  }
  const envelope = parsed as Record<string, unknown>;
  for (const field of KEYED_REPORT_ENVELOPE_FIELDS) {
    if (!(field in envelope)) {
      fail(`keyed report envelope is missing field ${JSON.stringify(field)}`);
    }
  }
  for (const key of Object.keys(envelope)) {
    if (!(KEYED_REPORT_ENVELOPE_FIELDS as readonly string[]).includes(key)) {
      fail(`keyed report envelope has unknown field ${JSON.stringify(key)}`);
    }
  }
  if (envelope.v !== 1) {
    fail(`unsupported keyed report version ${JSON.stringify(envelope.v)}`);
  }
  if (typeof envelope.mac !== "string" || !MAC_HEX.test(envelope.mac)) {
    fail(
      "keyed report envelope mac must be a 64-character lowercase hex string",
    );
  }
  let expectedMac: string;
  try {
    expectedMac = computeReportMac(envelope.report, secret);
  } catch {
    // A report that cannot be canonicalized (e.g. a `1e999` figure
    // JSON.parse read as Infinity) can never carry a valid MAC —
    // that is a mismatch, not a canonicalization error to leak.
    fail("mac mismatch");
  }
  if (!constantTimeHexEqual(expectedMac!, envelope.mac as string)) {
    fail("mac mismatch");
  }
  assertTaskSettlementReportShape(
    envelope.report,
    "cannot parse task settlement report JSON",
  );
  assertTaskSettlementReportArithmetic(
    envelope.report,
    "cannot parse task settlement report JSON",
  );
  return envelope.report as TaskSettlementReport;
}

/**
 * The single-task settlement report as carried by
 * {@link renderTaskSettlementReportCsv} — the whole
 * {@link TaskSettlementReport}, nothing less. Unlike escrow's
 * `SettlementReportCsv`, which is a subset of its report, this CSV
 * carries every field (the nested `mismatch` flattened into three
 * columns), so a parsed value is the full report and re-renders
 * byte-identically; no field is ever invented on import.
 */
export type TaskSettlementReportCsv = TaskSettlementReport;

/**
 * The canonical column order for the single-report CSV — the
 * declaration order of {@link TaskSettlementReport}, with the nested
 * `mismatch` flattened into `mismatchQuoted` / `mismatchPaid` /
 * `mismatchDelta` where `mismatch` itself sits. Both directions
 * require exactly this header, so a report rendered twice is
 * byte-identical and a parsed report re-renders byte-identically.
 */
const REPORT_CSV_FIELDS = [
  "taskId",
  "state",
  "quoted",
  "paid",
  "remaining",
  "payoutRef",
  "mismatchQuoted",
  "mismatchPaid",
  "mismatchDelta",
  "complete",
] as const;

const REPORT_CSV_HEADER = REPORT_CSV_FIELDS.join(",");

/** The keyed CSV MAC trailer line: `#mac:v1:` plus a hex digest. */
const REPORT_CSV_MAC_TRAILER = /^#mac:v1:([0-9a-f]{64})$/;

/** A MAC trailer of some other version, for the version error. */
const REPORT_CSV_MAC_TRAILER_VERSION = /^#mac:v([0-9]+):/;

/**
 * HMAC-SHA256 (hex) over the domain-separated keyed-CSV input: the
 * fixed tag `task-settlement-report-csv:v1`, a newline, then the
 * plain CSV text exactly as {@link renderTaskSettlementReportCsv}
 * renders it (header and data row joined by `\n`, no trailing
 * newline). The tag keeps this MAC distinct from every other HMAC
 * the same secret might produce over text that happens to start
 * with the CSV header — notably the keyed report JSON, whose MAC
 * covers canonical JSON instead. A string secret and a `Buffer`
 * holding the same bytes produce the same MAC. Mirrors escrow's
 * keyed single-report CSV trailer (backlog #1677), with this
 * repo's `auditSecret` naming.
 */
function computeReportCsvMac(plainCsv: string, secret: AuditSecret): string {
  return createHmac("sha256", secret)
    .update(`task-settlement-report-csv:v1\n${plainCsv}`, "utf8")
    .digest("hex");
}

/**
 * Render one task's settlement report as CSV — the bookkeeping-hop
 * text form of {@link buildTaskSettlementReport}'s output, the
 * single-report mirror of the summary CSV
 * ({@link renderTaskSettlementsCsv}) and the spreadsheet sibling of
 * the single-report JSON ({@link renderTaskSettlementReportJson}):
 * a caller that exported a report with this function gets a row
 * that pastes straight into a reconciliation spreadsheet.
 *
 * The output is a header row plus exactly one data row:
 *
 * ```csv
 * taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted,mismatchPaid,mismatchDelta,complete
 * DEMO-001,PAID,10000,9000,1000,xfer-88f2,100,90,-10,true
 * ```
 *
 * `quoted` / `paid` / `remaining` are integer minor units, exactly
 * as the report carries them; the flattened mismatch columns keep
 * the mismatch's own major-unit figures verbatim (a legacy sub-cent
 * `100.004` stays `100.004`), so no figure is re-derived or rounded
 * on the way out. An absent optional field is an empty cell — never
 * `0`, never the text `undefined` — and the three mismatch columns
 * are empty together or present together. `complete` is `true` or
 * `false`. `taskId` and `payoutRef` run through the RFC 4180
 * escaper, so a comma, quote, or line break in either survives the
 * round-trip instead of shifting a money column.
 *
 * Before rendering, the report is shape-checked with
 * {@link assertTaskSettlementReportShape} plus the settlement
 * arithmetic recomputation
 * ({@link assertTaskSettlementReportArithmetic}): a malformed or
 * internally inconsistent report throws
 * `cannot render task settlement report as CSV: …` instead of
 * becoming a plausible-looking row.
 *
 * Keyed mode: pass `{ auditSecret }` (`opts` is
 * {@link AuditChainOptions}, the same shape the hash-chain
 * functions and the keyed report JSON take) and a MAC trailer line
 * is appended after the data row — `#mac:v1:<hex>`, where `<hex>`
 * is the HMAC-SHA256 digest over the domain-separated input
 * `task-settlement-report-csv:v1\n` followed by the plain CSV text
 * exactly as rendered above (no trailing newline). The plain rows
 * stay byte-identical, so a human or spreadsheet can still read
 * the figures; the trailer is what makes a silent edit to any
 * figure detectable at import. The secret is a non-empty string
 * or `Buffer` and is never written into the text; an empty or
 * mistyped secret is a configuration error, thrown before
 * anything is rendered. Without `auditSecret` the plain form
 * above is rendered, exactly as before. This is the CSV mirror
 * of the keyed single-report JSON
 * ({@link renderTaskSettlementReportJson}): that one MACs the
 * canonical JSON document, this one MACs the CSV text itself,
 * because the CSV's bytes are already the deterministic
 * rendering — the same trailer format escrow's keyed
 * single-report CSV uses (backlog #1677).
 *
 * Honest limit, shared with the JSON and NDJSON transports: this is
 * structural validation plus arithmetic recomputation only.
 * Importing a report does not re-verify the audit chain it claims
 * to summarize.
 *
 * Pure: the report is only read, never mutated.
 */
export function renderTaskSettlementReportCsv(
  report: TaskSettlementReport,
  opts?: AuditChainOptions,
): string {
  const secret = opts?.auditSecret;
  if (secret !== undefined) {
    assertSettlementMacSecret(
      secret,
      "cannot render task settlement report as CSV",
    );
  }
  assertTaskSettlementReportShape(
    report,
    "cannot render task settlement report as CSV",
  );
  assertTaskSettlementReportArithmetic(
    report,
    "cannot render task settlement report as CSV",
  );
  const cells = [
    report.taskId,
    report.state,
    report.quoted === undefined ? "" : String(report.quoted),
    report.paid === undefined ? "" : String(report.paid),
    report.remaining === undefined ? "" : String(report.remaining),
    report.payoutRef ?? "",
    report.mismatch === undefined ? "" : String(report.mismatch.quoted),
    report.mismatch === undefined ? "" : String(report.mismatch.paid),
    report.mismatch === undefined ? "" : String(report.mismatch.delta),
    String(report.complete),
  ];
  const plain = `${REPORT_CSV_HEADER}\n${cells.map(csvField).join(",")}`;
  if (secret === undefined) return plain;
  return `${plain}\n#mac:v1:${computeReportCsvMac(plain, secret)}`;
}

/**
 * Parse one flattened mismatch figure: canonical decimal text, the
 * exact spelling `String(number)` emits — `100`, `90.5`, `100.004`,
 * `-10`. Anything else (`1e3`, `007`, `5.0`, `-0`, `+5`, ` 5`,
 * `NaN`, `Infinity`) is rejected, so a parsed report re-renders
 * byte-identically instead of silently normalizing the spelling a
 * caller wrote.
 */
function parseReportCsvDecimal(value: string, where: string): number {
  const n = Number(value);
  if (value === "" || !Number.isFinite(n) || String(n) !== value) {
    throw new Error(
      `cannot parse task settlement report CSV: ${where} must be a canonical decimal, got ${JSON.stringify(value)}`,
    );
  }
  return n;
}

/**
 * Parse one task's settlement report back from CSV — the inverse of
 * {@link renderTaskSettlementReportCsv}, for the receiving end of
 * the bookkeeping hop.
 *
 * The check is strict: the header must be exactly
 * `taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted,mismatchPaid,mismatchDelta,complete`;
 * there must be exactly one data row; the minor-unit columns must
 * be empty (absent) or canonical integers; the mismatch columns
 * must be all empty or all canonical decimals; `complete` must be
 * `true` or `false`; and the rebuilt report must pass the same
 * shape check and settlement-arithmetic recomputation the renderer
 * applies — a `remaining` that does not equal `quoted - paid`, or a
 * mismatch that is present when it should not be (or missing when
 * the task is an under- or overpaid `PAID` task), throws
 * `cannot parse task settlement report CSV: …` instead of returning
 * a plausible-looking half-report. A UTF-8 byte-order mark is
 * stripped and trailing blank lines are ignored, the same transport
 * rules the summary CSV parser applies. A parsed report re-renders
 * byte-identically through {@link renderTaskSettlementReportCsv}.
 *
 * Honest limit, shared with {@link renderTaskSettlementReportCsv}:
 * structural validation plus arithmetic recomputation only;
 * importing does not re-verify the audit chain.
 *
 * Keyed mode: pass `{ auditSecret }` (`opts` is
 * {@link AuditChainOptions}, the same shape the hash-chain
 * functions and the keyed report JSON take) and the input must
 * carry the MAC trailer {@link renderTaskSettlementReportCsv}
 * writes with the same secret — a final `#mac:v1:<hex>` line. The
 * trailer is checked before any CSV parsing: transport noise the
 * plain parser already tolerates (a UTF-8 BOM, CRLF/CR line
 * endings, trailing blank lines) is normalized away first, then
 * the MAC is compared in constant time against the HMAC-SHA256
 * of the domain-separated plain text above the trailer, and only
 * then do the structural and arithmetic checks above run — so a
 * correctly-signed but arithmetically wrong CSV still reports
 * the arithmetic error, never a silent accept. The exact bytes
 * above the trailer are tried before the normalized form, so a
 * quoted `taskId` / `payoutRef` that itself carries a CRLF line
 * break still verifies against the bytes the renderer signed. A
 * wrong secret, a tampered figure or MAC, a missing trailer, or
 * a non-`v1` trailer all throw
 * `cannot parse task settlement report CSV: …`. The two forms
 * never accept each other: a keyed document parsed without a
 * secret fails the record count (the trailer is a third record),
 * and a plain document parsed with a secret fails the trailer
 * check — a signed import cannot silently downgrade to the
 * unkeyed form. The MAC authenticates the CSV text; it does not
 * re-verify the audit history the report claims to summarize.
 *
 * Pure: the input string is only read, and the returned report is a
 * fresh object (a second parse of the same text yields an
 * independent copy).
 */
export function parseTaskSettlementReportCsv(
  text: string,
  opts?: AuditChainOptions,
): TaskSettlementReport {
  const prefix = "cannot parse task settlement report CSV";
  const secret = opts?.auditSecret;
  if (secret !== undefined) {
    assertSettlementMacSecret(secret, prefix);
    if (typeof text !== "string") {
      throw new Error(`${prefix}: input must be a CSV string`);
    }
    // Trailing blank lines are transport noise; strip them before
    // looking for the trailer, which must be the final line.
    const stripped = text.replace(/(?:\r\n|\r|\n)+$/, "");
    // Try the exact bytes first (a quoted field may carry its own
    // CRLF, which normalization would rewrite), then the
    // transport-normalized form (BOM stripped, CRLF/CR endings
    // folded to LF) the plain parser tolerates.
    const variants = [
      stripped,
      stripped.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"),
    ];
    let sawTrailer = false;
    let unsupportedVersion: string | undefined;
    for (const variant of new Set(variants)) {
      const trailerStart = variant.lastIndexOf("\n");
      const trailer =
        trailerStart === -1 ? variant : variant.slice(trailerStart + 1);
      const match = REPORT_CSV_MAC_TRAILER.exec(trailer);
      if (match === null) {
        const version = REPORT_CSV_MAC_TRAILER_VERSION.exec(trailer);
        if (version !== null && version[1] !== "1") {
          unsupportedVersion = `v${version[1]}`;
        }
        continue;
      }
      sawTrailer = true;
      const plain = variant.slice(0, trailerStart);
      if (
        match[1] !== undefined &&
        constantTimeHexEqual(computeReportCsvMac(plain, secret), match[1])
      ) {
        return parseTaskSettlementReportCsv(plain);
      }
    }
    if (unsupportedVersion !== undefined && !sawTrailer) {
      throw new Error(
        `${prefix}: unsupported mac trailer version ${JSON.stringify(unsupportedVersion)}`,
      );
    }
    if (sawTrailer) {
      throw new Error(`${prefix}: mac mismatch`);
    }
    throw new Error(
      `${prefix}: keyed CSV must end with a #mac:v1:<hex> trailer line`,
    );
  }
  if (typeof text !== "string") {
    throw new Error(`${prefix}: input must be a CSV string`);
  }
  const records = parseCsvRecords(text.replace(/^\uFEFF/, ""), prefix);
  while (records.length > 0) {
    const last = records[records.length - 1]!;
    if (last.length === 1 && last[0] === "") records.pop();
    else break;
  }
  const fail = (reason: string): never => {
    throw new Error(`${prefix}: ${reason}`);
  };
  if (records.length !== 2) {
    fail(`expected 2 records (header + 1 data row), got ${records.length}`);
  }
  const header = records[0]!;
  if (header.join(",") !== REPORT_CSV_HEADER) {
    fail(`header must be exactly ${JSON.stringify(REPORT_CSV_HEADER)}`);
  }
  const row = records[1]!;
  if (row.length !== REPORT_CSV_FIELDS.length) {
    fail(
      `data row must have ${REPORT_CSV_FIELDS.length} columns, got ${row.length}`,
    );
  }
  const cell = (field: (typeof REPORT_CSV_FIELDS)[number]): string =>
    row[REPORT_CSV_FIELDS.indexOf(field)]!;
  const optionalMinorUnits = (
    field: "quoted" | "paid" | "remaining",
  ): number | undefined => {
    const value = cell(field);
    return value === "" ? undefined : parseCsvInteger(value, field, prefix);
  };
  const mismatchCells = [
    cell("mismatchQuoted"),
    cell("mismatchPaid"),
    cell("mismatchDelta"),
  ];
  const mismatchPresent = mismatchCells.filter((c) => c !== "").length;
  if (mismatchPresent !== 0 && mismatchPresent !== 3) {
    fail(
      "mismatchQuoted, mismatchPaid, and mismatchDelta must be all empty or all present",
    );
  }
  const completeCell = cell("complete");
  if (completeCell !== "true" && completeCell !== "false") {
    fail(
      `complete must be "true" or "false", got ${JSON.stringify(completeCell)}`,
    );
  }
  const quoted = optionalMinorUnits("quoted");
  const paid = optionalMinorUnits("paid");
  const remaining = optionalMinorUnits("remaining");
  const payoutRef = cell("payoutRef");
  const report: TaskSettlementReport = {
    taskId: cell("taskId"),
    state: cell("state") as TaskState,
    ...(quoted !== undefined ? { quoted } : {}),
    ...(paid !== undefined ? { paid } : {}),
    ...(remaining !== undefined ? { remaining } : {}),
    ...(payoutRef !== "" ? { payoutRef } : {}),
    ...(mismatchPresent === 3
      ? {
          mismatch: {
            quoted: parseReportCsvDecimal(mismatchCells[0]!, "mismatchQuoted"),
            paid: parseReportCsvDecimal(mismatchCells[1]!, "mismatchPaid"),
            delta: parseReportCsvDecimal(mismatchCells[2]!, "mismatchDelta"),
          },
        }
      : {}),
    complete: completeCell === "true",
  };
  assertTaskSettlementReportShape(report, prefix);
  assertTaskSettlementReportArithmetic(report, prefix);
  return report;
}
