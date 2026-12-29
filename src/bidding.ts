/**
 * Task bidding and assignment for OPEN marketplace tasks.
 *
 * The lifecycle on its own has exactly one way out of `OPEN`: a
 * contributor dispatches `ACCEPT` and the task is theirs. That is
 * first-come-first-served, with no way for a requester to compare
 * several contributors on price, speed, and track record before
 * committing. This module is the comparison surface in between, as a
 * single-process manager that sits on top of real `TaskLifecycle`
 * instances:
 *
 * - `placeBid` — a contributor bids on an `OPEN` task with a quote
 *   (major units, at most two decimal places, stored also as integer
 *   minor units), an estimated duration, and an optional short
 *   message. One active bid per contributor per task: re-bidding
 *   updates the existing bid in place (same id, `revision` steps)
 *   instead of double-counting. A per-contributor cap on active bids
 *   across tasks bounds bid spam; updating an existing bid never
 *   counts against the cap.
 * - Expiry — every bid carries an `expiresAt` (caller-supplied, or
 *   `placedAt + defaultBidTtlMs`). A bid never outlives its task:
 *   when the task has an `OPEN` SLA deadline, the effective expiry is
 *   clamped to that deadline, and a bid placed at or after the task
 *   deadline fails closed. `expireBids` sweeps due bids to `expired`
 *   with a named reason (`BID_EXPIRED` for the bid's own clock,
 *   `TASK_EXPIRED` when the task itself expired or passed its `OPEN`
 *   deadline); `shortlist` and `acceptBid` sweep first, so an expired
 *   bid can never be ranked or accepted. The expiry instant itself
 *   already counts as expired (half-open validity, mirroring
 *   `isOverdue`).
 * - `shortlist` — deterministic, recomputable ranking of the active
 *   bids. The sort key is pinned, in order: reputation score
 *   descending (from `scoreContributors`; a contributor with no
 *   reputation entry ranks at the neutral prior 50, tier `new`),
 *   quote ascending in integer minor units, estimated duration
 *   ascending, `placedAt` ascending, contributor id ascending.
 *   Trust outranks price: a cheaper bid from a weaker record does
 *   not jump a stronger one. When the caller also supplies skill
 *   matches (`skillMatches`, from `matchContributors` in
 *   `skillMatching.ts`), the match score sits FIRST in the sort key —
 *   match score descending, then quote, duration, `placedAt`,
 *   contributor id — and reputation is not a separate key, because
 *   it is already inside the match score at its pinned weight;
 *   counting it again would double-weight track record against fit.
 *   Bids that cannot be ranked are returned in `excluded` with a
 *   named reason instead of silently vanishing —
 *   `REPUTATION_RESTRICTED` for a `restricted`-tier contributor,
 *   `MISSING_REQUIRED_SKILL` for a skill-match hard exclusion,
 *   `SKILL_MATCH_MISSING` for a bidder with no supplied match,
 *   `BID_EXPIRED` / `TASK_EXPIRED` for swept bids, `BID_NOT_ACTIVE`
 *   for withdrawn/rejected/accepted ones.
 * - `acceptBid` — the requester accepts one bid and the assignment
 *   is atomic: the task dispatches `ACCEPT` with the winning
 *   contributor as actor and the bid quote as `quotedAmount` first
 *   (so a role-policy refusal leaves every bid untouched), then the
 *   winner becomes `accepted` and every other active bid becomes
 *   `rejected` with reason `not-selected`, each named in the result
 *   and the audit trail. A second acceptance — the concurrent-accept
 *   race in a single process — fails closed because the task is no
 *   longer `OPEN`. The requester cannot accept their own bid, and a
 *   `restricted`-tier winner is refused when reputation data is
 *   supplied.
 * - Every placement, update, withdrawal, expiry, acceptance, and
 *   rejection lands in an append-only audit trail.
 *
 * Honesty boundaries: this is a single-process state machine. A bid
 * quote is an offer recorded for comparison, not a payment commitment
 * or an escrow deposit — settlement still runs through the lifecycle
 * payout path. It sends no notifications (the caller owns
 * webhooks/email), persists nothing by itself (export `bids()` /
 * `auditTrail()` to store them), and actor strings are
 * caller-declared, not authentication — the same boundary the role
 * policy and reputation modules document. Reputation is an input the
 * caller supplies (typically `scoreContributors(tasks).contributors`);
 * with no reputation data every bidder ranks at the neutral prior and
 * nobody is excluded on reputation grounds.
 */

import type { ContributorReputation, ContributorTier } from "./reputation.js";
import type { SkillMatchResult } from "./skillMatching.js";
import {
  fromMinorUnits,
  MAX_ACTOR_LENGTH,
  TaskLifecycle,
  toMinorUnits,
} from "./taskLifecycle.js";

export interface TaskBiddingPolicy {
  /**
   * Active bids one contributor may hold across all tasks in this
   * manager. Default 5. Updating an existing bid is always allowed.
   */
  maxActiveBidsPerContributor: number;
  /** Longest bid message, in characters. Default 500. */
  maxBidMessageLength: number;
  /**
   * Bid lifetime when the caller supplies neither `expiresAt` nor
   * `ttlMs`. Default 7 days.
   */
  defaultBidTtlMs: number;
  /**
   * Largest estimated duration a bid may promise. Default 90 days.
   * A sanity bound against fat-fingered estimates, not a schedule.
   */
  maxEstimatedDurationMs: number;
}

export const DEFAULT_TASK_BIDDING_POLICY: Readonly<TaskBiddingPolicy> =
  Object.freeze({
    maxActiveBidsPerContributor: 5,
    maxBidMessageLength: 500,
    defaultBidTtlMs: 7 * 24 * 3600_000,
    maxEstimatedDurationMs: 90 * 24 * 3600_000,
  });

export type BidStatus =
  | "active"
  | "expired"
  | "accepted"
  | "rejected"
  | "withdrawn";

/** Why a bid left the active pool without being accepted. */
export type BidCloseReason =
  | "BID_EXPIRED"
  | "TASK_EXPIRED"
  | "not-selected"
  | "withdrawn";

export interface TaskBid {
  /** Deterministic id: `bid-<taskId>-<n>`, n from 1 per manager. */
  id: string;
  taskId: string;
  contributorId: string;
  /** Quoted amount in major units (at most two decimal places). */
  quoteAmount: number;
  /** The same quote in integer minor units; the ranking key. */
  quoteMinorUnits: number;
  estimatedDurationMs: number;
  message?: string;
  placedAt: string;
  updatedAt: string;
  /** Effective expiry (canonical ISO), clamped to the task deadline. */
  expiresAt: string;
  status: BidStatus;
  /** 1 on placement, +1 per update. */
  revision: number;
  /** Present once the bid is expired/rejected/withdrawn. */
  closeReason?: BidCloseReason;
  /** Requester who accepted; present only on the winning bid. */
  acceptedBy?: string;
  decidedAt?: string;
}

export type BidAuditType =
  | "BID_PLACED"
  | "BID_UPDATED"
  | "BID_WITHDRAWN"
  | "BID_EXPIRED"
  | "BID_ACCEPTED"
  | "BID_REJECTED";

export interface BidAuditEntry {
  seq: number;
  type: BidAuditType;
  taskId: string;
  bidId: string;
  contributorId: string;
  /** Who caused the entry: contributor, requester, or "system" (sweep). */
  actor: string;
  at: string;
  quoteMinorUnits: number;
  revision: number;
  closeReason?: BidCloseReason;
}

export interface PlaceBidInput {
  contributorId: string;
  quoteAmount: number;
  estimatedDurationMs: number;
  message?: string;
  /** Bid lifetime from `at`; mutually exclusive with `expiresAt`. */
  ttlMs?: number;
  /** Absolute bid expiry; mutually exclusive with `ttlMs`. */
  expiresAt?: Date | string;
  at?: Date | string;
}

export interface AcceptBidInput {
  requesterId: string;
  at?: Date | string;
  /**
   * Reputation records (e.g. `scoreContributors(tasks).contributors`).
   * When supplied, a `restricted`-tier winner is refused.
   */
  reputations?: readonly ContributorReputation[];
}

export interface AcceptBidResult {
  /** The winning bid, now `accepted`. */
  bid: TaskBid;
  taskId: string;
  /** Task state after assignment: always `ACCEPTED`. */
  taskState: "ACCEPTED";
  /** Every other active bid, now `rejected` (`not-selected`), by id. */
  rejectedBidIds: string[];
  /** Bids swept to `expired` by this call before deciding, by id. */
  expiredBidIds: string[];
}

export interface ShortlistEntry {
  /** 1-based position in the pinned sort order. */
  rank: number;
  bid: TaskBid;
  /** Reputation score used for ranking (50 = neutral prior). */
  reputationScore: number;
  reputationTier: ContributorTier;
  /** False when the contributor had no reputation entry (newcomer). */
  reputationKnown: boolean;
  /**
   * Skill match score; present only when `skillMatches` was supplied.
   * In that mode it is the first sort key (see `shortlist`).
   */
  matchScore?: number;
  /** Skill component of `matchScore`; present with `matchScore`. */
  skillScore?: number;
}

export type ShortlistExclusionReason =
  | "REPUTATION_RESTRICTED"
  | "MISSING_REQUIRED_SKILL"
  | "SKILL_MATCH_MISSING"
  | "BID_EXPIRED"
  | "TASK_EXPIRED"
  | "BID_NOT_ACTIVE";

export interface ShortlistExclusion {
  bidId: string;
  contributorId: string;
  reason: ShortlistExclusionReason;
  /** Extra naming for skill exclusions (the missing skill ids). */
  detail?: string;
}

export interface BidShortlist {
  taskId: string;
  ranked: ShortlistEntry[];
  excluded: ShortlistExclusion[];
}

export interface ShortlistOptions {
  now?: Date | string;
  reputations?: readonly ContributorReputation[];
  /**
   * Skill match results (e.g. from `matchContributors`), matched by
   * contributor id. When supplied, match score is the first sort key
   * and ineligible or unmatched bidders are excluded by name. When
   * omitted, ranking is reputation-first exactly as before.
   */
  skillMatches?: readonly SkillMatchResult[];
  /** Keep at most this many ranked entries. Default: all. */
  limit?: number;
}

const POLICY_FIELDS: ReadonlySet<string> = new Set([
  "maxActiveBidsPerContributor",
  "maxBidMessageLength",
  "defaultBidTtlMs",
  "maxEstimatedDurationMs",
]);

function assertPolicy(
  policy: Partial<TaskBiddingPolicy> | undefined,
): TaskBiddingPolicy {
  if (policy === undefined) return { ...DEFAULT_TASK_BIDDING_POLICY };
  if (typeof policy !== "object" || policy === null || Array.isArray(policy)) {
    throw new Error("invalid task bidding policy: policy must be an object");
  }
  for (const key of Object.keys(policy)) {
    if (!POLICY_FIELDS.has(key)) {
      throw new Error(`invalid task bidding policy: unknown option "${key}"`);
    }
  }
  const merged = { ...DEFAULT_TASK_BIDDING_POLICY, ...policy };
  for (const name of POLICY_FIELDS) {
    const value = merged[name as keyof TaskBiddingPolicy];
    if (
      typeof value !== "number" ||
      !Number.isSafeInteger(value) ||
      value <= 0
    ) {
      throw new Error(
        `invalid task bidding policy: ${name} must be a positive safe ` +
          `integer, got ${String(value)}`,
      );
    }
  }
  return merged;
}

function resolveTime(value: Date | string | undefined, label: string): number {
  if (value === undefined) return Date.now();
  if (typeof value !== "string" && !(value instanceof Date)) {
    throw new Error(`invalid ${label}: expected a Date or ISO string`);
  }
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`invalid ${label}: expected a valid Date or ISO string`);
  }
  return ms;
}

function assertActor(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`invalid ${label}: must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_ACTOR_LENGTH) {
    throw new Error(
      `invalid ${label}: must be at most ${MAX_ACTOR_LENGTH} characters, ` +
        `got ${trimmed.length}`,
    );
  }
  return trimmed;
}

function assertTask(task: unknown, label: string): TaskLifecycle {
  if (!(task instanceof TaskLifecycle)) {
    throw new Error(`invalid ${label}: task must be a TaskLifecycle`);
  }
  return task;
}

function assertInputObject(input: unknown, label: string): void {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error(`invalid ${label}: input must be an object`);
  }
}

function reputationByContributor(
  reputations: readonly ContributorReputation[] | undefined,
  label: string,
): Map<string, ContributorReputation> {
  const byId = new Map<string, ContributorReputation>();
  if (reputations === undefined) return byId;
  if (!Array.isArray(reputations)) {
    throw new Error(`invalid ${label}: reputations must be an array`);
  }
  for (const entry of reputations) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof entry.contributorId !== "string" ||
      typeof entry.score !== "number" ||
      !Number.isFinite(entry.score)
    ) {
      throw new Error(
        `invalid ${label}: each reputation needs a contributorId and a ` +
          "finite score",
      );
    }
    byId.set(entry.contributorId, entry);
  }
  return byId;
}

function skillMatchByContributor(
  skillMatches: readonly SkillMatchResult[] | undefined,
): Map<string, SkillMatchResult> | undefined {
  if (skillMatches === undefined) return undefined;
  if (!Array.isArray(skillMatches)) {
    throw new Error("invalid shortlist: skillMatches must be an array");
  }
  const byId = new Map<string, SkillMatchResult>();
  for (const entry of skillMatches) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof entry.contributorId !== "string" ||
      typeof entry.eligible !== "boolean" ||
      !Array.isArray(entry.exclusions)
    ) {
      throw new Error(
        "invalid shortlist: each skill match needs a contributorId, " +
          "an eligible flag, and exclusions",
      );
    }
    if (byId.has(entry.contributorId)) {
      throw new Error(
        `invalid shortlist: duplicate skill match for contributor ` +
          `"${entry.contributorId}"`,
      );
    }
    if (
      entry.eligible &&
      (typeof entry.matchScore !== "number" ||
        !Number.isFinite(entry.matchScore) ||
        typeof entry.skillScore !== "number" ||
        !Number.isFinite(entry.skillScore))
    ) {
      throw new Error(
        `invalid shortlist: eligible skill match for ` +
          `"${entry.contributorId}" must carry finite match/skill scores`,
      );
    }
    byId.set(entry.contributorId, entry);
  }
  return byId;
}

/**
 * Single-process bidding manager. One manager per marketplace (or per
 * shard): it owns the bid book and the audit trail, while the tasks
 * themselves own lifecycle state and SLA deadlines.
 */
export class TaskBiddingManager {
  readonly policy: Readonly<TaskBiddingPolicy>;
  private _bids: TaskBid[] = [];
  private _audit: BidAuditEntry[] = [];
  private _nextBidNumber = 1;

  constructor(policy?: Partial<TaskBiddingPolicy>) {
    this.policy = Object.freeze(assertPolicy(policy));
  }

  /**
   * Place or update a bid on an `OPEN` task. Fail-closed on: a task
   * that is not `OPEN`, a task at/past its `OPEN` SLA deadline, a
   * non-positive or sub-cent quote, a non-positive or over-cap
   * duration estimate, an overlong message, an expiry at or before
   * `at`, and a new bid that would exceed the contributor's active
   * cap. Re-bidding the same task updates the existing bid (same id,
   * revision + 1) and is exempt from the cap.
   */
  placeBid(task: TaskLifecycle, input: PlaceBidInput): TaskBid {
    assertTask(task, "placeBid");
    assertInputObject(input, "placeBid");
    const contributorId = assertActor(
      input.contributorId,
      "placeBid contributorId",
    );
    if (
      typeof input.quoteAmount !== "number" ||
      !Number.isFinite(input.quoteAmount) ||
      input.quoteAmount <= 0
    ) {
      throw new Error(
        `invalid placeBid: quoteAmount must be a positive finite number, ` +
          `got ${String(input.quoteAmount)}`,
      );
    }
    let quoteMinorUnits: number;
    try {
      quoteMinorUnits = toMinorUnits(input.quoteAmount);
    } catch {
      throw new Error(
        `invalid placeBid: quoteAmount ${input.quoteAmount} is too large ` +
          "to represent in minor units",
      );
    }
    if (fromMinorUnits(quoteMinorUnits) !== input.quoteAmount) {
      throw new Error(
        `invalid placeBid: quoteAmount must have at most two decimal ` +
          `places, got ${input.quoteAmount}`,
      );
    }
    if (
      typeof input.estimatedDurationMs !== "number" ||
      !Number.isSafeInteger(input.estimatedDurationMs) ||
      input.estimatedDurationMs <= 0
    ) {
      throw new Error(
        `invalid placeBid: estimatedDurationMs must be a positive safe ` +
          `integer, got ${String(input.estimatedDurationMs)}`,
      );
    }
    if (input.estimatedDurationMs > this.policy.maxEstimatedDurationMs) {
      throw new Error(
        `invalid placeBid: estimatedDurationMs ${input.estimatedDurationMs} ` +
          `exceeds cap ${this.policy.maxEstimatedDurationMs}`,
      );
    }
    let message: string | undefined;
    if (input.message !== undefined) {
      if (typeof input.message !== "string") {
        throw new Error("invalid placeBid: message must be a string");
      }
      if (input.message.length > this.policy.maxBidMessageLength) {
        throw new Error(
          `invalid placeBid: message must be at most ` +
            `${this.policy.maxBidMessageLength} characters, got ` +
            `${input.message.length}`,
        );
      }
      message = input.message;
    }
    if (input.ttlMs !== undefined && input.expiresAt !== undefined) {
      throw new Error(
        "invalid placeBid: ttlMs and expiresAt are mutually exclusive",
      );
    }
    if (
      input.ttlMs !== undefined &&
      (typeof input.ttlMs !== "number" ||
        !Number.isSafeInteger(input.ttlMs) ||
        input.ttlMs <= 0)
    ) {
      throw new Error(
        `invalid placeBid: ttlMs must be a positive safe integer, got ` +
          `${String(input.ttlMs)}`,
      );
    }
    const atMs = resolveTime(input.at, "placeBid at");
    let expiresMs =
      input.expiresAt !== undefined
        ? resolveTime(input.expiresAt, "placeBid expiresAt")
        : atMs + (input.ttlMs ?? this.policy.defaultBidTtlMs);
    if (expiresMs <= atMs) {
      throw new Error(
        `invalid placeBid: bid expiry ${new Date(expiresMs).toISOString()} ` +
          `must be after placement ${new Date(atMs).toISOString()}`,
      );
    }
    if (task.state !== "OPEN") {
      throw new Error(
        `BID_TASK_NOT_OPEN: task ${task.id} is ${task.state}; bids ` +
          "require OPEN",
      );
    }
    const taskDeadline = task.getSlaDeadline("OPEN");
    if (taskDeadline !== undefined) {
      const deadlineMs = Date.parse(taskDeadline);
      if (atMs >= deadlineMs) {
        throw new Error(
          `TASK_EXPIRED: task ${task.id} reached its OPEN deadline ` +
            `${taskDeadline}; no new bids`,
        );
      }
      // A bid never outlives its task.
      expiresMs = Math.min(expiresMs, deadlineMs);
    }

    this._sweepTask(task, atMs);
    const existing = this._bids.find(
      (b) =>
        b.taskId === task.id &&
        b.contributorId === contributorId &&
        b.status === "active",
    );
    if (existing !== undefined) {
      existing.quoteAmount = input.quoteAmount;
      existing.quoteMinorUnits = quoteMinorUnits;
      existing.estimatedDurationMs = input.estimatedDurationMs;
      if (message === undefined) delete existing.message;
      else existing.message = message;
      existing.updatedAt = new Date(atMs).toISOString();
      existing.expiresAt = new Date(expiresMs).toISOString();
      existing.revision += 1;
      this._appendAudit({
        type: "BID_UPDATED",
        bid: existing,
        actor: contributorId,
        atMs,
      });
      return Object.freeze({ ...existing });
    }

    const activeCount = this._bids.filter(
      (b) => b.contributorId === contributorId && b.status === "active",
    ).length;
    if (activeCount >= this.policy.maxActiveBidsPerContributor) {
      throw new Error(
        `BID_CAP_EXCEEDED: contributor "${contributorId}" already holds ` +
          `${activeCount} active bid(s), cap is ` +
          `${this.policy.maxActiveBidsPerContributor}`,
      );
    }

    const bid: TaskBid = {
      id: `bid-${task.id}-${this._nextBidNumber++}`,
      taskId: task.id,
      contributorId,
      quoteAmount: input.quoteAmount,
      quoteMinorUnits,
      estimatedDurationMs: input.estimatedDurationMs,
      placedAt: new Date(atMs).toISOString(),
      updatedAt: new Date(atMs).toISOString(),
      expiresAt: new Date(expiresMs).toISOString(),
      status: "active",
      revision: 1,
    };
    if (message !== undefined) bid.message = message;
    this._bids.push(bid);
    this._appendAudit({ type: "BID_PLACED", bid, actor: contributorId, atMs });
    return Object.freeze({ ...bid });
  }

  /** Contributor withdraws their own active bid, freeing cap room. */
  withdrawBid(
    task: TaskLifecycle,
    bidId: string,
    input: { contributorId: string; at?: Date | string },
  ): TaskBid {
    assertTask(task, "withdrawBid");
    assertInputObject(input, "withdrawBid");
    const contributorId = assertActor(
      input.contributorId,
      "withdrawBid contributorId",
    );
    const atMs = resolveTime(input.at, "withdrawBid at");
    const bid = this._bidForTask(task, bidId, "withdrawBid");
    this._sweepTask(task, atMs);
    if (bid.contributorId !== contributorId) {
      throw new Error(
        `invalid withdrawBid: bid ${bid.id} belongs to ` +
          `"${bid.contributorId}", not "${contributorId}"`,
      );
    }
    if (bid.status !== "active") {
      throw new Error(
        `BID_NOT_ACTIVE: bid ${bid.id} is ${bid.status}` +
          (bid.closeReason !== undefined ? ` (${bid.closeReason})` : ""),
      );
    }
    bid.status = "withdrawn";
    bid.closeReason = "withdrawn";
    bid.decidedAt = new Date(atMs).toISOString();
    this._appendAudit({ type: "BID_WITHDRAWN", bid, actor: contributorId, atMs });
    return Object.freeze({ ...bid });
  }

  /**
   * Sweep due bids on a task to `expired`: the bid's own expiry
   * (`BID_EXPIRED`), or the task having expired / passed its `OPEN`
   * deadline (`TASK_EXPIRED`). Returns the ids swept by this call.
   * Idempotent — already-closed bids are never re-swept.
   */
  expireBids(task: TaskLifecycle, now?: Date | string): string[] {
    assertTask(task, "expireBids");
    const nowMs = resolveTime(now, "expireBids now");
    return this._sweepTask(task, nowMs);
  }

  /**
   * Rank the task's active bids by the pinned sort key. Default:
   * reputation score desc, quote minor units asc, estimated duration
   * asc, placedAt asc, contributor id asc. With `skillMatches`
   * supplied, match score desc replaces reputation as the first key
   * (reputation is already inside the match score), followed by the
   * same quote/duration/placedAt/id keys; skill-ineligible and
   * unmatched bidders are excluded by name. Due bids are swept
   * first; everything unrankable is named in `excluded`.
   */
  shortlist(task: TaskLifecycle, opts?: ShortlistOptions): BidShortlist {
    assertTask(task, "shortlist");
    if (opts !== undefined) assertInputObject(opts, "shortlist");
    if (
      opts?.limit !== undefined &&
      (!Number.isSafeInteger(opts.limit) || opts.limit <= 0)
    ) {
      throw new Error(
        `invalid shortlist: limit must be a positive safe integer, got ` +
          `${String(opts.limit)}`,
      );
    }
    const nowMs = resolveTime(opts?.now, "shortlist now");
    const reputations = reputationByContributor(opts?.reputations, "shortlist");
    const skillMatches = skillMatchByContributor(opts?.skillMatches);
    this._sweepTask(task, nowMs);

    const ranked: ShortlistEntry[] = [];
    const excluded: ShortlistExclusion[] = [];
    for (const bid of this._bids.filter((b) => b.taskId === task.id)) {
      if (bid.status !== "active") {
        excluded.push({
          bidId: bid.id,
          contributorId: bid.contributorId,
          reason:
            bid.closeReason === "BID_EXPIRED" ||
            bid.closeReason === "TASK_EXPIRED"
              ? bid.closeReason
              : "BID_NOT_ACTIVE",
        });
        continue;
      }
      const reputation = reputations.get(bid.contributorId);
      if (reputation?.tier === "restricted") {
        excluded.push({
          bidId: bid.id,
          contributorId: bid.contributorId,
          reason: "REPUTATION_RESTRICTED",
        });
        continue;
      }
      const entry: ShortlistEntry = {
        rank: 0,
        bid: Object.freeze({ ...bid }),
        reputationScore: reputation?.score ?? 50,
        reputationTier: reputation?.tier ?? "new",
        reputationKnown: reputation !== undefined,
      };
      if (skillMatches !== undefined) {
        const match = skillMatches.get(bid.contributorId);
        if (match === undefined) {
          excluded.push({
            bidId: bid.id,
            contributorId: bid.contributorId,
            reason: "SKILL_MATCH_MISSING",
            detail: "no skill match supplied for this bidder",
          });
          continue;
        }
        if (!match.eligible) {
          excluded.push({
            bidId: bid.id,
            contributorId: bid.contributorId,
            reason: "MISSING_REQUIRED_SKILL",
            detail:
              "missing required skill(s): " +
              match.exclusions.map((exclusion) => exclusion.skill).join(", "),
          });
          continue;
        }
        entry.matchScore = match.matchScore!;
        entry.skillScore = match.skillScore!;
      }
      ranked.push(entry);
    }
    ranked.sort((a, b) => {
      // Match score, when supplied, is the first key and reputation
      // drops out (already inside the match score); otherwise the
      // original reputation-first key applies unchanged.
      const primary =
        skillMatches !== undefined
          ? b.matchScore! - a.matchScore!
          : b.reputationScore - a.reputationScore;
      return (
        primary ||
        a.bid.quoteMinorUnits - b.bid.quoteMinorUnits ||
        a.bid.estimatedDurationMs - b.bid.estimatedDurationMs ||
        Date.parse(a.bid.placedAt) - Date.parse(b.bid.placedAt) ||
        (a.bid.contributorId < b.bid.contributorId
          ? -1
          : a.bid.contributorId > b.bid.contributorId
            ? 1
            : 0)
      );
    });
    const limited =
      opts?.limit === undefined ? ranked : ranked.slice(0, opts.limit);
    limited.forEach((entry, index) => {
      entry.rank = index + 1;
      Object.freeze(entry);
    });
    return Object.freeze({
      taskId: task.id,
      ranked: limited,
      excluded,
    });
  }

  /**
   * Accept one bid and assign the task atomically. The lifecycle
   * `ACCEPT` dispatch runs first, so any refusal there (role policy,
   * a task that already left `OPEN`) leaves every bid untouched;
   * only then do the winner/loser statuses land. Fail-closed on an
   * expired bid (`BID_EXPIRED` / `TASK_EXPIRED`), a non-active bid, a
   * requester accepting their own bid, and — when reputation data is
   * supplied — a `restricted`-tier winner
   * (`REPUTATION_RESTRICTED`).
   */
  acceptBid(
    task: TaskLifecycle,
    bidId: string,
    input: AcceptBidInput,
  ): AcceptBidResult {
    assertTask(task, "acceptBid");
    assertInputObject(input, "acceptBid");
    const requesterId = assertActor(input.requesterId, "acceptBid requesterId");
    const atMs = resolveTime(input.at, "acceptBid at");
    const reputations = reputationByContributor(input.reputations, "acceptBid");
    const bid = this._bidForTask(task, bidId, "acceptBid");
    const expiredBidIds = this._sweepTask(task, atMs);
    if (bid.status === "expired") {
      throw new Error(
        `${bid.closeReason ?? "BID_EXPIRED"}: bid ${bid.id} expired at ` +
          `${bid.expiresAt} and cannot be accepted`,
      );
    }
    if (bid.status !== "active") {
      throw new Error(
        `BID_NOT_ACTIVE: bid ${bid.id} is ${bid.status}` +
          (bid.closeReason !== undefined ? ` (${bid.closeReason})` : ""),
      );
    }
    if (task.state !== "OPEN") {
      throw new Error(
        `BID_TASK_NOT_OPEN: task ${task.id} is ${task.state}; assignment ` +
          "requires OPEN (a concurrent acceptance already landed)",
      );
    }
    if (requesterId === bid.contributorId) {
      throw new Error(
        `invalid acceptBid: requester "${requesterId}" cannot accept ` +
          "their own bid",
      );
    }
    if (reputations.get(bid.contributorId)?.tier === "restricted") {
      throw new Error(
        `REPUTATION_RESTRICTED: contributor "${bid.contributorId}" is ` +
          "restricted-tier and cannot be assigned",
      );
    }

    // Dispatch first: if the lifecycle refuses, no bid status moves.
    task.dispatch("ACCEPT", {
      actor: bid.contributorId,
      quotedAmount: bid.quoteAmount,
      at: new Date(atMs).toISOString(),
      note: `bid ${bid.id} accepted by ${requesterId}`,
    });

    const rejectedBidIds: string[] = [];
    for (const other of this._bids) {
      if (other.taskId !== task.id || other.id === bid.id) continue;
      if (other.status !== "active") continue;
      other.status = "rejected";
      other.closeReason = "not-selected";
      other.decidedAt = new Date(atMs).toISOString();
      rejectedBidIds.push(other.id);
      this._appendAudit({
        type: "BID_REJECTED",
        bid: other,
        actor: requesterId,
        atMs,
      });
    }
    bid.status = "accepted";
    bid.acceptedBy = requesterId;
    bid.decidedAt = new Date(atMs).toISOString();
    this._appendAudit({ type: "BID_ACCEPTED", bid, actor: requesterId, atMs });

    return Object.freeze({
      bid: Object.freeze({ ...bid }),
      taskId: task.id,
      taskState: "ACCEPTED" as const,
      rejectedBidIds,
      expiredBidIds,
    });
  }

  /** One bid by id, or undefined. Frozen copy. */
  getBid(bidId: string): TaskBid | undefined {
    const found = this._bids.find((b) => b.id === bidId);
    return found === undefined ? undefined : Object.freeze({ ...found });
  }

  /** All bids in placement order. Frozen copies. */
  bids(): readonly TaskBid[] {
    return Object.freeze(this._bids.map((b) => Object.freeze({ ...b })));
  }

  /** Bids on one task, in placement order. Frozen copies. */
  bidsForTask(taskId: string): readonly TaskBid[] {
    return Object.freeze(
      this._bids
        .filter((b) => b.taskId === taskId)
        .map((b) => Object.freeze({ ...b })),
    );
  }

  /** Active bids one contributor currently holds (cap accounting). */
  activeBidCount(contributorId: string): number {
    const id = assertActor(contributorId, "activeBidCount contributorId");
    return this._bids.filter(
      (b) => b.contributorId === id && b.status === "active",
    ).length;
  }

  /** Append-only audit trail. Frozen copies; seq starts at 1. */
  auditTrail(): readonly BidAuditEntry[] {
    return Object.freeze(this._audit.map((e) => Object.freeze({ ...e })));
  }

  private _bidForTask(
    task: TaskLifecycle,
    bidId: string,
    label: string,
  ): TaskBid {
    const bid = this._bids.find((b) => b.id === bidId);
    if (bid === undefined) {
      throw new Error(`invalid ${label}: unknown bid ${String(bidId)}`);
    }
    if (bid.taskId !== task.id) {
      throw new Error(
        `invalid ${label}: bid ${bid.id} belongs to task ${bid.taskId}, ` +
          `not ${task.id}`,
      );
    }
    return bid;
  }

  private _sweepTask(task: TaskLifecycle, nowMs: number): string[] {
    const openDeadline = task.getSlaDeadline("OPEN");
    const taskExpired =
      task.state === "EXPIRED" ||
      (task.state === "OPEN" &&
        openDeadline !== undefined &&
        nowMs >= Date.parse(openDeadline));
    const swept: string[] = [];
    for (const bid of this._bids) {
      if (bid.taskId !== task.id || bid.status !== "active") continue;
      const bidDue = nowMs >= Date.parse(bid.expiresAt);
      if (!taskExpired && !bidDue) continue;
      bid.status = "expired";
      bid.closeReason = taskExpired ? "TASK_EXPIRED" : "BID_EXPIRED";
      bid.decidedAt = new Date(nowMs).toISOString();
      swept.push(bid.id);
      this._appendAudit({ type: "BID_EXPIRED", bid, actor: "system", atMs: nowMs });
    }
    return swept;
  }

  private _appendAudit(input: {
    type: BidAuditType;
    bid: TaskBid;
    actor: string;
    atMs: number;
  }): void {
    const entry: BidAuditEntry = {
      seq: this._audit.length + 1,
      type: input.type,
      taskId: input.bid.taskId,
      bidId: input.bid.id,
      contributorId: input.bid.contributorId,
      actor: input.actor,
      at: new Date(input.atMs).toISOString(),
      quoteMinorUnits: input.bid.quoteMinorUnits,
      revision: input.bid.revision,
    };
    if (input.bid.closeReason !== undefined) {
      entry.closeReason = input.bid.closeReason;
    }
    this._audit.push(entry);
  }
}
