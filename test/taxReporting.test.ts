import assert from "node:assert/strict";
import test from "node:test";

import {
  ContributorTaxReporting,
  DEFAULT_TAX_REPORTING_POLICY,
  TaxReportingError,
} from "../src/index.js";

function pay(
  engine: ContributorTaxReporting,
  payoutId: string,
  amountMinor: number,
  paidAt: string,
  extra: Partial<{ contributorId: string; category: string; currency: string }> = {},
) {
  return engine.recordPayout({
    payoutId,
    contributorId: extra.contributorId ?? "alice",
    category: (extra.category ?? "task_payout") as never,
    amountMinor,
    currency: extra.currency ?? "USD",
    paidAt,
  });
}

function w9(engine: ContributorTaxReporting, contributorId = "alice") {
  return engine.recordProfile({
    contributorId,
    legalName: "Alice Example",
    formType: "W-9",
    tinLast4: "6789",
    country: "US",
    taxClassification: "individual",
    certifiedAt: "2026-01-15T00:00:00.000Z",
  });
}

test("tax: crossing the $600 threshold flips status and dates the crossing", () => {
  const engine = new ContributorTaxReporting();
  w9(engine);
  let summary = pay(engine, "p1", 40_000, "2026-03-01T00:00:00.000Z");
  assert.equal(summary.status, "below_threshold");
  assert.equal(summary.reportable, false);
  assert.equal(summary.thresholdCrossedAt, null);
  summary = pay(engine, "p2", 25_000, "2026-07-01T00:00:00.000Z");
  assert.equal(summary.status, "reportable");
  assert.equal(summary.netReportableMinor, 65_000);
  assert.equal(summary.thresholdCrossedAt, "2026-07-01T00:00:00.000Z");
  assert.equal(summary.profile.complete, true);
  assert.equal(summary.estimatedWithholdingMinor, 0);
});

test("tax: reimbursements are tracked but excluded from the reportable net", () => {
  const engine = new ContributorTaxReporting();
  w9(engine);
  pay(engine, "p1", 50_000, "2026-03-01T00:00:00.000Z");
  const summary = pay(engine, "p2", 90_000, "2026-03-02T00:00:00.000Z", {
    category: "reimbursement",
  });
  assert.equal(summary.netReportableMinor, 50_000);
  assert.equal(summary.reimbursementMinor, 90_000);
  assert.equal(summary.status, "below_threshold");
  assert.equal(summary.payoutCount, 2);
});

test("tax: a reversal after crossing names dropped_below_threshold", () => {
  const engine = new ContributorTaxReporting();
  w9(engine);
  pay(engine, "p1", 70_000, "2026-03-01T00:00:00.000Z");
  const summary = pay(engine, "p2", -20_000, "2026-09-01T00:00:00.000Z");
  assert.equal(summary.grossMinor, 70_000);
  assert.equal(summary.reversalMinor, 20_000);
  assert.equal(summary.netReportableMinor, 50_000);
  assert.equal(summary.status, "dropped_below_threshold");
  assert.equal(summary.thresholdCrossedAt, "2026-03-01T00:00:00.000Z");
});

test("tax: missing profile requires withholding and estimates 24% of net", () => {
  const engine = new ContributorTaxReporting();
  const summary = pay(engine, "p1", 100_000, "2026-03-01T00:00:00.000Z");
  assert.equal(summary.profile.formType, null);
  assert.deepEqual(summary.profile.withholdingReasons, ["MISSING_PROFILE"]);
  assert.equal(summary.profile.withholdingRequired, true);
  assert.equal(summary.estimatedWithholdingMinor, 24_000);
});

test("tax: W-8 expiry and B-notice each name their withholding reason", () => {
  const engine = new ContributorTaxReporting();
  engine.recordProfile({
    contributorId: "bob",
    legalName: "Bob Example",
    formType: "W-8BEN",
    tinLast4: "1234",
    country: "DE",
    certifiedAt: "2022-06-01T00:00:00.000Z",
  });
  const fresh = engine.assessProfile("bob", "2025-12-31T00:00:00.000Z");
  assert.equal(fresh.complete, true);
  const stale = engine.assessProfile("bob", "2026-01-01T00:00:00.000Z");
  assert.equal(stale.expired, true);
  assert.deepEqual(stale.withholdingReasons, ["EXPIRED_FORM"]);

  engine.recordProfile({
    contributorId: "carol",
    legalName: "Carol Example",
    formType: "W-9",
    country: "US",
    certifiedAt: "2026-01-01T00:00:00.000Z",
    backupWithholdingNotice: true,
  });
  const carol = engine.assessProfile("carol", "2026-06-01T00:00:00.000Z");
  assert.deepEqual(carol.withholdingReasons, [
    "MISSING_TIN",
    "BACKUP_WITHHOLDING_NOTICE",
  ]);
});

test("tax: a full TIN is rejected, only last four digits are stored", () => {
  const engine = new ContributorTaxReporting();
  assert.throws(
    () =>
      engine.recordProfile({
        contributorId: "alice",
        legalName: "Alice Example",
        formType: "W-9",
        tinLast4: "123456789",
        country: "US",
        certifiedAt: "2026-01-15T00:00:00.000Z",
      }),
    (error: unknown) =>
      error instanceof TaxReportingError && error.code === "INVALID_INPUT",
  );
});

test("tax: duplicate payout id is a conflict, never a double count", () => {
  const engine = new ContributorTaxReporting();
  pay(engine, "p1", 10_000, "2026-03-01T00:00:00.000Z");
  assert.throws(
    () => pay(engine, "p1", 10_000, "2026-03-01T00:00:00.000Z"),
    (error: unknown) =>
      error instanceof TaxReportingError && error.code === "PAYOUT_CONFLICT",
  );
  assert.equal(engine.summary("alice", 2026, "USD").netReportableMinor, 10_000);
});

test("tax: currencies and years are summarized separately, never converted", () => {
  const engine = new ContributorTaxReporting();
  w9(engine);
  pay(engine, "p1", 70_000, "2026-03-01T00:00:00.000Z");
  pay(engine, "p2", 70_000, "2026-03-01T00:00:00.000Z", { currency: "EUR" });
  pay(engine, "p3", 70_000, "2025-03-01T00:00:00.000Z");
  const year = engine.summariesForYear(2026);
  assert.equal(year.length, 2);
  assert.deepEqual(
    year.map((s) => s.currency),
    ["EUR", "USD"],
  );
  assert.equal(engine.summary("alice", 2025, "USD").netReportableMinor, 70_000);
});

test("tax: monthly breakdown buckets gross, reversals, and net by UTC month", () => {
  const engine = new ContributorTaxReporting();
  w9(engine);
  pay(engine, "p1", 30_000, "2026-01-15T00:00:00.000Z");
  pay(engine, "p2", 30_000, "2026-01-20T00:00:00.000Z", { category: "bonus" });
  pay(engine, "p3", -5_000, "2026-02-01T00:00:00.000Z");
  const summary = engine.summary("alice", 2026, "USD");
  assert.equal(summary.months.length, 12);
  assert.deepEqual(summary.months[0], {
    month: 1,
    grossMinor: 60_000,
    reversalMinor: 0,
    netReportableMinor: 60_000,
    payoutCount: 2,
  });
  assert.equal(summary.months[1]?.netReportableMinor, -5_000);
  assert.equal(summary.months[11]?.payoutCount, 0);
});

test("tax: issuing freezes a version; later payouts become a pending correction", () => {
  const engine = new ContributorTaxReporting();
  w9(engine);
  pay(engine, "p1", 80_000, "2026-03-01T00:00:00.000Z");
  const v1 = engine.issueReport("alice", 2026, "USD", "2027-01-15T00:00:00.000Z");
  assert.equal(v1.version, 1);
  assert.equal(v1.corrected, false);
  assert.equal(v1.supersedesVersion, null);
  assert.equal(v1.summary.netReportableMinor, 80_000);

  pay(engine, "p2", -10_000, "2026-12-20T00:00:00.000Z");
  const pending = engine.summary("alice", 2026, "USD");
  assert.equal(pending.issuedVersion, 1);
  assert.equal(pending.pendingCorrectionMinor, -10_000);
  // The issued version is not mutated by the late reversal.
  assert.equal(engine.reportsFor("alice", 2026, "USD")[0]?.summary.netReportableMinor, 80_000);

  const v2 = engine.issueReport("alice", 2026, "USD", "2027-02-01T00:00:00.000Z");
  assert.equal(v2.version, 2);
  assert.equal(v2.corrected, true);
  assert.equal(v2.supersedesVersion, 1);
  assert.equal(v2.deltaMinor, -10_000);
  assert.equal(engine.summary("alice", 2026, "USD").pendingCorrectionMinor, 0);
  assert.deepEqual(
    engine.auditLog().map((entry) => entry.type),
    ["PROFILE_RECORDED", "PAYOUT_RECORDED", "REPORT_ISSUED", "PAYOUT_RECORDED", "REPORT_CORRECTED"],
  );
});

test("tax: annual CSV quotes names and carries withholding reasons", () => {
  const engine = new ContributorTaxReporting();
  engine.recordProfile({
    contributorId: "alice",
    legalName: 'Alice "Al" Example, Jr.',
    formType: "W-9",
    tinLast4: "6789",
    country: "US",
    certifiedAt: "2026-01-15T00:00:00.000Z",
  });
  pay(engine, "p1", 80_000, "2026-03-01T00:00:00.000Z");
  pay(engine, "p2", 80_000, "2026-03-01T00:00:00.000Z", { contributorId: "mallory" });
  const csv = engine.annualCsv(2026);
  const lines = csv.trimEnd().split("\n");
  assert.equal(lines.length, 3);
  assert.ok(lines[0]?.startsWith("contributor_id,legal_name,tax_year"));
  assert.ok(lines[1]?.includes('"Alice ""Al"" Example, Jr."'));
  assert.ok(lines[2]?.includes("MISSING_PROFILE"));
  assert.ok(lines[2]?.includes(",19200,"));
});

test("tax: policy overrides and validation reject bad shapes", () => {
  assert.equal(DEFAULT_TAX_REPORTING_POLICY.reportingThresholdMinor, 60_000);
  const engine = new ContributorTaxReporting({ reportingThresholdMinor: 10_000 });
  const summary = pay(engine, "p1", 10_000, "2026-03-01T00:00:00.000Z");
  assert.equal(summary.status, "reportable");

  assert.throws(
    () => new ContributorTaxReporting({ backupWithholdingRateBps: 10_001 }),
    (error: unknown) =>
      error instanceof TaxReportingError && error.code === "INVALID_POLICY",
  );
  assert.throws(
    () => pay(engine, "p2", 0, "2026-03-01T00:00:00.000Z"),
    (error: unknown) =>
      error instanceof TaxReportingError && error.code === "INVALID_INPUT",
  );
  assert.throws(
    () =>
      engine.recordPayout({
        payoutId: "p3",
        contributorId: "alice",
        category: "task_payout",
        amountMinor: 100,
        currency: "usd",
        paidAt: "2026-03-01T00:00:00.000Z",
      }),
    (error: unknown) =>
      error instanceof TaxReportingError && error.code === "INVALID_INPUT",
  );
});
