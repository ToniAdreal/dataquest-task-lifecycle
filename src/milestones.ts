/**
 * Milestone-based delivery for marketplace tasks.
 *
 * The lifecycle on its own is all-or-nothing: one submission, one
 * approval, one payout for the whole task. A long task has no way to
 * split into funded stages that are submitted, accepted, and paid
 * one at a time, so the contributor carries all the delivery risk
 * until the very end and the requester carries all the payment risk
 * at the very end. This module is the staged surface in between, as
 * a single-process plan that sits next to a real `TaskLifecycle`
 * (typically created after `TaskBiddingManager.acceptBid` picks the
 * contributor and quote):
 *
 * - `new MilestonePlan(...)` — the task total (integer minor units)
 *   splits into named milestones whose amounts must sum to the total
 *   *exactly*; a mismatch fails closed at construction
 *   (`MILESTONE_SUM_MISMATCH`), so no plan can quietly under- or
 *   over-fund the task. Amounts are positive safe integers, ids are
 *   unique, and an empty plan is rejected.
 * - Mode — `sequential` (default) or `parallel`, pinned at
 *   construction. In sequential mode a milestone may be submitted
 *   only once every earlier milestone is terminal (`released` or
 *   `refunded`); submitting early fails with
 *   `MILESTONE_DEPENDENCY_UNMET` naming the blocking milestone. In
 *   parallel mode any pending milestone may be submitted at any
 *   time.
 * - Per-milestone lifecycle — `pending -> submitted -> accepted ->
 *   released`, with `requestChanges` sending a submission back to
 *   `pending` (counted as a resubmission), and `dispute` moving a
 *   `submitted` or `accepted` milestone to `disputed`. Only the
 *   named contributor may submit; only the named requester may
 *   accept, request changes, or release; either party may dispute.
 *   Illegal moves fail closed with `ILLEGAL_MILESTONE_TRANSITION`
 *   naming the current status, wrong actors with
 *   `MILESTONE_ACTOR_FORBIDDEN`.
 * - Dispute isolation — a dispute freezes only its own milestone:
 *   its funds stay locked and it cannot be accepted or released
 *   until resolved, but sibling milestones keep their full
 *   lifecycle. In parallel mode siblings can be submitted,
 *   accepted, and released while one milestone is disputed (pinned
 *   by test). In sequential mode later milestones still wait, but
 *   by the dependency rule, not by a plan-wide freeze. Resolution
 *   is by a third-party arbiter (neither requester nor contributor)
 *   with a named outcome: `release` (pay the contributor),
 *   `refund` (return the milestone amount to the requester), or
 *   `resubmit` (back to `pending` for another attempt).
 * - `settlementSummary()` — one row per milestone plus totals:
 *   `releasedMinor + refundedMinor + lockedMinor === totalMinor`
 *   always, with `reconciles` stating it, so a caller can audit
 *   where every minor unit sits at any moment.
 * - `reputationSignals()` — reputation is counted **per milestone**,
 *   not per task, pinned here so the composition with
 *   `scoreContributors` is unambiguous: each released milestone is
 *   one positive `MILESTONE_RELEASED` signal, each dispute refunded
 *   to the requester is one negative `MILESTONE_DISPUTE_REFUNDED`
 *   signal, and each changes-requested round is one
 *   `MILESTONE_CHANGES_REQUESTED` signal. A five-milestone task
 *   therefore contributes up to five signals; callers who want
 *   per-task weighting must aggregate themselves.
 * - Every creation, submission, acceptance, changes request,
 *   release, dispute, and resolution lands in an append-only audit
 *   trail, and all reads return defensive copies.
 *
 * Honesty boundaries: this is a single-process state machine.
 * "Release" and "refund" are bookkeeping events, not real payouts —
 * no money moves, no escrow account is debited, and settlement
 * still runs through the lifecycle payout path. It persists
 * nothing by itself (export `milestones()` / `auditTrail()` to
 * store them), sends no notifications, and actor strings are
 * caller-declared, not authentication — the same boundary the
 * bidding and reputation modules document.
 */

export type MilestoneStatus =
  | "pending"
  | "submitted"
  | "accepted"
  | "released"
  | "disputed"
  | "refunded";

export type MilestoneMode = "sequential" | "parallel";

export type MilestoneDisputeOutcome = "release" | "refund" | "resubmit";

export interface MilestoneSpec {
  id: string;
  title: string;
  /** Positive integer minor units (e.g. cents). */
  amountMinor: number;
}

export interface MilestonePlanInput {
  taskId: string;
  requesterId: string;
  contributorId: string;
  /** Task total in integer minor units; milestone amounts must sum to it. */
  totalMinor: number;
  /** Default "sequential". */
  mode?: MilestoneMode;
  milestones: MilestoneSpec[];
}

export interface Milestone {
  id: string;
  title: string;
  amountMinor: number;
  status: MilestoneStatus;
  submissionRef?: string;
  submittedAt?: string;
  acceptedAt?: string;
  releasedAt?: string;
  refundedAt?: string;
  disputeReason?: string;
  /** How many times a submission was sent back (changes or resubmit ruling). */
  resubmissions: number;
}

export interface MilestoneActionInput {
  actor: string;
  at?: Date | string;
  submissionRef?: string;
  reason?: string;
  outcome?: MilestoneDisputeOutcome;
}

export interface MilestoneSettlementRow {
  milestoneId: string;
  status: MilestoneStatus;
  amountMinor: number;
  releasedMinor: number;
  refundedMinor: number;
  lockedMinor: number;
}

export interface MilestoneSettlementSummary {
  taskId: string;
  totalMinor: number;
  releasedMinor: number;
  refundedMinor: number;
  lockedMinor: number;
  /** released + refunded + locked === total, always true by construction. */
  reconciles: boolean;
  complete: boolean;
  rows: MilestoneSettlementRow[];
}

export type MilestoneReputationSignalCode =
  | "MILESTONE_RELEASED"
  | "MILESTONE_DISPUTE_REFUNDED"
  | "MILESTONE_CHANGES_REQUESTED";

export interface MilestoneReputationSignal {
  contributorId: string;
  taskId: string;
  milestoneId: string;
  code: MilestoneReputationSignalCode;
  polarity: "positive" | "negative";
  at: string;
}

export type MilestoneAuditType =
  | "plan-created"
  | "submitted"
  | "accepted"
  | "changes-requested"
  | "released"
  | "disputed"
  | "dispute-resolved";

export interface MilestoneAuditEntry {
  seq: number;
  type: MilestoneAuditType;
  taskId: string;
  milestoneId?: string;
  actor: string;
  at: string;
  detail?: string;
}

const TERMINAL: ReadonlySet<MilestoneStatus> = new Set(["released", "refunded"]);

function fail(code: string, message: string): never {
  throw new Error(`${code}: ${message}`);
}

function requireId(label: string, value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail("INVALID_MILESTONE_PLAN", `${label} must be a non-empty string`);
  }
  return value as string;
}

function requireMinor(label: string, value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value <= 0
  ) {
    fail(
      "INVALID_MILESTONE_PLAN",
      `${label} must be a positive safe integer of minor units`,
    );
  }
  return value as number;
}

function toIso(label: string, at: Date | string | undefined): string {
  if (at === undefined) return new Date().toISOString();
  const d = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(d.getTime())) {
    fail("INVALID_MILESTONE_ACTION", `${label} must be a valid Date or ISO string`);
  }
  return d.toISOString();
}

export class MilestonePlan {
  readonly taskId: string;
  readonly requesterId: string;
  readonly contributorId: string;
  readonly totalMinor: number;
  readonly mode: MilestoneMode;
  #milestones: Milestone[];
  #audit: MilestoneAuditEntry[] = [];
  #signals: MilestoneReputationSignal[] = [];

  constructor(input: MilestonePlanInput) {
    if (input === null || typeof input !== "object") {
      fail("INVALID_MILESTONE_PLAN", "input must be an object");
    }
    this.taskId = requireId("taskId", input.taskId);
    this.requesterId = requireId("requesterId", input.requesterId);
    this.contributorId = requireId("contributorId", input.contributorId);
    if (this.requesterId === this.contributorId) {
      fail(
        "INVALID_MILESTONE_PLAN",
        "requesterId and contributorId must differ",
      );
    }
    this.totalMinor = requireMinor("totalMinor", input.totalMinor);
    const mode = input.mode ?? "sequential";
    if (mode !== "sequential" && mode !== "parallel") {
      fail("INVALID_MILESTONE_PLAN", `unknown mode "${String(mode)}"`);
    }
    this.mode = mode;
    if (!Array.isArray(input.milestones) || input.milestones.length === 0) {
      fail("INVALID_MILESTONE_PLAN", "milestones must be a non-empty array");
    }
    const seen = new Set<string>();
    let sum = 0;
    this.#milestones = input.milestones.map((spec, i) => {
      if (spec === null || typeof spec !== "object") {
        fail("INVALID_MILESTONE_PLAN", `milestones[${i}] must be an object`);
      }
      const id = requireId(`milestones[${i}].id`, spec.id);
      if (seen.has(id)) {
        fail("INVALID_MILESTONE_PLAN", `duplicate milestone id "${id}"`);
      }
      seen.add(id);
      const title = requireId(`milestones[${i}].title`, spec.title);
      const amountMinor = requireMinor(
        `milestones[${i}].amountMinor`,
        spec.amountMinor,
      );
      sum += amountMinor;
      if (!Number.isSafeInteger(sum)) {
        fail("INVALID_MILESTONE_PLAN", "milestone amounts overflow safe integers");
      }
      return { id, title, amountMinor, status: "pending" as const, resubmissions: 0 };
    });
    if (sum !== this.totalMinor) {
      fail(
        "MILESTONE_SUM_MISMATCH",
        `milestone amounts sum to ${sum} minor units, task total is ${this.totalMinor}`,
      );
    }
    this.#record("plan-created", this.requesterId, toIso("at", undefined),
      `${this.#milestones.length} milestones, mode=${this.mode}`);
  }

  #record(
    type: MilestoneAuditType,
    actor: string,
    at: string,
    detail?: string,
    milestoneId?: string,
  ): void {
    const entry: MilestoneAuditEntry = {
      seq: this.#audit.length + 1,
      type,
      taskId: this.taskId,
      actor,
      at,
    };
    if (milestoneId !== undefined) entry.milestoneId = milestoneId;
    if (detail !== undefined) entry.detail = detail;
    this.#audit.push(entry);
  }

  #find(id: string): Milestone {
    const m = this.#milestones.find((x) => x.id === id);
    if (!m) fail("UNKNOWN_MILESTONE", `no milestone "${id}" in plan for task ${this.taskId}`);
    return m as Milestone;
  }

  #requireActor(action: string, actor: string, allowed: string[]): void {
    requireId("actor", actor);
    if (!allowed.includes(actor)) {
      fail(
        "MILESTONE_ACTOR_FORBIDDEN",
        `${action} requires actor ${allowed.join(" or ")}, got "${actor}"`,
      );
    }
  }

  #requireStatus(action: string, m: Milestone, allowed: MilestoneStatus[]): void {
    if (!allowed.includes(m.status)) {
      fail(
        "ILLEGAL_MILESTONE_TRANSITION",
        `cannot ${action} milestone "${m.id}" from status "${m.status}" (allowed from: ${allowed.join(", ")})`,
      );
    }
  }

  submit(id: string, input: MilestoneActionInput): Milestone {
    const m = this.#find(id);
    this.#requireActor("submit", input.actor, [this.contributorId]);
    this.#requireStatus("submit", m, ["pending"]);
    if (this.mode === "sequential") {
      for (const earlier of this.#milestones) {
        if (earlier.id === id) break;
        if (!TERMINAL.has(earlier.status)) {
          fail(
            "MILESTONE_DEPENDENCY_UNMET",
            `milestone "${id}" cannot be submitted before earlier milestone "${earlier.id}" is released or refunded (currently "${earlier.status}")`,
          );
        }
      }
    }
    const at = toIso("at", input.at);
    m.status = "submitted";
    m.submittedAt = at;
    if (input.submissionRef !== undefined) {
      m.submissionRef = requireId("submissionRef", input.submissionRef);
    } else {
      delete m.submissionRef;
    }
    delete m.disputeReason;
    this.#record("submitted", input.actor, at, m.submissionRef, id);
    return { ...m };
  }

  accept(id: string, input: MilestoneActionInput): Milestone {
    const m = this.#find(id);
    this.#requireActor("accept", input.actor, [this.requesterId]);
    this.#requireStatus("accept", m, ["submitted"]);
    const at = toIso("at", input.at);
    m.status = "accepted";
    m.acceptedAt = at;
    this.#record("accepted", input.actor, at, undefined, id);
    return { ...m };
  }

  requestChanges(id: string, input: MilestoneActionInput): Milestone {
    const m = this.#find(id);
    this.#requireActor("requestChanges", input.actor, [this.requesterId]);
    this.#requireStatus("requestChanges", m, ["submitted"]);
    const at = toIso("at", input.at);
    m.status = "pending";
    m.resubmissions += 1;
    delete m.submittedAt;
    delete m.submissionRef;
    this.#signals.push({
      contributorId: this.contributorId,
      taskId: this.taskId,
      milestoneId: id,
      code: "MILESTONE_CHANGES_REQUESTED",
      polarity: "negative",
      at,
    });
    this.#record("changes-requested", input.actor, at, input.reason, id);
    return { ...m };
  }

  release(id: string, input: MilestoneActionInput): Milestone {
    const m = this.#find(id);
    this.#requireActor("release", input.actor, [this.requesterId]);
    this.#requireStatus("release", m, ["accepted"]);
    const at = toIso("at", input.at);
    this.#applyRelease(m, input.actor, at);
    return { ...m };
  }

  #applyRelease(m: Milestone, actor: string, at: string): void {
    m.status = "released";
    m.releasedAt = at;
    delete m.disputeReason;
    this.#signals.push({
      contributorId: this.contributorId,
      taskId: this.taskId,
      milestoneId: m.id,
      code: "MILESTONE_RELEASED",
      polarity: "positive",
      at,
    });
    this.#record("released", actor, at, `${m.amountMinor} minor units`, m.id);
  }

  dispute(id: string, input: MilestoneActionInput): Milestone {
    const m = this.#find(id);
    this.#requireActor("dispute", input.actor, [
      this.requesterId,
      this.contributorId,
    ]);
    this.#requireStatus("dispute", m, ["submitted", "accepted"]);
    const at = toIso("at", input.at);
    m.status = "disputed";
    if (input.reason !== undefined) {
      m.disputeReason = requireId("reason", input.reason);
    }
    this.#record("disputed", input.actor, at, m.disputeReason, id);
    return { ...m };
  }

  resolveDispute(id: string, input: MilestoneActionInput): Milestone {
    const m = this.#find(id);
    requireId("actor", input.actor);
    if (input.actor === this.requesterId || input.actor === this.contributorId) {
      fail(
        "MILESTONE_ACTOR_FORBIDDEN",
        "resolveDispute requires a third-party arbiter, not a plan party",
      );
    }
    this.#requireStatus("resolveDispute", m, ["disputed"]);
    const outcome = input.outcome;
    if (outcome !== "release" && outcome !== "refund" && outcome !== "resubmit") {
      fail(
        "INVALID_MILESTONE_ACTION",
        `resolveDispute outcome must be "release", "refund", or "resubmit"`,
      );
    }
    const at = toIso("at", input.at);
    this.#record("dispute-resolved", input.actor, at, outcome, id);
    if (outcome === "release") {
      this.#applyRelease(m, input.actor, at);
    } else if (outcome === "refund") {
      m.status = "refunded";
      m.refundedAt = at;
      delete m.disputeReason;
      this.#signals.push({
        contributorId: this.contributorId,
        taskId: this.taskId,
        milestoneId: id,
        code: "MILESTONE_DISPUTE_REFUNDED",
        polarity: "negative",
        at,
      });
    } else {
      m.status = "pending";
      m.resubmissions += 1;
      delete m.submittedAt;
      delete m.acceptedAt;
      delete m.submissionRef;
      delete m.disputeReason;
    }
    return { ...m };
  }

  milestone(id: string): Milestone {
    return { ...this.#find(id) };
  }

  milestones(): Milestone[] {
    return this.#milestones.map((m) => ({ ...m }));
  }

  isComplete(): boolean {
    return this.#milestones.every((m) => TERMINAL.has(m.status));
  }

  settlementSummary(): MilestoneSettlementSummary {
    let releasedMinor = 0;
    let refundedMinor = 0;
    let lockedMinor = 0;
    const rows = this.#milestones.map((m) => {
      const row: MilestoneSettlementRow = {
        milestoneId: m.id,
        status: m.status,
        amountMinor: m.amountMinor,
        releasedMinor: m.status === "released" ? m.amountMinor : 0,
        refundedMinor: m.status === "refunded" ? m.amountMinor : 0,
        lockedMinor: TERMINAL.has(m.status) ? 0 : m.amountMinor,
      };
      releasedMinor += row.releasedMinor;
      refundedMinor += row.refundedMinor;
      lockedMinor += row.lockedMinor;
      return row;
    });
    return {
      taskId: this.taskId,
      totalMinor: this.totalMinor,
      releasedMinor,
      refundedMinor,
      lockedMinor,
      reconciles: releasedMinor + refundedMinor + lockedMinor === this.totalMinor,
      complete: this.isComplete(),
      rows,
    };
  }

  reputationSignals(): MilestoneReputationSignal[] {
    return this.#signals.map((s) => ({ ...s }));
  }

  auditTrail(): MilestoneAuditEntry[] {
    return this.#audit.map((e) => ({ ...e }));
  }
}
