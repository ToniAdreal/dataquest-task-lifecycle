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

const SECRET = "summary-mac-secret";
const WRONG = "summary-mac-secret-wrong";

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

const PLAIN_JSON =
  '{"tasks":6,"paid":3,"quotedTotal":650000,"paidTotal":1634900,"gap":-984900,"mismatched":1,"unquotedPaid":1,"unquotedPaidTotal":1009850}';

/**
 * Canonical JSON (object keys sorted recursively) — the same form the
 * MAC is computed over. Only used here to build a valid MAC over a
 * deliberately malformed summary, which the library itself would
 * never render.
 */
function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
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

function keyedEnvelope(summary: unknown, secret: string | Buffer): string {
  const envelope: KeyedTaskSettlementsSummaryJson = {
    v: 1,
    summary: summary as TaskSettlementsSummary,
    mac: macOver(summary, secret),
  };
  return JSON.stringify(envelope);
}

describe("keyed task settlements summary JSON (auditSecret MAC)", () => {
  it("round-trips through the keyed envelope and re-renders byte-identically", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const parsed = parseTaskSettlementsJson(text, { auditSecret: SECRET });
    assert.deepEqual(parsed, SUMMARY);
    assert.equal(
      renderTaskSettlementsJson(parsed, { auditSecret: SECRET }),
      text,
    );
  });

  it("renders the { v: 1, summary, mac } envelope with a 64-char lowercase hex MAC", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual(Object.keys(envelope), ["v", "summary", "mac"]);
    assert.equal(envelope.v, 1);
    assert.deepEqual(envelope.summary, SUMMARY);
    assert.match(envelope.mac as string, /^[0-9a-f]{64}$/);
  });

  it("renders deterministically: two renders are byte-identical", () => {
    assert.equal(
      renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET }),
      renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET }),
    );
  });

  it("never writes the secret into the rendered text", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    assert.equal(text.includes(SECRET), false);
  });

  it("rejects a wrong secret", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    assert.throws(
      () => parseTaskSettlementsJson(text, { auditSecret: WRONG }),
      /cannot parse task settlements JSON: mac mismatch/,
    );
  });

  it("rejects a keyed document parsed without a secret", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    // The plain path runs the summary shape check, which fails on
    // the envelope's missing summary fields before it reaches the
    // unknown envelope fields — either way the keyed document does
    // not parse as a plain summary.
    assert.throws(
      () => parseTaskSettlementsJson(text),
      /cannot parse task settlements JSON: missing field "tasks"/,
    );
  });

  it("rejects a plain document parsed with a secret", () => {
    assert.throws(
      () => parseTaskSettlementsJson(PLAIN_JSON, { auditSecret: SECRET }),
      /cannot parse task settlements JSON: keyed summary envelope is missing field "v"/,
    );
  });

  it("rejects a tampered summary field (MAC mismatch)", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    envelope.summary = { ...envelope.summary, paidTotal: 1634901 };
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: mac mismatch/,
    );
  });

  it("rejects a tampered MAC (one hex digit flipped)", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    const last = envelope.mac.slice(-1);
    envelope.mac = `${envelope.mac.slice(0, -1)}${last === "0" ? "1" : "0"}`;
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: mac mismatch/,
    );
  });

  it("rejects a non-1 envelope version even though v is outside the MAC coverage", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as Record<string, unknown>;
    envelope.v = 2;
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: unsupported keyed summary version 2/,
    );
    const stringVersion = JSON.parse(text) as Record<string, unknown>;
    stringVersion.v = "1";
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(stringVersion), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: unsupported keyed summary version "1"/,
    );
  });

  it("rejects an unknown envelope field, including a smuggled secret", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const smuggled = JSON.parse(text) as Record<string, unknown>;
    smuggled.auditSecret = SECRET;
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(smuggled), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: keyed summary envelope has unknown field "auditSecret"/,
    );
  });

  it("rejects a missing envelope field and a non-hex or short MAC", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const noMac = JSON.parse(text) as Record<string, unknown>;
    delete noMac.mac;
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(noMac), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: keyed summary envelope is missing field "mac"/,
    );
    const upper = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    upper.mac = upper.mac.toUpperCase();
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(upper), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: keyed summary envelope mac must be a 64-character lowercase hex string/,
    );
    const short = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    short.mac = short.mac.slice(0, 63);
    assert.throws(
      () =>
        parseTaskSettlementsJson(JSON.stringify(short), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlements JSON: keyed summary envelope mac must be a 64-character lowercase hex string/,
    );
  });

  it("accepts a string secret and a Buffer holding the same bytes interchangeably", () => {
    const fromString = renderTaskSettlementsJson(SUMMARY, {
      auditSecret: SECRET,
    });
    const fromBuffer = renderTaskSettlementsJson(SUMMARY, {
      auditSecret: Buffer.from(SECRET, "utf8"),
    });
    assert.equal(fromString, fromBuffer);
    assert.deepEqual(
      parseTaskSettlementsJson(fromString, {
        auditSecret: Buffer.from(SECRET, "utf8"),
      }),
      SUMMARY,
    );
    assert.deepEqual(
      parseTaskSettlementsJson(fromBuffer, { auditSecret: SECRET }),
      SUMMARY,
    );
  });

  it("still verifies when the envelope's summary keys are reordered (canonical MAC)", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const envelope = JSON.parse(text) as KeyedTaskSettlementsSummaryJson;
    const reversed = Object.fromEntries(
      Object.entries(envelope.summary).reverse(),
    ) as TaskSettlementsSummary;
    const reordered = JSON.stringify({ ...envelope, summary: reversed });
    assert.deepEqual(
      parseTaskSettlementsJson(reordered, { auditSecret: SECRET }),
      SUMMARY,
    );
  });

  it("reports a shape error, not a MAC error, when the MAC is valid but the summary is malformed", () => {
    const malformed = { ...SUMMARY, gap: 0 };
    const text = keyedEnvelope(malformed, SECRET);
    assert.throws(
      () => parseTaskSettlementsJson(text, { auditSecret: SECRET }),
      /cannot parse task settlements JSON: gap 0 does not equal quotedTotal 650000 minus paidTotal 1634900/,
    );
  });

  it("leaves the unkeyed form byte-identical and still parseable without a secret", () => {
    assert.equal(renderTaskSettlementsJson(SUMMARY), PLAIN_JSON);
    assert.deepEqual(parseTaskSettlementsJson(PLAIN_JSON), SUMMARY);
  });

  it("rejects an empty or mistyped secret as a configuration error on both sides", () => {
    assert.throws(
      () => renderTaskSettlementsJson(SUMMARY, { auditSecret: "" }),
      /cannot render task settlements summary as JSON: auditSecret must not be empty/,
    );
    assert.throws(
      () =>
        renderTaskSettlementsJson(SUMMARY, {
          auditSecret: 42 as unknown as string,
        }),
      /cannot render task settlements summary as JSON: auditSecret must be a non-empty string or Buffer, got number/,
    );
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    assert.throws(
      () => parseTaskSettlementsJson(text, { auditSecret: "" }),
      /cannot parse task settlements JSON: auditSecret must not be empty/,
    );
    assert.throws(
      () =>
        parseTaskSettlementsJson(text, {
          auditSecret: null as unknown as string,
        }),
      /cannot parse task settlements JSON: auditSecret must be a non-empty string or Buffer, got object/,
    );
  });

  it("returns a fresh object on each keyed parse", () => {
    const text = renderTaskSettlementsJson(SUMMARY, { auditSecret: SECRET });
    const first = parseTaskSettlementsJson(text, { auditSecret: SECRET });
    const second = parseTaskSettlementsJson(text, { auditSecret: SECRET });
    assert.notEqual(first, second);
    assert.deepEqual(first, second);
  });
});
