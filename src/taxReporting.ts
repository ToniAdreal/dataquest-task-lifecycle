/**
 * Contributor tax reporting for marketplace payouts.
 *
 * Paying contributors is only half the obligation: at year end the
 * marketplace must know who crossed the reporting threshold, whose
 * tax form is missing or expired, and what was already reported when
 * a late payout or reversal changes the number. This module is that
 * surface:
 *
 * - Payout ledger — every payout is recorded once under a caller
 *   payout id (re-recording the same id is a named conflict, never a
 *   silent double count). Amounts are signed minor units: a negative
 *   amount is a reversal/clawback of its category. Reimbursements
 *   are tracked but excluded from the reportable total, the way an
 *   accountable-plan reimbursement is not compensation.
 * - Annual summary — per contributor, tax year (UTC year of the
 *   payout date), and currency: gross, reversals, net reportable,
 *   payout count, a 12-month breakdown, and the date the running
 *   net first crossed the reporting threshold. A contributor who
 *   crossed and later dropped back below through a reversal is
 *   named as such instead of quietly becoming unreportable.
 * - Tax profile gate — a W-9 / W-8BEN / W-8BEN-E profile carries
 *   only the last four digits of the TIN, never the full number.
 *   Missing profile, missing TIN, an expired W-8 form, or a
 *   backup-withholding (B-) notice each name a withholding reason,
 *   and the summary estimates backup withholding at the policy rate
 *   so finance sees the exposure before year end, not after.
 * - Versioned issuance — issuing a report freezes a versioned
 *   snapshot. Payouts recorded afterwards show up as a pending
 *   correction delta against the issued version; issuing again
 *   creates a corrected version that supersedes the previous one,
 *   with the delta named. Nothing already issued is mutated.
 * - CSV export of a year's summaries for the filing pipeline, with
 *   proper quoting.
 *
 * Honesty boundaries: thresholds, the withholding rate, and form
 * validity are sample policy defaults (a $600 threshold and 24%
 * backup withholding mirror common US practice), not tax advice and
 * not a filing. No FX conversion is invented: each currency is
 * summarized and thresholded on its own. TINs are never stored in
 * full. Contributor ids are caller-declared, not authentication,
 * and all state is in-process.
 */

export interface TaxReportingPolicy {
  /**
   * Net reportable minor units at or above which a contributor is
   * reportable for the year. Default 60000 ($600.00).
   */
  reportingThresholdMinor?: number;
  /** Backup withholding rate in basis points. Default 2400 (24%). */
  backupWithholdingRateBps?: number;
  /**
   * Years a W-8 form stays valid from certification (W-9 profiles
   * do not expire under this policy). Default 3.
   */
  w8ValidityYears?: number;
}

export interface ResolvedTaxReportingPolicy {
  reportingThresholdMinor: number;
  backupWithholdingRateBps: number;
  w8ValidityYears: number;
}

export const DEFAULT_TAX_REPORTING_POLICY: ResolvedTaxReportingPolicy =
  Object.freeze({
    reportingThresholdMinor: 60_000,
    backupWithholdingRateBps: 2_400,
    w8ValidityYears: 3,
  });

export type TaxReportingErrorCode =
  | "INVALID_POLICY"
  | "INVALID_INPUT"
  | "PAYOUT_CONFLICT"
  | "PROFILE_CONFLICT";

export class TaxReportingError extends Error {
  readonly code: TaxReportingErrorCode;
  constructor(code: TaxReportingErrorCode, message: string) {
    super(message);
    this.name = "TaxReportingError";
    this.code = code;
  }
}

export type PayoutCategory =
  | "task_payout"
  | "bonus"
  | "referral"
  | "prize"
  | "reimbursement";

const PAYOUT_CATEGORIES: ReadonlySet<string> = new Set([
  "task_payout",
  "bonus",
  "referral",
  "prize",
  "reimbursement",
]);

export type TaxFormType = "W-9" | "W-8BEN" | "W-8BEN-E";

export interface RecordPayoutInput {
  /** Caller payout id; recording it twice is a conflict. */
  payoutId: string;
  contributorId: string;
  category: PayoutCategory;
  /**
   * Signed minor units. Positive is a payment; negative is a
   * reversal/clawback of the same category. Zero is rejected.
   */
  amountMinor: number;
  /** ISO 4217 code, e.g. "USD". Summarized per currency, never converted. */
  currency: string;
  /** ISO timestamp the payout was made; its UTC year is the tax year. */
  paidAt: string;
}

export interface TaxProfileInput {
  contributorId: string;
  legalName: string;
  formType: TaxFormType;
  /** Last four digits of the TIN only — a full TIN is rejected. */
  tinLast4?: string;
  /** ISO 3166-1 alpha-2 country of tax residence. */
  country: string;
  taxClassification?: string;
  /** ISO timestamp the form was certified/signed. */
  certifiedAt: string;
  /** True when a backup-withholding (B-) notice is in effect. */
  backupWithholdingNotice?: boolean;
}

export type WithholdingReasonCode =
  | "MISSING_PROFILE"
  | "MISSING_TIN"
  | "EXPIRED_FORM"
  | "BACKUP_WITHHOLDING_NOTICE";

export interface TaxProfileAssessment {
  contributorId: string;
  /** Null when no profile is on file. */
  formType: TaxFormType | null;
  legalName: string | null;
  tinLast4: string | null;
  country: string | null;
  /** True when a profile exists with a TIN and no expiry/B-notice issue. */
  complete: boolean;
  expired: boolean;
  withholdingRequired: boolean;
  withholdingReasons: WithholdingReasonCode[];
}

export type TaxReportStatus =
  | "below_threshold"
  | "reportable"
  | "dropped_below_threshold";

export interface TaxMonthBreakdown {
  /** 1-12, UTC month of payout. */
  month: number;
  grossMinor: number;
  reversalMinor: number;
  netReportableMinor: number;
  payoutCount: number;
}

export interface ContributorTaxSummary {
  contributorId: string;
  taxYear: number;
  currency: string;
  status: TaxReportStatus;
  reportable: boolean;
  /** Positive reportable-category payments, minor units. */
  grossMinor: number;
  /** Absolute value of reportable-category reversals, minor units. */
  reversalMinor: number;
  /** gross - reversals; the number compared to the threshold. */
  netReportableMinor: number;
  /** Reimbursements, tracked but excluded from the reportable net. */
  reimbursementMinor: number;
  payoutCount: number;
  thresholdMinor: number;
  /** First date the running net reached the threshold, or null. */
  thresholdCrossedAt: string | null;
  months: TaxMonthBreakdown[];
  profile: TaxProfileAssessment;
  /** Estimated backup withholding on the net, 0 when not required. */
  estimatedWithholdingMinor: number;
  /** Latest issued report version for this slice, or null. */
  issuedVersion: number | null;
  /**
   * Net change since the issued version (0 when nothing issued or
   * nothing changed). Non-zero means a corrected report is due.
   */
  pendingCorrectionMinor: number;
}

export interface IssuedTaxReport {
  reportId: string;
  contributorId: string;
  taxYear: number;
  currency: string;
  version: number;
  /** Version this report supersedes, null for the first issue. */
  supersedesVersion: number | null;
  /** True when this version corrects an earlier issued version. */
  corrected: boolean;
  /** Change in net reportable versus the superseded version. */
  deltaMinor: number;
  issuedAt: string;
  summary: ContributorTaxSummary;
}

export type TaxAuditType =
  | "PROFILE_RECORDED"
  | "PAYOUT_RECORDED"
  | "REPORT_ISSUED"
  | "REPORT_CORRECTED";

export interface TaxAuditEntry {
  seq: number;
  type: TaxAuditType;
  contributorId: string;
  at: string;
  detail: string;
}

interface StoredPayout extends RecordPayoutInput {
  paidAtMs: number;
  taxYear: number;
  month: number;
}

function fail(code: TaxReportingErrorCode, message: string): never {
  throw new TaxReportingError(code, message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rejectUnknown(
  input: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  what: string,
): void {
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) {
      fail("INVALID_INPUT", `${what} has unknown field "${key}"`);
    }
  }
}

function requireId(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > 128) {
    fail("INVALID_INPUT", `${field} must be a non-empty string of at most 128 characters`);
  }
  return value;
}

function requireIsoMs(value: unknown, field: string): number {
  if (typeof value !== "string") {
    fail("INVALID_INPUT", `${field} must be an ISO timestamp string`);
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    fail("INVALID_INPUT", `${field} must be a parseable ISO timestamp`);
  }
  return ms;
}

function resolvePolicy(
  policy: TaxReportingPolicy | undefined,
): ResolvedTaxReportingPolicy {
  if (policy === undefined) return DEFAULT_TAX_REPORTING_POLICY;
  if (!isPlainObject(policy)) fail("INVALID_POLICY", "policy must be an object");
  rejectUnknown(
    policy,
    new Set(["reportingThresholdMinor", "backupWithholdingRateBps", "w8ValidityYears"]),
    "policy",
  );
  const resolved = { ...DEFAULT_TAX_REPORTING_POLICY };
  if (policy.reportingThresholdMinor !== undefined) {
    const v = policy.reportingThresholdMinor as number;
    if (!Number.isSafeInteger(v) || v <= 0) {
      fail("INVALID_POLICY", "reportingThresholdMinor must be a positive safe integer");
    }
    resolved.reportingThresholdMinor = v;
  }
  if (policy.backupWithholdingRateBps !== undefined) {
    const v = policy.backupWithholdingRateBps as number;
    if (!Number.isSafeInteger(v) || v < 0 || v > 10_000) {
      fail("INVALID_POLICY", "backupWithholdingRateBps must be an integer in [0, 10000]");
    }
    resolved.backupWithholdingRateBps = v;
  }
  if (policy.w8ValidityYears !== undefined) {
    const v = policy.w8ValidityYears as number;
    if (!Number.isSafeInteger(v) || v <= 0 || v > 50) {
      fail("INVALID_POLICY", "w8ValidityYears must be an integer in [1, 50]");
    }
    resolved.w8ValidityYears = v;
  }
  return Object.freeze(resolved);
}

function csvCell(value: string | number | boolean | null): string {
  if (value === null) return "";
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export class ContributorTaxReporting {
  readonly policy: ResolvedTaxReportingPolicy;
  readonly #payouts = new Map<string, StoredPayout>();
  readonly #profiles = new Map<string, TaxProfileInput>();
  readonly #reports: IssuedTaxReport[] = [];
  readonly #audit: TaxAuditEntry[] = [];
  #reportSeq = 0;

  constructor(policy?: TaxReportingPolicy) {
    this.policy = resolvePolicy(policy);
  }

  #log(type: TaxAuditType, contributorId: string, at: string, detail: string): void {
    this.#audit.push(
      Object.freeze({ seq: this.#audit.length + 1, type, contributorId, at, detail }),
    );
  }

  /**
   * Record (or replace, on re-certification) a contributor's tax
   * profile. Only the TIN's last four digits are accepted; passing
   * a longer digit string is rejected so a full TIN cannot be
   * stored by accident.
   */
  recordProfile(input: TaxProfileInput): TaxProfileAssessment {
    if (!isPlainObject(input)) fail("INVALID_INPUT", "profile must be an object");
    rejectUnknown(
      input,
      new Set([
        "contributorId",
        "legalName",
        "formType",
        "tinLast4",
        "country",
        "taxClassification",
        "certifiedAt",
        "backupWithholdingNotice",
      ]),
      "profile",
    );
    const contributorId = requireId(input.contributorId, "contributorId");
    const legalName = requireId(input.legalName, "legalName");
    if (input.formType !== "W-9" && input.formType !== "W-8BEN" && input.formType !== "W-8BEN-E") {
      fail("INVALID_INPUT", 'formType must be "W-9", "W-8BEN", or "W-8BEN-E"');
    }
    if (input.tinLast4 !== undefined && !/^\d{4}$/.test(input.tinLast4)) {
      fail(
        "INVALID_INPUT",
        "tinLast4 must be exactly the last 4 digits of the TIN; never pass a full TIN",
      );
    }
    if (typeof input.country !== "string" || !/^[A-Z]{2}$/.test(input.country)) {
      fail("INVALID_INPUT", "country must be an ISO 3166-1 alpha-2 code");
    }
    if (
      input.taxClassification !== undefined &&
      (typeof input.taxClassification !== "string" || input.taxClassification.trim() === "")
    ) {
      fail("INVALID_INPUT", "taxClassification must be a non-empty string when present");
    }
    requireIsoMs(input.certifiedAt, "certifiedAt");
    if (
      input.backupWithholdingNotice !== undefined &&
      typeof input.backupWithholdingNotice !== "boolean"
    ) {
      fail("INVALID_INPUT", "backupWithholdingNotice must be a boolean when present");
    }
    const stored: TaxProfileInput = Object.freeze({ ...input, contributorId, legalName });
    this.#profiles.set(contributorId, stored);
    this.#log(
      "PROFILE_RECORDED",
      contributorId,
      input.certifiedAt,
      `${input.formType} profile recorded for ${legalName}`,
    );
    return this.assessProfile(contributorId, input.certifiedAt);
  }

  /**
   * Assess a contributor's profile as of a date: completeness,
   * W-8 expiry, and every named backup-withholding reason.
   */
  assessProfile(contributorId: string, asOf: string): TaxProfileAssessment {
    requireId(contributorId, "contributorId");
    const asOfMs = requireIsoMs(asOf, "asOf");
    const profile = this.#profiles.get(contributorId);
    if (profile === undefined) {
      return Object.freeze({
        contributorId,
        formType: null,
        legalName: null,
        tinLast4: null,
        country: null,
        complete: false,
        expired: false,
        withholdingRequired: true,
        withholdingReasons: Object.freeze(["MISSING_PROFILE"]) as WithholdingReasonCode[],
      });
    }
    const reasons: WithholdingReasonCode[] = [];
    if (profile.tinLast4 === undefined) reasons.push("MISSING_TIN");
    let expired = false;
    if (profile.formType !== "W-9") {
      const certified = new Date(Date.parse(profile.certifiedAt));
      const expiry = Date.UTC(
        certified.getUTCFullYear() + this.policy.w8ValidityYears,
        11,
        31,
        23,
        59,
        59,
        999,
      );
      expired = asOfMs > expiry;
      if (expired) reasons.push("EXPIRED_FORM");
    }
    if (profile.backupWithholdingNotice === true) {
      reasons.push("BACKUP_WITHHOLDING_NOTICE");
    }
    return Object.freeze({
      contributorId,
      formType: profile.formType,
      legalName: profile.legalName,
      tinLast4: profile.tinLast4 ?? null,
      country: profile.country,
      complete: reasons.length === 0,
      expired,
      withholdingRequired: reasons.length > 0,
      withholdingReasons: Object.freeze(reasons) as WithholdingReasonCode[],
    });
  }

  /**
   * Record one payout. The payout id is the idempotency key:
   * recording it again — even with identical fields — is a named
   * conflict, so a retried ledger import cannot double a
   * contributor's reportable total.
   */
  recordPayout(input: RecordPayoutInput): ContributorTaxSummary {
    if (!isPlainObject(input)) fail("INVALID_INPUT", "payout must be an object");
    rejectUnknown(
      input,
      new Set(["payoutId", "contributorId", "category", "amountMinor", "currency", "paidAt"]),
      "payout",
    );
    const payoutId = requireId(input.payoutId, "payoutId");
    const contributorId = requireId(input.contributorId, "contributorId");
    if (typeof input.category !== "string" || !PAYOUT_CATEGORIES.has(input.category)) {
      fail("INVALID_INPUT", `category must be one of ${[...PAYOUT_CATEGORIES].join(", ")}`);
    }
    if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor === 0) {
      fail("INVALID_INPUT", "amountMinor must be a non-zero safe integer (negative = reversal)");
    }
    if (typeof input.currency !== "string" || !/^[A-Z]{3}$/.test(input.currency)) {
      fail("INVALID_INPUT", "currency must be an ISO 4217 code");
    }
    const paidAtMs = requireIsoMs(input.paidAt, "paidAt");
    if (this.#payouts.has(payoutId)) {
      fail("PAYOUT_CONFLICT", `payout "${payoutId}" is already recorded`);
    }
    const paid = new Date(paidAtMs);
    const stored: StoredPayout = Object.freeze({
      ...input,
      payoutId,
      contributorId,
      paidAtMs,
      taxYear: paid.getUTCFullYear(),
      month: paid.getUTCMonth() + 1,
    });
    this.#payouts.set(payoutId, stored);
    this.#log(
      "PAYOUT_RECORDED",
      contributorId,
      input.paidAt,
      `${input.category} ${input.amountMinor} ${input.currency} (${payoutId})`,
    );
    return this.summary(contributorId, stored.taxYear, input.currency, input.paidAt);
  }

  #slice(contributorId: string, taxYear: number, currency: string): StoredPayout[] {
    return [...this.#payouts.values()]
      .filter(
        (p) => p.contributorId === contributorId && p.taxYear === taxYear && p.currency === currency,
      )
      .sort((a, b) => a.paidAtMs - b.paidAtMs || (a.payoutId < b.payoutId ? -1 : 1));
  }

  #latestReport(
    contributorId: string,
    taxYear: number,
    currency: string,
  ): IssuedTaxReport | null {
    let latest: IssuedTaxReport | null = null;
    for (const report of this.#reports) {
      if (
        report.contributorId === contributorId &&
        report.taxYear === taxYear &&
        report.currency === currency &&
        (latest === null || report.version > latest.version)
      ) {
        latest = report;
      }
    }
    return latest;
  }

  /**
   * Annual summary for one contributor / year / currency. `asOf`
   * dates the profile assessment (expiry, withholding); it
   * defaults to the end of the tax year.
   */
  summary(
    contributorId: string,
    taxYear: number,
    currency: string,
    asOf?: string,
  ): ContributorTaxSummary {
    requireId(contributorId, "contributorId");
    if (!Number.isSafeInteger(taxYear) || taxYear < 1970 || taxYear > 9999) {
      fail("INVALID_INPUT", "taxYear must be a four-digit year");
    }
    if (typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) {
      fail("INVALID_INPUT", "currency must be an ISO 4217 code");
    }
    const asOfIso = asOf ?? `${taxYear}-12-31T23:59:59.999Z`;
    requireIsoMs(asOfIso, "asOf");

    const payouts = this.#slice(contributorId, taxYear, currency);
    let grossMinor = 0;
    let reversalMinor = 0;
    let reimbursementMinor = 0;
    let runningNet = 0;
    let thresholdCrossedAt: string | null = null;
    const months: TaxMonthBreakdown[] = Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      grossMinor: 0,
      reversalMinor: 0,
      netReportableMinor: 0,
      payoutCount: 0,
    }));
    for (const payout of payouts) {
      const bucket = months[payout.month - 1]!;
      bucket.payoutCount += 1;
      if (payout.category === "reimbursement") {
        reimbursementMinor += payout.amountMinor;
        continue;
      }
      if (payout.amountMinor > 0) {
        grossMinor += payout.amountMinor;
        bucket.grossMinor += payout.amountMinor;
      } else {
        reversalMinor += -payout.amountMinor;
        bucket.reversalMinor += -payout.amountMinor;
      }
      bucket.netReportableMinor += payout.amountMinor;
      runningNet += payout.amountMinor;
      if (
        thresholdCrossedAt === null &&
        runningNet >= this.policy.reportingThresholdMinor
      ) {
        thresholdCrossedAt = payout.paidAt;
      }
    }
    const netReportableMinor = grossMinor - reversalMinor;
    const reportable = netReportableMinor >= this.policy.reportingThresholdMinor;
    const status: TaxReportStatus = reportable
      ? "reportable"
      : thresholdCrossedAt !== null
        ? "dropped_below_threshold"
        : "below_threshold";
    const profile = this.assessProfile(contributorId, asOfIso);
    const estimatedWithholdingMinor =
      profile.withholdingRequired && netReportableMinor > 0
        ? Math.round((netReportableMinor * this.policy.backupWithholdingRateBps) / 10_000)
        : 0;
    const latest = this.#latestReport(contributorId, taxYear, currency);
    return Object.freeze({
      contributorId,
      taxYear,
      currency,
      status,
      reportable,
      grossMinor,
      reversalMinor,
      netReportableMinor,
      reimbursementMinor,
      payoutCount: payouts.length,
      thresholdMinor: this.policy.reportingThresholdMinor,
      thresholdCrossedAt,
      months: Object.freeze(months.map((m) => Object.freeze(m))) as TaxMonthBreakdown[],
      profile,
      estimatedWithholdingMinor,
      issuedVersion: latest?.version ?? null,
      pendingCorrectionMinor:
        latest === null ? 0 : netReportableMinor - latest.summary.netReportableMinor,
    });
  }

  /** Every contributor/currency slice with payouts in a tax year, sorted. */
  summariesForYear(taxYear: number, asOf?: string): ContributorTaxSummary[] {
    if (!Number.isSafeInteger(taxYear) || taxYear < 1970 || taxYear > 9999) {
      fail("INVALID_INPUT", "taxYear must be a four-digit year");
    }
    const slices = new Map<string, { contributorId: string; currency: string }>();
    for (const payout of this.#payouts.values()) {
      if (payout.taxYear !== taxYear) continue;
      slices.set(`${payout.contributorId}\0${payout.currency}`, {
        contributorId: payout.contributorId,
        currency: payout.currency,
      });
    }
    return [...slices.values()]
      .sort(
        (a, b) =>
          (a.contributorId < b.contributorId ? -1 : a.contributorId > b.contributorId ? 1 : 0) ||
          (a.currency < b.currency ? -1 : 1),
      )
      .map((s) => this.summary(s.contributorId, taxYear, s.currency, asOf));
  }

  /**
   * Issue a versioned report snapshot for one slice. Issuing again
   * after the ledger changed produces a corrected version that
   * supersedes the previous one and names the delta; the earlier
   * version is never mutated.
   */
  issueReport(
    contributorId: string,
    taxYear: number,
    currency: string,
    issuedAt: string,
  ): IssuedTaxReport {
    requireIsoMs(issuedAt, "issuedAt");
    const summary = this.summary(contributorId, taxYear, currency, issuedAt);
    const previous = this.#latestReport(contributorId, taxYear, currency);
    const version = (previous?.version ?? 0) + 1;
    this.#reportSeq += 1;
    const report: IssuedTaxReport = Object.freeze({
      reportId: `TAX-${taxYear}-${String(this.#reportSeq).padStart(4, "0")}`,
      contributorId,
      taxYear,
      currency,
      version,
      supersedesVersion: previous?.version ?? null,
      corrected: previous !== null,
      deltaMinor:
        previous === null
          ? summary.netReportableMinor
          : summary.netReportableMinor - previous.summary.netReportableMinor,
      issuedAt,
      summary,
    });
    this.#reports.push(report);
    this.#log(
      previous === null ? "REPORT_ISSUED" : "REPORT_CORRECTED",
      contributorId,
      issuedAt,
      `${report.reportId} v${version} net ${summary.netReportableMinor} ${currency} delta ${report.deltaMinor}`,
    );
    return report;
  }

  /** All issued versions for one slice, oldest first. */
  reportsFor(
    contributorId: string,
    taxYear: number,
    currency: string,
  ): IssuedTaxReport[] {
    return this.#reports.filter(
      (r) => r.contributorId === contributorId && r.taxYear === taxYear && r.currency === currency,
    );
  }

  /** CSV of a year's summaries for the filing pipeline. */
  annualCsv(taxYear: number, asOf?: string): string {
    const header = [
      "contributor_id",
      "legal_name",
      "tax_year",
      "currency",
      "status",
      "gross_minor",
      "reversal_minor",
      "net_reportable_minor",
      "reimbursement_minor",
      "payout_count",
      "threshold_crossed_at",
      "form_type",
      "tin_last4",
      "withholding_required",
      "withholding_reasons",
      "estimated_withholding_minor",
      "issued_version",
      "pending_correction_minor",
    ];
    const rows = this.summariesForYear(taxYear, asOf).map((s) =>
      [
        s.contributorId,
        s.profile.legalName,
        s.taxYear,
        s.currency,
        s.status,
        s.grossMinor,
        s.reversalMinor,
        s.netReportableMinor,
        s.reimbursementMinor,
        s.payoutCount,
        s.thresholdCrossedAt,
        s.profile.formType,
        s.profile.tinLast4,
        s.profile.withholdingRequired,
        s.profile.withholdingReasons.join(";"),
        s.estimatedWithholdingMinor,
        s.issuedVersion,
        s.pendingCorrectionMinor,
      ]
        .map(csvCell)
        .join(","),
    );
    return [header.join(","), ...rows].join("\n") + "\n";
  }

  auditLog(): TaxAuditEntry[] {
    return [...this.#audit];
  }
}
