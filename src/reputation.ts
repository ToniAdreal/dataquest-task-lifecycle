/**
 * Contributor reputation scoring derived from task audit histories.
 *
 * A two-sided data marketplace has to decide how much work a contributor
 * may hold at once and how closely their submissions need review. This
 * module derives that decision input from evidence the lifecycle already
 * records — approvals, rejections, resubmits, dispute rulings,
 * abandonment, and expiry after acceptance — instead of asking callers
 * to maintain a parallel score table that can drift from the audit log.
 *
 * Attribution: the contributor of a task is the `actor` recorded on its
 * `ACCEPT` entry. Callers who want per-person scores should dispatch
 * `ACCEPT` with the contributor's id as the actor (a role policy can
 * list the ids allowed to accept); dispatching every acceptance as the
 * generic role name `"contributor"` produces one pooled score for that
 * name, which is exactly what the history says. Tasks with no `ACCEPT`
 * entry, or an `ACCEPT` with no usable actor, are counted as
 * unattributed and never scored — the module does not invent an owner.
 *
 * Model: each signal contributes weighted evidence to a Beta posterior
 * seeded with a neutral prior (default alpha = beta = 2, so an
 * evidence-free contributor would sit at 50). The score is
 * `100 * (alpha + positive) / (alpha + beta + positive + negative)`,
 * so a single good task cannot mint a trusted contributor and a single
 * bad one cannot zero somebody out; volume moves the score. Evidence
 * decays with a configurable half-life (default 180 days) measured from
 * each history entry's timestamp, so recent behaviour outweighs old
 * behaviour and a contributor can rehabilitate a stale record.
 *
 * Honesty boundaries: actor strings are caller-declared, not
 * authentication, so a score is only as trustworthy as the caller's
 * dispatch discipline (the same boundary the role policy documents).
 * Signals are limited to what the history proves — there is no
 * submission-quality model, no identity verification, and no
 * cross-marketplace data. Expiry from states the contributor does not
 * control (review, payout) is deliberately not counted against them.
 */

import { TaskLifecycle, type TaskHistoryEntry } from "./taskLifecycle.js";

/** Reputation tier, from most to least trusted. */
export type ContributorTier =
  | "trusted"
  | "standard"
  | "new"
  | "watch"
  | "restricted";

/** Named evidence signals, used in the explainability breakdown. */
export type ReputationSignalCode =
  | "PAID_COMPLETION"
  | "FIRST_PASS_APPROVAL"
  | "APPROVAL_AFTER_REWORK"
  | "DISPUTE_UPHELD"
  | "REJECTION"
  | "RESUBMIT"
  | "DISPUTE_SPLIT"
  | "EXPIRY_AFTER_ACCEPT"
  | "DISPUTE_REJECTED"
  | "ABANDONMENT";

/** Per-signal evidence weights (all magnitudes; direction is fixed). */
export interface ReputationWeights {
  /** `PAYOUT_COMPLETE` reached. Default 2. */
  paidCompletion: number;
  /** `APPROVE` with no prior `REJECT` on the task. Default 2. */
  firstPassApproval: number;
  /** `APPROVE` after at least one `REJECT`. Default 0.5. */
  approvalAfterRework: number;
  /** `ARBITRATE_APPROVE`: the contributor's dispute was upheld. Default 1.5. */
  disputeUpheld: number;
  /** Each `REJECT`. Default 3. */
  rejection: number;
  /** Each `RESUBMIT`. Default 1. */
  resubmit: number;
  /** `ARBITRATE_SPLIT`: partial fault on both sides. Default 2. */
  disputeSplit: number;
  /** `EXPIRE` from `ACCEPTED`/`CAPTURING` (contributor-held states). Default 3. */
  expiryAfterAccept: number;
  /** `ARBITRATE_REJECT`: the contributor's dispute was denied. Default 4. */
  disputeRejected: number;
  /** `ABANDON`. Default 5. */
  abandonment: number;
}

export const DEFAULT_REPUTATION_WEIGHTS: Readonly<ReputationWeights> =
  Object.freeze({
    paidCompletion: 2,
    firstPassApproval: 2,
    approvalAfterRework: 0.5,
    disputeUpheld: 1.5,
    rejection: 3,
    resubmit: 1,
    disputeSplit: 2,
    expiryAfterAccept: 3,
    disputeRejected: 4,
    abandonment: 5,
  });

export interface ContributorReputationOptions {
  /**
   * Scoring instant for recency decay. A `Date` or a parseable date
   * string; defaults to the current time. History entries dated after
   * `now` are clamped to age zero (full weight) rather than rewarded
   * with a decay factor above 1, and counted in
   * `counts.futureDatedSignals`.
   */
  now?: Date | string;
  /**
   * Evidence half-life in days. Default 180. `Infinity` disables decay
   * (every signal counts at full weight regardless of age).
   */
  halfLifeDays?: number;
  /** Beta prior pseudo-count for positive evidence. Default 2. */
  priorAlpha?: number;
  /** Beta prior pseudo-count for negative evidence. Default 2. */
  priorBeta?: number;
  /**
   * Attributed tasks required before a contributor can leave the `new`
   * tier on the strength of good scores. Default 3. A poor score can
   * still place a contributor on `watch`/`restricted` sooner — the
   * minimum guards trust, not caution.
   */
  minTasksForTier?: number;
  /** Per-signal weight overrides; omitted signals keep their defaults. */
  weights?: Partial<ReputationWeights>;
}

/** Raw (undecayed) signal counts behind a score. */
export interface ContributorReputationCounts {
  /** Tasks attributed to this contributor (an `ACCEPT` naming them). */
  tasks: number;
  paidCompletions: number;
  firstPassApprovals: number;
  approvalsAfterRework: number;
  disputesUpheld: number;
  rejections: number;
  resubmits: number;
  disputesSplit: number;
  expiriesAfterAccept: number;
  disputesRejected: number;
  abandonments: number;
  /**
   * `EXPIRE` entries from states the contributor does not control
   * (`SUBMITTED`, `IN_REVIEW`, `APPROVED`, `PAYOUT_PENDING`). Reported
   * for visibility; never scored.
   */
  expiriesOutsideContributorControl: number;
  /** Scored signals whose timestamp is after `now` (clamped to age 0). */
  futureDatedSignals: number;
}

/** One explainability row: what fired, how often, and how much it moved. */
export interface ReputationReason {
  code: ReputationSignalCode;
  direction: "positive" | "negative";
  count: number;
  /** Decayed weighted evidence contributed (a magnitude, always >= 0). */
  weightedEvidence: number;
}

export interface ContributorReputation {
  /** Contributor id: the trimmed `ACCEPT` actor string. */
  contributorId: string;
  /** 0–100 posterior score; 50 is the neutral prior. */
  score: number;
  tier: ContributorTier;
  /**
   * How much evidence backs the score, 0–1:
   * `evidence / (evidence + priorAlpha + priorBeta)`. A high score at
   * low confidence is a promising newcomer, not a proven contributor.
   */
  confidence: number;
  /** Decayed weighted positive evidence (prior excluded). */
  positiveEvidence: number;
  /** Decayed weighted negative evidence (prior excluded). */
  negativeEvidence: number;
  counts: ContributorReputationCounts;
  /** Non-zero signals, largest weighted evidence first. */
  reasons: ReputationReason[];
  /** Attributed task ids, in input order. */
  taskIds: string[];
}

export interface ContributorReputationReport {
  /** Scoring instant as an ISO timestamp. */
  generatedAt: string;
  /** Contributors sorted by score descending, then id ascending. */
  contributors: ContributorReputation[];
  /** Tasks with no attributable `ACCEPT` actor; never scored. */
  unattributedTasks: number;
  totalTasks: number;
}

/** Work-allocation decision derived from a tier. */
export interface ContributorEligibility {
  tier: ContributorTier;
  canAcceptNewTask: boolean;
  maxConcurrentTasks: number;
  /** Submissions should get closer QA than the standard path. */
  requiresEnhancedReview: boolean;
  reasons: string[];
}

export interface ContributorEligibilityOptions {
  /** Per-tier concurrency caps; omitted tiers keep their defaults. */
  maxConcurrentByTier?: Partial<Record<ContributorTier, number>>;
}

const DEFAULT_MAX_CONCURRENT: Readonly<Record<ContributorTier, number>> =
  Object.freeze({
    trusted: 5,
    standard: 3,
    new: 1,
    watch: 1,
    restricted: 0,
  });

const OPTION_KEYS = new Set([
  "now",
  "halfLifeDays",
  "priorAlpha",
  "priorBeta",
  "minTasksForTier",
  "weights",
]);

const WEIGHT_KEYS = new Set(Object.keys(DEFAULT_REPUTATION_WEIGHTS));

const SIGNAL_DIRECTION: Record<ReputationSignalCode, "positive" | "negative"> =
  {
    PAID_COMPLETION: "positive",
    FIRST_PASS_APPROVAL: "positive",
    APPROVAL_AFTER_REWORK: "positive",
    DISPUTE_UPHELD: "positive",
    REJECTION: "negative",
    RESUBMIT: "negative",
    DISPUTE_SPLIT: "negative",
    EXPIRY_AFTER_ACCEPT: "negative",
    DISPUTE_REJECTED: "negative",
    ABANDONMENT: "negative",
  };

/** Signals severe enough to restrict even below the tier minimum. */
const SEVERE_CODES: ReadonlySet<ReputationSignalCode> = new Set([
  "ABANDONMENT",
  "DISPUTE_REJECTED",
]);

interface ResolvedOptions {
  nowMs: number;
  generatedAt: string;
  halfLifeDays: number;
  priorAlpha: number;
  priorBeta: number;
  minTasksForTier: number;
  weights: ReputationWeights;
}

function fail(message: string): never {
  throw new Error(`invalid reputation: ${message}`);
}

function resolveOptions(
  opts: ContributorReputationOptions | undefined,
): ResolvedOptions {
  if (opts !== undefined && (typeof opts !== "object" || opts === null || Array.isArray(opts))) {
    fail("options must be an object");
  }
  for (const key of Object.keys(opts ?? {})) {
    if (!OPTION_KEYS.has(key)) fail(`unknown option "${key}"`);
  }

  let nowMs = Date.now();
  if (opts?.now !== undefined) {
    nowMs =
      opts.now instanceof Date ? opts.now.getTime() : Date.parse(opts.now);
    if (typeof opts.now !== "string" && !(opts.now instanceof Date)) {
      fail("now must be a Date or a date string");
    }
    if (!Number.isFinite(nowMs)) fail("now must be a valid date");
  }

  const halfLifeDays = opts?.halfLifeDays ?? 180;
  if (
    typeof halfLifeDays !== "number" ||
    Number.isNaN(halfLifeDays) ||
    halfLifeDays <= 0
  ) {
    fail("halfLifeDays must be a positive number (Infinity disables decay)");
  }

  const priorAlpha = opts?.priorAlpha ?? 2;
  const priorBeta = opts?.priorBeta ?? 2;
  for (const [name, value] of [
    ["priorAlpha", priorAlpha],
    ["priorBeta", priorBeta],
  ] as const) {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      fail(`${name} must be a positive finite number`);
    }
  }

  const minTasksForTier = opts?.minTasksForTier ?? 3;
  if (!Number.isInteger(minTasksForTier) || minTasksForTier < 1) {
    fail("minTasksForTier must be an integer >= 1");
  }

  const weights: ReputationWeights = { ...DEFAULT_REPUTATION_WEIGHTS };
  if (opts?.weights !== undefined) {
    if (
      typeof opts.weights !== "object" ||
      opts.weights === null ||
      Array.isArray(opts.weights)
    ) {
      fail("weights must be an object");
    }
    for (const [key, value] of Object.entries(opts.weights)) {
      if (!WEIGHT_KEYS.has(key)) fail(`unknown weight "${key}"`);
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        fail(`weights.${key} must be a finite number >= 0`);
      }
      weights[key as keyof ReputationWeights] = value;
    }
  }

  return {
    nowMs,
    generatedAt: new Date(nowMs).toISOString(),
    halfLifeDays,
    priorAlpha,
    priorBeta,
    minTasksForTier,
    weights,
  };
}

interface Accumulator {
  contributorId: string;
  taskIds: string[];
  counts: ContributorReputationCounts;
  /** Decayed weighted evidence per signal code. */
  evidenceByCode: Map<ReputationSignalCode, number>;
  countByCode: Map<ReputationSignalCode, number>;
  severeSignals: number;
}

function emptyCounts(): ContributorReputationCounts {
  return {
    tasks: 0,
    paidCompletions: 0,
    firstPassApprovals: 0,
    approvalsAfterRework: 0,
    disputesUpheld: 0,
    rejections: 0,
    resubmits: 0,
    disputesSplit: 0,
    expiriesAfterAccept: 0,
    disputesRejected: 0,
    abandonments: 0,
    expiriesOutsideContributorControl: 0,
    futureDatedSignals: 0,
  };
}

const COUNT_FIELD: Record<
  ReputationSignalCode,
  keyof ContributorReputationCounts
> = {
  PAID_COMPLETION: "paidCompletions",
  FIRST_PASS_APPROVAL: "firstPassApprovals",
  APPROVAL_AFTER_REWORK: "approvalsAfterRework",
  DISPUTE_UPHELD: "disputesUpheld",
  REJECTION: "rejections",
  RESUBMIT: "resubmits",
  DISPUTE_SPLIT: "disputesSplit",
  EXPIRY_AFTER_ACCEPT: "expiriesAfterAccept",
  DISPUTE_REJECTED: "disputesRejected",
  ABANDONMENT: "abandonments",
};

const WEIGHT_FIELD: Record<ReputationSignalCode, keyof ReputationWeights> = {
  PAID_COMPLETION: "paidCompletion",
  FIRST_PASS_APPROVAL: "firstPassApproval",
  APPROVAL_AFTER_REWORK: "approvalAfterRework",
  DISPUTE_UPHELD: "disputeUpheld",
  REJECTION: "rejection",
  RESUBMIT: "resubmit",
  DISPUTE_SPLIT: "disputeSplit",
  EXPIRY_AFTER_ACCEPT: "expiryAfterAccept",
  DISPUTE_REJECTED: "disputeRejected",
  ABANDONMENT: "abandonment",
};

/**
 * Score every contributor named by an `ACCEPT` entry across `tasks`.
 *
 * Duplicate task ids are rejected: scoring the same task twice would
 * double-count its evidence, and silently deduplicating would hide a
 * caller bug. The input tasks are only read, never mutated.
 */
export function scoreContributors(
  tasks: readonly TaskLifecycle[],
  opts?: ContributorReputationOptions,
): ContributorReputationReport {
  const resolved = resolveOptions(opts);
  if (!Array.isArray(tasks)) fail("tasks must be an array");

  const seenTaskIds = new Set<string>();
  const byContributor = new Map<string, Accumulator>();
  let unattributedTasks = 0;

  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i]!;
    if (!(task instanceof TaskLifecycle)) {
      fail(`tasks[${i}] must be a TaskLifecycle`);
    }
    if (seenTaskIds.has(task.id)) {
      fail(`duplicate task id "${task.id}" would double-count evidence`);
    }
    seenTaskIds.add(task.id);

    const history = task.history;
    const accept = history.find((entry) => entry.event === "ACCEPT");
    const contributorId = accept?.actor?.trim();
    if (contributorId === undefined || contributorId === "") {
      unattributedTasks++;
      continue;
    }

    let acc = byContributor.get(contributorId);
    if (acc === undefined) {
      acc = {
        contributorId,
        taskIds: [],
        counts: emptyCounts(),
        evidenceByCode: new Map(),
        countByCode: new Map(),
        severeSignals: 0,
      };
      byContributor.set(contributorId, acc);
    }
    acc.taskIds.push(task.id);
    acc.counts.tasks++;

    const record = (code: ReputationSignalCode, entry: TaskHistoryEntry) => {
      const atMs = Date.parse(entry.at);
      if (!Number.isFinite(atMs)) {
        fail(
          `task "${task.id}" history seq ${entry.seq} has an unparseable timestamp`,
        );
      }
      let decay = 1;
      if (atMs > resolved.nowMs) {
        acc.counts.futureDatedSignals++;
      } else if (Number.isFinite(resolved.halfLifeDays)) {
        const ageDays = (resolved.nowMs - atMs) / 86_400_000;
        decay = Math.pow(0.5, ageDays / resolved.halfLifeDays);
      }
      const weighted = resolved.weights[WEIGHT_FIELD[code]] * decay;
      acc.evidenceByCode.set(
        code,
        (acc.evidenceByCode.get(code) ?? 0) + weighted,
      );
      acc.countByCode.set(code, (acc.countByCode.get(code) ?? 0) + 1);
      acc.counts[COUNT_FIELD[code]]++;
      if (SEVERE_CODES.has(code)) acc.severeSignals++;
    };

    let seenRejection = false;
    let approvalRecorded = false;
    for (const entry of history) {
      switch (entry.event) {
        case "APPROVE":
          if (!approvalRecorded) {
            record(
              seenRejection ? "APPROVAL_AFTER_REWORK" : "FIRST_PASS_APPROVAL",
              entry,
            );
            approvalRecorded = true;
          }
          break;
        case "REJECT":
          seenRejection = true;
          record("REJECTION", entry);
          break;
        case "RESUBMIT":
          record("RESUBMIT", entry);
          break;
        case "PAYOUT_COMPLETE":
          record("PAID_COMPLETION", entry);
          break;
        case "ARBITRATE_APPROVE":
          record("DISPUTE_UPHELD", entry);
          break;
        case "ARBITRATE_REJECT":
          record("DISPUTE_REJECTED", entry);
          break;
        case "ARBITRATE_SPLIT":
          record("DISPUTE_SPLIT", entry);
          break;
        case "ABANDON":
          record("ABANDONMENT", entry);
          break;
        case "EXPIRE":
          if (entry.from === "ACCEPTED" || entry.from === "CAPTURING") {
            record("EXPIRY_AFTER_ACCEPT", entry);
          } else if (entry.from !== "OPEN" && entry.from !== "DRAFT") {
            // Review/payout-side expiry is not the contributor's doing.
            acc.counts.expiriesOutsideContributorControl++;
          }
          break;
        default:
          break;
      }
    }
  }

  const contributors = [...byContributor.values()].map((acc) =>
    finalize(acc, resolved),
  );
  // Code-unit order, not localeCompare: ranking must be identical on
  // every machine regardless of ICU locale data.
  contributors.sort(
    (a, b) =>
      b.score - a.score ||
      (a.contributorId < b.contributorId
        ? -1
        : a.contributorId > b.contributorId
          ? 1
          : 0),
  );

  return {
    generatedAt: resolved.generatedAt,
    contributors,
    unattributedTasks,
    totalTasks: tasks.length,
  };
}

function finalize(
  acc: Accumulator,
  resolved: ResolvedOptions,
): ContributorReputation {
  let positiveEvidence = 0;
  let negativeEvidence = 0;
  const reasons: ReputationReason[] = [];
  for (const [code, weightedEvidence] of acc.evidenceByCode) {
    const direction = SIGNAL_DIRECTION[code];
    if (direction === "positive") positiveEvidence += weightedEvidence;
    else negativeEvidence += weightedEvidence;
    reasons.push({
      code,
      direction,
      count: acc.countByCode.get(code) ?? 0,
      weightedEvidence,
    });
  }
  reasons.sort(
    (a, b) =>
      b.weightedEvidence - a.weightedEvidence ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  );

  const evidence = positiveEvidence + negativeEvidence;
  const score =
    (100 * (resolved.priorAlpha + positiveEvidence)) /
    (resolved.priorAlpha + resolved.priorBeta + evidence);
  const confidence =
    evidence / (evidence + resolved.priorAlpha + resolved.priorBeta);

  let tier: ContributorTier;
  if (
    score < 35 &&
    (acc.counts.tasks >= resolved.minTasksForTier || acc.severeSignals > 0)
  ) {
    tier = "restricted";
  } else if (score < 50) {
    tier = "watch";
  } else if (acc.counts.tasks < resolved.minTasksForTier) {
    tier = "new";
  } else if (score >= 75) {
    tier = "trusted";
  } else {
    tier = "standard";
  }

  return {
    contributorId: acc.contributorId,
    score,
    tier,
    confidence,
    positiveEvidence,
    negativeEvidence,
    counts: acc.counts,
    reasons,
    taskIds: acc.taskIds,
  };
}

/**
 * Score one contributor, or return `undefined` when no task in `tasks`
 * is attributed to them. An unknown contributor gets no fabricated
 * neutral score — pair this with {@link contributorEligibility}, which
 * treats `undefined` as a newcomer.
 */
export function contributorReputation(
  tasks: readonly TaskLifecycle[],
  contributorId: string,
  opts?: ContributorReputationOptions,
): ContributorReputation | undefined {
  if (typeof contributorId !== "string" || contributorId.trim() === "") {
    fail("contributorId must be a non-empty string");
  }
  const id = contributorId.trim();
  return scoreContributors(tasks, opts).contributors.find(
    (entry) => entry.contributorId === id,
  );
}

/**
 * Map a reputation (or its absence, for a newcomer) to a work-allocation
 * decision: whether new work may be accepted, how much may be held at
 * once, and whether submissions need enhanced review.
 */
export function contributorEligibility(
  reputation: ContributorReputation | undefined,
  opts?: ContributorEligibilityOptions,
): ContributorEligibility {
  if (
    opts !== undefined &&
    (typeof opts !== "object" || opts === null || Array.isArray(opts))
  ) {
    fail("eligibility options must be an object");
  }
  for (const key of Object.keys(opts ?? {})) {
    if (key !== "maxConcurrentByTier") fail(`unknown option "${key}"`);
  }
  const caps: Record<ContributorTier, number> = { ...DEFAULT_MAX_CONCURRENT };
  if (opts?.maxConcurrentByTier !== undefined) {
    if (
      typeof opts.maxConcurrentByTier !== "object" ||
      opts.maxConcurrentByTier === null ||
      Array.isArray(opts.maxConcurrentByTier)
    ) {
      fail("maxConcurrentByTier must be an object");
    }
    for (const [tier, cap] of Object.entries(opts.maxConcurrentByTier)) {
      if (!Object.hasOwn(DEFAULT_MAX_CONCURRENT, tier)) {
        fail(`unknown tier "${tier}"`);
      }
      if (!Number.isInteger(cap) || cap < 0) {
        fail(`maxConcurrentByTier.${tier} must be an integer >= 0`);
      }
      caps[tier as ContributorTier] = cap;
    }
  }

  const tier: ContributorTier = reputation?.tier ?? "new";
  const maxConcurrentTasks = caps[tier];
  const requiresEnhancedReview =
    tier === "new" || tier === "watch" || tier === "restricted";
  const reasons: string[] = [];
  if (reputation === undefined) {
    reasons.push("no attributed task history; treated as a newcomer");
  } else {
    reasons.push(
      `tier ${tier} at score ${reputation.score.toFixed(1)} ` +
        `over ${reputation.counts.tasks} attributed task(s)`,
    );
  }
  if (maxConcurrentTasks === 0) {
    reasons.push("concurrency cap is 0; no new work may be accepted");
  }
  if (requiresEnhancedReview) {
    reasons.push("submissions require enhanced review");
  }

  return {
    tier,
    canAcceptNewTask: maxConcurrentTasks > 0,
    maxConcurrentTasks,
    requiresEnhancedReview,
    reasons,
  };
}
