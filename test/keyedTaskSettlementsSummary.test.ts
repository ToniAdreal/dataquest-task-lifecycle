import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  parseTaskSettlementsJson,
  renderTaskSettlementsJson,
} from "../src/index.js";
import type {
  KeyedTaskSettlementsSummaryJson,
  TaskSettlementsSummary,
} from "../src/index.js";

/**
 * Behaviour pins for the tamper-evident settlement summary envelope
 * (`KeyedTaskSettlementsSummaryJson`, backlog #1816) beyond the
 * round-trip suite in `settlementSummaryKeyed.test.ts`: the exact
 * canonical bytes the MAC covers, forgery shapes an attacker would
 * actually try (per-field edits, arithmetic-consistent edits, a
 * re-MAC under a guessed secret), transport reorderings that must
 * keep verifying, and the fail-closed edges where canonicalization
 * or the shape check — never a silent accept — ends the parse.
 */

const SECRET = "settlement-audit-secret";
const GUESSED = "attacker-guessed-secret";

/** The demo batch's summary, the same fixture the renderers pin. */
const SUMMARY: TaskSettlementsSummary = {
  tasks: 6,
  paid: 3,
  quotedTotal: 650000,
  paidTotal: 1634900,
  gap: -984900,
  mismatched: 1,
  unquotedPaid: 1,
  unquotedPaidTotal: 1009850,
};

const ZERO: TaskSettlementsSummary = {
  tasks: 0,
  paid: 0,
  quotedTotal: 0,
  paidTotal: 0,
  gap: 0,
  mismatched: 0,
  unquotedPaid: 0,
  unquotedPaidTotal: 0,
};

/**
 * The canonical JSON of `SUMMARY` written out literally: keys sorted
 * recursively, no whitespace. The MAC golden below is computed over
 * exactly these bytes, so an insertion-order canonicalizer (the
 * backlog #1816 mutation) cannot pass it.
 */
const CANONICAL_SUMMARY =
  '{"gap":-984900,"mismatched":1,"paid":3,"paidTotal":1634900,"quotedTotal":650000,"tasks":6,"unquotedPaid":1,"unquotedPaidTotal":1009850}';

/** Canonical JSON (keys sorted recursively), for building attacker envelopes. */
function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (
    typeof value === "number" ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  throw new Error(`cannot canonicalize ${typeof value}`);
}

function macOver(summary: unknown, secret: string | Buffer): string {
  return createHmac("sha256", secret)
    .update(canonicalJson(summary), "utf8")
    .digest("hex");
}

function envelopeText(
  summary: unknown,
  mac: string,
  v: unknown = 1,
): string {
  return JSON.stringify({ v, summary, mac });
}

describe("tamper-evident settlement reports (keyed summary envelope)", () => {
  it("MACs exactly the canonical JSON bytes (sorted keys, no whitespace)", () => {
    const expected = createHmac("sha256", SECRET)
      .update(CANONICAL_SUMMARY, "utf8")
      .digest("hex");
    const envelope = JSON.parse(
      renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET }),
    ) as KeyedTaskSettlementsSummaryJson;
    assert.equal(envelope.mac, expected);
    assert.match(envelope.mac, /^[0-9a-f]{64}$/);
  });

  it("renders byte-identically whatever key order the caller's object uses", () => {
    const reversed = Object.fromEntries(
      Object.entries(SUMMARY).reverse(),
    ) as TaskSettlementsSummary;
    assert.equal(
      renderTaskSettlementsJson(reversed, { auditSecret: SECRET }),
      renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET }),
    );
  });

  it("rejects a tamper of every single summary field", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const fields = Object.keys(SUMMARY) as (keyof TaskSettlementsSummary)[];
    assert.equal(fields.length, 8);
    for (const field of fields) {
      const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
      envelope.summary = {
        ...envelope.summary,
        [field]: envelope.summary[field] + 1,
      };
      assert.throws(
        () =>
          parseTaskSettlementsJson(JSON.stringify(envelope), {
            auditSecret: SECRET,
          }),
        /cannot parse task settlements JSON: mac mismatch/,
        `tampering ${field} must fail the MAC`,
      );
    }
  });

  it("rejects an arithmetic-consistent forgery (totals and gap moved together)", () => {
    // The edit a bookkeeper-forger would make: raise the quote and
    // the gap by the same amount so gap === quotedTotal - paidTotal
    // still holds and every shape rule still passes. Only the MAC
    // can catch it, and it does.
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    envelope.summary = {
      ...envelope.summary,
      quotedTotal: envelope.summary.quotedTotal + 100000,
      gap: envelope.summary.gap + 100000,
    };
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: mac mismatch/,
    );
  });

  it("rejects a forgery re-MACed under a guessed secret", () => {
    const forged: TaskSettlementsSummary = {
      ...SUMMARY,
      paidTotal: SUMMARY.paidTotal - 50000,
      gap: SUMMARY.gap + 50000,
    };
    const text = envelopeText(forged, macOver(forged, GUESSED));
    assert.throws(
      () => parseTaskSettlementsJson(text, { auditSecret: SECRET }),
      /cannot parse task settlements JSON: mac mismatch/,
    );
  });

  it("verifies pretty-printed and envelope-key-reordered documents", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    const pretty = JSON.stringify(envelope, null, 2);
    assert.deepEqual(parseTaskSettlementsJson(pretty, { auditSecret: SECRET }), SUMMARY);
    // Envelope key order is transport spelling: the MAC covers the
    // summary's canonical form, not the envelope's byte layout.
    const reordered = `{"mac":${JSON.stringify(envelope.mac)},"v":1,"summary":${JSON.stringify(envelope.summary)}}`;
    assert.deepEqual(
      parseTaskSettlementsJson(reordered, { auditSecret: SECRET }),
      SUMMARY,
    );
  });

  it("verifies when a JSON round-trip reorders the summary's keys", () => {
    // The canonical form sorts keys, so the MAC survives any key
    // order a storage hop produces. An insertion-order
    // canonicalizer breaks exactly here.
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    const reversedSummary = Object.fromEntries(
      Object.entries(envelope.summary).reverse(),
    );
    const roundTripped = JSON.stringify({ ...envelope, summary: reversedSummary });
    assert.notEqual(roundTripped, text);
    assert.deepEqual(
      parseTaskSettlementsJson(roundTripped, { auditSecret: SECRET }),
      SUMMARY,
    );
  });

  it("accepts any numeric spelling of version 1 and rejects version 0", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const scientific = text.replace('"v":1', '"v":1e0');
    assert.notEqual(scientific, text);
    assert.deepEqual(
      parseTaskSettlementsJson(scientific, { auditSecret: SECRET }),
      SUMMARY,
    );
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    assert.throws(
      () =>
        parseTaskSettlementsJson(envelopeText(envelope.summary, envelope.mac, 0), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: unsupported keyed summary version 0/,
    );
  });

  it("rejects MACs that are overlong, non-hex, empty, or not strings", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    const badMacs: unknown[] = [
      `${envelope.mac}0`,
      "g".repeat(64),
      "",
      42,
      null,
    ];
    for (const mac of badMacs) {
      assert.throws(
        () =>
          parseTaskSettlementsJson(
            envelopeText(envelope.summary, mac as string),
            { auditSecret: SECRET },
          ),
        /cannot parse task settlements JSON: keyed summary envelope mac must be a 64-character lowercase hex string/,
        `mac ${JSON.stringify(mac)} must fail the format gate`,
      );
    }
  });

  it("rejects a truncated-then-padded MAC as a mismatch, never a throw", () => {
    // 64 hex characters again, so the format gate passes and the
    // constant-time comparison decides: a mismatch verdict, not a
    // length exception leaking out of timingSafeEqual.
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    envelope.mac = envelope.mac.slice(0, 32).repeat(2);
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: mac mismatch/,
    );
  });

  it("reports a shape error when a valid MAC covers a null summary", () => {
    // The MAC is honestly computed over the canonical form of null,
    // so the MAC gate passes and the shape gate is what rejects —
    // the parse-side order is envelope, then MAC, then shape.
    const text = envelopeText(null, macOver(null, SECRET));
    assert.throws(
      () => parseTaskSettlementsJson(text, { auditSecret: SECRET }),
      /cannot parse task settlements JSON: summary must be an object/,
    );
  });

  it("fails closed on a non-finite figure instead of MACing a silent null", () => {
    // JSON text can carry 1e999, which JSON.parse reads as Infinity.
    // Canonicalization refuses it outright: no MAC is ever computed
    // over the "null" JSON.stringify would have substituted.
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const poisoned = text.replace('"paidTotal":1634900', '"paidTotal":1e999');
    assert.notEqual(poisoned, text);
    assert.throws(
      () => parseTaskSettlementsJson(poisoned, { auditSecret: SECRET }),
      /cannot canonicalize a non-finite number for MAC/,
    );
  });

  it("reports a shape error when a valid MAC covers a nested-object figure", () => {
    const nested = { ...SUMMARY, paidTotal: { cents: 1634900 } };
    const text = envelopeText(nested, macOver(nested, SECRET));
    assert.throws(
      () => parseTaskSettlementsJson(text, { auditSecret: SECRET }),
      /cannot parse task settlements JSON: paidTotal must be a safe integer/,
    );
  });

  it("refuses to render a non-finite summary in keyed mode", () => {
    assert.throws(
      () =>
        renderTaskSettlementsJson(
          { ...SUMMARY, paidTotal: Number.POSITIVE_INFINITY },
          { auditSecret: SECRET },
        ),
      /cannot render task settlements summary as JSON: paidTotal must be a safe integer, got Infinity/,
    );
  });

  it("refuses to render an undefined figure in keyed mode (shape before MAC)", () => {
    const broken = {
      ...SUMMARY,
      paidTotal: undefined,
    } as unknown as TaskSettlementsSummary;
    assert.throws(
      () => renderTaskSettlementsJson(broken, { auditSecret: SECRET }),
      /cannot render task settlements summary as JSON: paidTotal must be a safe integer/,
    );
  });

  it("rejects an empty Buffer secret as a configuration error on both sides", () => {
    assert.throws(
      () =>
        renderTaskSettlementsJson(SUMMARY, { auditSecret: Buffer.alloc(0) }),
      /cannot render task settlements summary as JSON: auditSecret must not be empty/,
    );
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    assert.throws(
      () => parseTaskSettlementsJson(text, { auditSecret: Buffer.alloc(0) }),
      /cannot parse task settlements JSON: auditSecret must not be empty/,
    );
  });

  it("treats an explicit undefined secret as the plain form at runtime", () => {
    // The type layer rejects an explicit undefined under
    // exactOptionalPropertyTypes; a JavaScript caller can still pass
    // one, and the runtime reads it as an omission.
    const explicitUndefined = { auditSecret: undefined } as unknown as {
      auditSecret: string;
    };
    assert.equal(
      renderTaskSettlementsJson(SUMMARY, explicitUndefined),
      renderTaskSettlementsJson(SUMMARY),
    );
    assert.deepEqual(
      parseTaskSettlementsJson(
        renderTaskSettlementsJson(SUMMARY),
        explicitUndefined,
      ),
      SUMMARY,
    );
  });

  it("keeps the secret and its encodings out of the rendered text", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    assert.equal(text.includes(SECRET), false);
    assert.equal(text.includes(Buffer.from(SECRET, "utf8").toString("hex")), false);
    assert.equal(
      text.includes(Buffer.from(SECRET, "utf8").toString("base64")),
      false,
    );
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    assert.deepEqual(Object.keys(envelope), ["v", "summary", "mac"]);
    assert.deepEqual(Object.keys(envelope.summary).sort(), [
      "gap",
      "mismatched",
      "paid",
      "paidTotal",
      "quotedTotal",
      "tasks",
      "unquotedPaid",
      "unquotedPaidTotal",
    ]);
  });

  it("renders a snapshot: mutating the input afterwards changes nothing", () => {
    const mutable: TaskSettlementsSummary = { ...SUMMARY };
    const text = renderTaskSettlementsJson(mutable, { auditSecret: SECRET });
    mutable.paidTotal = 1;
    mutable.gap = mutable.quotedTotal - 1;
    assert.deepEqual(parseTaskSettlementsJson(text, { auditSecret: SECRET }), SUMMARY);
  });

  it("round-trips the all-zero summary and still catches its tamper", () => {
    const text = renderTaskSettlementsJson(ZERO, { auditSecret: SECRET });
    assert.deepEqual(parseTaskSettlementsJson(text, { auditSecret: SECRET }), ZERO);
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    envelope.summary = { ...envelope.summary, tasks: 1, paid: 1, paidTotal: 100, gap: -100 };
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: mac mismatch/,
    );
  });
});
