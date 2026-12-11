/**
 * Keyed (HMAC) single-task settlement report CSV (backlog #1678) —
 * `renderTaskSettlementReportCsv(report, { auditSecret })` /
 * `parseTaskSettlementReportCsv(text, { auditSecret })`, the keyed
 * second step after the plain form (backlog #1660), mirroring the
 * keyed single-report JSON (backlog #1657) and escrow's keyed
 * single-report CSV trailer (backlog #1677).
 *
 * Rules under test:
 *  - exact / underpaid / quoteless reports round-trip through the
 *    `#mac:v1:<hex>` trailer form and re-render byte-identically,
 *    with the plain rows byte-identical to the unkeyed rendering
 *  - the MAC is HMAC-SHA256 over the domain-separated plain CSV
 *    text (pinned against a hand-written plain string), compared
 *    in constant time; a string secret and a Buffer of the same
 *    bytes are interchangeable, and the secret never enters the
 *    text
 *  - a tampered figure / MAC, a wrong secret, a missing trailer,
 *    and a non-v1 trailer are all rejected
 *  - the two forms never accept each other: plain parsed with a
 *    secret and keyed parsed without one both throw — no silent
 *    downgrade in either direction
 *  - a correctly-signed but arithmetically or structurally wrong
 *    CSV still reports that error (MAC first, then shape +
 *    arithmetic), and an empty / mistyped secret is a
 *    configuration error on both sides
 *  - transport noise (BOM, CRLF, trailing blank lines) is
 *    tolerated, and a quoted payoutRef carrying its own line
 *    break (LF or CRLF) still verifies
 *  - the unkeyed form is unchanged
 */

import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  TaskLifecycle,
  buildTaskSettlementReport,
  parseTaskSettlementReportCsv,
  renderTaskSettlementReportCsv,
} from "../src/index.js";
import type { TaskSettlementReport } from "../src/index.js";

const SECRET = "report-csv-mac-secret";
const WRONG = "report-csv-mac-secret-wrong";
const HEADER =
  "taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted,mismatchPaid,mismatchDelta,complete";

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

/** Sign a plain CSV text the way the keyed renderer does. */
function sign(plain: string, secret: string = SECRET): string {
  const mac = createHmac("sha256", secret)
    .update(`task-settlement-report-csv:v1\n${plain}`, "utf8")
    .digest("hex");
  return `${plain}\n#mac:v1:${mac}`;
}

function keyedRoundTrip(report: TaskSettlementReport): string {
  const text = renderTaskSettlementReportCsv(report, {
    auditSecret: SECRET,
  });
  const parsed = parseTaskSettlementReportCsv(text, {
    auditSecret: SECRET,
  });
  assert.deepEqual(parsed, report);
  assert.equal(
    renderTaskSettlementReportCsv(parsed, { auditSecret: SECRET }),
    text,
  );
  return text;
}

describe("keyed single-task settlement report CSV", () => {
  it("round-trips exact / underpaid / quoteless reports byte-identically", () => {
    for (const report of [EXACT, UNDERPAID, QUOTELESS]) {
      const text = keyedRoundTrip(report);
      // The plain rows are byte-identical to the unkeyed rendering;
      // the trailer is the only addition.
      const plain = renderTaskSettlementReportCsv(report);
      assert.ok(text.startsWith(`${plain}\n#mac:v1:`));
      assert.match(text, /\n#mac:v1:[0-9a-f]{64}$/);
    }
  });

  it("pins the MAC coverage against a hand-written plain CSV", () => {
    const plain = `${HEADER}\nT-under,PAID,10000,9000,1000,xfer-2,100,90,-10,true`;
    assert.equal(renderTaskSettlementReportCsv(UNDERPAID), plain);
    assert.equal(
      renderTaskSettlementReportCsv(UNDERPAID, { auditSecret: SECRET }),
      sign(plain),
    );
  });

  it("treats a string secret and a Buffer of the same bytes as one", () => {
    const text = renderTaskSettlementReportCsv(UNDERPAID, {
      auditSecret: Buffer.from(SECRET, "utf8"),
    });
    assert.deepEqual(
      parseTaskSettlementReportCsv(text, { auditSecret: SECRET }),
      UNDERPAID,
    );
    assert.equal(
      text,
      renderTaskSettlementReportCsv(UNDERPAID, { auditSecret: SECRET }),
    );
  });

  it("never writes the secret into the text", () => {
    const text = keyedRoundTrip(UNDERPAID);
    assert.ok(!text.includes(SECRET));
  });

  it("rejects a tampered figure", () => {
    const text = renderTaskSettlementReportCsv(UNDERPAID, {
      auditSecret: SECRET,
    }).replace(",9000,", ",10000,");
    assert.throws(
      () => parseTaskSettlementReportCsv(text, { auditSecret: SECRET }),
      /cannot parse task settlement report CSV: mac mismatch/,
    );
  });

  it("rejects a tampered MAC", () => {
    const text = renderTaskSettlementReportCsv(UNDERPAID, {
      auditSecret: SECRET,
    });
    const flipped = text.replace(
      /#mac:v1:([0-9a-f])/,
      (_m, c: string) => `#mac:v1:${c === "0" ? "1" : "0"}`,
    );
    assert.throws(
      () => parseTaskSettlementReportCsv(flipped, { auditSecret: SECRET }),
      /mac mismatch/,
    );
  });

  it("rejects the wrong secret", () => {
    const text = renderTaskSettlementReportCsv(UNDERPAID, {
      auditSecret: SECRET,
    });
    assert.throws(
      () => parseTaskSettlementReportCsv(text, { auditSecret: WRONG }),
      /mac mismatch/,
    );
  });

  it("never accepts the plain form when a secret is supplied", () => {
    const plain = renderTaskSettlementReportCsv(UNDERPAID);
    assert.throws(
      () => parseTaskSettlementReportCsv(plain, { auditSecret: SECRET }),
      /keyed CSV must end with a #mac:v1:<hex> trailer line/,
    );
  });

  it("never accepts the keyed form without a secret", () => {
    const text = renderTaskSettlementReportCsv(UNDERPAID, {
      auditSecret: SECRET,
    });
    assert.throws(
      () => parseTaskSettlementReportCsv(text),
      /expected 2 records \(header \+ 1 data row\), got 3/,
    );
  });

  it("reports the arithmetic error for a correctly-signed wrong CSV", () => {
    const plain = `${HEADER}\nT-under,PAID,10000,9000,999,xfer-2,100,90,-10,true`;
    assert.throws(
      () =>
        parseTaskSettlementReportCsv(sign(plain), { auditSecret: SECRET }),
      /remaining 999 does not match quoted 10000 minus paid 9000/,
    );
  });

  it("reports the structural error for a correctly-signed bad header", () => {
    const plain = `task,state\nT-under,PAID`;
    assert.throws(
      () =>
        parseTaskSettlementReportCsv(sign(plain), { auditSecret: SECRET }),
      /header must be exactly/,
    );
  });

  it("rejects an unsupported trailer version by name", () => {
    const plain = renderTaskSettlementReportCsv(UNDERPAID);
    const mac = createHmac("sha256", SECRET)
      .update(`task-settlement-report-csv:v1\n${plain}`, "utf8")
      .digest("hex");
    assert.throws(
      () =>
        parseTaskSettlementReportCsv(`${plain}\n#mac:v2:${mac}`, {
          auditSecret: SECRET,
        }),
      /unsupported mac trailer version "v2"/,
    );
  });

  it("rejects a malformed (short) trailer", () => {
    const plain = renderTaskSettlementReportCsv(UNDERPAID);
    assert.throws(
      () =>
        parseTaskSettlementReportCsv(`${plain}\n#mac:v1:abc123`, {
          auditSecret: SECRET,
        }),
      /keyed CSV must end with a #mac:v1:<hex> trailer line/,
    );
  });

  it("treats an empty or mistyped secret as a configuration error", () => {
    const text = renderTaskSettlementReportCsv(UNDERPAID, {
      auditSecret: SECRET,
    });
    for (const bad of ["", Buffer.alloc(0), 42, null] as unknown[]) {
      assert.throws(
        () =>
          renderTaskSettlementReportCsv(UNDERPAID, {
            auditSecret: bad as string,
          }),
        /cannot render task settlement report as CSV: auditSecret must/,
      );
      assert.throws(
        () =>
          parseTaskSettlementReportCsv(text, {
            auditSecret: bad as string,
          }),
        /cannot parse task settlement report CSV: auditSecret must/,
      );
    }
  });

  it("rejects non-string input in keyed mode", () => {
    assert.throws(
      () =>
        parseTaskSettlementReportCsv(42 as unknown as string, {
          auditSecret: SECRET,
        }),
      /input must be a CSV string/,
    );
  });

  it("tolerates BOM, CRLF endings, and trailing blank lines", () => {
    const text = renderTaskSettlementReportCsv(UNDERPAID, {
      auditSecret: SECRET,
    });
    const noisy = `\uFEFF${text.replace(/\n/g, "\r\n")}\r\n\r\n`;
    assert.deepEqual(
      parseTaskSettlementReportCsv(noisy, { auditSecret: SECRET }),
      UNDERPAID,
    );
  });

  it("verifies a quoted payoutRef carrying its own line break", () => {
    for (const ref of ["xfer\nline2", "xfer\r\nline2"]) {
      const report = buildTaskSettlementReport(toPaid("T-ref", 100, 100, ref));
      keyedRoundTrip(report);
    }
  });

  it("leaves the unkeyed form unchanged", () => {
    assert.equal(
      renderTaskSettlementReportCsv(UNDERPAID, {}),
      renderTaskSettlementReportCsv(UNDERPAID),
    );
    assert.deepEqual(
      parseTaskSettlementReportCsv(renderTaskSettlementReportCsv(UNDERPAID), {}),
      UNDERPAID,
    );
  });

  it("yields independent copies on repeated keyed parses", () => {
    const text = renderTaskSettlementReportCsv(UNDERPAID, {
      auditSecret: SECRET,
    });
    const a = parseTaskSettlementReportCsv(text, { auditSecret: SECRET });
    const b = parseTaskSettlementReportCsv(text, { auditSecret: SECRET });
    assert.deepEqual(a, b);
    assert.notEqual(a, b);
    assert.notEqual(a.mismatch, b.mismatch);
  });
});
