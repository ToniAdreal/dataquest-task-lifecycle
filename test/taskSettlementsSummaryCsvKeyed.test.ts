import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  parseTaskSettlementsCsv,
  renderTaskSettlementsCsv,
  type TaskSettlementsSummary,
} from "../src/index.js";

/**
 * Keyed summary CSV (backlog #1681): `renderTaskSettlementsCsv` /
 * `parseTaskSettlementsCsv` with `{ auditSecret }` — the dataquest
 * mirror of escrow's keyed summary CSV (backlog #1680), reusing the
 * single-report CSV trailer format (backlog #1678) with its own
 * domain tag. The summary CSV is the finance reconciliation main
 * table; until now only the summary JSON had a keyed form, so a
 * total edited in the spreadsheet hop imported silently.
 */

const SECRET = "summary-csv-audit-secret-1681";

const MIXED: TaskSettlementsSummary = {
  tasks: 6,
  paid: 3,
  quotedTotal: 650000,
  paidTotal: 1634900,
  gap: -984900,
  mismatched: 1,
  unquotedPaid: 1,
  unquotedPaidTotal: 1009850,
};

const MIXED_PLAIN =
  "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal\n" +
  "6,3,650000,1634900,-984900,1,1,1009850";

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

const EXACT: TaskSettlementsSummary = {
  tasks: 2,
  paid: 2,
  quotedTotal: 420000,
  paidTotal: 420000,
  gap: 0,
  mismatched: 0,
  unquotedPaid: 0,
  unquotedPaidTotal: 0,
};

/** Sign plain CSV text the way the keyed renderer documents. */
function sign(plain: string, secret: string | Buffer = SECRET): string {
  const mac = createHmac("sha256", secret)
    .update(`task-settlements-summary-csv:v1\n${plain}`, "utf8")
    .digest("hex");
  return `${plain}\n#mac:v1:${mac}`;
}

test("keyed round-trip: mixed (exact/underpaid/quoteless) summary, plain rows byte-identical", () => {
  const text = renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET });
  assert.ok(text.startsWith(`${MIXED_PLAIN}\n#mac:v1:`));
  assert.match(text, /\n#mac:v1:[0-9a-f]{64}$/);
  assert.deepEqual(parseTaskSettlementsCsv(text, { auditSecret: SECRET }), MIXED);
  assert.equal(
    renderTaskSettlementsCsv(parseTaskSettlementsCsv(text, { auditSecret: SECRET }), {
      auditSecret: SECRET,
    }),
    text,
  );
});

test("keyed round-trip: exact and all-zero summaries", () => {
  for (const summary of [EXACT, ZERO]) {
    const text = renderTaskSettlementsCsv(summary, { auditSecret: SECRET });
    assert.deepEqual(parseTaskSettlementsCsv(text, { auditSecret: SECRET }), summary);
  }
});

test("MAC coverage pinned against a hand-written plain CSV", () => {
  assert.equal(renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET }), sign(MIXED_PLAIN));
  assert.deepEqual(parseTaskSettlementsCsv(sign(MIXED_PLAIN), { auditSecret: SECRET }), MIXED);
});

test("string and Buffer secrets with the same bytes are interchangeable", () => {
  const asBuffer = renderTaskSettlementsCsv(MIXED, { auditSecret: Buffer.from(SECRET) });
  assert.equal(asBuffer, renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET }));
  assert.deepEqual(parseTaskSettlementsCsv(asBuffer, { auditSecret: SECRET }), MIXED);
});

test("the secret never appears in the keyed output", () => {
  const text = renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET });
  assert.ok(!text.includes(SECRET));
});

test("tampered total is rejected as mac mismatch", () => {
  const text = renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET });
  const tampered = text.replace("1634900", "1634901");
  assert.throws(
    () => parseTaskSettlementsCsv(tampered, { auditSecret: SECRET }),
    /cannot parse task settlements CSV: mac mismatch/,
  );
});

test("tampered MAC is rejected", () => {
  const text = renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET });
  const tampered = text.replace(/#mac:v1:([0-9a-f])/, (_m, c: string) =>
    `#mac:v1:${c === "0" ? "1" : "0"}`,
  );
  assert.throws(
    () => parseTaskSettlementsCsv(tampered, { auditSecret: SECRET }),
    /mac mismatch/,
  );
});

test("wrong secret is rejected", () => {
  const text = renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET });
  assert.throws(
    () => parseTaskSettlementsCsv(text, { auditSecret: "other-secret" }),
    /mac mismatch/,
  );
});

test("plain document parsed with a secret fails the trailer check (no downgrade)", () => {
  assert.throws(
    () => parseTaskSettlementsCsv(MIXED_PLAIN, { auditSecret: SECRET }),
    /keyed CSV must end with a #mac:v1:<hex> trailer line/,
  );
});

test("keyed document parsed without a secret fails the record count", () => {
  const text = renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET });
  assert.throws(() => parseTaskSettlementsCsv(text), /expected 2 records/);
});

test("single-report domain tag does not verify on the summary CSV", () => {
  const mac = createHmac("sha256", SECRET)
    .update(`task-settlement-report-csv:v1\n${MIXED_PLAIN}`, "utf8")
    .digest("hex");
  assert.throws(
    () => parseTaskSettlementsCsv(`${MIXED_PLAIN}\n#mac:v1:${mac}`, { auditSecret: SECRET }),
    /mac mismatch/,
  );
});

test("correctly-signed but arithmetically wrong CSV still reports the arithmetic error", () => {
  const badGap = MIXED_PLAIN.replace("-984900", "-984901");
  assert.throws(
    () => parseTaskSettlementsCsv(sign(badGap), { auditSecret: SECRET }),
    /cannot parse task settlements CSV: .*gap/,
  );
});

test("correctly-signed but structurally wrong CSV still reports the structural error", () => {
  const badHeader = MIXED_PLAIN.replace("tasks,", "task,");
  assert.throws(
    () => parseTaskSettlementsCsv(sign(badHeader), { auditSecret: SECRET }),
    /header must be exactly/,
  );
});

test("unsupported trailer version is named in the error", () => {
  const text = sign(MIXED_PLAIN).replace("#mac:v1:", "#mac:v2:");
  assert.throws(
    () => parseTaskSettlementsCsv(text, { auditSecret: SECRET }),
    /unsupported mac trailer version "v2"/,
  );
});

test("malformed trailer fails the trailer check", () => {
  assert.throws(
    () => parseTaskSettlementsCsv(`${MIXED_PLAIN}\n#mac:v1:abc123`, { auditSecret: SECRET }),
    /keyed CSV must end with a #mac:v1:<hex> trailer line/,
  );
});

test("empty or mistyped secret is a configuration error on both sides", () => {
  for (const bad of ["", Buffer.alloc(0), 42, null]) {
    assert.throws(
      () =>
        renderTaskSettlementsCsv(MIXED, {
          auditSecret: bad as unknown as string,
        }),
      /cannot render task settlements summary as CSV: auditSecret/,
    );
    assert.throws(
      () =>
        parseTaskSettlementsCsv(MIXED_PLAIN, {
          auditSecret: bad as unknown as string,
        }),
      /cannot parse task settlements CSV: auditSecret/,
    );
  }
});

test("non-string input with a secret throws the input error", () => {
  assert.throws(
    () => parseTaskSettlementsCsv(42 as unknown as string, { auditSecret: SECRET }),
    /input must be a CSV string/,
  );
});

test("transport noise tolerated: BOM, CRLF endings, trailing blank lines", () => {
  const text = renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET });
  assert.deepEqual(
    parseTaskSettlementsCsv(`\uFEFF${text}`, { auditSecret: SECRET }),
    MIXED,
  );
  assert.deepEqual(
    parseTaskSettlementsCsv(text.replace(/\n/g, "\r\n"), { auditSecret: SECRET }),
    MIXED,
  );
  assert.deepEqual(
    parseTaskSettlementsCsv(`${text}\n\n`, { auditSecret: SECRET }),
    MIXED,
  );
});

test("unkeyed behavior unchanged and keyed parses return fresh objects", () => {
  assert.equal(renderTaskSettlementsCsv(MIXED), MIXED_PLAIN);
  assert.deepEqual(parseTaskSettlementsCsv(MIXED_PLAIN), MIXED);
  const text = renderTaskSettlementsCsv(MIXED, { auditSecret: SECRET });
  const a = parseTaskSettlementsCsv(text, { auditSecret: SECRET });
  const b = parseTaskSettlementsCsv(text, { auditSecret: SECRET });
  assert.notEqual(a, b);
  assert.deepEqual(a, b);
});
