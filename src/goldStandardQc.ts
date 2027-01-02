/**
 * Gold-standard (known-answer) quality control for contributor queues.
 *
 * Consensus can be gamed by collusion or shared misunderstanding:
 * every rater agrees, and every rater is wrong. Gold items break
 * that symmetry — tasks whose answer is already known are mixed
 * blind into a contributor's queue, and accuracy on those items
 * gates whether the contributor keeps receiving work. This module
 * complements the consensus weighting in `annotationConsensus.ts`:
 * that module downweights a weak rater's vote, this one pauses
 * assignment entirely when blind accuracy falls below the gate.
 *
 * - Blind injection — `planQueue` interleaves gold items into a
 *   regular task list at the policy ratio, spread evenly through
 *   the queue. The contributor-facing view carries only an
 *   assignment id and a task id: no gold flag, no expected answer.
 *   The ratio is honored over time with a per-contributor deficit
 *   carry, so small queues neither overshoot the ratio nor starve
 *   it forever. A gold item is never assigned twice to the same
 *   contributor (a memorized answer measures memory, not quality),
 *   and planning is atomic: if the unused gold pool cannot cover
 *   the ratio, nothing is planned and the shortfall is named.
 * - Rolling accuracy gate — gold attempts are scored on submission
 *   (the receipt reveals nothing about correctness). Accuracy is
 *   computed over the most recent `windowSize` gold attempts, so a
 *   contributor who improves recovers and one who degrades is
 *   caught. Below `minGoldAttempts` the status is the named
 *   `INSUFFICIENT_GOLD` with a null accuracy — no score is
 *   fabricated from a handful of items. Accuracy exactly at the
 *   threshold passes; below it the contributor is paused with the
 *   named reason `GOLD_ACCURACY_BELOW_GATE` and `planQueue`
 *   refuses new work. The gold gate is checked before any
 *   reputation or consensus consideration: a paused contributor
 *   receives no queue regardless of reputation.
 * - Appeal and recovery — a paused contributor may appeal once per
 *   pause. Reinstatement starts a fresh measurement epoch: prior
 *   attempts stop counting, the contributor returns as
 *   `insufficient_gold` (assignable, on probation) and must earn
 *   the minimum sample again. Upholding the pause keeps it in
 *   force; a later appeal needs a new appeal id. Every step is in
 *   the audit trail, and no audit entry, assessment, or queue view
 *   ever contains an expected answer.
 *
 * Honesty boundaries: gold items and expected answers are supplied
 * by the caller; this module generates no annotation content and
 * cannot judge whether a gold answer is itself correct. Answer
 * comparison is exact after trimming surrounding whitespace
 * (case-sensitive), which suits label-style tasks, not free text.
 * Contributor ids are caller-declared, not authentication, and all
 * state is in-process.
 */

export interface GoldStandardQcPolicy {
  /**
   * Fraction of a planned queue that should be gold items, in
   * (0, 0.5]. Default 0.1 (one gold item per nine regular tasks).
   */
  goldRatio?: number;
  /** Gold attempts required before the gate applies. Default 5. */
  minGoldAttempts?: number;
  /**
   * Rolling gold accuracy at or above which a contributor keeps
   * receiving work, in (0, 1]. Default 0.8.
   */
  accuracyThreshold?: number;
  /**
   * Most recent gold attempts the accuracy is computed over.
   * Must be at least `minGoldAttempts`. Default 20.
   */
  windowSize?: number;
}

export interface ResolvedGoldStandardQcPolicy {
  goldRatio: number;
  minGoldAttempts: number;
  accuracyThreshold: number;
  windowSize: number;
}

export const DEFAULT_GOLD_STANDARD_QC_POLICY: ResolvedGoldStandardQcPolicy =
  Object.freeze({
    goldRatio: 0.1,
    minGoldAttempts: 5,
    accuracyThreshold: 0.8,
    windowSize: 20,
  });

export type GoldStandardQcErrorCode =
  | "INVALID_POLICY"
  | "INVALID_INPUT"
  | "GOLD_ITEM_CONFLICT"
  | "INSUFFICIENT_GOLD_POOL"
  | "GOLD_ACCURACY_BELOW_GATE"
  | "UNKNOWN_ASSIGNMENT"
  | "ASSIGNMENT_CONFLICT"
  | "APPEAL_CONFLICT"
  | "UNKNOWN_APPEAL";

export class GoldStandardQcError extends Error {
  readonly code: GoldStandardQcErrorCode;
  constructor(code: GoldStandardQcErrorCode, message: string) {
    super(message);
    this.name = "GoldStandardQcError";
    this.code = code;
  }
}

export interface RegisterGoldItemInput {
  /** Task id as it will appear in contributor queues. */
  itemId: string;
  /** Known correct answer. Never exposed in any view or audit entry. */
  expectedAnswer: string;
}

/** Contributor-facing assignment: deliberately no kind, no answer. */
export interface QueuedAssignment {
  assignmentId: string;
  taskId: string;
  /** 0-based position within the planned queue. */
  position: number;
}

export interface PlannedQueue {
  contributorId: string;
  assignments: QueuedAssignment[];
  regularCount: number;
  /** Operator-only count; not part of the contributor view. */
  goldCount: number;
}

/** Operator-facing assignment record. Still never carries the answer. */
export interface OperatorAssignment {
  assignmentId: string;
  contributorId: string;
  taskId: string;
  kind: "regular" | "gold";
  status: "pending" | "submitted";
  submittedAt: string | null;
}

export interface SubmissionReceipt {
  assignmentId: string;
  contributorId: string;
  accepted: true;
  submittedAt: string;
}

export type GoldGateStatus = "insufficient_gold" | "active" | "paused";

export type GoldGateReasonCode =
  | "INSUFFICIENT_GOLD"
  | "GOLD_ACCURACY_PASS"
  | "GOLD_ACCURACY_BELOW_GATE";

export interface GoldAssessment {
  contributorId: string;
  status: GoldGateStatus;
  reason: GoldGateReasonCode;
  /** True unless paused; insufficient gold is assignable (probation). */
  assignable: boolean;
  /** Gold attempts in the current epoch (all time since reinstatement). */
  goldAttempts: number;
  /** Attempts inside the rolling window the accuracy is computed over. */
  windowAttempts: number;
  windowCorrect: number;
  /** Null while the sample is insufficient — never fabricated. */
  accuracy: number | null;
  accuracyThreshold: number;
  minGoldAttempts: number;
  /** Measurement epoch; increments on each reinstatement. */
  epoch: number;
}

export interface AppealInput {
  appealId: string;
  contributorId: string;
  reason: string;
  at?: string;
}

export interface GoldAppeal {
  appealId: string;
  contributorId: string;
  reason: string;
  filedAt: string;
  status: "pending" | "reinstated" | "upheld";
  reviewerId: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
}

export interface ResolveAppealInput {
  decision: "reinstate" | "uphold";
  reviewerId: string;
  note?: string;
  at?: string;
}

export type GoldAuditType =
  | "GOLD_ITEM_REGISTERED"
  | "QUEUE_PLANNED"
  | "ANSWER_SUBMITTED"
  | "GOLD_SCORED"
  | "ASSIGNMENT_PAUSED"
  | "APPEAL_FILED"
  | "APPEAL_RESOLVED";

export interface GoldAuditEntry {
  seq: number;
  type: GoldAuditType;
  at: string;
  contributorId: string | null;
  assignmentId: string | null;
  /** Present on GOLD_SCORED only; the expected answer never appears. */
  correct: boolean | null;
  detail: string;
}

export interface GoldStandardQcStats {
  registeredGoldItems: number;
  plannedAssignments: number;
  goldAssignments: number;
  submittedAssignments: number;
  pausedContributors: string[];
  pendingAppeals: number;
}

interface AssignmentRecord {
  assignmentId: string;
  contributorId: string;
  taskId: string;
  kind: "regular" | "gold";
  status: "pending" | "submitted";
  submittedAt: string | null;
  correct: boolean | null;
  epoch: number;
}

interface ContributorState {
  /** Fractional gold owed by the ratio, carried between queues. */
  goldDeficit: number;
  epoch: number;
  /** Gold results in submission order, current epoch only. */
  goldResults: boolean[];
  seenTaskIds: Set<string>;
  appealPending: boolean;
}

function bad(code: GoldStandardQcErrorCode, message: string): never {
  throw new GoldStandardQcError(code, message);
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    bad("INVALID_INPUT", `${field} must be a non-empty string`);
  }
  return (value as string).trim();
}

function resolveAt(at: string | undefined): string {
  if (at === undefined) return new Date().toISOString();
  if (typeof at !== "string" || Number.isNaN(Date.parse(at))) {
    bad("INVALID_INPUT", `at must be an ISO timestamp, got ${JSON.stringify(at)}`);
  }
  return new Date(at).toISOString();
}

export function resolveGoldStandardQcPolicy(
  policy: GoldStandardQcPolicy = {},
): ResolvedGoldStandardQcPolicy {
  if (policy === null || typeof policy !== "object" || Array.isArray(policy)) {
    bad("INVALID_POLICY", "policy must be an object");
  }
  const known = new Set([
    "goldRatio",
    "minGoldAttempts",
    "accuracyThreshold",
    "windowSize",
  ]);
  for (const key of Object.keys(policy)) {
    if (!known.has(key)) bad("INVALID_POLICY", `unknown policy field ${key}`);
  }
  const resolved: ResolvedGoldStandardQcPolicy = {
    goldRatio: policy.goldRatio ?? DEFAULT_GOLD_STANDARD_QC_POLICY.goldRatio,
    minGoldAttempts:
      policy.minGoldAttempts ?? DEFAULT_GOLD_STANDARD_QC_POLICY.minGoldAttempts,
    accuracyThreshold:
      policy.accuracyThreshold ??
      DEFAULT_GOLD_STANDARD_QC_POLICY.accuracyThreshold,
    windowSize: policy.windowSize ?? DEFAULT_GOLD_STANDARD_QC_POLICY.windowSize,
  };
  if (!(resolved.goldRatio > 0 && resolved.goldRatio <= 0.5)) {
    bad("INVALID_POLICY", "goldRatio must be in (0, 0.5]");
  }
  if (
    !Number.isInteger(resolved.minGoldAttempts) ||
    resolved.minGoldAttempts < 1
  ) {
    bad("INVALID_POLICY", "minGoldAttempts must be a positive integer");
  }
  if (!(resolved.accuracyThreshold > 0 && resolved.accuracyThreshold <= 1)) {
    bad("INVALID_POLICY", "accuracyThreshold must be in (0, 1]");
  }
  if (
    !Number.isInteger(resolved.windowSize) ||
    resolved.windowSize < resolved.minGoldAttempts
  ) {
    bad(
      "INVALID_POLICY",
      "windowSize must be an integer at least minGoldAttempts",
    );
  }
  return Object.freeze(resolved);
}

export class GoldStandardQc {
  readonly policy: ResolvedGoldStandardQcPolicy;
  readonly #goldAnswers = new Map<string, string>();
  readonly #assignments = new Map<string, AssignmentRecord>();
  readonly #contributors = new Map<string, ContributorState>();
  readonly #appeals = new Map<string, GoldAppeal>();
  readonly #audit: GoldAuditEntry[] = [];
  #assignmentSeq = 0;

  constructor(policy: GoldStandardQcPolicy = {}) {
    this.policy = resolveGoldStandardQcPolicy(policy);
  }

  #state(contributorId: string): ContributorState {
    let state = this.#contributors.get(contributorId);
    if (state === undefined) {
      state = {
        goldDeficit: 0,
        epoch: 0,
        goldResults: [],
        seenTaskIds: new Set(),
        appealPending: false,
      };
      this.#contributors.set(contributorId, state);
    }
    return state;
  }

  #record(
    type: GoldAuditType,
    at: string,
    contributorId: string | null,
    assignmentId: string | null,
    correct: boolean | null,
    detail: string,
  ): void {
    this.#audit.push({
      seq: this.#audit.length + 1,
      type,
      at,
      contributorId,
      assignmentId,
      correct,
      detail,
    });
  }

  /**
   * Register a known-answer item. Re-registering the same item with
   * the same answer is a no-op; a different answer is a named
   * conflict, never a silent overwrite of the ground truth.
   */
  registerGoldItem(input: RegisterGoldItemInput, at?: string): void {
    if (input === null || typeof input !== "object") {
      bad("INVALID_INPUT", "gold item input must be an object");
    }
    const itemId = requireText(input.itemId, "itemId");
    const expectedAnswer = requireText(input.expectedAnswer, "expectedAnswer");
    const when = resolveAt(at);
    const existing = this.#goldAnswers.get(itemId);
    if (existing !== undefined) {
      if (existing !== expectedAnswer) {
        bad(
          "GOLD_ITEM_CONFLICT",
          `gold item ${itemId} is already registered with a different expected answer`,
        );
      }
      return;
    }
    this.#goldAnswers.set(itemId, expectedAnswer);
    this.#record(
      "GOLD_ITEM_REGISTERED",
      when,
      null,
      null,
      null,
      `gold item ${itemId} registered`,
    );
  }

  isGoldItem(itemId: string): boolean {
    return this.#goldAnswers.has(requireText(itemId, "itemId"));
  }

  /**
   * Plan a contributor queue: the regular tasks in caller order with
   * gold items interleaved evenly at the policy ratio. The returned
   * assignments are the contributor view (no kind, no answer).
   * Refuses paused contributors and fails atomically when the unused
   * gold pool cannot cover the ratio.
   */
  planQueue(
    contributorId: string,
    regularTaskIds: readonly string[],
    at?: string,
  ): PlannedQueue {
    const contributor = requireText(contributorId, "contributorId");
    const when = resolveAt(at);
    if (!Array.isArray(regularTaskIds) || regularTaskIds.length === 0) {
      bad("INVALID_INPUT", "regularTaskIds must be a non-empty array");
    }
    const regular = regularTaskIds.map((id, i) =>
      requireText(id, `regularTaskIds[${i}]`),
    );
    if (new Set(regular).size !== regular.length) {
      bad("INVALID_INPUT", "regularTaskIds must not contain duplicates");
    }
    for (const taskId of regular) {
      if (this.#goldAnswers.has(taskId)) {
        bad(
          "INVALID_INPUT",
          `regular task ${taskId} is a registered gold item; gold items enter queues only by blind injection`,
        );
      }
    }
    const state = this.#state(contributor);
    for (const taskId of regular) {
      if (state.seenTaskIds.has(taskId)) {
        bad(
          "ASSIGNMENT_CONFLICT",
          `task ${taskId} was already assigned to ${contributor}`,
        );
      }
    }
    const before = this.assessment(contributor);
    if (!before.assignable) {
      bad(
        "GOLD_ACCURACY_BELOW_GATE",
        `${contributor} is paused: rolling gold accuracy ${before.accuracy} is below the ${this.policy.accuracyThreshold} gate`,
      );
    }

    const ratio = this.policy.goldRatio;
    const owed =
      (regular.length * ratio) / (1 - ratio) + state.goldDeficit;
    const goldCount = Math.floor(owed + 1e-9);
    const unusedGold = [...this.#goldAnswers.keys()].filter(
      (itemId) => !state.seenTaskIds.has(itemId),
    );
    if (unusedGold.length < goldCount) {
      bad(
        "INSUFFICIENT_GOLD_POOL",
        `queue for ${contributor} needs ${goldCount} unused gold items at ratio ${ratio}, only ${unusedGold.length} available; nothing planned`,
      );
    }
    const chosenGold = unusedGold.slice(0, goldCount);

    // Even spread: gold item i lands after floor((i+1)*(n+1)/(g+1))
    // regular tasks, so gold is neither front-loaded (visible as a
    // calibration block) nor dumped at the end.
    const merged: Array<{ taskId: string; kind: "regular" | "gold" }> = [];
    let goldIndex = 0;
    const insertAfter = new Map<number, string[]>();
    for (let i = 0; i < goldCount; i += 1) {
      const after = Math.floor(
        ((i + 1) * (regular.length + 1)) / (goldCount + 1),
      );
      const bucket = insertAfter.get(after) ?? [];
      bucket.push(chosenGold[i] as string);
      insertAfter.set(after, bucket);
    }
    const pushGold = (after: number) => {
      for (const itemId of insertAfter.get(after) ?? []) {
        merged.push({ taskId: itemId, kind: "gold" });
        goldIndex += 1;
      }
    };
    pushGold(0);
    regular.forEach((taskId, i) => {
      merged.push({ taskId, kind: "regular" });
      pushGold(i + 1);
    });
    void goldIndex;

    state.goldDeficit = owed - goldCount;
    const assignments: QueuedAssignment[] = merged.map((entry, position) => {
      this.#assignmentSeq += 1;
      const assignmentId = `asg-${this.#assignmentSeq}`;
      this.#assignments.set(assignmentId, {
        assignmentId,
        contributorId: contributor,
        taskId: entry.taskId,
        kind: entry.kind,
        status: "pending",
        submittedAt: null,
        correct: null,
        epoch: state.epoch,
      });
      state.seenTaskIds.add(entry.taskId);
      return { assignmentId, taskId: entry.taskId, position };
    });
    this.#record(
      "QUEUE_PLANNED",
      when,
      contributor,
      null,
      null,
      `planned ${regular.length} regular + ${goldCount} gold assignments for ${contributor}`,
    );
    return {
      contributorId: contributor,
      assignments,
      regularCount: regular.length,
      goldCount,
    };
  }

  /**
   * Submit an answer. The receipt confirms acceptance only — it
   * never reveals whether the task was gold or the answer correct.
   * Gold answers are scored into the rolling window; crossing below
   * the gate pauses the contributor and is audited.
   */
  submitAnswer(
    assignmentId: string,
    contributorId: string,
    answer: string,
    at?: string,
  ): SubmissionReceipt {
    const id = requireText(assignmentId, "assignmentId");
    const contributor = requireText(contributorId, "contributorId");
    const given = requireText(answer, "answer");
    const when = resolveAt(at);
    const record = this.#assignments.get(id);
    if (record === undefined) {
      bad("UNKNOWN_ASSIGNMENT", `unknown assignment ${id}`);
    }
    const assignment = record as AssignmentRecord;
    if (assignment.contributorId !== contributor) {
      bad(
        "ASSIGNMENT_CONFLICT",
        `assignment ${id} belongs to ${assignment.contributorId}, not ${contributor}`,
      );
    }
    if (assignment.status === "submitted") {
      bad("ASSIGNMENT_CONFLICT", `assignment ${id} was already submitted`);
    }
    const wasPaused = this.assessment(contributor).status === "paused";
    assignment.status = "submitted";
    assignment.submittedAt = when;
    this.#record(
      "ANSWER_SUBMITTED",
      when,
      contributor,
      id,
      null,
      `answer submitted for ${id}`,
    );
    if (assignment.kind === "gold") {
      const expected = this.#goldAnswers.get(assignment.taskId) as string;
      const correct = given === expected;
      assignment.correct = correct;
      const state = this.#state(contributor);
      if (assignment.epoch === state.epoch) {
        state.goldResults.push(correct);
      }
      this.#record(
        "GOLD_SCORED",
        when,
        contributor,
        id,
        correct,
        `gold attempt scored ${correct ? "correct" : "incorrect"} for ${contributor}`,
      );
      const after = this.assessment(contributor);
      if (!wasPaused && after.status === "paused") {
        this.#record(
          "ASSIGNMENT_PAUSED",
          when,
          contributor,
          id,
          null,
          `${contributor} paused: rolling gold accuracy ${after.accuracy} over ${after.windowAttempts} attempts is below the ${this.policy.accuracyThreshold} gate`,
        );
      }
    }
    return {
      assignmentId: id,
      contributorId: contributor,
      accepted: true,
      submittedAt: when,
    };
  }

  /** Rolling-window gold assessment for one contributor. */
  assessment(contributorId: string): GoldAssessment {
    const contributor = requireText(contributorId, "contributorId");
    const state = this.#state(contributor);
    const window = state.goldResults.slice(-this.policy.windowSize);
    const windowCorrect = window.filter(Boolean).length;
    const base = {
      contributorId: contributor,
      goldAttempts: state.goldResults.length,
      windowAttempts: window.length,
      windowCorrect,
      accuracyThreshold: this.policy.accuracyThreshold,
      minGoldAttempts: this.policy.minGoldAttempts,
      epoch: state.epoch,
    };
    if (window.length < this.policy.minGoldAttempts) {
      return {
        ...base,
        status: "insufficient_gold",
        reason: "INSUFFICIENT_GOLD",
        assignable: true,
        accuracy: null,
      };
    }
    const accuracy = windowCorrect / window.length;
    if (accuracy >= this.policy.accuracyThreshold) {
      return {
        ...base,
        status: "active",
        reason: "GOLD_ACCURACY_PASS",
        assignable: true,
        accuracy,
      };
    }
    return {
      ...base,
      status: "paused",
      reason: "GOLD_ACCURACY_BELOW_GATE",
      assignable: false,
      accuracy,
    };
  }

  /** Operator view of a contributor's assignments (kind, no answer). */
  operatorAssignments(contributorId: string): OperatorAssignment[] {
    const contributor = requireText(contributorId, "contributorId");
    return [...this.#assignments.values()]
      .filter((a) => a.contributorId === contributor)
      .map((a) => ({
        assignmentId: a.assignmentId,
        contributorId: a.contributorId,
        taskId: a.taskId,
        kind: a.kind,
        status: a.status,
        submittedAt: a.submittedAt,
      }));
  }

  /** File an appeal against a pause. One pending appeal at a time. */
  fileAppeal(input: AppealInput): GoldAppeal {
    if (input === null || typeof input !== "object") {
      bad("INVALID_INPUT", "appeal input must be an object");
    }
    const appealId = requireText(input.appealId, "appealId");
    const contributor = requireText(input.contributorId, "contributorId");
    const reason = requireText(input.reason, "reason");
    const when = resolveAt(input.at);
    if (this.#appeals.has(appealId)) {
      bad("APPEAL_CONFLICT", `appeal ${appealId} already exists`);
    }
    const state = this.#state(contributor);
    if (this.assessment(contributor).status !== "paused") {
      bad(
        "APPEAL_CONFLICT",
        `${contributor} is not paused; there is no gate decision to appeal`,
      );
    }
    if (state.appealPending) {
      bad(
        "APPEAL_CONFLICT",
        `${contributor} already has a pending appeal`,
      );
    }
    const appeal: GoldAppeal = {
      appealId,
      contributorId: contributor,
      reason,
      filedAt: when,
      status: "pending",
      reviewerId: null,
      resolvedAt: null,
      resolutionNote: null,
    };
    this.#appeals.set(appealId, appeal);
    state.appealPending = true;
    this.#record(
      "APPEAL_FILED",
      when,
      contributor,
      null,
      null,
      `appeal ${appealId} filed by ${contributor}: ${reason}`,
    );
    return { ...appeal };
  }

  /**
   * Resolve a pending appeal. Reinstatement opens a fresh epoch
   * (probation: assignable, accuracy re-earned from zero); upholding
   * leaves the pause in force.
   */
  resolveAppeal(appealId: string, input: ResolveAppealInput): GoldAppeal {
    const id = requireText(appealId, "appealId");
    if (input === null || typeof input !== "object") {
      bad("INVALID_INPUT", "resolve input must be an object");
    }
    if (input.decision !== "reinstate" && input.decision !== "uphold") {
      bad("INVALID_INPUT", "decision must be reinstate or uphold");
    }
    const reviewerId = requireText(input.reviewerId, "reviewerId");
    const when = resolveAt(input.at);
    const appeal = this.#appeals.get(id);
    if (appeal === undefined) bad("UNKNOWN_APPEAL", `unknown appeal ${id}`);
    const found = appeal as GoldAppeal;
    if (found.status !== "pending") {
      bad("APPEAL_CONFLICT", `appeal ${id} is already ${found.status}`);
    }
    const state = this.#state(found.contributorId);
    state.appealPending = false;
    found.reviewerId = reviewerId;
    found.resolvedAt = when;
    found.resolutionNote =
      input.note === undefined ? null : requireText(input.note, "note");
    if (input.decision === "reinstate") {
      found.status = "reinstated";
      state.epoch += 1;
      state.goldResults = [];
    } else {
      found.status = "upheld";
    }
    this.#record(
      "APPEAL_RESOLVED",
      when,
      found.contributorId,
      null,
      null,
      `appeal ${id} ${found.status} by ${reviewerId}`,
    );
    return { ...found };
  }

  appeal(appealId: string): GoldAppeal | null {
    const found = this.#appeals.get(requireText(appealId, "appealId"));
    return found === undefined ? null : { ...found };
  }

  auditTrail(): GoldAuditEntry[] {
    return this.#audit.map((entry) => ({ ...entry }));
  }

  stats(): GoldStandardQcStats {
    const all = [...this.#assignments.values()];
    return {
      registeredGoldItems: this.#goldAnswers.size,
      plannedAssignments: all.length,
      goldAssignments: all.filter((a) => a.kind === "gold").length,
      submittedAssignments: all.filter((a) => a.status === "submitted")
        .length,
      pausedContributors: [...this.#contributors.keys()]
        .filter((id) => this.assessment(id).status === "paused")
        .sort(),
      pendingAppeals: [...this.#appeals.values()].filter(
        (a) => a.status === "pending",
      ).length,
    };
  }
}
