/**
 * M-of-N approval quorum — the counting rule behind multi-arbitrator
 * dispute resolution (e.g. a 5-of-9 moderator panel ruling on a
 * `DISPUTED` task), the dataquest mirror of escrow-state-machine-ts's
 * `src/quorum.ts` (backlog #33).
 *
 * This is deliberately off-chain: it models *who has approved*, not
 * governance. By default an approval is a caller-trust claim:
 * `approve()` records that a signer id approved, with no cryptography
 * behind it — the caller asserts the signer id and nothing verifies
 * who the caller is. A signature-verified variant (Ed25519
 * `approveSigned()`, as escrow has) is a listed follow-up, not part of
 * this module: do not treat a counted quorum as proof of who voted.
 * To act on the count, gate the arbitration dispatch through
 * `dispatchArbitration` (src/arbitration.ts) — it refuses to dispatch
 * until `hasQuorum()` is true and leaves the task untouched otherwise,
 * so a caller can never skip the gate by forgetting the check:
 *
 * ```ts
 * import { createQuorum } from "./quorum.js";
 * import { dispatchArbitration } from "./arbitration.js";
 * import { TaskLifecycle } from "./index.js";
 *
 * const quorum = createQuorum({
 *   threshold: 5,
 *   signers: ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5",
 *             "mod-6", "mod-7", "mod-8", "mod-9"],
 * });
 * const task = new TaskLifecycle("task-042");
 * // … drive the task to DISPUTED …
 *
 * // collect moderator approvals …
 * quorum.approve("mod-3");
 *
 * // Below the threshold this throws
 * // `arbitration requires quorum: 1/5 approvals` and the task stays
 * // DISPUTED; once reached it dispatches ARBITRATE_APPROVE (or
 * // ARBITRATE_REJECT for outcome "reject") and returns the new state.
 * dispatchArbitration(task, quorum, "approve");
 * ```
 *
 * `hasQuorum()` / `approvalCount()` / `remainingApprovals()` stay
 * available for read-only pre-checks (UI gating, logging) where no
 * dispatch is intended — but they are not a substitute for the gate
 * when dispatching.
 */

import { MAX_ACTOR_LENGTH } from "./taskLifecycle.js";

/**
 * Configuration for {@link createQuorum} / {@link restoreQuorum}.
 */
export interface QuorumConfig {
  /** Approvals required, 1 ≤ threshold ≤ signers.length */
  threshold: number;
  /**
   * Unique signer identifiers; order is not significant. Each id is
   * capped at {@link MAX_ACTOR_LENGTH} characters (256): unlike a
   * `RolePolicy` name — configuration that is never written into any
   * history — a signer id is stamped verbatim onto every approval
   * log entry and snapshot that carries it, so it is audit data and
   * the actor-cap logic applies (see `MAX_ACTOR_LENGTH` in
   * `src/taskLifecycle.ts` for the full reasoning). The same cap is
   * enforced when a snapshot is restored, because a snapshot's
   * signers must match this configuration.
   */
  signers: readonly string[];
  /**
   * Clock for approval timestamps, in milliseconds since the Unix epoch.
   * Defaults to `Date.now`. Inject a fixed sequence in tests for
   * deterministic audit logs. Every reading must be a finite number:
   * a non-finite reading throws a configuration `Error` before
   * anything is recorded or counted — `NaN` would make the expiry
   * comparison false for every approval (silently locking the quorum
   * at zero votes forever) and would poison the audit log with an
   * unprintable timestamp (`new Date(NaN).toISOString()` throws a
   * bare `RangeError`).
   */
  now?: () => number;
  /**
   * Approvals older than this stop counting toward the threshold
   * (they stay in the audit log — expiry never erases history).
   * An approval exactly `maxApprovalAgeMs` old still counts; only
   * strictly older ones expire. When omitted, approvals never
   * expire. Must be a positive finite number when present.
   */
  maxApprovalAgeMs?: number;
}

/**
 * One recorded approval in the quorum's audit trail.
 */
export interface ApprovalLogEntry {
  /** Signer id that approved. */
  signerId: string;
  /** Canonical ISO-8601 timestamp of the approval. */
  at: string;
}

/**
 * JSON-serializable quorum state, produced by `Quorum.snapshot()` and
 * consumed by {@link restoreQuorum}. The snapshot carries the
 * configuration the approvals were collected under plus the complete
 * approval audit trail (expired and superseded entries included, with
 * their original timestamps — exporting never refreshes an approval's
 * age). The plain form carries no authentication, so a rewritten file
 * restores silently: restore only snapshots you trust.
 */
export interface QuorumSnapshot {
  /** Snapshot format version; always `1`. */
  v: 1;
  /** Approvals required, as configured. */
  threshold: number;
  /** Signer ids, as configured (order preserved). */
  signers: string[];
  /** Approval-expiry window, when configured. */
  maxApprovalAgeMs?: number;
  /** Approval audit trail, in record order. */
  approvals: ApprovalLogEntry[];
}

export interface Quorum {
  readonly threshold: number;
  readonly signerCount: number;
  /**
   * Record an approval. Idempotent while the signer's current approval
   * still counts: re-approving is a no-op and does not refresh the
   * timestamp. If the signer's approval has expired (see
   * `maxApprovalAgeMs`), approving again appends a fresh log entry
   * with a new timestamp and the signer counts again — the counting
   * views always follow the signer's latest entry. Throws for an
   * unknown signer id.
   */
  approve(signerId: string): void;
  /**
   * Withdraw a previously recorded approval (real multi-sigs let signers
   * change their vote before the threshold is reached). Throws for unknown
   * signers, and for signers that have not approved — revoking a vote that
   * was never cast is a caller error, not a no-op. Revoking an *expired*
   * approval is allowed and behaves the same: all of the signer's log
   * entries are removed.
   */
  revoke(signerId: string): void;
  /**
   * True once threshold distinct *counted* approvals exist. With
   * `maxApprovalAgeMs` set, expired approvals do not count.
   */
  hasQuorum(): boolean;
  /** Number of distinct counted approvals (expired ones excluded). */
  approvalCount(): number;
  /**
   * How many more counted approvals are still needed to reach the
   * threshold — read-only, derived from the same counted set
   * {@link approvalCount} reads: `Math.max(0, threshold -
   * approvalCount())`, so it is 0 exactly when {@link hasQuorum} is
   * true, never negative (extra approvals past the threshold still
   * read 0), and expired approvals are excluded automatically. A
   * caller that shows "3 of 5 votes in, 2 to go" can read this
   * directly instead of subtracting — the subtraction is easy to get
   * wrong once expiry is in play, because expired approvals stay in
   * `approvalLog()` while no longer counting. Pure read: it needs no
   * new snapshot field, so `snapshot()` / {@link restoreQuorum}
   * preserve it automatically.
   */
  remainingApprovals(): number;
  /**
   * Signer ids whose approvals currently count, ordered by each signer's
   * latest approval. Expired approvals are excluded.
   */
  approvals(): readonly string[];
  /**
   * Approval audit trail: who approved and when, in record order.
   * Returns a detached copy — mutating it cannot alter the quorum.
   * Unlike the counting views, the log never expires: expired approvals
   * stay in the trail. Revoking a signer removes all of its entries; a
   * later re-approval records a fresh timestamp.
   */
  approvalLog(): ReadonlyArray<ApprovalLogEntry>;
  /**
   * Export the quorum's full state as a detached, JSON-serializable
   * {@link QuorumSnapshot}: the configuration the approvals were
   * collected under plus the complete approval audit trail (expired
   * and superseded entries included, with their original timestamps —
   * exporting never refreshes an approval's age). Mutating the
   * returned object cannot alter the quorum. Restore it after a
   * restart with {@link restoreQuorum}.
   */
  snapshot(): QuorumSnapshot;
}

/**
 * Allowlist of `QuorumConfig` keys, enforced by {@link assertValidConfig}.
 * Unknown keys fail closed before any field is read: a typo'd
 * `maxApprovalAge` (for `maxApprovalAgeMs`) or `threshhold` (for
 * `threshold`) used to be silently dropped — the first quietly disabling
 * the approval-expiry window so approvals never expired, the second
 * quietly leaving the threshold at 1 so a single vote reached quorum.
 * The snapshot side (`validateQuorumSnapshotShape`) already rejects
 * unknown fields; the config side now matches it.
 */
const QUORUM_CONFIG_FIELDS = new Set([
  "threshold",
  "signers",
  "now",
  "maxApprovalAgeMs",
]);

function assertValidConfig(config: QuorumConfig): void {
  // Body shape first, before any field is read: a null/non-object config
  // used to die as a bare TypeError from Object.keys below, and an array
  // died as the misleading field error "quorum signers must be a
  // non-empty array" — an array has no `signers` field, so the report
  // blamed a field the caller never had. The quorum is the last gate
  // before a disputed task is ruled on, so the caller gets a named error
  // naming the shape it actually passed. `createQuorum` (via
  // `buildQuorum`) and `restoreQuorum` both enter here before the
  // unknown-field scan and every field validation.
  if (
    typeof config !== "object" ||
    config === null ||
    Array.isArray(config)
  ) {
    throw new Error(
      `quorum: config must be an object, got ${JSON.stringify(config)}`,
    );
  }
  // Unknown config fields fail closed (see QUORUM_CONFIG_FIELDS),
  // checked before any field is consumed so a typo is reported as
  // itself, not as a silently dropped risk control.
  for (const key of Object.keys(config)) {
    if (!QUORUM_CONFIG_FIELDS.has(key)) {
      throw new Error(`quorum: unknown option "${key}"`);
    }
  }
  const { threshold, signers, now, maxApprovalAgeMs } = config;
  if (!Array.isArray(signers) || signers.length === 0)
    throw new Error("quorum signers must be a non-empty array");
  const seen = new Set<string>();
  for (const s of signers) {
    if (typeof s !== "string" || s.length === 0)
      throw new Error("quorum signer ids must be non-empty strings");
    if (s.length > MAX_ACTOR_LENGTH)
      throw new Error(
        `quorum signer id must be at most ${MAX_ACTOR_LENGTH} characters, got ${s.length}`,
      );
    if (seen.has(s))
      throw new Error(`quorum signer id duplicated: ${JSON.stringify(s)}`);
    seen.add(s);
  }
  if (!Number.isInteger(threshold) || threshold < 1)
    throw new Error("quorum threshold must be an integer ≥ 1");
  if (threshold > signers.length)
    throw new Error(
      `quorum threshold ${threshold} exceeds signer count ${signers.length}`,
    );
  if (now !== undefined && typeof now !== "function")
    throw new Error("quorum now must be a function returning milliseconds");
  if (
    maxApprovalAgeMs !== undefined &&
    (typeof maxApprovalAgeMs !== "number" ||
      !Number.isFinite(maxApprovalAgeMs) ||
      maxApprovalAgeMs <= 0)
  )
    throw new Error(
      "quorum maxApprovalAgeMs must be a positive finite number",
    );
}

interface TimedApproval {
  readonly signerId: string;
  readonly atMs: number;
}

function buildQuorum(
  config: QuorumConfig,
  initialLog: readonly TimedApproval[],
): Quorum {
  assertValidConfig(config);
  const { threshold } = config;
  const signerList = [...config.signers];
  const signers = new Set<string>(signerList);
  const now = config.now ?? Date.now;
  const maxAge = config.maxApprovalAgeMs;
  /**
   * Resolve one clock reading, fail-closed: the injected clock must
   * return a finite number of milliseconds since the epoch. A
   * non-finite reading throws a configuration `Error` before anything
   * is recorded or counted — `NaN` would make `now() - e.atMs <=
   * maxAge` false for every approval (silently locking the quorum at
   * zero votes forever) and would poison the audit log with an
   * unprintable timestamp (`new Date(NaN).toISOString()` throws a
   * bare `RangeError`). Every clock read in this closure goes through
   * `resolveNow`, so a clock that goes bad after valid approvals were
   * recorded fails the reads instead of silently reporting the
   * approvals as expired.
   */
  const resolveNow = (): number => {
    const t = now();
    if (typeof t !== "number" || !Number.isFinite(t)) {
      throw new Error(
        `quorum: now must return a finite number of milliseconds since the epoch, got ${String(t)}`,
      );
    }
    return t;
  };
  // Full audit trail, in record order. Entries are never removed by
  // expiry — only by revoke(). A signer can appear more than once when
  // it re-approves after its previous approval expired; counting always
  // uses the signer's *latest* entry.
  const log: TimedApproval[] = [...initialLog];

  const latestBySigner = (): Map<string, TimedApproval> => {
    const latest = new Map<string, TimedApproval>();
    for (const e of log) latest.set(e.signerId, e);
    return latest;
  };
  const isCounted = (e: TimedApproval): boolean =>
    maxAge === undefined || resolveNow() - e.atMs <= maxAge;
  const countedApprovals = (): TimedApproval[] => {
    const latest = latestBySigner();
    // Log order of each signer's latest entry (a re-approval after
    // expiry moves the signer to the position of its fresh entry).
    return log.filter((e) => latest.get(e.signerId) === e && isCounted(e));
  };

  return {
    threshold,
    signerCount: signers.size,
    approve(signerId: string): void {
      if (!signers.has(signerId))
        throw new Error(`unknown quorum signer: ${JSON.stringify(signerId)}`);
      const current = latestBySigner().get(signerId);
      if (current !== undefined && isCounted(current)) return; // still counts — no-op
      log.push({
        signerId,
        atMs: resolveNow(),
      });
    },
    revoke(signerId: string): void {
      if (!signers.has(signerId))
        throw new Error(`unknown quorum signer: ${JSON.stringify(signerId)}`);
      // Expired approvals can be revoked too: any recorded entry counts
      // as "has approved" here, even one that no longer counts toward
      // the threshold. Revoking removes all of the signer's entries.
      if (!log.some((e) => e.signerId === signerId))
        throw new Error(
          `cannot revoke: signer ${JSON.stringify(signerId)} has not approved`,
        );
      for (let i = log.length - 1; i >= 0; i--)
        if (log[i].signerId === signerId) log.splice(i, 1);
    },
    hasQuorum(): boolean {
      return countedApprovals().length >= threshold;
    },
    approvalCount(): number {
      return countedApprovals().length;
    },
    remainingApprovals(): number {
      return Math.max(0, threshold - countedApprovals().length);
    },
    approvals(): readonly string[] {
      return countedApprovals().map((e) => e.signerId);
    },
    approvalLog(): ReadonlyArray<ApprovalLogEntry> {
      return log.map((e) => ({
        signerId: e.signerId,
        at: new Date(e.atMs).toISOString(),
      }));
    },
    snapshot(): QuorumSnapshot {
      return {
        v: 1,
        threshold,
        signers: [...signerList],
        ...(maxAge !== undefined ? { maxApprovalAgeMs: maxAge } : {}),
        approvals: log.map((e) => ({
          signerId: e.signerId,
          at: new Date(e.atMs).toISOString(),
        })),
      };
    },
  };
}

/**
 * Create a quorum from a validated {@link QuorumConfig}.
 */
export function createQuorum(config: QuorumConfig): Quorum {
  return buildQuorum(config, []);
}

function isCanonicalIso(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const ms = Date.parse(s);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === s;
}

const QUORUM_SNAPSHOT_FIELDS = new Set([
  "v",
  "threshold",
  "signers",
  "maxApprovalAgeMs",
  "approvals",
]);

/**
 * Structural validation shared by {@link restoreQuorum}: the shape bar a
 * {@link QuorumSnapshot} must clear before anything trusts it — a plain
 * object, no unknown top-level field, `v` exactly `1`, a threshold that
 * is an integer ≥ 1 and no larger than the signer count, a non-empty
 * signer list of unique non-empty ids, an optional `maxApprovalAgeMs`
 * that is a positive finite number when present, and an approvals array
 * whose entries are exactly `{ signerId, at }`, name a signer from the
 * snapshot's own signer list, carry a canonical-ISO timestamp, are
 * exact duplicates of an earlier entry (same signer, same timestamp),
 * or are out of record order (timestamps must be non-decreasing).
 * Every problem throws `invalid quorum snapshot: …`.
 *
 * What this deliberately does NOT check is the config match: whether
 * the threshold / signer set / expiry window equal a given
 * {@link QuorumConfig} — that is `restoreQuorum`'s job, after this
 * returns.
 *
 * Returns a detached, sanitized copy: the snapshot's own values in
 * canonical field order, safe to hand to `buildQuorum` after the
 * config checks.
 */
function validateQuorumSnapshotShape(snapshot: unknown): {
  threshold: number;
  signers: string[];
  maxApprovalAgeMs: number | undefined;
  approvals: ApprovalLogEntry[];
} {
  const fail = (detail: string): never => {
    throw new Error(`invalid quorum snapshot: ${detail}`);
  };
  if (
    typeof snapshot !== "object" ||
    snapshot === null ||
    Array.isArray(snapshot)
  )
    fail("expected a JSON object");
  const record = snapshot as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!QUORUM_SNAPSHOT_FIELDS.has(key))
      fail(`unknown field ${JSON.stringify(key)}`);
  }
  if (record.v !== 1)
    fail(`unsupported snapshot version ${String(record.v)} (expected 1)`);
  if (
    typeof record.threshold !== "number" ||
    !Number.isInteger(record.threshold) ||
    record.threshold < 1
  )
    fail(
      `threshold must be an integer ≥ 1, got ${JSON.stringify(record.threshold)}`,
    );
  const threshold = record.threshold as number;
  if (!Array.isArray(record.signers))
    fail("signers must be an array of signer ids");
  const snapshotSigners = record.signers as unknown[];
  const snapshotSignerSet = new Set<string>();
  for (const s of snapshotSigners) {
    if (typeof s !== "string" || s.length === 0)
      fail("signers entries must be non-empty strings");
    const signer = s as string;
    if (snapshotSignerSet.has(signer))
      fail(`signer id duplicated: ${JSON.stringify(signer)}`);
    snapshotSignerSet.add(signer);
  }
  if (snapshotSigners.length === 0)
    fail("signers must be a non-empty array of signer ids");
  if (threshold > snapshotSigners.length)
    fail(
      `threshold ${threshold} exceeds signer count ${snapshotSigners.length}`,
    );
  let maxApprovalAgeMs: number | undefined;
  if (record.maxApprovalAgeMs !== undefined) {
    if (
      typeof record.maxApprovalAgeMs !== "number" ||
      !Number.isFinite(record.maxApprovalAgeMs) ||
      record.maxApprovalAgeMs <= 0
    )
      fail(
        `maxApprovalAgeMs must be a positive finite number, got ${JSON.stringify(record.maxApprovalAgeMs)}`,
      );
    maxApprovalAgeMs = record.maxApprovalAgeMs as number;
  }
  if (!Array.isArray(record.approvals)) fail("approvals must be an array");
  const rawApprovals = record.approvals as unknown[];
  const approvals: ApprovalLogEntry[] = [];
  const seenPairs = new Set<string>();
  let prevMs = -Infinity;
  for (let i = 0; i < rawApprovals.length; i++) {
    const raw = rawApprovals[i];
    const tag = `approvals[${i}]`;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      fail(`${tag} must be an object { signerId, at }`);
    const entry = raw as Record<string, unknown>;
    for (const key of Object.keys(entry)) {
      if (key !== "signerId" && key !== "at")
        fail(`${tag}: unknown field ${JSON.stringify(key)}`);
    }
    if (typeof entry.signerId !== "string" || entry.signerId.length === 0)
      fail(`${tag}: signerId must be a non-empty string`);
    const signerId = entry.signerId as string;
    if (!snapshotSignerSet.has(signerId))
      fail(`${tag}: unknown signer ${JSON.stringify(signerId)}`);
    if (!isCanonicalIso(entry.at))
      fail(`${tag}: at must be canonical ISO-8601, got ${String(entry.at)}`);
    const at = entry.at as string;
    const atMs = Date.parse(at);
    const pairKey = `${signerId}\u0000${at}`;
    if (seenPairs.has(pairKey))
      fail(
        `${tag}: duplicate approval entry for signer ${JSON.stringify(signerId)} at ${at}`,
      );
    seenPairs.add(pairKey);
    if (atMs < prevMs)
      fail(`${tag}: approvals must be in non-decreasing timestamp order`);
    prevMs = atMs;
    approvals.push({ signerId, at });
  }
  return {
    threshold,
    signers: [...(snapshotSigners as string[])],
    maxApprovalAgeMs,
    approvals,
  };
}

/**
 * Rebuild a quorum from a {@link QuorumSnapshot} produced by
 * `snapshot()` (typically after a `JSON.parse` of the persisted form),
 * restoring it under `config` — pass the same configuration the
 * snapshot was taken from; the restored quorum keeps counting on
 * `config.now` / `config.maxApprovalAgeMs`.
 *
 * The snapshot is untrusted data and is validated strictly; every
 * problem throws `invalid quorum snapshot: …`:
 *  - not a plain object, an unknown top-level field, or `v` other
 *    than `1`
 *  - `threshold`, the `signers` set, or `maxApprovalAgeMs` differing
 *    from `config` (restoring under a different counting rule would
 *    silently re-interpret approvals collected under another one)
 *  - an approval entry that is not exactly `{ signerId, at }`, names an
 *    unknown signer, carries a non-canonical-ISO timestamp, is an
 *    exact duplicate of an earlier entry (same signer, same
 *    timestamp), or is out of record order (timestamps must be
 *    non-decreasing, the same bar this repo's snapshot parsers set)
 *
 * A signer may legitimately appear several times with *different*
 * timestamps (re-approval after expiry appends a fresh entry), so
 * only exact duplicates are rejected. Expiry keeps counting from each
 * entry's original timestamp: restoring never refreshes an approval's
 * age, so an approval that had expired when the snapshot was taken is
 * still expired after the restore.
 */
export function restoreQuorum(
  config: QuorumConfig,
  snapshot: unknown,
): Quorum {
  assertValidConfig(config);
  const validated = validateQuorumSnapshotShape(snapshot);
  const fail = (detail: string): never => {
    throw new Error(`invalid quorum snapshot: ${detail}`);
  };
  if (validated.threshold !== config.threshold)
    fail(
      `threshold ${validated.threshold} does not match config threshold ${config.threshold}`,
    );
  const configSignerSet = new Set<string>(config.signers);
  const snapshotSignerSet = new Set<string>(validated.signers);
  if (
    snapshotSignerSet.size !== configSignerSet.size ||
    [...snapshotSignerSet].some((s) => !configSignerSet.has(s))
  )
    fail("signers do not match config signers");
  if (validated.maxApprovalAgeMs !== config.maxApprovalAgeMs)
    fail(
      `maxApprovalAgeMs ${String(validated.maxApprovalAgeMs)} does not match config maxApprovalAgeMs ${String(config.maxApprovalAgeMs)}`,
    );
  const entries: TimedApproval[] = validated.approvals.map((e) => ({
    signerId: e.signerId,
    atMs: Date.parse(e.at),
  }));
  return buildQuorum(config, entries);
}
