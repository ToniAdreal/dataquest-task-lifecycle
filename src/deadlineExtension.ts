/**
 * Deadline-extension requests and grace-period semantics for tasks.
 *
 * The lifecycle already records an advisory SLA deadline per state
 * (`TaskLifecycle.setSlaDeadline`) and a watchdog expires overdue work
 * by dispatching `EXPIRE`. What it did not model is the marketplace
 * operations loop in between: a contributor who can see they will miss
 * a deadline asks for more time, the requester approves or rejects,
 * and a short grace window decides whether a slightly late submission
 * is accepted or the task expires. Without that loop the only options
 * were "expire on time" or "quietly move the deadline with no record".
 *
 * This module is that loop, as a single-process manager that sits on
 * top of real `TaskLifecycle` instances:
 *
 * - `requestExtension` — contributor-initiated, with a reason code.
 *   Per-request and cumulative caps fail closed at request time, so an
 *   over-cap ask never enters the pending queue.
 * - `approveExtension` / `rejectExtension` — requester decision. The
 *   contributor cannot approve their own request. Approval moves the
 *   task's SLA deadline for the state the request was made in, by
 *   exactly the requested amount, and records it in the audit trail.
 *   Rejection leaves the original deadline untouched.
 * - Pending suspension: while a request is undecided, expiry is
 *   suspended. A watchdog asking `assessDeadline` past the deadline —
 *   even past the grace window — gets `shouldExpire: false` with
 *   status `"pending-extension"`, because expiring a task whose
 *   extension is still being decided would punish the contributor for
 *   the requester's latency. The moment the request is rejected, the
 *   original deadline (plus grace) applies again immediately.
 * - Grace period: a submission in the half-open window
 *   `[deadline, deadline + gracePeriodMs)` is named
 *   `"late-but-accepted"`; at or after the grace end the task is
 *   `"overdue"` and `shouldExpire` is true. The boundary mirrors
 *   `isOverdue`, where the deadline instant itself already counts as
 *   overdue: each boundary instant belongs to the later phase.
 * - Reputation signal: approved extensions are not violations. Only
 *   frequency beyond a free allowance carries a light penalty, so a
 *   contributor who occasionally asks — and delivers — is not scored
 *   like one who expired silently.
 *
 * Honesty boundaries: this is a single-process state machine. It sends
 * no notifications (the caller owns webhooks/email), persists nothing
 * by itself (the audit trail is an in-memory, append-only record the
 * caller can export), and actor strings are caller-declared, not
 * authentication — the same boundary the role policy documents.
 */

import {
  MAX_ACTOR_LENGTH,
  MAX_NOTE_LENGTH,
  TaskLifecycle,
  type TaskState,
} from "./taskLifecycle.js";

/** Why the contributor needs more time. Closed set, fail-closed. */
export type ExtensionReasonCode =
  | "ILLNESS"
  | "EQUIPMENT"
  | "DATA_ACCESS"
  | "SCOPE_CLARIFICATION"
  | "DEPENDENCY_DELAY"
  | "OTHER";

const REASON_CODES: ReadonlySet<string> = new Set([
  "ILLNESS",
  "EQUIPMENT",
  "DATA_ACCESS",
  "SCOPE_CLARIFICATION",
  "DEPENDENCY_DELAY",
  "OTHER",
]);

export type ExtensionRequestStatus = "pending" | "approved" | "rejected";

/** States in which the contributor holds the work and may ask. */
const CONTRIBUTOR_HELD_STATES: ReadonlySet<TaskState> = new Set([
  "ACCEPTED",
  "CAPTURING",
  "REJECTED",
]);

export interface DeadlineExtensionPolicy {
  /** Largest single extension a contributor may ask for. Default 72h. */
  maxExtensionMsPerRequest: number;
  /**
   * Largest cumulative approved extension per task, across all
   * requests. Default 7 days. Checked at request time (approved total
   * plus the new ask) and again at approval time.
   */
  maxTotalExtensionMsPerTask: number;
  /**
   * Grace window after the deadline during which a submission is
   * late-but-accepted instead of expirable. Default 24h. Zero
   * disables the grace window.
   */
  gracePeriodMs: number;
  /**
   * Approved extensions per contributor that carry no reputation
   * penalty. Default 1.
   */
  freeApprovedExtensions: number;
  /**
   * Reputation penalty points per approved extension beyond the free
   * allowance. Default 0.5 — a light frequency signal, never a
   * violation.
   */
  penaltyPerExtraApprovedExtension: number;
}

export const DEFAULT_DEADLINE_EXTENSION_POLICY: Readonly<DeadlineExtensionPolicy> =
  Object.freeze({
    maxExtensionMsPerRequest: 72 * 3600_000,
    maxTotalExtensionMsPerTask: 7 * 24 * 3600_000,
    gracePeriodMs: 24 * 3600_000,
    freeApprovedExtensions: 1,
    penaltyPerExtraApprovedExtension: 0.5,
  });

export interface ExtensionRequest {
  /** Deterministic id: `ext-<taskId>-<n>`, n from 1 per manager. */
  id: string;
  taskId: string;
  /** Task state the request was made in; approval moves this state's deadline. */
  state: TaskState;
  contributor: string;
  reasonCode: ExtensionReasonCode;
  requestedMs: number;
  requestedAt: string;
  /** SLA deadline in force when the request was made (canonical ISO). */
  originalDeadline: string;
  /** `originalDeadline + requestedMs` (canonical ISO). */
  proposedDeadline: string;
  status: ExtensionRequestStatus;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export type ExtensionAuditType =
  | "EXTENSION_REQUESTED"
  | "EXTENSION_APPROVED"
  | "EXTENSION_REJECTED";

export interface ExtensionAuditEntry {
  seq: number;
  type: ExtensionAuditType;
  taskId: string;
  requestId: string;
  actor: string;
  at: string;
  originalDeadline: string;
  /** Deadline after the decision; present only on approval. */
  newDeadline?: string;
  requestedMs: number;
  reasonCode: ExtensionReasonCode;
}

export type DeadlineStatus =
  | "no-deadline"
  | "on-time"
  | "pending-extension"
  | "in-grace"
  | "overdue";

export interface DeadlineAssessment {
  taskId: string;
  state: TaskState;
  status: DeadlineStatus;
  /** Current-state SLA deadline, when one is set. */
  deadline?: string;
  /** `deadline + gracePeriodMs`, when a deadline is set. */
  graceEndsAt?: string;
  /** Pending request suspending expiry, when one exists. */
  pendingRequestId?: string;
  /**
   * True when a submission right now would be named late-but-accepted
   * (inside the grace window, or while a request is pending past the
   * deadline).
   */
  lateButAccepted: boolean;
  /**
   * True when a watchdog may dispatch `EXPIRE` now: past the grace
   * end with no pending request. Never true while a request pends.
   */
  shouldExpire: boolean;
}

export type SubmissionTimeliness =
  | "on-time"
  | "late-but-accepted"
  | "past-grace"
  | "no-deadline";

export interface ExtensionReputationSignal {
  contributor: string;
  requests: number;
  approved: number;
  rejected: number;
  pending: number;
  totalApprovedMs: number;
  /** Frequency penalty beyond the free allowance. Light by design. */
  penaltyPoints: number;
  /**
   * Always false: an approved extension is an agreed schedule change,
   * not a breach. The signal exists so callers do not have to guess.
   */
  approvedIsViolation: false;
}

export interface RequestExtensionInput {
  contributor: string;
  reasonCode: ExtensionReasonCode;
  requestedMs: number;
  at?: Date | string;
}

export interface DecideExtensionInput {
  decidedBy: string;
  at?: Date | string;
  note?: string;
}

const POLICY_FIELDS: ReadonlySet<string> = new Set([
  "maxExtensionMsPerRequest",
  "maxTotalExtensionMsPerTask",
  "gracePeriodMs",
  "freeApprovedExtensions",
  "penaltyPerExtraApprovedExtension",
]);

function assertPolicy(
  policy: Partial<DeadlineExtensionPolicy> | undefined,
): DeadlineExtensionPolicy {
  if (policy === undefined) return { ...DEFAULT_DEADLINE_EXTENSION_POLICY };
  if (typeof policy !== "object" || policy === null || Array.isArray(policy)) {
    throw new Error("invalid deadline extension policy: policy must be an object");
  }
  for (const key of Object.keys(policy)) {
    if (!POLICY_FIELDS.has(key)) {
      throw new Error(`invalid deadline extension policy: unknown option "${key}"`);
    }
  }
  const merged = { ...DEFAULT_DEADLINE_EXTENSION_POLICY, ...policy };
  const positiveInt = (name: string, value: number, allowZero: boolean): void => {
    const ok =
      typeof value === "number" &&
      Number.isSafeInteger(value) &&
      (allowZero ? value >= 0 : value > 0);
    if (!ok) {
      throw new Error(
        `invalid deadline extension policy: ${name} must be a ${
          allowZero ? "non-negative" : "positive"
        } safe integer, got ${String(value)}`,
      );
    }
  };
  positiveInt("maxExtensionMsPerRequest", merged.maxExtensionMsPerRequest, false);
  positiveInt("maxTotalExtensionMsPerTask", merged.maxTotalExtensionMsPerTask, false);
  positiveInt("gracePeriodMs", merged.gracePeriodMs, true);
  positiveInt("freeApprovedExtensions", merged.freeApprovedExtensions, true);
  if (
    typeof merged.penaltyPerExtraApprovedExtension !== "number" ||
    !Number.isFinite(merged.penaltyPerExtraApprovedExtension) ||
    merged.penaltyPerExtraApprovedExtension < 0
  ) {
    throw new Error(
      "invalid deadline extension policy: penaltyPerExtraApprovedExtension " +
        `must be a non-negative finite number, got ${String(merged.penaltyPerExtraApprovedExtension)}`,
    );
  }
  if (merged.maxExtensionMsPerRequest > merged.maxTotalExtensionMsPerTask) {
    throw new Error(
      "invalid deadline extension policy: maxExtensionMsPerRequest must not " +
        "exceed maxTotalExtensionMsPerTask",
    );
  }
  return merged;
}

function resolveTime(value: Date | string | undefined, label: string): number {
  if (value === undefined) return Date.now();
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  if (typeof value !== "string" && !(value instanceof Date)) {
    throw new Error(`invalid ${label}: expected a Date or ISO string`);
  }
  if (!Number.isFinite(ms)) {
    throw new Error(`invalid ${label}: expected a valid Date or ISO string`);
  }
  return ms;
}

function assertActor(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`invalid ${label}: must be a non-empty string`);
  }
  if (value.length > MAX_ACTOR_LENGTH) {
    throw new Error(
      `invalid ${label}: must be at most ${MAX_ACTOR_LENGTH} characters, got ${value.length}`,
    );
  }
  return value;
}

function assertTask(task: unknown, label: string): TaskLifecycle {
  if (!(task instanceof TaskLifecycle)) {
    throw new Error(`invalid ${label}: task must be a TaskLifecycle`);
  }
  return task;
}

/**
 * Pure deadline evaluation, exported so a watchdog with its own
 * pending-request store can reuse the exact boundary semantics.
 * Windows: on-time is `now < deadline`; grace is the half-open
 * `[deadline, deadline + gracePeriodMs)`; overdue starts at the grace
 * end. A pending request past the deadline suspends expiry at any
 * `now`.
 */
export function evaluateDeadline(input: {
  deadlineMs: number | undefined;
  nowMs: number;
  gracePeriodMs: number;
  hasPendingRequest: boolean;
}): { status: DeadlineStatus; lateButAccepted: boolean; shouldExpire: boolean } {
  const { deadlineMs, nowMs, gracePeriodMs, hasPendingRequest } = input;
  if (deadlineMs === undefined) {
    return { status: "no-deadline", lateButAccepted: false, shouldExpire: false };
  }
  if (nowMs < deadlineMs) {
    return { status: "on-time", lateButAccepted: false, shouldExpire: false };
  }
  if (hasPendingRequest) {
    return {
      status: "pending-extension",
      lateButAccepted: true,
      shouldExpire: false,
    };
  }
  if (nowMs < deadlineMs + gracePeriodMs) {
    return { status: "in-grace", lateButAccepted: true, shouldExpire: false };
  }
  return { status: "overdue", lateButAccepted: false, shouldExpire: true };
}

/**
 * Single-process extension manager. One manager per marketplace (or
 * per shard): it owns the pending queue and the audit trail, while
 * the tasks themselves own their SLA deadlines.
 */
export class DeadlineExtensionManager {
  readonly policy: Readonly<DeadlineExtensionPolicy>;
  private _requests: ExtensionRequest[] = [];
  private _audit: ExtensionAuditEntry[] = [];
  private _nextRequestNumber = 1;

  constructor(policy?: Partial<DeadlineExtensionPolicy>) {
    this.policy = Object.freeze(assertPolicy(policy));
  }

  /**
   * Contributor asks for more time on the task's current-state
   * deadline. Fail-closed on: a state the contributor does not hold,
   * no deadline to extend, a contributor who is not the task's
   * recorded `ACCEPT` actor, an unknown reason code, a non-positive
   * or over-cap duration, a cumulative total over the cap, a second
   * pending request for the same task, and a request made at or after
   * the grace end (that task is already expirable; an extension ask
   * cannot resurrect it).
   */
  requestExtension(
    task: TaskLifecycle,
    input: RequestExtensionInput,
  ): ExtensionRequest {
    assertTask(task, "requestExtension");
    if (typeof input !== "object" || input === null) {
      throw new Error("invalid requestExtension: input must be an object");
    }
    const contributor = assertActor(input.contributor, "requestExtension contributor");
    if (!REASON_CODES.has(input.reasonCode)) {
      throw new Error(
        `invalid requestExtension: unknown reasonCode ${String(input.reasonCode)}`,
      );
    }
    if (
      typeof input.requestedMs !== "number" ||
      !Number.isSafeInteger(input.requestedMs) ||
      input.requestedMs <= 0
    ) {
      throw new Error(
        `invalid requestExtension: requestedMs must be a positive safe integer, got ${String(input.requestedMs)}`,
      );
    }
    if (input.requestedMs > this.policy.maxExtensionMsPerRequest) {
      throw new Error(
        `extension request exceeds per-request cap: requested ${input.requestedMs}ms, ` +
          `cap is ${this.policy.maxExtensionMsPerRequest}ms`,
      );
    }
    if (!CONTRIBUTOR_HELD_STATES.has(task.state)) {
      throw new Error(
        `invalid requestExtension: task ${task.id} is in ${task.state}, ` +
          "not a contributor-held state (ACCEPTED, CAPTURING, REJECTED)",
      );
    }
    const deadline = task.getSlaDeadline(task.state);
    if (deadline === undefined) {
      throw new Error(
        `invalid requestExtension: task ${task.id} has no SLA deadline for state ${task.state} to extend`,
      );
    }
    const acceptEntry = task.history.find((e) => e.event === "ACCEPT");
    if (acceptEntry?.actor !== undefined && acceptEntry.actor !== contributor) {
      throw new Error(
        `invalid requestExtension: contributor "${contributor}" is not the ` +
          `recorded ACCEPT actor "${acceptEntry.actor}" for task ${task.id}`,
      );
    }
    const pending = this._pendingFor(task.id);
    if (pending !== undefined) {
      throw new Error(
        `invalid requestExtension: task ${task.id} already has pending request ${pending.id}`,
      );
    }
    const approvedTotal = this._approvedTotalMs(task.id);
    if (approvedTotal + input.requestedMs > this.policy.maxTotalExtensionMsPerTask) {
      throw new Error(
        `extension request exceeds cumulative cap for task ${task.id}: ` +
          `approved ${approvedTotal}ms + requested ${input.requestedMs}ms > ` +
          `cap ${this.policy.maxTotalExtensionMsPerTask}ms`,
      );
    }
    const atMs = resolveTime(input.at, "requestExtension at");
    const deadlineMs = Date.parse(deadline);
    if (atMs >= deadlineMs + this.policy.gracePeriodMs) {
      throw new Error(
        `invalid requestExtension: task ${task.id} is past its grace period ` +
          `(${new Date(deadlineMs + this.policy.gracePeriodMs).toISOString()}); ` +
          "an extension cannot resurrect an expirable task",
      );
    }
    const request: ExtensionRequest = {
      id: `ext-${task.id}-${this._nextRequestNumber++}`,
      taskId: task.id,
      state: task.state,
      contributor,
      reasonCode: input.reasonCode,
      requestedMs: input.requestedMs,
      requestedAt: new Date(atMs).toISOString(),
      originalDeadline: deadline,
      proposedDeadline: new Date(deadlineMs + input.requestedMs).toISOString(),
      status: "pending",
    };
    this._requests.push(request);
    this._appendAudit({
      type: "EXTENSION_REQUESTED",
      request,
      actor: contributor,
      atMs,
    });
    return Object.freeze({ ...request });
  }

  /**
   * Requester approves: the task's deadline for the request's state
   * moves to `proposedDeadline`. Fail-closed when the request is not
   * pending, the decider is the contributor themselves, the task has
   * left the state the request was made in, or the deadline has moved
   * since the request (someone else already changed the schedule the
   * approval was priced against).
   */
  approveExtension(
    task: TaskLifecycle,
    requestId: string,
    input: DecideExtensionInput,
  ): ExtensionRequest {
    const request = this._decidable(task, requestId, input, "approveExtension");
    if (task.state !== request.state) {
      throw new Error(
        `invalid approveExtension: task ${task.id} is now in ${task.state}, ` +
          `but request ${request.id} was made in ${request.state}; reject it instead`,
      );
    }
    const currentDeadline = task.getSlaDeadline(request.state);
    if (currentDeadline !== request.originalDeadline) {
      throw new Error(
        `invalid approveExtension: deadline for task ${task.id} in ${request.state} ` +
          `moved since the request (${String(currentDeadline)} !== ${request.originalDeadline})`,
      );
    }
    const approvedTotal = this._approvedTotalMs(task.id);
    if (approvedTotal + request.requestedMs > this.policy.maxTotalExtensionMsPerTask) {
      throw new Error(
        `extension approval exceeds cumulative cap for task ${task.id}: ` +
          `approved ${approvedTotal}ms + requested ${request.requestedMs}ms > ` +
          `cap ${this.policy.maxTotalExtensionMsPerTask}ms`,
      );
    }
    const atMs = resolveTime(input.at, "approveExtension at");
    task.setSlaDeadline(request.proposedDeadline, request.state);
    request.status = "approved";
    request.decidedBy = input.decidedBy;
    request.decidedAt = new Date(atMs).toISOString();
    if (input.note !== undefined) request.decisionNote = input.note;
    this._appendAudit({
      type: "EXTENSION_APPROVED",
      request,
      actor: input.decidedBy,
      atMs,
      newDeadline: request.proposedDeadline,
    });
    return Object.freeze({ ...request });
  }

  /**
   * Requester rejects: the original deadline stands, and expiry
   * suspension ends immediately — the next `assessDeadline` judges the
   * task against the original deadline plus grace.
   */
  rejectExtension(
    task: TaskLifecycle,
    requestId: string,
    input: DecideExtensionInput,
  ): ExtensionRequest {
    const request = this._decidable(task, requestId, input, "rejectExtension");
    const atMs = resolveTime(input.at, "rejectExtension at");
    request.status = "rejected";
    request.decidedBy = input.decidedBy;
    request.decidedAt = new Date(atMs).toISOString();
    if (input.note !== undefined) request.decisionNote = input.note;
    this._appendAudit({
      type: "EXTENSION_REJECTED",
      request,
      actor: input.decidedBy,
      atMs,
    });
    return Object.freeze({ ...request });
  }

  /**
   * Watchdog read: where does this task stand against its
   * current-state deadline right now, given pending requests and the
   * grace window? Pure read — expiring stays an explicit `EXPIRE`
   * dispatch by the caller when `shouldExpire` is true.
   */
  assessDeadline(task: TaskLifecycle, now?: Date | string): DeadlineAssessment {
    assertTask(task, "assessDeadline");
    const nowMs = resolveTime(now, "assessDeadline now");
    const deadline = task.getSlaDeadline(task.state);
    const pending = this._pendingFor(task.id);
    const evaluated = evaluateDeadline({
      deadlineMs: deadline === undefined ? undefined : Date.parse(deadline),
      nowMs,
      gracePeriodMs: this.policy.gracePeriodMs,
      hasPendingRequest: pending !== undefined,
    });
    // A terminal task has no EXPIRE edge and nothing left to submit:
    // never report it expirable, whatever deadline was left attached.
    if (task.isTerminal) {
      evaluated.lateButAccepted = false;
      evaluated.shouldExpire = false;
    }
    const assessment: DeadlineAssessment = {
      taskId: task.id,
      state: task.state,
      status: evaluated.status,
      lateButAccepted: evaluated.lateButAccepted,
      shouldExpire: evaluated.shouldExpire,
    };
    if (deadline !== undefined) {
      assessment.deadline = deadline;
      assessment.graceEndsAt = new Date(
        Date.parse(deadline) + this.policy.gracePeriodMs,
      ).toISOString();
    }
    if (pending !== undefined) assessment.pendingRequestId = pending.id;
    return Object.freeze(assessment);
  }

  /**
   * Name a submission instant against the deadline: `"on-time"`,
   * `"late-but-accepted"` (inside grace, or past the deadline while a
   * request pends), `"past-grace"`, or `"no-deadline"`.
   */
  classifySubmission(task: TaskLifecycle, at?: Date | string): SubmissionTimeliness {
    const assessment = this.assessDeadline(task, at);
    switch (assessment.status) {
      case "no-deadline":
        return "no-deadline";
      case "on-time":
        return "on-time";
      case "in-grace":
      case "pending-extension":
        return "late-but-accepted";
      case "overdue":
        return "past-grace";
    }
  }

  /** One request by id, or undefined. Frozen copy. */
  getRequest(requestId: string): ExtensionRequest | undefined {
    const found = this._requests.find((r) => r.id === requestId);
    return found === undefined ? undefined : Object.freeze({ ...found });
  }

  /** All requests, in request order. Frozen copies. */
  requests(): readonly ExtensionRequest[] {
    return Object.freeze(this._requests.map((r) => Object.freeze({ ...r })));
  }

  /** Undecided requests, in request order — the requester's queue. */
  pendingRequests(): readonly ExtensionRequest[] {
    return Object.freeze(
      this._requests
        .filter((r) => r.status === "pending")
        .map((r) => Object.freeze({ ...r })),
    );
  }

  /** Append-only audit trail. Frozen copies; seq starts at 1. */
  auditTrail(): readonly ExtensionAuditEntry[] {
    return Object.freeze(this._audit.map((e) => Object.freeze({ ...e })));
  }

  /**
   * Reputation input for one contributor: counts, approved total, and
   * the light frequency penalty. Approved extensions are agreed
   * schedule changes, never violations (`approvedIsViolation: false`).
   */
  reputationSignal(contributor: string): ExtensionReputationSignal {
    assertActor(contributor, "reputationSignal contributor");
    const mine = this._requests.filter((r) => r.contributor === contributor);
    const approved = mine.filter((r) => r.status === "approved");
    const extra = Math.max(0, approved.length - this.policy.freeApprovedExtensions);
    return Object.freeze({
      contributor,
      requests: mine.length,
      approved: approved.length,
      rejected: mine.filter((r) => r.status === "rejected").length,
      pending: mine.filter((r) => r.status === "pending").length,
      totalApprovedMs: approved.reduce((sum, r) => sum + r.requestedMs, 0),
      penaltyPoints: extra * this.policy.penaltyPerExtraApprovedExtension,
      approvedIsViolation: false as const,
    });
  }

  private _pendingFor(taskId: string): ExtensionRequest | undefined {
    return this._requests.find((r) => r.taskId === taskId && r.status === "pending");
  }

  private _approvedTotalMs(taskId: string): number {
    return this._requests
      .filter((r) => r.taskId === taskId && r.status === "approved")
      .reduce((sum, r) => sum + r.requestedMs, 0);
  }

  private _decidable(
    task: TaskLifecycle,
    requestId: string,
    input: DecideExtensionInput,
    label: string,
  ): ExtensionRequest {
    assertTask(task, label);
    if (typeof input !== "object" || input === null) {
      throw new Error(`invalid ${label}: input must be an object`);
    }
    assertActor(input.decidedBy, `${label} decidedBy`);
    if (input.note !== undefined) {
      if (typeof input.note !== "string" || input.note.length > MAX_NOTE_LENGTH) {
        throw new Error(
          `invalid ${label}: note must be a string of at most ${MAX_NOTE_LENGTH} characters`,
        );
      }
    }
    const request = this._requests.find((r) => r.id === requestId);
    if (request === undefined) {
      throw new Error(`invalid ${label}: unknown request ${String(requestId)}`);
    }
    if (request.taskId !== task.id) {
      throw new Error(
        `invalid ${label}: request ${request.id} belongs to task ${request.taskId}, not ${task.id}`,
      );
    }
    if (request.status !== "pending") {
      throw new Error(
        `invalid ${label}: request ${request.id} is already ${request.status}`,
      );
    }
    if (input.decidedBy === request.contributor) {
      throw new Error(
        `invalid ${label}: contributor "${request.contributor}" cannot decide their own extension request`,
      );
    }
    return request;
  }

  private _appendAudit(input: {
    type: ExtensionAuditType;
    request: ExtensionRequest;
    actor: string;
    atMs: number;
    newDeadline?: string;
  }): void {
    const entry: ExtensionAuditEntry = {
      seq: this._audit.length + 1,
      type: input.type,
      taskId: input.request.taskId,
      requestId: input.request.id,
      actor: input.actor,
      at: new Date(input.atMs).toISOString(),
      originalDeadline: input.request.originalDeadline,
      requestedMs: input.request.requestedMs,
      reasonCode: input.request.reasonCode,
    };
    if (input.newDeadline !== undefined) entry.newDeadline = input.newDeadline;
    this._audit.push(entry);
  }
}
