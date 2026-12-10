/**
 * Keyed (HMAC) single-task settlement report JSON (backlog #1657) —
 * `renderTaskSettlementReportJson(report, { auditSecret })` /
 * `parseTaskSettlementReportJson(text, { auditSecret })`, the keyed
 * second step after the plain form (backlog #1649), mirroring the
 * keyed summary envelope (backlog #1622) and escrow's keyed
 * single-report envelope (backlog #1646).
 *
 * Rules under test:
 *  - exact / underpaid / quoteless reports round-trip through the
 *    `{ v: 1, report, mac }` envelope and re-render byte-identically,
 *    whatever key order the caller's object carried
 *  - the MAC is HMAC-SHA256 over the canonical JSON of the report
 *    (pinned against a hand-written canonical string), compared in
 *    constant time; a string secret and a Buffer of the same bytes
 *    are interchangeable, and the secret never enters the text
 *  - a tampered figure / MAC / version, an extra envelope field
 *    (including a smuggled secret), a wrong secret, and a missing
 *    secret are all rejected
 *  - the two forms never accept each other: plain parsed with a
 *    secret and keyed parsed without one both throw — no silent
 *    downgrade in either direction
 *  - a correctly-signed but arithmetically wrong report still
 *    reports the arithmetic error (MAC first, then shape +
 *    arithmetic), and an empty / mistyped secret is a configuration
 *    error on both sides
 *  - the unkeyed form is unchanged
 */

import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  TaskLifecycle,
  buildTaskSettlementReport,
  parseTaskSettlementReportJson,
  renderTaskSettlementReportJson,
} from "../src/index.js";
import type {
  KeyedTaskSettlementReportJson,
  TaskSettlementReport,
} from "../src/index.js";

const SECRET = "report-mac-secret";
const WRONG = "report-mac-secret-wrong";

/** Drive a task from DRAFT to PAID with an optional quote / payout. */
function toPaid(
  id: string,
  quoted?: number,
  paid?: number,
  ref?: string,
): TaskLifecycle {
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
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    ...(ref !== undefined ? { payoutRef: ref } : {}),
    ...(paid !== undefined ? { payoutAmount: paid } : {}),
  });
  assert.equal(t.state, "PAID");
  return t;
}

const EXACT = buildTaskSettlementReport(toPaid("T-exact", 100, 100, "xfer-1"));
const UNDERPAID = buildTaskSettlementReport(
  toPaid("T-under", 100, 90, "xfer-2"),
);
const QUOTELESS = buildTaskSettlementReport(toPaid("T-quoteless", undefined, 42));

/** Canonical JSON (keys sorted recursively) — the MAC coverage form. */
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

function macOver(report: unknown, secret: string | Buffer): string {
  return createHmac("sha256", secret)
    .update(canonicalJson(report), "utf8")
    .digest("hex");
}

/** A keyed envelope over an arbitrary payload, correctly signed. */
function keyedEnvelope(report: unknown, secret: string | Buffer): string {
  const envelope: KeyedTaskSettlementReportJson = {
    v: 1,
    report: report as TaskSettlementReport,
    mac: macOver(report, secret),
  };
  return JSON.stringify(envelope);
}

describe("keyed task settlement report JSON (auditSecret MAC)", () => {
  it("round-trips exact / underpaid / quoteless reports and re-renders byte-identically", () => {
    for (const report of [EXACT, UNDERPAID, QUOTELESS]) {
      const text = renderTaskSettlementReportJson(report, {
        auditSecret: SECRET,
      });
      const parsed = parseTaskSettlementReportJson(text, {
        auditSecret: SECRET,
      });
      assert.deepEqual(parsed, report);
      assert.equal(
        renderTaskSettlementReportJson(parsed, { auditSecret: SECRET }),
        text,
      );
    }
  });

  it("writes the { v: 1, report, mac } envelope with a 64-hex MAC over the canonical report", () => {
    const text = renderTaskSettlementReportJson(UNDERPAID, {
      auditSecret: SECRET,
    });
    const envelope = JSON.parse(text) as KeyedTaskSettlementReportJson;
    assert.deepEqual(Object.keys(envelope), ["v", "report", "mac"]);
    assert.equal(envelope.v, 1);
    assert.deepEqual(envelope.report, UNDERPAID);
    assert.match(envelope.mac, /^[0-9a-f]{64}$/);
    // Pin the MAC coverage against a hand-written canonical string
    // (keys sorted recursively), not the library's own canonicalizer.
    const canonical =
      '{"complete":true,"mismatch":{"delta":-10,"paid":90,"quoted":100},' +
      '"paid":9000,"payoutRef":"xfer-2","quoted":10000,"remaining":1000,' +
      '"state":"PAID","taskId":"T-under"}';
    assert.equal(
      envelope.mac,
      createHmac("sha256", SECRET).update(canonical, "utf8").digest("hex"),
    );
  });

  it("renders deterministically whatever key order the caller's object carried", () => {
    const shuffled = {
      complete: UNDERPAID.complete,
      taskId: UNDERPAID.taskId,
      remaining: UNDERPAID.remaining,
      paid: UNDERPAID.paid,
      mismatch: { paid: 90, delta: -10, quoted: 100 },
      quoted: UNDERPAID.quoted,
      payoutRef: UNDERPAID.payoutRef,
      state: UNDERPAID.state,
    } as TaskSettlementReport;
    assert.equal(
      renderTaskSettlementReportJson(shuffled, { auditSecret: SECRET }),
      renderTaskSettlementReportJson(UNDERPAID, { auditSecret: SECRET }),
    );
  });

  it("never writes the secret into the text", () => {
    const text = renderTaskSettlementReportJson(EXACT, {
      auditSecret: SECRET,
    });
    assert.ok(!text.includes(SECRET));
  });

  it("treats a string secret and a Buffer of the same bytes as interchangeable", () => {
    const text = renderTaskSettlementReportJson(EXACT, {
      auditSecret: Buffer.from(SECRET, "utf8"),
    });
    assert.deepEqual(
      parseTaskSettlementReportJson(text, { auditSecret: SECRET }),
      EXACT,
    );
    assert.equal(
      text,
      renderTaskSettlementReportJson(EXACT, { auditSecret: SECRET }),
    );
  });

  it("rejects a wrong secret", () => {
    const text = renderTaskSettlementReportJson(EXACT, {
      auditSecret: SECRET,
    });
    assert.throws(
      () => parseTaskSettlementReportJson(text, { auditSecret: WRONG }),
      /cannot parse task settlement report JSON: mac mismatch/,
    );
  });

  it("rejects a keyed document parsed without a secret (no silent downgrade)", () => {
    const text = renderTaskSettlementReportJson(EXACT, {
      auditSecret: SECRET,
    });
    assert.throws(
      () => parseTaskSettlementReportJson(text),
      /cannot parse task settlement report JSON:/,
    );
  });

  it("rejects a plain document parsed with a secret", () => {
    const text = renderTaskSettlementReportJson(EXACT);
    assert.throws(
      () => parseTaskSettlementReportJson(text, { auditSecret: SECRET }),
      /cannot parse task settlement report JSON: keyed report envelope is missing field/,
    );
  });

  it("rejects a tampered figure inside the envelope", () => {
    const envelope = JSON.parse(
      renderTaskSettlementReportJson(UNDERPAID, { auditSecret: SECRET }),
    ) as KeyedTaskSettlementReportJson;
    envelope.report.paid = 10000;
    assert.throws(
      () =>
        parseTaskSettlementReportJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /mac mismatch/,
    );
  });

  it("rejects a tampered MAC", () => {
    const envelope = JSON.parse(
      renderTaskSettlementReportJson(EXACT, { auditSecret: SECRET }),
    ) as KeyedTaskSettlementReportJson;
    envelope.mac = (envelope.mac[0] === "0" ? "1" : "0") + envelope.mac.slice(1);
    assert.throws(
      () =>
        parseTaskSettlementReportJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /mac mismatch/,
    );
  });

  it("rejects a non-1 envelope version", () => {
    const envelope = JSON.parse(
      renderTaskSettlementReportJson(EXACT, { auditSecret: SECRET }),
    ) as Record<string, unknown>;
    envelope.v = 2;
    assert.throws(
      () =>
        parseTaskSettlementReportJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /unsupported keyed report version 2/,
    );
  });

  it("rejects an extra envelope field, including a smuggled secret", () => {
    const envelope = JSON.parse(
      renderTaskSettlementReportJson(EXACT, { auditSecret: SECRET }),
    ) as Record<string, unknown>;
    envelope.auditSecret = SECRET;
    assert.throws(
      () =>
        parseTaskSettlementReportJson(JSON.stringify(envelope), {
          auditSecret: SECRET,
        }),
      /keyed report envelope has unknown field "auditSecret"/,
    );
  });

  it("rejects a missing envelope field and a malformed MAC", () => {
    const missing = JSON.parse(
      renderTaskSettlementReportJson(EXACT, { auditSecret: SECRET }),
    ) as Record<string, unknown>;
    delete missing.mac;
    assert.throws(
      () =>
        parseTaskSettlementReportJson(JSON.stringify(missing), {
          auditSecret: SECRET,
        }),
      /keyed report envelope is missing field "mac"/,
    );
    const upper = JSON.parse(
      renderTaskSettlementReportJson(EXACT, { auditSecret: SECRET }),
    ) as KeyedTaskSettlementReportJson;
    upper.mac = upper.mac.toUpperCase();
    assert.throws(
      () =>
        parseTaskSettlementReportJson(JSON.stringify(upper), {
          auditSecret: SECRET,
        }),
      /mac must be a 64-character lowercase hex string/,
    );
  });

  it("rejects a correctly-signed but arithmetically wrong report", () => {
    const wrong = { ...UNDERPAID, remaining: 999 };
    assert.throws(
      () =>
        parseTaskSettlementReportJson(keyedEnvelope(wrong, SECRET), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlement report JSON:/,
    );
  });

  it("rejects a correctly-signed but shape-invalid report", () => {
    const malformed = { taskId: "T-x", state: "PAID" };
    assert.throws(
      () =>
        parseTaskSettlementReportJson(keyedEnvelope(malformed, SECRET), {
          auditSecret: SECRET,
        }),
      /cannot parse task settlement report JSON:/,
    );
  });

  it("rejects a non-finite figure as a MAC mismatch, not a canonicalization leak", () => {
    const text =
      `{"v":1,"report":{"taskId":"T-x","state":"PAID","quoted":1e999,` +
      `"paid":9000,"remaining":1000,"complete":true},"mac":"${"0".repeat(64)}"}`;
    assert.throws(
      () => parseTaskSettlementReportJson(text, { auditSecret: SECRET }),
      /cannot parse task settlement report JSON: mac mismatch/,
    );
  });

  it("treats an empty secret as a configuration error on both sides", () => {
    assert.throws(
      () => renderTaskSettlementReportJson(EXACT, { auditSecret: "" }),
      /cannot render task settlement report JSON: auditSecret must not be empty/,
    );
    const text = renderTaskSettlementReportJson(EXACT, {
      auditSecret: SECRET,
    });
    assert.throws(
      () => parseTaskSettlementReportJson(text, { auditSecret: "" }),
      /cannot parse task settlement report JSON: auditSecret must not be empty/,
    );
  });

  it("treats a mistyped secret as a configuration error on both sides", () => {
    const bad = { auditSecret: 42 } as unknown as { auditSecret: string };
    assert.throws(
      () => renderTaskSettlementReportJson(EXACT, bad),
      /auditSecret must be a non-empty string or Buffer, got number/,
    );
    const text = renderTaskSettlementReportJson(EXACT, {
      auditSecret: SECRET,
    });
    assert.throws(
      () => parseTaskSettlementReportJson(text, bad),
      /auditSecret must be a non-empty string or Buffer, got number/,
    );
  });

  it("rejects rendering a malformed report in keyed mode before any text", () => {
    const wrong = { ...UNDERPAID, remaining: 999 };
    assert.throws(
      () => renderTaskSettlementReportJson(wrong, { auditSecret: SECRET }),
      /cannot render task settlement report JSON:/,
    );
  });

  it("leaves the unkeyed form unchanged", () => {
    const text = renderTaskSettlementReportJson(UNDERPAID);
    assert.deepEqual(parseTaskSettlementReportJson(text), UNDERPAID);
    assert.equal(renderTaskSettlementReportJson(UNDERPAID, {}), text);
  });

  it("returns fresh objects: two keyed parses are independent copies", () => {
    const text = renderTaskSettlementReportJson(UNDERPAID, {
      auditSecret: SECRET,
    });
    const a = parseTaskSettlementReportJson(text, { auditSecret: SECRET });
    const b = parseTaskSettlementReportJson(text, { auditSecret: SECRET });
    assert.deepEqual(a, b);
    assert.notEqual(a, b);
    assert.notEqual(a.mismatch, b.mismatch);
  });
});
