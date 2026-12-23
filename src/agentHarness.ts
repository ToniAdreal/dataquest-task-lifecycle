/**
 * Agent task harness: a durable execution layer for agent subtasks.
 *
 * Division of labor with {@link TaskLifecycle}: the lifecycle decides
 * whether a business result is acceptable (review, payout, dispute);
 * this harness decides who runs what, when, and how often — a task
 * queue with worker leases, heartbeats, idempotent execution,
 * exponential-backoff retries, and a dead-letter set for tasks that
 * need a human.
 *
 * Durability model: every state change is an entry in an append-only
 * JSONL log (see {@link AgentTaskQueue.exportLog}). The queue is
 * storage-agnostic: callers persist the log lines (a file, a table, an
 * object store) and rebuild the queue after a restart by replaying
 * them ({@link AgentTaskQueue.fromLog}), optionally starting from a
 * snapshot and replaying only the tail
 * ({@link AgentTaskQueue.recoverFromSnapshotAndLog}). A crash can
 * leave the final log line half-written; replay tolerates exactly
 * that case (an unparseable final line is dropped and counted) and
 * rejects corruption anywhere else.
 *
 * Honest boundaries: single-process, in-memory indexes rebuilt from
 * the log; no cross-process locking, so two live queue instances must
 * not share one log. Payloads and results must be JSON values.
 * Lease expiry is judged by the injected clock at call time — there
 * is no background reaper; an expired lease is reclaimed lazily by
 * the next {@link AgentTaskQueue.lease} call.
 *
 * Human approval gate: a task enqueued with `requiresApproval`
 * (explicitly, or by declaring `valueTier: "high"`) starts in
 * `awaiting_approval` and is never leased until a human decision is
 * recorded with {@link AgentTaskQueue.approve}. Rejection — including
 * the automatic rejection when the approval deadline passes — is
 * terminal. Every decision is appended to a hash-chained audit log
 * ({@link AgentTaskQueue.approvalAudit}) in the same form as the
 * lifecycle audit chain: SHA-256 links by default, HMAC-SHA256 when
 * the queue is given an `auditSecret`. Approver identities are
 * caller-declared strings, not authentication; the chain makes
 * recorded decisions tamper-evident, it does not prove who made them.
 *
 * Priority aging: each task carries a base `priority` (higher leases
 * first, ties break by enqueue order). A waiting task's effective
 * priority rises by one point per `priorityAgingIntervalMs` waited
 * since it became leasable, capped at `maxPriorityAgingBonus`, so a
 * low-priority task cannot be starved forever by a stream of newer
 * high-priority work whose priority gap fits inside the cap. Time in
 * the approval gate and in retry backoff does not age a task: aging
 * starts when the task becomes leasable. This is in-process,
 * logical-clock scheduling, not a distributed fair queue.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Lifecycle of one agent task inside the harness. */
export type AgentTaskStatus = "awaiting_approval" | "pending" | "leased" | "completed" | "dead" | "rejected";

/** A JSON value: the only shape payloads and results may take. */
export type AgentJsonValue =
  | null
  | boolean
  | number
  | string
  | AgentJsonValue[]
  | { [key: string]: AgentJsonValue };

/** Machine-readable failure categories for harness operations. */
export type AgentTaskErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "LEASE_LOST"
  | "IDEMPOTENCY_CONFLICT"
  | "LOG_CORRUPT"
  | "SNAPSHOT_INVALID"
  | "APPROVAL_STATE"
  | "APPROVAL_EXPIRED";

/** Named error thrown by harness operations; `code` is stable. */
export class AgentTaskError extends Error {
  readonly code: AgentTaskErrorCode;

  constructor(code: AgentTaskErrorCode, message: string) {
    super(message);
    this.name = "AgentTaskError";
    this.code = code;
  }
}

/**
 * Declared value tier of a task. `"high"` tasks require human
 * approval by default; `"standard"` tasks run automatically unless
 * `requiresApproval` is set explicitly.
 */
export type AgentTaskValueTier = "standard" | "high";

/** State of a task's human-approval gate. */
export type AgentTaskApprovalState = "awaiting" | "approved" | "rejected" | "timeout_rejected";

/** The approval gate attached to a task that requires approval. */
export interface AgentTaskApproval {
  state: AgentTaskApprovalState;
  /** When the task entered the gate (queue clock, ms). */
  requestedAtMs: number;
  /** The gate auto-rejects at this instant (queue clock, ms). */
  deadlineMs: number;
  /** When the decision was recorded, once decided. */
  decidedAtMs?: number;
  /** Caller-declared approver identity, once decided. Not authentication. */
  approver?: string;
  /** Decision rationale, once decided. */
  reason?: string;
}

/** A recorded approval decision. `timeout_reject` is the automatic deadline decision. */
export type ApprovalDecision = "approve" | "reject" | "timeout_reject";

/** Input to {@link AgentTaskQueue.approve} and {@link AgentTaskQueue.reject}. */
export interface ApprovalDecisionInput {
  /** Caller-declared approver identity. Recorded verbatim; not authenticated. */
  approver: string;
  /** Decision rationale. Required (non-empty) for rejection; optional for approval. */
  reason?: string;
}

/**
 * One entry of the approval audit chain. `hash` links to `prevHash`
 * (the genesis entry links to `"GENESIS"`), so rewriting, reordering,
 * or dropping a recorded decision breaks verification — the same
 * tamper-evidence form as the lifecycle audit-history chain.
 */
export interface ApprovalAuditEntry {
  /** Position in the audit chain, starting at 1. */
  seq: number;
  atMs: number;
  taskId: string;
  decision: ApprovalDecision;
  approver: string;
  reason: string;
  prevHash: string;
  hash: string;
}

/** Outcome of {@link verifyApprovalAuditChain}. */
export interface ApprovalAuditVerification {
  valid: boolean;
  /** Number of entries checked. */
  entries: number;
  /** Audit seq of the first broken entry, when invalid. */
  brokenAtSeq?: number;
  /** Why verification failed, when invalid. */
  reason?: string;
}

/** Result of an approval decision. */
export interface ApprovalDecisionResult {
  record: AgentTaskRecord;
  /** The audit-chain entry recording this decision. */
  audit: ApprovalAuditEntry;
}

/** Options accepted by {@link AgentTaskQueue}. */
export interface AgentTaskQueueOptions {
  /** Millisecond clock. Default `Date.now`. Must read finite numbers. */
  now?: () => number;
  /** Default execution attempts before dead-lettering. Default 3. */
  maxAttempts?: number;
  /** Base retry delay; attempt n waits `backoffMs * 2^(n-1)`. Default 1000. */
  backoffMs?: number;
  /** Cap on the retry delay. Default 60000. */
  maxBackoffMs?: number;
  /** Default lease length in milliseconds. Default 30000. */
  leaseMs?: number;
  /**
   * How long a task may sit in the approval gate before it is
   * auto-rejected. Default 86400000 (24 hours). Per-task override at
   * enqueue.
   */
  approvalTimeoutMs?: number;
  /**
   * Secret keying the approval audit chain (HMAC-SHA256 links
   * instead of plain SHA-256). Anyone without the secret can then no
   * longer recompute a valid chain after rewriting it. Key
   * generation, storage, and distribution stay the caller's problem;
   * replaying a keyed log requires the same secret.
   */
  auditSecret?: string;
  /**
   * Milliseconds of waiting per +1 effective-priority aging point.
   * Default 60000. `0` disables aging (static priority, FIFO ties).
   */
  priorityAgingIntervalMs?: number;
  /**
   * Cap on the aging bonus added to a task's base priority.
   * Default 10. A priority gap larger than the cap can still starve
   * the lower task; size the cap above the gaps you must bridge.
   */
  maxPriorityAgingBonus?: number;
}

/** Input to {@link AgentTaskQueue.enqueue}. */
export interface EnqueueAgentTaskInput {
  /** Caller-chosen task id. Default: `agent-task-<n>` in enqueue order. */
  id?: string;
  /**
   * Idempotency key: the identity of the execution. Re-enqueueing the
   * same key with the same payload returns the existing task instead
   * of executing twice; the same key with a different payload is a
   * conflict.
   */
  idempotencyKey: string;
  /** JSON payload handed to the worker. */
  payload: AgentJsonValue;
  /** Per-task attempt cap. Default: the queue's `maxAttempts`. */
  maxAttempts?: number;
  /**
   * Declared value tier. Default `"standard"`. `"high"` requires
   * human approval unless `requiresApproval` is explicitly `false`.
   */
  valueTier?: AgentTaskValueTier;
  /**
   * Hold the task in `awaiting_approval` until a human approves it.
   * Default: `true` for `valueTier: "high"`, otherwise `false`.
   */
  requiresApproval?: boolean;
  /** Approval-gate deadline override. Default: the queue's `approvalTimeoutMs`. */
  approvalTimeoutMs?: number;
  /**
   * Base scheduling priority: higher leases first, ties break by
   * enqueue order. Integer, default 0; waiting adds an aging bonus
   * on top (see the queue's aging options).
   */
  priority?: number;
}

/** A live lease on one task. */
export interface AgentTaskLease {
  workerId: string;
  leaseId: string;
  /** When the lease was granted (queue clock, ms). */
  leasedAtMs: number;
  /** Last heartbeat time (queue clock, ms). */
  heartbeatAtMs: number;
  /** The lease is lost at this instant (queue clock, ms). */
  expiresAtMs: number;
}

/** A detached snapshot of one task's record. */
export interface AgentTaskRecord {
  id: string;
  idempotencyKey: string;
  payload: AgentJsonValue;
  status: AgentTaskStatus;
  /** Execution attempts started (incremented by each lease grant). */
  attempts: number;
  maxAttempts: number;
  /** Earliest time the task may be leased (queue clock, ms). */
  availableAtMs: number;
  /** Base scheduling priority declared at enqueue (higher first). */
  priority: number;
  /** Whether the task was enqueued behind the human approval gate. */
  requiresApproval: boolean;
  /** Declared value tier of the task. */
  valueTier: AgentTaskValueTier;
  /** Present when `requiresApproval` is true. */
  approval?: AgentTaskApproval;
  /** Present while `status` is `"leased"`. */
  lease?: AgentTaskLease;
  /** Present once `status` is `"completed"`. */
  result?: AgentJsonValue;
  /** Message of the most recent failure, when one was recorded. */
  lastError?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

/** Result of {@link AgentTaskQueue.enqueue}. */
export interface EnqueueAgentTaskResult {
  record: AgentTaskRecord;
  /** True when an existing task was returned for the idempotency key. */
  deduplicated: boolean;
}

/** Result of {@link AgentTaskQueue.lease}: the task plus its lease. */
export interface LeasedAgentTask {
  record: AgentTaskRecord;
  lease: AgentTaskLease;
}

/** Result of {@link AgentTaskQueue.complete}. */
export interface CompleteAgentTaskResult {
  record: AgentTaskRecord;
  /** True when the task was already completed and the stored result replayed. */
  deduplicated: boolean;
}

/** Result of {@link AgentTaskQueue.fail}. */
export interface FailAgentTaskResult {
  record: AgentTaskRecord;
  /** Delay before the next attempt; `undefined` once dead-lettered. */
  nextDelayMs?: number;
}

/** Counters describing the queue at a glance. */
export interface AgentTaskQueueStats {
  total: number;
  /** Tasks paused in the human approval gate. */
  awaitingApproval: number;
  pending: number;
  leased: number;
  completed: number;
  dead: number;
  /** Tasks terminally rejected at the approval gate. */
  rejected: number;
  totalAttempts: number;
}

/** Scheduling observability: how long leasable work has waited and how far aging has lifted it. */
export interface AgentTaskSchedulingStats {
  /** Tasks leasable right now (pending and available, plus expired leases). */
  leasable: number;
  /** Longest current wait among leasable tasks, in ms (0 when none). */
  longestWaitMs: number;
  /** Leasable tasks whose aging bonus is currently above zero. */
  agedTasks: number;
  /** Sum of current aging bonuses across leasable tasks. */
  totalAgingBonus: number;
  /** Largest current aging bonus among leasable tasks (never above the cap). */
  maxAgingBonus: number;
}

/** One append-only log entry. `seq` starts at 1 and never gaps. */
export type AgentTaskLogEntry =
  | {
      seq: number;
      atMs: number;
      kind: "enqueue";
      taskId: string;
      idempotencyKey: string;
      payload: AgentJsonValue;
      maxAttempts: number;
      /** Absent in logs written before the approval gate existed. */
      requiresApproval?: boolean;
      valueTier?: AgentTaskValueTier;
      approvalTimeoutMs?: number;
      /** Absent in logs written before priority aging existed (= 0). */
      priority?: number;
    }
  | {
      seq: number;
      atMs: number;
      kind: "approval";
      taskId: string;
      decision: ApprovalDecision;
      approver: string;
      reason: string;
      /** Audit-chain link: the previous decision's hash, or "GENESIS". */
      prevHash: string;
      /** Audit-chain hash of this decision. */
      hash: string;
    }
  | {
      seq: number;
      atMs: number;
      kind: "lease";
      taskId: string;
      workerId: string;
      leaseId: string;
      attempt: number;
      expiresAtMs: number;
    }
  | { seq: number; atMs: number; kind: "heartbeat"; taskId: string; leaseId: string; expiresAtMs: number }
  | { seq: number; atMs: number; kind: "complete"; taskId: string; leaseId: string; result: AgentJsonValue }
  | {
      seq: number;
      atMs: number;
      kind: "fail";
      taskId: string;
      leaseId: string;
      error: string;
      /** Next leasable instant; absent when the task dead-lettered. */
      nextAvailableAtMs?: number;
    };

/** Outcome of parsing JSONL log text. */
export interface ParsedAgentTaskLog {
  entries: AgentTaskLogEntry[];
  /** Half-written final lines dropped during parsing (0 or 1). */
  droppedTailLines: number;
}

/** Persisted queue snapshot; pair with a log tail to recover. */
export interface AgentTaskQueueSnapshot {
  v: 1;
  /** Sequence number of the last log entry folded into this snapshot. */
  lastSeq: number;
  leaseCounter: number;
  taskCounter: number;
  records: AgentTaskRecord[];
  /** Approval audit chain folded into this snapshot. Absent in older snapshots. */
  approvalAudit?: ApprovalAuditEntry[];
}

interface InternalRecord {
  id: string;
  idempotencyKey: string;
  payload: AgentJsonValue;
  payloadCanonical: string;
  status: AgentTaskStatus;
  attempts: number;
  maxAttempts: number;
  availableAtMs: number;
  priority: number;
  /** Monotonic enqueue order; the FIFO tie-break at equal effective priority. */
  enqueueSeq: number;
  requiresApproval: boolean;
  valueTier: AgentTaskValueTier;
  approvalTimeoutMs: number;
  approval: AgentTaskApproval | undefined;
  lease: AgentTaskLease | undefined;
  result: AgentJsonValue | undefined;
  lastError: string | undefined;
  createdAtMs: number;
  updatedAtMs: number;
}

function fail(code: AgentTaskErrorCode, message: string): never {
  throw new AgentTaskError(code, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Canonical JSON for payload identity and defensive copies: object
 * keys sorted recursively, array order preserved. Rejects anything
 * JSON cannot represent (undefined, functions, symbols, BigInt,
 * non-finite numbers, circular structures) instead of silently
 * dropping it the way `JSON.stringify` would.
 */
function canonicalJson(value: unknown, path: string, seen: Set<object>): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      fail("VALIDATION", `invalid agent task value: ${path} must be a finite number`);
    }
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (seen.has(value)) fail("VALIDATION", `invalid agent task value: ${path} is circular`);
    seen.add(value);
    const parts = value.map((item, i) => canonicalJson(item, `${path}[${i}]`, seen));
    seen.delete(value);
    return `[${parts.join(",")}]`;
  }
  if (isRecord(value)) {
    if (seen.has(value)) fail("VALIDATION", `invalid agent task value: ${path} is circular`);
    seen.add(value);
    const parts = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key], `${path}.${key}`, seen)}`);
    seen.delete(value);
    return `{${parts.join(",")}}`;
  }
  return fail("VALIDATION", `invalid agent task value: ${path} must be a JSON value, got ${typeof value}`);
}

function copyJson<T extends AgentJsonValue>(value: T): T {
  return JSON.parse(canonicalJson(value, "value", new Set())) as T;
}

function assertPositiveInteger(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    fail("VALIDATION", `invalid agent task option: ${name} must be a positive integer`);
  }
  return value;
}

function assertNonNegativeFinite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    fail("VALIDATION", `invalid agent task option: ${name} must be a finite number >= 0`);
  }
  return value;
}

function assertPositiveFinite(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    fail("VALIDATION", `invalid agent task option: ${name} must be a finite number > 0`);
  }
  return value;
}

function assertInteger(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    fail("VALIDATION", `invalid agent task input: ${name} must be an integer`);
  }
  return value;
}

function assertNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) {
    fail("VALIDATION", `invalid agent task input: ${name} must be a non-empty string`);
  }
  return value;
}

const APPROVAL_GENESIS = "GENESIS";

function approvalHashContent(entry: Omit<ApprovalAuditEntry, "hash">): string {
  return [
    "agent-approval/v1",
    String(entry.seq),
    String(entry.atMs),
    entry.taskId,
    entry.decision,
    entry.approver,
    entry.reason,
    entry.prevHash,
  ].join("\n");
}

function hashApprovalEntry(entry: Omit<ApprovalAuditEntry, "hash">, secret: string | undefined): string {
  const content = approvalHashContent(entry);
  return secret === undefined
    ? createHash("sha256").update(content, "utf8").digest("hex")
    : createHmac("sha256", secret).update(content, "utf8").digest("hex");
}

function hashesEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Verify an approval audit chain: sequence numbers gapless from 1,
 * every `prevHash` naming the previous entry's `hash`, and every
 * `hash` recomputing from the entry's content. Unkeyed verification
 * catches edits made without recomputing hashes; pass the queue's
 * `auditSecret` to verify a keyed chain. This proves the recorded
 * decisions were not rewritten after the fact — it does not prove
 * the named approvers are who they claim to be.
 */
export function verifyApprovalAuditChain(
  entries: readonly ApprovalAuditEntry[],
  opts: { auditSecret?: string | undefined } = {},
): ApprovalAuditVerification {
  let prevHash = APPROVAL_GENESIS;
  for (const [index, entry] of entries.entries()) {
    const expectedSeq = index + 1;
    if (entry.seq !== expectedSeq) {
      return { valid: false, entries: entries.length, brokenAtSeq: entry.seq, reason: `expected seq ${expectedSeq}, got ${entry.seq}` };
    }
    if (entry.prevHash !== prevHash) {
      return { valid: false, entries: entries.length, brokenAtSeq: entry.seq, reason: "prevHash does not name the previous entry" };
    }
    if (!hashesEqual(hashApprovalEntry(entry, opts.auditSecret), entry.hash)) {
      return { valid: false, entries: entries.length, brokenAtSeq: entry.seq, reason: "hash does not recompute from entry content" };
    }
    prevHash = entry.hash;
  }
  return { valid: true, entries: entries.length };
}

/**
 * A durable queue of agent tasks: enqueue with idempotency keys,
 * lease work to workers under expiring leases, complete or fail with
 * backoff retries, and recover the whole queue from its JSONL log
 * after a crash.
 */
export class AgentTaskQueue {
  private readonly _now: () => number;
  private readonly _maxAttempts: number;
  private readonly _backoffMs: number;
  private readonly _maxBackoffMs: number;
  private readonly _leaseMs: number;
  private readonly _approvalTimeoutMs: number;
  private readonly _auditSecret: string | undefined;
  private readonly _priorityAgingIntervalMs: number;
  private readonly _maxPriorityAgingBonus: number;
  private readonly _byId = new Map<string, InternalRecord>();
  private readonly _byKey = new Map<string, InternalRecord>();
  private readonly _entries: AgentTaskLogEntry[] = [];
  private readonly _approvalAudit: ApprovalAuditEntry[] = [];
  private _lastSeq = 0;
  private _leaseCounter = 0;
  private _taskCounter = 0;
  private _enqueueCounter = 0;

  constructor(opts: AgentTaskQueueOptions = {}) {
    if (!isRecord(opts)) fail("VALIDATION", "invalid agent task option: options must be an object");
    const now = opts.now ?? Date.now;
    if (typeof now !== "function") fail("VALIDATION", "invalid agent task option: now must be a function");
    this._now = now as () => number;
    this._maxAttempts = assertPositiveInteger(opts.maxAttempts ?? 3, "maxAttempts");
    this._backoffMs = assertNonNegativeFinite(opts.backoffMs ?? 1000, "backoffMs");
    this._maxBackoffMs = assertNonNegativeFinite(opts.maxBackoffMs ?? 60000, "maxBackoffMs");
    this._leaseMs = assertPositiveFinite(opts.leaseMs ?? 30000, "leaseMs");
    this._approvalTimeoutMs = assertPositiveFinite(opts.approvalTimeoutMs ?? 86_400_000, "approvalTimeoutMs");
    if (opts.auditSecret !== undefined && (typeof opts.auditSecret !== "string" || opts.auditSecret.length === 0)) {
      fail("VALIDATION", "invalid agent task option: auditSecret must be a non-empty string");
    }
    this._auditSecret = opts.auditSecret;
    this._priorityAgingIntervalMs = assertNonNegativeFinite(
      opts.priorityAgingIntervalMs ?? 60_000,
      "priorityAgingIntervalMs",
    );
    const maxBonus = opts.maxPriorityAgingBonus ?? 10;
    if (typeof maxBonus !== "number" || !Number.isInteger(maxBonus) || maxBonus < 0) {
      fail("VALIDATION", "invalid agent task option: maxPriorityAgingBonus must be a non-negative integer");
    }
    this._maxPriorityAgingBonus = maxBonus;
  }

  private readNow(): number {
    const at = this._now();
    if (typeof at !== "number" || !Number.isFinite(at)) {
      fail("VALIDATION", "invalid agent task clock: now() must return a finite number");
    }
    return at;
  }

  private append(entry: AgentTaskLogEntry): void {
    this._entries.push(entry);
    this._lastSeq = entry.seq;
  }

  private nextSeq(): number {
    return this._lastSeq + 1;
  }

  private toRecord(record: InternalRecord): AgentTaskRecord {
    const out: AgentTaskRecord = {
      id: record.id,
      idempotencyKey: record.idempotencyKey,
      payload: copyJson(record.payload),
      status: record.status,
      attempts: record.attempts,
      maxAttempts: record.maxAttempts,
      availableAtMs: record.availableAtMs,
      priority: record.priority,
      requiresApproval: record.requiresApproval,
      valueTier: record.valueTier,
      createdAtMs: record.createdAtMs,
      updatedAtMs: record.updatedAtMs,
    };
    if (record.approval !== undefined) out.approval = { ...record.approval };
    if (record.lease !== undefined) out.lease = { ...record.lease };
    if (record.result !== undefined) out.result = copyJson(record.result);
    if (record.lastError !== undefined) out.lastError = record.lastError;
    return out;
  }

  private requireTask(taskId: string): InternalRecord {
    const record = this._byId.get(taskId);
    if (record === undefined) fail("NOT_FOUND", `agent task not found: ${taskId}`);
    return record;
  }

  private requireLiveLease(record: InternalRecord, leaseId: string, atMs: number): AgentTaskLease {
    const lease = record.lease;
    if (record.status !== "leased" || lease === undefined || lease.leaseId !== leaseId) {
      fail("LEASE_LOST", `agent task lease lost: ${record.id} is not leased under ${leaseId}`);
    }
    if (atMs >= lease.expiresAtMs) {
      fail("LEASE_LOST", `agent task lease lost: lease ${leaseId} for ${record.id} expired at ${lease.expiresAtMs}`);
    }
    return lease;
  }

  /**
   * Enqueue a task, or return the existing one for a repeated
   * idempotency key. The same key with a different payload throws
   * `IDEMPOTENCY_CONFLICT` — a key names one execution, not a slot
   * callers may silently redefine.
   */
  enqueue(input: EnqueueAgentTaskInput): EnqueueAgentTaskResult {
    if (!isRecord(input)) fail("VALIDATION", "invalid agent task input: enqueue input must be an object");
    const idempotencyKey = assertNonEmptyString(input.idempotencyKey, "idempotencyKey");
    const payloadCanonical = canonicalJson(input.payload, "payload", new Set());
    const payload = JSON.parse(payloadCanonical) as AgentJsonValue;
    const maxAttempts =
      input.maxAttempts === undefined ? this._maxAttempts : assertPositiveInteger(input.maxAttempts, "maxAttempts");
    const valueTier = input.valueTier ?? "standard";
    if (valueTier !== "standard" && valueTier !== "high") {
      fail("VALIDATION", 'invalid agent task input: valueTier must be "standard" or "high"');
    }
    if (input.requiresApproval !== undefined && typeof input.requiresApproval !== "boolean") {
      fail("VALIDATION", "invalid agent task input: requiresApproval must be a boolean");
    }
    const requiresApproval = input.requiresApproval ?? valueTier === "high";
    const approvalTimeoutMs =
      input.approvalTimeoutMs === undefined
        ? this._approvalTimeoutMs
        : assertPositiveFinite(input.approvalTimeoutMs, "approvalTimeoutMs");
    const priority = input.priority === undefined ? 0 : assertInteger(input.priority, "priority");

    const existing = this._byKey.get(idempotencyKey);
    if (existing !== undefined) {
      if (existing.payloadCanonical !== payloadCanonical) {
        fail(
          "IDEMPOTENCY_CONFLICT",
          `agent task idempotency conflict: key ${idempotencyKey} already names task ${existing.id} with a different payload`,
        );
      }
      if (existing.priority !== priority) {
        fail(
          "IDEMPOTENCY_CONFLICT",
          `agent task idempotency conflict: key ${idempotencyKey} already names task ${existing.id} with a different priority`,
        );
      }
      if (
        existing.requiresApproval !== requiresApproval ||
        existing.valueTier !== valueTier ||
        existing.approvalTimeoutMs !== approvalTimeoutMs
      ) {
        fail(
          "IDEMPOTENCY_CONFLICT",
          `agent task idempotency conflict: key ${idempotencyKey} already names task ${existing.id} with different approval terms`,
        );
      }
      return { record: this.toRecord(existing), deduplicated: true };
    }

    const atMs = this.readNow();
    let id: string;
    if (input.id === undefined) {
      this._taskCounter += 1;
      id = `agent-task-${this._taskCounter}`;
      while (this._byId.has(id)) {
        this._taskCounter += 1;
        id = `agent-task-${this._taskCounter}`;
      }
    } else {
      id = assertNonEmptyString(input.id, "id");
      if (this._byId.has(id)) fail("VALIDATION", `invalid agent task input: task id ${id} already exists`);
    }

    const record: InternalRecord = {
      id,
      idempotencyKey,
      payload,
      payloadCanonical,
      status: requiresApproval ? "awaiting_approval" : "pending",
      attempts: 0,
      maxAttempts,
      availableAtMs: atMs,
      priority,
      enqueueSeq: (this._enqueueCounter += 1),
      requiresApproval,
      valueTier,
      approvalTimeoutMs,
      approval: requiresApproval
        ? { state: "awaiting", requestedAtMs: atMs, deadlineMs: atMs + approvalTimeoutMs }
        : undefined,
      lease: undefined,
      result: undefined,
      lastError: undefined,
      createdAtMs: atMs,
      updatedAtMs: atMs,
    };
    this._byId.set(id, record);
    this._byKey.set(idempotencyKey, record);
    this.append({
      seq: this.nextSeq(),
      atMs,
      kind: "enqueue",
      taskId: id,
      idempotencyKey,
      payload: copyJson(payload),
      maxAttempts,
      requiresApproval,
      valueTier,
      approvalTimeoutMs,
      priority,
    });
    return { record: this.toRecord(record), deduplicated: false };
  }

  private recordApprovalDecision(
    record: InternalRecord,
    decision: ApprovalDecision,
    approver: string,
    reason: string,
    atMs: number,
  ): ApprovalAuditEntry {
    const prevHash = this._approvalAudit[this._approvalAudit.length - 1]?.hash ?? APPROVAL_GENESIS;
    const draft: Omit<ApprovalAuditEntry, "hash"> = {
      seq: this._approvalAudit.length + 1,
      atMs,
      taskId: record.id,
      decision,
      approver,
      reason,
      prevHash,
    };
    const audit: ApprovalAuditEntry = { ...draft, hash: hashApprovalEntry(draft, this._auditSecret) };
    this._approvalAudit.push(audit);
    const approval = record.approval;
    if (approval !== undefined) {
      approval.state = decision === "approve" ? "approved" : decision === "reject" ? "rejected" : "timeout_rejected";
      approval.decidedAtMs = atMs;
      approval.approver = approver;
      approval.reason = reason;
    }
    record.updatedAtMs = atMs;
    if (decision === "approve") {
      record.status = "pending";
      record.availableAtMs = atMs;
    } else {
      record.status = "rejected";
    }
    this.append({
      seq: this.nextSeq(),
      atMs,
      kind: "approval",
      taskId: record.id,
      decision,
      approver,
      reason,
      prevHash: audit.prevHash,
      hash: audit.hash,
    });
    return { ...audit };
  }

  private expireApprovalIfDue(record: InternalRecord, atMs: number): boolean {
    if (record.status !== "awaiting_approval" || record.approval === undefined) return false;
    if (atMs < record.approval.deadlineMs) return false;
    this.recordApprovalDecision(record, "timeout_reject", "system", "approval timeout", atMs);
    return true;
  }

  private requireAwaitingApproval(record: InternalRecord, atMs: number): void {
    if (this.expireApprovalIfDue(record, atMs)) {
      fail("APPROVAL_EXPIRED", `agent task approval expired: ${record.id} was auto-rejected at its approval deadline`);
    }
    if (record.status !== "awaiting_approval") {
      fail("APPROVAL_STATE", `agent task approval state: ${record.id} is ${record.status}, not awaiting_approval`);
    }
  }

  /**
   * Approve a task held in the approval gate: the decision is
   * hash-chained into the audit log and the task becomes leasable
   * immediately. Approving after the deadline records the automatic
   * timeout rejection instead and throws `APPROVAL_EXPIRED`;
   * approving a task that is not awaiting approval throws
   * `APPROVAL_STATE`. The approver string is recorded verbatim — it
   * is the caller's declaration, not an authenticated identity.
   */
  approve(taskId: string, input: ApprovalDecisionInput): ApprovalDecisionResult {
    const record = this.requireTask(assertNonEmptyString(taskId, "taskId"));
    if (!isRecord(input)) fail("VALIDATION", "invalid agent task input: approval input must be an object");
    const approver = assertNonEmptyString(input.approver, "approver");
    const reason = input.reason ?? "";
    if (typeof reason !== "string") fail("VALIDATION", "invalid agent task input: reason must be a string");
    const atMs = this.readNow();
    this.requireAwaitingApproval(record, atMs);
    const audit = this.recordApprovalDecision(record, "approve", approver, reason, atMs);
    return { record: this.toRecord(record), audit };
  }

  /**
   * Reject a task held in the approval gate. Rejection is terminal:
   * the task is never leased and never retried, and the decision
   * (approver plus a required rationale) is hash-chained into the
   * audit log.
   */
  reject(taskId: string, input: ApprovalDecisionInput): ApprovalDecisionResult {
    const record = this.requireTask(assertNonEmptyString(taskId, "taskId"));
    if (!isRecord(input)) fail("VALIDATION", "invalid agent task input: approval input must be an object");
    const approver = assertNonEmptyString(input.approver, "approver");
    const reason = assertNonEmptyString(input.reason, "reason");
    const atMs = this.readNow();
    this.requireAwaitingApproval(record, atMs);
    const audit = this.recordApprovalDecision(record, "reject", approver, reason, atMs);
    return { record: this.toRecord(record), audit };
  }

  /**
   * Auto-reject every task whose approval deadline has passed,
   * recording each timeout decision in the audit chain. Returns the
   * rejected records. There is no background reaper: deadlines are
   * also swept lazily by {@link AgentTaskQueue.lease} and by any
   * decision attempt on the expired task.
   */
  expireApprovals(): AgentTaskRecord[] {
    const atMs = this.readNow();
    const expired: AgentTaskRecord[] = [];
    for (const record of this._byId.values()) {
      if (this.expireApprovalIfDue(record, atMs)) expired.push(this.toRecord(record));
    }
    return expired;
  }

  /** Tasks currently paused in the approval gate, in enqueue order. */
  awaitingApprovals(): AgentTaskRecord[] {
    return this.list("awaiting_approval");
  }

  /** The approval audit chain as detached copies, oldest first. */
  approvalAudit(): ApprovalAuditEntry[] {
    return this._approvalAudit.map((entry) => ({ ...entry }));
  }

  /** When a task became leasable and started waiting, if it is leasable at `atMs`. */
  private waitingSinceMs(record: InternalRecord, atMs: number): number | undefined {
    if (record.status === "pending" && record.availableAtMs <= atMs) return record.availableAtMs;
    if (record.status === "leased" && record.lease !== undefined && record.lease.expiresAtMs <= atMs) {
      return record.lease.expiresAtMs;
    }
    return undefined;
  }

  /** Aging bonus for a wait of `waitMs`: one point per interval, capped. */
  private agingBonus(waitMs: number): number {
    if (this._priorityAgingIntervalMs === 0 || waitMs <= 0) return 0;
    return Math.min(this._maxPriorityAgingBonus, Math.floor(waitMs / this._priorityAgingIntervalMs));
  }

  /** Effective priority of a record at `atMs`: base plus its current aging bonus. */
  private effectivePriorityAt(record: InternalRecord, atMs: number): number {
    const since = this.waitingSinceMs(record, atMs);
    return record.priority + (since === undefined ? 0 : this.agingBonus(atMs - since));
  }

  /**
   * The task's effective priority right now: its base `priority`
   * plus the aging bonus for its current wait. Tasks that are not
   * waiting to be leased (in the approval gate, in backoff, leased,
   * or terminal) report their base priority — gate and backoff time
   * never ages a task.
   */
  effectivePriority(taskId: string): number {
    const record = this.requireTask(assertNonEmptyString(taskId, "taskId"));
    return this.effectivePriorityAt(record, this.readNow());
  }

  /**
   * Scheduling observability at the current clock reading: how many
   * tasks are leasable, the longest current wait, and how far aging
   * has lifted the waiting set. Approval-gated and backoff tasks are
   * not leasable and contribute nothing.
   */
  schedulingStats(): AgentTaskSchedulingStats {
    const atMs = this.readNow();
    const stats: AgentTaskSchedulingStats = {
      leasable: 0,
      longestWaitMs: 0,
      agedTasks: 0,
      totalAgingBonus: 0,
      maxAgingBonus: 0,
    };
    for (const record of this._byId.values()) {
      const since = this.waitingSinceMs(record, atMs);
      if (since === undefined) continue;
      const waitMs = atMs - since;
      const bonus = this.agingBonus(waitMs);
      stats.leasable += 1;
      if (waitMs > stats.longestWaitMs) stats.longestWaitMs = waitMs;
      if (bonus > 0) stats.agedTasks += 1;
      stats.totalAgingBonus += bonus;
      if (bonus > stats.maxAgingBonus) stats.maxAgingBonus = bonus;
    }
    return stats;
  }

  /**
   * Lease the highest-effective-priority available task to `workerId`, or return
   * `undefined` when nothing is leasable. Ordering is effective
   * priority (base plus aging bonus) descending, enqueue order
   * ascending on ties. A task whose lease has
   * expired is reclaimable: the new lease supersedes the old one and
   * the old worker's late completion is rejected. Each grant counts
   * as one execution attempt.
   */
  lease(workerId: string, opts: { leaseMs?: number } = {}): LeasedAgentTask | undefined {
    assertNonEmptyString(workerId, "workerId");
    if (!isRecord(opts)) fail("VALIDATION", "invalid agent task input: lease options must be an object");
    const leaseMs = opts.leaseMs === undefined ? this._leaseMs : assertPositiveFinite(opts.leaseMs, "leaseMs");
    const atMs = this.readNow();
    for (const record of this._byId.values()) this.expireApprovalIfDue(record, atMs);

    let best: InternalRecord | undefined;
    let bestEffective = Number.NEGATIVE_INFINITY;
    for (const record of this._byId.values()) {
      if (this.waitingSinceMs(record, atMs) === undefined) continue;
      const effective = this.effectivePriorityAt(record, atMs);
      if (
        best === undefined ||
        effective > bestEffective ||
        (effective === bestEffective && record.enqueueSeq < best.enqueueSeq)
      ) {
        best = record;
        bestEffective = effective;
      }
    }
    if (best === undefined) return undefined;

    this._leaseCounter += 1;
    const leaseId = `lease-${this._leaseCounter}`;
    best.attempts += 1;
    best.status = "leased";
    best.lease = { workerId, leaseId, leasedAtMs: atMs, heartbeatAtMs: atMs, expiresAtMs: atMs + leaseMs };
    best.updatedAtMs = atMs;
    this.append({
      seq: this.nextSeq(),
      atMs,
      kind: "lease",
      taskId: best.id,
      workerId,
      leaseId,
      attempt: best.attempts,
      expiresAtMs: best.lease.expiresAtMs,
    });
    return { record: this.toRecord(best), lease: { ...best.lease } };
  }

  /**
   * Extend a live lease by the queue's lease length. A heartbeat for
   * an expired or superseded lease throws `LEASE_LOST`: the worker
   * must re-lease (and may get a different task) rather than revive
   * a lease another worker may already hold.
   */
  heartbeat(taskId: string, leaseId: string): AgentTaskRecord {
    const record = this.requireTask(assertNonEmptyString(taskId, "taskId"));
    assertNonEmptyString(leaseId, "leaseId");
    const atMs = this.readNow();
    const lease = this.requireLiveLease(record, leaseId, atMs);
    lease.heartbeatAtMs = atMs;
    lease.expiresAtMs = atMs + this._leaseMs;
    record.updatedAtMs = atMs;
    this.append({ seq: this.nextSeq(), atMs, kind: "heartbeat", taskId: record.id, leaseId, expiresAtMs: lease.expiresAtMs });
    return this.toRecord(record);
  }

  /**
   * Complete a leased task with its result. Completion is idempotent
   * per task: completing an already-completed task replays the
   * stored result (`deduplicated: true`) and records nothing new, so
   * a worker that crashes after completing but before acknowledging
   * can safely retry. A completion under an expired or superseded
   * lease throws `LEASE_LOST` and stores nothing.
   */
  complete(taskId: string, leaseId: string, result: AgentJsonValue): CompleteAgentTaskResult {
    const record = this.requireTask(assertNonEmptyString(taskId, "taskId"));
    assertNonEmptyString(leaseId, "leaseId");
    const stored = copyJson(result);
    if (record.status === "completed") {
      return { record: this.toRecord(record), deduplicated: true };
    }
    const atMs = this.readNow();
    this.requireLiveLease(record, leaseId, atMs);
    record.status = "completed";
    record.result = stored;
    record.lease = undefined;
    record.updatedAtMs = atMs;
    this.append({ seq: this.nextSeq(), atMs, kind: "complete", taskId: record.id, leaseId, result: copyJson(stored) });
    return { record: this.toRecord(record), deduplicated: false };
  }

  /**
   * Fail the current attempt. While attempts remain, the task goes
   * back to pending with an exponential-backoff delay
   * (`backoffMs * 2^(attempt-1)`, capped at `maxBackoffMs` — the
   * same schedule the payout outbox retry runner uses); once the
   * attempt cap is reached the task dead-letters for human handling.
   */
  fail(taskId: string, leaseId: string, error: string): FailAgentTaskResult {
    const record = this.requireTask(assertNonEmptyString(taskId, "taskId"));
    assertNonEmptyString(leaseId, "leaseId");
    if (typeof error !== "string") fail("VALIDATION", "invalid agent task input: error must be a string");
    const atMs = this.readNow();
    this.requireLiveLease(record, leaseId, atMs);
    record.lastError = error;
    record.lease = undefined;
    record.updatedAtMs = atMs;
    if (record.attempts >= record.maxAttempts) {
      record.status = "dead";
      this.append({ seq: this.nextSeq(), atMs, kind: "fail", taskId: record.id, leaseId, error });
      return { record: this.toRecord(record) };
    }
    const nextDelayMs = Math.min(this._backoffMs * 2 ** (record.attempts - 1), this._maxBackoffMs);
    record.status = "pending";
    record.availableAtMs = atMs + nextDelayMs;
    this.append({
      seq: this.nextSeq(),
      atMs,
      kind: "fail",
      taskId: record.id,
      leaseId,
      error,
      nextAvailableAtMs: record.availableAtMs,
    });
    return { record: this.toRecord(record), nextDelayMs };
  }

  /** Read one task record, or `undefined` when the id is unknown. */
  get(taskId: string): AgentTaskRecord | undefined {
    const record = this._byId.get(taskId);
    return record === undefined ? undefined : this.toRecord(record);
  }

  /** All task records in enqueue order, optionally filtered by status. */
  list(status?: AgentTaskStatus): AgentTaskRecord[] {
    const out: AgentTaskRecord[] = [];
    for (const record of this._byId.values()) {
      if (status === undefined || record.status === status) out.push(this.toRecord(record));
    }
    return out;
  }

  /** Tasks that exhausted their attempts and need human handling. */
  deadLetters(): AgentTaskRecord[] {
    return this.list("dead");
  }

  /** Queue counters. Leased counts reflect stored state, not clock expiry. */
  stats(): AgentTaskQueueStats {
    const stats: AgentTaskQueueStats = {
      total: 0,
      awaitingApproval: 0,
      pending: 0,
      leased: 0,
      completed: 0,
      dead: 0,
      rejected: 0,
      totalAttempts: 0,
    };
    for (const record of this._byId.values()) {
      stats.total += 1;
      if (record.status === "awaiting_approval") stats.awaitingApproval += 1;
      else if (record.status === "rejected") stats.rejected += 1;
      else stats[record.status] += 1;
      stats.totalAttempts += record.attempts;
    }
    return stats;
  }

  /** The append-only log as JSONL text (one entry per line, trailing newline). */
  exportLog(): string {
    return this._entries.map((entry) => JSON.stringify(entry)).join("\n") + (this._entries.length > 0 ? "\n" : "");
  }

  /** A detached snapshot of the full queue state. */
  exportSnapshot(): AgentTaskQueueSnapshot {
    return {
      v: 1,
      lastSeq: this._lastSeq,
      leaseCounter: this._leaseCounter,
      taskCounter: this._taskCounter,
      records: this.list(),
      approvalAudit: this.approvalAudit(),
    };
  }

  private applyEntry(entry: AgentTaskLogEntry): void {
    switch (entry.kind) {
      case "enqueue": {
        if (this._byId.has(entry.taskId) || this._byKey.has(entry.idempotencyKey)) {
          fail("LOG_CORRUPT", `agent task log corrupt: duplicate enqueue for ${entry.taskId} at seq ${entry.seq}`);
        }
        const requiresApproval = entry.requiresApproval ?? false;
        const approvalTimeoutMs = entry.approvalTimeoutMs ?? this._approvalTimeoutMs;
        const record: InternalRecord = {
          id: entry.taskId,
          idempotencyKey: entry.idempotencyKey,
          payload: copyJson(entry.payload),
          payloadCanonical: canonicalJson(entry.payload, "payload", new Set()),
          status: requiresApproval ? "awaiting_approval" : "pending",
          attempts: 0,
          maxAttempts: entry.maxAttempts,
          availableAtMs: entry.atMs,
          priority: entry.priority ?? 0,
          enqueueSeq: entry.seq,
          requiresApproval,
          valueTier: entry.valueTier ?? "standard",
          approvalTimeoutMs,
          approval: requiresApproval
            ? { state: "awaiting", requestedAtMs: entry.atMs, deadlineMs: entry.atMs + approvalTimeoutMs }
            : undefined,
          lease: undefined,
          result: undefined,
          lastError: undefined,
          createdAtMs: entry.atMs,
          updatedAtMs: entry.atMs,
        };
        this._byId.set(record.id, record);
        this._byKey.set(record.idempotencyKey, record);
        if (entry.seq > this._enqueueCounter) this._enqueueCounter = entry.seq;
        break;
      }
      case "approval": {
        const record = this.requireTaskForReplay(entry);
        if (record.status !== "awaiting_approval" || record.approval === undefined) {
          fail("LOG_CORRUPT", `agent task log corrupt: approval for ${record.status} task ${record.id} at seq ${entry.seq}`);
        }
        const auditDraft: Omit<ApprovalAuditEntry, "hash"> = {
          seq: this._approvalAudit.length + 1,
          atMs: entry.atMs,
          taskId: entry.taskId,
          decision: entry.decision,
          approver: entry.approver,
          reason: entry.reason,
          prevHash: entry.prevHash,
        };
        const expectedPrev = this._approvalAudit[this._approvalAudit.length - 1]?.hash ?? APPROVAL_GENESIS;
        if (entry.prevHash !== expectedPrev || !hashesEqual(hashApprovalEntry(auditDraft, this._auditSecret), entry.hash)) {
          fail("LOG_CORRUPT", `agent task log corrupt: approval audit chain broken at seq ${entry.seq}`);
        }
        this._approvalAudit.push({ ...auditDraft, hash: entry.hash });
        record.approval.state =
          entry.decision === "approve" ? "approved" : entry.decision === "reject" ? "rejected" : "timeout_rejected";
        record.approval.decidedAtMs = entry.atMs;
        record.approval.approver = entry.approver;
        record.approval.reason = entry.reason;
        record.updatedAtMs = entry.atMs;
        if (entry.decision === "approve") {
          record.status = "pending";
          record.availableAtMs = entry.atMs;
        } else {
          record.status = "rejected";
        }
        break;
      }
      case "lease": {
        const record = this.requireTaskForReplay(entry);
        if (record.status === "completed" || record.status === "dead" || record.status === "rejected" || record.status === "awaiting_approval") {
          fail("LOG_CORRUPT", `agent task log corrupt: lease for ${record.status} task ${record.id} at seq ${entry.seq}`);
        }
        if (entry.attempt !== record.attempts + 1) {
          fail("LOG_CORRUPT", `agent task log corrupt: lease attempt ${entry.attempt} does not follow ${record.attempts} at seq ${entry.seq}`);
        }
        record.attempts = entry.attempt;
        record.status = "leased";
        record.lease = {
          workerId: entry.workerId,
          leaseId: entry.leaseId,
          leasedAtMs: entry.atMs,
          heartbeatAtMs: entry.atMs,
          expiresAtMs: entry.expiresAtMs,
        };
        record.updatedAtMs = entry.atMs;
        const leaseNumber = Number(entry.leaseId.replace(/^lease-/, ""));
        if (Number.isInteger(leaseNumber) && leaseNumber > this._leaseCounter) this._leaseCounter = leaseNumber;
        break;
      }
      case "heartbeat": {
        const record = this.requireTaskForReplay(entry);
        if (record.lease?.leaseId !== entry.leaseId) {
          fail("LOG_CORRUPT", `agent task log corrupt: heartbeat for unknown lease ${entry.leaseId} at seq ${entry.seq}`);
        }
        record.lease.heartbeatAtMs = entry.atMs;
        record.lease.expiresAtMs = entry.expiresAtMs;
        record.updatedAtMs = entry.atMs;
        break;
      }
      case "complete": {
        const record = this.requireTaskForReplay(entry);
        if (record.lease?.leaseId !== entry.leaseId) {
          fail("LOG_CORRUPT", `agent task log corrupt: complete for unknown lease ${entry.leaseId} at seq ${entry.seq}`);
        }
        record.status = "completed";
        record.result = copyJson(entry.result);
        record.lease = undefined;
        record.updatedAtMs = entry.atMs;
        break;
      }
      case "fail": {
        const record = this.requireTaskForReplay(entry);
        if (record.lease?.leaseId !== entry.leaseId) {
          fail("LOG_CORRUPT", `agent task log corrupt: fail for unknown lease ${entry.leaseId} at seq ${entry.seq}`);
        }
        record.lastError = entry.error;
        record.lease = undefined;
        record.updatedAtMs = entry.atMs;
        if (entry.nextAvailableAtMs === undefined) {
          record.status = "dead";
        } else {
          record.status = "pending";
          record.availableAtMs = entry.nextAvailableAtMs;
        }
        break;
      }
    }
    this.append(entry);
  }

  private requireTaskForReplay(entry: AgentTaskLogEntry): InternalRecord {
    const record = this._byId.get(entry.taskId);
    if (record === undefined) {
      fail("LOG_CORRUPT", `agent task log corrupt: ${entry.kind} for unknown task ${entry.taskId} at seq ${entry.seq}`);
    }
    return record;
  }

  private applyEntries(entries: AgentTaskLogEntry[], afterSeq: number): void {
    let expected = afterSeq + 1;
    for (const entry of entries) {
      if (entry.seq <= afterSeq) continue;
      if (entry.seq !== expected) {
        fail("LOG_CORRUPT", `agent task log corrupt: expected seq ${expected}, got ${entry.seq}`);
      }
      this.applyEntry(entry);
      expected += 1;
    }
  }

  /**
   * Rebuild a queue by replaying JSONL log text from the beginning.
   * A half-written final line is dropped (see
   * {@link parseAgentTaskLog}); corruption anywhere else throws
   * `LOG_CORRUPT` naming the line.
   */
  static fromLog(text: string, opts: AgentTaskQueueOptions = {}): AgentTaskQueue {
    const queue = new AgentTaskQueue(opts);
    const { entries } = parseAgentTaskLog(text);
    queue.applyEntries(entries, 0);
    return queue;
  }

  /** Rebuild a queue from a snapshot produced by {@link AgentTaskQueue.exportSnapshot}. */
  static fromSnapshot(snapshot: AgentTaskQueueSnapshot, opts: AgentTaskQueueOptions = {}): AgentTaskQueue {
    const queue = new AgentTaskQueue(opts);
    queue.loadSnapshot(snapshot);
    return queue;
  }

  /**
   * Recover from a snapshot plus log text: entries at or below the
   * snapshot's `lastSeq` are skipped, the tail is replayed. The log
   * may be the full history or only the tail.
   */
  static recoverFromSnapshotAndLog(
    snapshot: AgentTaskQueueSnapshot,
    text: string,
    opts: AgentTaskQueueOptions = {},
  ): AgentTaskQueue {
    const queue = new AgentTaskQueue(opts);
    queue.loadSnapshot(snapshot);
    const { entries } = parseAgentTaskLog(text);
    queue.applyEntries(entries, snapshot.lastSeq);
    return queue;
  }

  private loadSnapshot(snapshot: AgentTaskQueueSnapshot): void {
    if (!isRecord(snapshot)) fail("SNAPSHOT_INVALID", "agent task snapshot invalid: snapshot must be an object");
    if (snapshot.v !== 1) fail("SNAPSHOT_INVALID", "agent task snapshot invalid: v must be 1");
    const lastSeq = snapshot.lastSeq;
    if (typeof lastSeq !== "number" || !Number.isInteger(lastSeq) || lastSeq < 0) {
      fail("SNAPSHOT_INVALID", "agent task snapshot invalid: lastSeq must be a non-negative integer");
    }
    if (!Array.isArray(snapshot.records)) fail("SNAPSHOT_INVALID", "agent task snapshot invalid: records must be an array");
    const leaseCounter = snapshot.leaseCounter;
    const taskCounter = snapshot.taskCounter;
    if (typeof leaseCounter !== "number" || !Number.isInteger(leaseCounter) || leaseCounter < 0) {
      fail("SNAPSHOT_INVALID", "agent task snapshot invalid: leaseCounter must be a non-negative integer");
    }
    if (typeof taskCounter !== "number" || !Number.isInteger(taskCounter) || taskCounter < 0) {
      fail("SNAPSHOT_INVALID", "agent task snapshot invalid: taskCounter must be a non-negative integer");
    }
    for (const [index, raw] of snapshot.records.entries()) {
      const record = parseSnapshotRecord(raw, index);
      if (this._byId.has(record.id)) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: duplicate task id ${record.id}`);
      if (this._byKey.has(record.idempotencyKey)) {
        fail("SNAPSHOT_INVALID", `agent task snapshot invalid: duplicate idempotency key ${record.idempotencyKey}`);
      }
      this._byId.set(record.id, record);
      this._byKey.set(record.idempotencyKey, record);
    }
    if (snapshot.approvalAudit !== undefined) {
      if (!Array.isArray(snapshot.approvalAudit)) {
        fail("SNAPSHOT_INVALID", "agent task snapshot invalid: approvalAudit must be an array");
      }
      const audit = snapshot.approvalAudit.map((entry, index) => parseSnapshotAuditEntry(entry, index));
      const verification = verifyApprovalAuditChain(audit, { auditSecret: this._auditSecret });
      if (!verification.valid) {
        fail("SNAPSHOT_INVALID", `agent task snapshot invalid: approval audit chain broken at seq ${verification.brokenAtSeq}: ${verification.reason}`);
      }
      this._approvalAudit.push(...audit);
    }
    this._lastSeq = lastSeq;
    this._leaseCounter = leaseCounter;
    this._taskCounter = taskCounter;
    // Snapshot records are in enqueue order; new enqueues queue behind them.
    this._enqueueCounter = Math.max(this._enqueueCounter, snapshot.records.length);
  }
}

function parseSnapshotRecord(raw: unknown, index: number): InternalRecord {
  const where = `records[${index}]`;
  if (!isRecord(raw)) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where} must be an object`);
  const id = raw.id;
  const idempotencyKey = raw.idempotencyKey;
  const status = raw.status;
  if (typeof id !== "string" || id.length === 0) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.id must be a non-empty string`);
  if (typeof idempotencyKey !== "string" || idempotencyKey.length === 0) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.idempotencyKey must be a non-empty string`);
  }
  if (
    status !== "awaiting_approval" &&
    status !== "pending" &&
    status !== "leased" &&
    status !== "completed" &&
    status !== "dead" &&
    status !== "rejected"
  ) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.status is not a known status`);
  }
  const requiresApproval: unknown = raw.requiresApproval ?? false;
  if (typeof requiresApproval !== "boolean") {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.requiresApproval must be a boolean`);
  }
  const valueTier: unknown = raw.valueTier ?? "standard";
  if (valueTier !== "standard" && valueTier !== "high") {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.valueTier is not a known tier`);
  }
  const priority: unknown = raw.priority ?? 0;
  if (typeof priority !== "number" || !Number.isInteger(priority)) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.priority must be an integer`);
  }
  let approval: AgentTaskApproval | undefined;
  if (raw.approval !== undefined) {
    if (!isRecord(raw.approval)) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.approval must be an object`);
    const state = raw.approval.state;
    if (state !== "awaiting" && state !== "approved" && state !== "rejected" && state !== "timeout_rejected") {
      fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.approval.state is not a known state`);
    }
    for (const field of ["requestedAtMs", "deadlineMs"] as const) {
      const value = raw.approval[field];
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.approval.${field} must be a finite number`);
      }
    }
    approval = {
      state: state as AgentTaskApprovalState,
      requestedAtMs: raw.approval.requestedAtMs as number,
      deadlineMs: raw.approval.deadlineMs as number,
    };
    if (raw.approval.decidedAtMs !== undefined) {
      if (typeof raw.approval.decidedAtMs !== "number" || !Number.isFinite(raw.approval.decidedAtMs)) {
        fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.approval.decidedAtMs must be a finite number`);
      }
      approval.decidedAtMs = raw.approval.decidedAtMs;
    }
    if (raw.approval.approver !== undefined) {
      if (typeof raw.approval.approver !== "string") fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.approval.approver must be a string`);
      approval.approver = raw.approval.approver;
    }
    if (raw.approval.reason !== undefined) {
      if (typeof raw.approval.reason !== "string") fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.approval.reason must be a string`);
      approval.reason = raw.approval.reason;
    }
  }
  if (status === "awaiting_approval" && (approval === undefined || approval.state !== "awaiting")) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where} is awaiting_approval but carries no awaiting gate`);
  }
  if (status === "rejected" && (approval === undefined || (approval.state !== "rejected" && approval.state !== "timeout_rejected"))) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where} is rejected but carries no rejection decision`);
  }
  const attempts = raw.attempts;
  const maxAttempts = raw.maxAttempts;
  if (typeof attempts !== "number" || !Number.isInteger(attempts) || attempts < 0) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.attempts must be a non-negative integer`);
  }
  if (typeof maxAttempts !== "number" || !Number.isInteger(maxAttempts) || maxAttempts < 1) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.maxAttempts must be a positive integer`);
  }
  for (const field of ["availableAtMs", "createdAtMs", "updatedAtMs"] as const) {
    const value = raw[field];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.${field} must be a finite number`);
    }
  }
  let lease: AgentTaskLease | undefined;
  if (raw.lease !== undefined) {
    if (!isRecord(raw.lease)) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.lease must be an object`);
    const { workerId, leaseId, leasedAtMs, heartbeatAtMs, expiresAtMs } = raw.lease;
    if (typeof workerId !== "string" || typeof leaseId !== "string") {
      fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.lease needs string workerId and leaseId`);
    }
    for (const [field, value] of [
      ["leasedAtMs", leasedAtMs],
      ["heartbeatAtMs", heartbeatAtMs],
      ["expiresAtMs", expiresAtMs],
    ] as const) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.lease.${field} must be a finite number`);
      }
    }
    lease = {
      workerId: workerId as string,
      leaseId: leaseId as string,
      leasedAtMs: leasedAtMs as number,
      heartbeatAtMs: heartbeatAtMs as number,
      expiresAtMs: expiresAtMs as number,
    };
  }
  if (status === "leased" && lease === undefined) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where} is leased but carries no lease`);
  }
  let payloadCanonical: string;
  let payload: AgentJsonValue;
  try {
    payloadCanonical = canonicalJson(raw.payload, "payload", new Set());
    payload = JSON.parse(payloadCanonical) as AgentJsonValue;
  } catch {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.payload must be a JSON value`);
  }
  let result: AgentJsonValue | undefined;
  if (raw.result !== undefined) {
    try {
      result = copyJson(raw.result as AgentJsonValue);
    } catch {
      fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.result must be a JSON value`);
    }
  }
  if (status === "completed" && result === undefined) {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where} is completed but carries no result`);
  }
  const lastError = raw.lastError;
  if (lastError !== undefined && typeof lastError !== "string") {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.lastError must be a string`);
  }
  return {
    id: id as string,
    idempotencyKey: idempotencyKey as string,
    payload: payload as AgentJsonValue,
    payloadCanonical: payloadCanonical as string,
    status: status as AgentTaskStatus,
    attempts: attempts as number,
    maxAttempts: maxAttempts as number,
    availableAtMs: raw.availableAtMs as number,
    priority: priority as number,
    enqueueSeq: index + 1,
    requiresApproval: requiresApproval as boolean,
    valueTier: valueTier as AgentTaskValueTier,
    approvalTimeoutMs: approval === undefined ? 86_400_000 : approval.deadlineMs - approval.requestedAtMs,
    approval,
    lease,
    result,
    lastError: lastError as string | undefined,
    createdAtMs: raw.createdAtMs as number,
    updatedAtMs: raw.updatedAtMs as number,
  };
}

function parseSnapshotAuditEntry(raw: unknown, index: number): ApprovalAuditEntry {
  const where = `approvalAudit[${index}]`;
  if (!isRecord(raw)) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where} must be an object`);
  const seq = raw.seq;
  const atMs = raw.atMs;
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.seq must be a positive integer`);
  if (typeof atMs !== "number" || !Number.isFinite(atMs)) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.atMs must be a finite number`);
  const decision = raw.decision;
  if (decision !== "approve" && decision !== "reject" && decision !== "timeout_reject") {
    fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.decision is not a known decision`);
  }
  for (const field of ["taskId", "approver", "prevHash", "hash"] as const) {
    const value = raw[field];
    if (typeof value !== "string" || value.length === 0) fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.${field} must be a non-empty string`);
  }
  if (typeof raw.reason !== "string") fail("SNAPSHOT_INVALID", `agent task snapshot invalid: ${where}.reason must be a string`);
  return {
    seq: seq as number,
    atMs: atMs as number,
    taskId: raw.taskId as string,
    decision: decision as ApprovalDecision,
    approver: raw.approver as string,
    reason: raw.reason as string,
    prevHash: raw.prevHash as string,
    hash: raw.hash as string,
  };
}

function parseLogEntry(rawInput: unknown, line: number): AgentTaskLogEntry {
  const corrupt = (detail: string): never => fail("LOG_CORRUPT", `agent task log corrupt: line ${line}: ${detail}`);
  if (!isRecord(rawInput)) corrupt("entry must be a JSON object");
  const raw: Record<string, unknown> = rawInput as Record<string, unknown>;
  const seq = raw.seq;
  const atMs = raw.atMs;
  const kind = raw.kind;
  const taskId = raw.taskId;
  if (typeof seq !== "number" || !Number.isInteger(seq) || seq < 1) corrupt("seq must be a positive integer");
  if (typeof atMs !== "number" || !Number.isFinite(atMs)) corrupt("atMs must be a finite number");
  if (typeof taskId !== "string" || taskId.length === 0) corrupt("taskId must be a non-empty string");
  const base = { seq: seq as number, atMs: atMs as number, kind: kind as AgentTaskLogEntry["kind"], taskId: taskId as string };
  const needString = (value: unknown, field: string): string => {
    if (typeof value !== "string" || value.length === 0) corrupt(`${field} must be a non-empty string`);
    return value as string;
  };
  const needFinite = (value: unknown, field: string): number => {
    if (typeof value !== "number" || !Number.isFinite(value)) corrupt(`${field} must be a finite number`);
    return value as number;
  };
  const needJson = (value: unknown, field: string): AgentJsonValue => {
    try {
      return copyJson(value as AgentJsonValue);
    } catch {
      return corrupt(`${field} must be a JSON value`);
    }
  };
  switch (kind) {
    case "enqueue": {
      const idempotencyKey = needString(raw.idempotencyKey, "idempotencyKey");
      const maxAttempts = raw.maxAttempts;
      if (typeof maxAttempts !== "number" || !Number.isInteger(maxAttempts) || maxAttempts < 1) {
        corrupt("maxAttempts must be a positive integer");
      }
      const entry: Extract<AgentTaskLogEntry, { kind: "enqueue" }> = {
        ...base,
        kind: "enqueue",
        idempotencyKey,
        payload: needJson(raw.payload, "payload"),
        maxAttempts: maxAttempts as number,
      };
      if (raw.requiresApproval !== undefined) {
        if (typeof raw.requiresApproval !== "boolean") corrupt("requiresApproval must be a boolean");
        entry.requiresApproval = raw.requiresApproval as boolean;
      }
      if (raw.valueTier !== undefined) {
        if (raw.valueTier !== "standard" && raw.valueTier !== "high") corrupt("valueTier is not a known tier");
        entry.valueTier = raw.valueTier as AgentTaskValueTier;
      }
      if (raw.approvalTimeoutMs !== undefined) {
        entry.approvalTimeoutMs = needFinite(raw.approvalTimeoutMs, "approvalTimeoutMs");
        if (entry.approvalTimeoutMs <= 0) corrupt("approvalTimeoutMs must be > 0");
      }
      if (entry.requiresApproval === true && entry.approvalTimeoutMs === undefined) {
        corrupt("approvalTimeoutMs is required when requiresApproval is true");
      }
      if (raw.priority !== undefined) {
        if (typeof raw.priority !== "number" || !Number.isInteger(raw.priority)) {
          corrupt("priority must be an integer");
        }
        entry.priority = raw.priority as number;
      }
      return entry;
    }
    case "approval": {
      const decision = raw.decision;
      if (decision !== "approve" && decision !== "reject" && decision !== "timeout_reject") {
        corrupt("decision is not a known decision");
      }
      const reason = raw.reason;
      if (typeof reason !== "string") corrupt("reason must be a string");
      return {
        ...base,
        kind: "approval",
        decision: decision as ApprovalDecision,
        approver: needString(raw.approver, "approver"),
        reason: reason as string,
        prevHash: needString(raw.prevHash, "prevHash"),
        hash: needString(raw.hash, "hash"),
      };
    }
    case "lease": {
      const workerId = needString(raw.workerId, "workerId");
      const leaseId = needString(raw.leaseId, "leaseId");
      const attempt = raw.attempt;
      if (typeof attempt !== "number" || !Number.isInteger(attempt) || attempt < 1) corrupt("attempt must be a positive integer");
      return { ...base, kind: "lease", workerId, leaseId, attempt: attempt as number, expiresAtMs: needFinite(raw.expiresAtMs, "expiresAtMs") };
    }
    case "heartbeat": {
      return { ...base, kind: "heartbeat", leaseId: needString(raw.leaseId, "leaseId"), expiresAtMs: needFinite(raw.expiresAtMs, "expiresAtMs") };
    }
    case "complete": {
      return { ...base, kind: "complete", leaseId: needString(raw.leaseId, "leaseId"), result: needJson(raw.result, "result") };
    }
    case "fail": {
      const leaseId = needString(raw.leaseId, "leaseId");
      const error = raw.error;
      if (typeof error !== "string") corrupt("error must be a string");
      const entry: Extract<AgentTaskLogEntry, { kind: "fail" }> = { ...base, kind: "fail", leaseId, error: error as string };
      if (raw.nextAvailableAtMs !== undefined) entry.nextAvailableAtMs = needFinite(raw.nextAvailableAtMs, "nextAvailableAtMs");
      return entry;
    }
    default:
      return corrupt(`unknown entry kind ${JSON.stringify(kind)}`);
  }
}

/**
 * Parse JSONL log text into entries. Blank lines are skipped. An
 * unparseable final line — the half-written tail a crash leaves
 * behind — is dropped and counted in `droppedTailLines`; an
 * unparseable or malformed line anywhere else throws `LOG_CORRUPT`
 * naming its 1-based physical line number. A final line that parses
 * as JSON but is not a valid entry is corruption, not a half-write:
 * truncation breaks JSON syntax, it does not mint valid-but-wrong
 * entries.
 */
export function parseAgentTaskLog(text: string): ParsedAgentTaskLog {
  if (typeof text !== "string") fail("LOG_CORRUPT", "agent task log corrupt: log text must be a string");
  const lines = text.split("\n");
  let lastNonEmpty = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if ((lines[i] ?? "").trim().length > 0) {
      lastNonEmpty = i;
      break;
    }
  }
  const entries: AgentTaskLogEntry[] = [];
  let droppedTailLines = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = (lines[i] ?? "").trim();
    if (rawLine.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawLine);
    } catch {
      if (i === lastNonEmpty) {
        droppedTailLines += 1;
        continue;
      }
      fail("LOG_CORRUPT", `agent task log corrupt: line ${i + 1}: not valid JSON`);
    }
    entries.push(parseLogEntry(parsed, i + 1));
  }
  return { entries, droppedTailLines };
}
