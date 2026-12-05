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
 * who the caller is. Opt in to signature verification by registering
 * Ed25519 public keys in `QuorumConfig.signerPublicKeys` and
 * collecting votes with `approveSigned()`: each vote is verified
 * against the canonical approval statement
 * `dataquest-quorum:approve:<signerId>` and the log entry is marked
 * `verified: true`. The statement domain (`dataquest-quorum`) is
 * deliberately distinct from escrow-state-machine-ts's
 * (`escrow-quorum`), so a signature minted for an escrow quorum
 * cannot verify in a dataquest quorum, or vice versa. When the
 * quorum is configured with `statementContext`, the statement is
 * `dataquest-quorum:approve:<signerId>:<statementContext>` instead,
 * so a signature minted for one arbitration cannot be replayed into
 * another quorum configured with a different context, or into one
 * with no context at all. Plain `approve()` entries stay unverified
 * claims — the two kinds count identically toward the threshold,
 * and the log always shows which is which. A `verified` flag does
 * survive a plain `restoreQuorum()` here (unlike escrow, whose
 * unsigned restore drops it): this module's snapshot is plain
 * unauthenticated JSON either way — a rewritten file restores
 * silently — so the flag is only as trustworthy as the snapshot
 * itself; restore only snapshots you trust. To act on the count,
 * gate the arbitration dispatch through `dispatchArbitration`
 * (src/arbitration.ts) — it refuses to dispatch until `hasQuorum()`
 * is true and leaves the task untouched otherwise, so a caller can
 * never skip the gate by forgetting the check:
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
 * // ARBITRATE_REJECT for outcome "reject", ARBITRATE_SPLIT for
 * // outcome "split") and returns the new state.
 * dispatchArbitration(task, quorum, "approve");
 * ```
 *
 * `hasQuorum()` / `approvalCount()` / `remainingApprovals()` stay
 * available for read-only pre-checks (UI gating, logging) where no
 * dispatch is intended — but they are not a substitute for the gate
 * when dispatching.
 *
 * The plain snapshot is unauthenticated JSON: a rewritten persisted
 * file restores silently, `verified: true` flag included. Persist
 * with {@link exportSignedQuorumSnapshot} instead when the file can
 * be rewritten by anyone without the secret — it wraps the snapshot
 * in an HMAC-SHA256 envelope (`{ v: 1, snapshot, mac }`, optional
 * `expiresAt` inside the MAC coverage), and
 * {@link restoreSignedQuorumSnapshot} verifies the MAC in constant
 * time before any snapshot parsing, so any rewrite fails closed.
 * {@link diffQuorumSnapshots} compares two snapshots field by field
 * for the governance-audit question ("who voted since the last
 * snapshot I stored, did the threshold move, was anyone revoked?").
 */

import { KeyObject, createHmac, timingSafeEqual, verify } from "node:crypto";

import { MAX_ACTOR_LENGTH, MAX_EVIDENCE_LENGTH } from "./taskLifecycle.js";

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
  /**
   * Optional Ed25519 public keys for signature-verified approvals,
   * keyed by signer id. Only signers listed here can use
   * `approveSigned()`; a signer without a registered key can only
   * approve via the unverified `approve()` claim. Every value must be
   * a `KeyObject` holding an Ed25519 *public* key — anything else
   * (a private key, an RSA/EC key, a non-KeyObject value, or a key
   * for an unknown signer id) is rejected at construction time, so a
   * misconfigured quorum fails fast instead of failing open at vote
   * time. Public keys are configuration, not data: they are never
   * written into a snapshot — a snapshot carries only the `verified`
   * flags recorded on its entries.
   */
  signerPublicKeys?: Record<string, KeyObject>;
  /**
   * Optional context bound into every signed approval statement
   * (mirroring escrow-state-machine-ts's `statementContext`): a
   * caller-chosen label for the arbitration this quorum is
   * collecting votes for — e.g. a task id, an outcome, or a round,
   * such as `"task-042-approve"`. When set, the canonical statement
   * becomes `dataquest-quorum:approve:<signerId>:<statementContext>`
   * (see {@link approvalStatement}), and `approveSigned()` verifies
   * against that context-bound statement only: a signature minted
   * without a context, or under a different context, fails
   * verification with
   * `quorum signature verification failed for signer "<id>"` and
   * records nothing — a vote can no longer be replayed across
   * arbitrations. When unset, the legacy signer-only statement
   * `dataquest-quorum:approve:<signerId>` is used, unchanged.
   *
   * Must be a non-empty string of at most {@link MAX_ACTOR_LENGTH}
   * characters (256) when present — the same cap as signer ids,
   * because the context is stamped verbatim into signed bytes. `:` is
   * a reserved separator in the canonical statement, so a signer id
   * or a context containing it is rejected outright (see
   * {@link approvalStatement}): without that bar, `mod-1` + `x:y`
   * and `mod-1:x` + `y` would mint byte-identical statements and one
   * signature could be re-read as another signer's vote in another
   * arbitration. The
   * context is configuration, not snapshot data: snapshots do not
   * carry it, so a restored quorum verifies new signatures under
   * the *restoring* config's context, while previously recorded
   * `verified` flags survive the restore (see
   * {@link restoreQuorum}).
   */
  statementContext?: string;
}

/**
 * One recorded approval in the quorum's audit trail.
 */
export interface ApprovalLogEntry {
  /** Signer id that approved. */
  signerId: string;
  /** Canonical ISO-8601 timestamp of the approval. */
  at: string;
  /**
   * Optional caller-supplied reference to the off-chain evidence
   * behind this approval — e.g. a vote-record link, a governance
   * proposal id, or an attestation reference. Present only when
   * `approve()` or `approveSigned()` was called with one. The quorum records the
   * claim; it does NOT verify that the referenced evidence is real
   * and performs no signature verification on it — the same honest
   * scope as the evidence reference on task history entries.
   * Capped at {@link MAX_EVIDENCE_LENGTH} characters (32,768):
   * the same ceiling as the task history evidence, enforced at the
   * write point (`approveSigned()`) and at snapshot restore, so an
   * oversized reference can neither be recorded live nor smuggled
   * in through a rehydrated snapshot. Oversized evidence is
   * rejected outright, never truncated — truncation would change
   * what the audit trail says the evidence was.
   */
  evidence?: string;
  /**
   * Present (and always `true`) only when this approval was recorded
   * via `approveSigned()` after its Ed25519 signature verified
   * against the canonical approval statement. Absent for plain
   * `approve()` claims, which carry no cryptographic backing — the
   * flag is the only thing distinguishing a verified vote from an
   * unverified claim in the log, the snapshot, and the counting
   * views (both kinds count identically toward the threshold).
   */
  verified?: boolean;
}

/**
 * JSON-serializable quorum state, produced by `Quorum.snapshot()` and
 * consumed by {@link restoreQuorum}. The snapshot carries the
 * configuration the approvals were collected under plus the complete
 * approval audit trail (expired and superseded entries included, with
 * their original timestamps — exporting never refreshes an approval's
 * age). The plain form carries no authentication, so a rewritten file
 * restores silently: restore only snapshots you trust. A `verified:
 * true` flag recorded on an entry survives the round-trip (and the
 * restore) exactly as recorded — which is only as trustworthy as the
 * snapshot itself, since the plain form carries no signature to
 * re-verify a flag against. To make the flag trustworthy, persist
 * with {@link exportSignedQuorumSnapshot} / restore with
 * {@link restoreSignedQuorumSnapshot}: the MAC proves the snapshot
 * was written by a holder of the secret, so a `verified: true` in
 * it was recorded by a real `approveSigned()`.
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
   * still counts: re-approving is a no-op and does not replace the
   * evidence recorded on the original entry (revoke, then approve
   * again, to change it). If the signer's approval has expired (see
   * `maxApprovalAgeMs`), approving again appends a fresh log entry
   * with a new timestamp and the signer counts again, and the fresh
   * entry carries the new evidence (if any) — the counting views
   * always follow the signer's latest entry.
   *
   * The optional `evidence` is a caller-asserted reference to
   * off-chain evidence behind the vote (a vote-record link, a
   * governance proposal id, an attestation reference), the plain
   * counterpart of the `evidence` `approveSigned()` already accepted
   * (backlog #1593, aligning with escrow-state-machine-ts's
   * `approve()` since its backlog #831). It must be a non-empty
   * string when given, and at most {@link MAX_EVIDENCE_LENGTH}
   * characters (32,768) — longer evidence is rejected outright,
   * never truncated. The quorum records it verbatim and never
   * verifies it. Counting (`hasQuorum` / `approvalCount` /
   * `approvals`) is unaffected by whether evidence is present, and
   * a plain entry never carries `verified: true` — evidence is a
   * reference, not proof. Throws for an unknown signer id.
   */
  approve(signerId: string, evidence?: string): void;
  /**
   * Record a signature-verified approval. Requires an Ed25519 public
   * key registered for the signer in `QuorumConfig.signerPublicKeys` —
   * calling it for a signer with no registered key throws, as does
   * calling it for an unknown signer.
   *
   * The signature must be an Ed25519 signature over the canonical
   * approval statement `dataquest-quorum:approve:<signerId>` (exact
   * bytes, UTF-8, no trailing newline), verified with
   * `crypto.verify(null, statement, publicKey, signature)`. When the
   * quorum is configured with `statementContext`, the statement is
   * `dataquest-quorum:approve:<signerId>:<statementContext>` instead,
   * and verification binds that context: a signature minted without
   * it, or under a different context, fails with the same
   * verification error and records nothing — the context is taken
   * from the quorum's configuration, never from a per-call argument,
   * so no caller can talk this quorum into accepting another
   * arbitration's vote. A failed verification throws
   * `quorum signature verification failed for signer "<id>"` and
   * records nothing — a bad signature never counts, never lands in
   * the log, and never consumes anything. A non-`Buffer` /
   * non-`Uint8Array` signature is a caller error and throws before
   * any verification is attempted.
   *
   * Without a configured `statementContext` the statement binds the
   * signer id only, in the `dataquest-quorum` domain: it does not
   * name a task or an outcome, and it cannot verify in an
   * escrow-state-machine-ts quorum (whose domain is
   * `escrow-quorum`), so a signature is meaningful only inside the
   * quorum it was collected for — use one quorum per arbitration
   * (the `dispatchArbitration` pattern) so a vote cannot be
   * replayed across arbitrations. Configure `statementContext`
   * (e.g. `"task-042-approve"`) when the same signer keys vote in
   * more than one arbitration, and the statement itself carries the
   * binding. `evidence` is accepted with the same caller-asserted
   * meaning as the evidence reference on task history entries.
   *
   * On success the entry is marked `verified: true` in the log (and
   * in snapshots). If the signer's current approval still counts, a
   * valid signature upgrades that entry in place — same timestamp,
   * same evidence, now verified — instead of appending a second
   * entry; the approval happened when it happened, the signature
   * only proves it later. If the previous approval has expired, a
   * fresh verified entry is appended, exactly like `approve()`.
   * Counting is identical for verified and unverified approvals.
   *
   * Honest limit: this port has no revoked-signature tombstone
   * (escrow-state-machine-ts added one later): revoking a verified
   * approval removes the entry, and presenting the same signature
   * again afterwards re-approves. Ed25519 signatures are
   * deterministic, so the same statement re-mints identical bytes.
   * A caller that needs a withdrawn vote to stay withdrawn must not
   * re-present its signature — or must track revocations itself.
   */
  approveSigned(
    signerId: string,
    signature: Buffer | Uint8Array,
    evidence?: string,
  ): void;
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
   * Number of distinct counted approvals whose latest entry is
   * signature-verified (`verified: true`) — the verified-only view of
   * {@link approvalCount}, with the same expiry semantics: an expired
   * verified approval stops counting exactly when it stops counting
   * for {@link approvalCount}. A plain `approve()` claim never counts
   * here; an in-place upgrade via `approveSigned()` (same signer,
   * still counting) moves the signer into this view without a fresh
   * timestamp. Pure read: no new snapshot field, so `snapshot()` /
   * {@link restoreQuorum} preserve it automatically — and, unlike
   * escrow-state-machine-ts (whose unsigned restore drops the flags),
   * this port's unsigned restore keeps `verified: true` flags exactly
   * as recorded, so a restored quorum reads the restored verified
   * count here: the flag is only as trustworthy as the snapshot
   * itself, so restore only snapshots you trust, or use the signed
   * envelope. Read by `dispatchArbitration` when its
   * `requireVerifiedApprovals` option is on; `hasQuorum()` /
   * {@link approvalCount} still report the full count, verified and
   * unverified alike.
   */
  verifiedApprovalCount(): number;
  /**
   * Signer ids whose approvals currently count *and* are
   * signature-verified, ordered by each signer's latest approval.
   * The verified-only view of {@link approvals} — same ordering,
   * same expiry exclusion, same restore caveat as
   * {@link verifiedApprovalCount}.
   */
  verifiedApprovals(): readonly string[];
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
  "signerPublicKeys",
  "statementContext",
]);

/**
 * Canonical approval statement a signer signs for `approveSigned()`:
 * the exact bytes `dataquest-quorum:approve:<signerId>` (UTF-8, no
 * trailing newline) when no context is given, or
 * `dataquest-quorum:approve:<signerId>:<statementContext>` when one
 * is. The `dataquest-quorum` domain keeps this statement distinct
 * from escrow-state-machine-ts's `escrow-quorum:approve:<signerId>`,
 * so a signature minted for an escrow quorum fails verification
 * here, and vice versa — the signed bytes differ, so verification
 * fails closed. The context segment binds the signature to one
 * arbitration: a signature minted for context A verifies only in a
 * quorum configured with context A — a context-less signature, or
 * one minted under a different context, has different bytes and
 * fails verification. Callers that configure a quorum with
 * `statementContext` must mint signatures with the same context
 * passed here; the quorum itself never accepts a per-call context
 * override, so a caller cannot talk a context-B quorum into
 * accepting a context-A signature by passing A at vote time.
 *
 * Shape guard: `signerId` must be a non-empty string of at most
 * {@link MAX_ACTOR_LENGTH} characters (256) — the same cap
 * `assertValidConfig` applies to signer ids — so a `null` that
 * slipped through, an empty id, or a number can never be minted into
 * a statement. An empty id could never belong to a real signer, and
 * a minted `"null"`/`""` statement that later got signed would be
 * indistinguishable from a real signer's in the audit trail. The
 * same bar applies to `statementContext` when given: a non-string,
 * empty, or overlong context throws
 * `invalid approval statement: statementContext must be …` instead
 * of being minted into a statement that could never verify.
 *
 * Separator guard: `:` is the reserved field separator of the
 * canonical statement, so neither `signerId` nor `statementContext`
 * may contain it — a `:` inside either field would let two different
 * (signer, context) pairs mint byte-identical statements
 * (`mod-1` + `x:y` and `mod-1:x` + `y` both read
 * `dataquest-quorum:approve:mod-1:x:y`), and one signature could
 * then be re-read as another signer's vote in another arbitration.
 * A `:` throws `invalid approval statement: … must not contain ":"`
 * instead of being minted. Legitimate ids and contexts use `-` or
 * `_` as their separator (e.g. `task-042-approve`).
 */
export function approvalStatement(
  signerId: string,
  statementContext?: string,
): Buffer {
  if (
    typeof signerId !== "string" ||
    signerId.length === 0 ||
    signerId.length > MAX_ACTOR_LENGTH
  )
    throw new Error(
      `invalid approval statement: signerId must be a non-empty string of at most ${MAX_ACTOR_LENGTH} characters, got ${JSON.stringify(signerId)}`,
    );
  if (signerId.includes(":"))
    throw new Error(
      `invalid approval statement: signerId must not contain ":", got ${JSON.stringify(signerId)}`,
    );
  if (
    statementContext !== undefined &&
    (typeof statementContext !== "string" ||
      statementContext.length === 0 ||
      statementContext.length > MAX_ACTOR_LENGTH)
  )
    throw new Error(
      `invalid approval statement: statementContext must be a non-empty string of at most ${MAX_ACTOR_LENGTH} characters, got ${JSON.stringify(statementContext)}`,
    );
  if (statementContext !== undefined && statementContext.includes(":"))
    throw new Error(
      `invalid approval statement: statementContext must not contain ":", got ${JSON.stringify(statementContext)}`,
    );
  const parts = [`dataquest-quorum:approve:${signerId}`];
  if (statementContext !== undefined) parts.push(statementContext);
  return Buffer.from(parts.join(":"), "utf8");
}

/**
 * Shared evidence guard for `approve()` and `approveSigned()`: evidence must be a
 * non-empty string and at most {@link MAX_EVIDENCE_LENGTH}
 * characters. Oversized evidence is rejected outright, never
 * truncated — truncation would change what the audit trail says the
 * evidence was — and the rejection happens before anything is
 * recorded, so a failed call leaves no residue in the log.
 */
function assertValidEvidence(evidence: string | undefined): void {
  if (evidence === undefined) return;
  if (typeof evidence !== "string" || evidence.length === 0)
    throw new Error("quorum approval evidence must be a non-empty string");
  if (evidence.length > MAX_EVIDENCE_LENGTH)
    throw new Error(
      `quorum approval evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${evidence.length}`,
    );
}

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
  const { threshold, signers, now, maxApprovalAgeMs, signerPublicKeys, statementContext } = config;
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
    if (s.includes(":"))
      throw new Error(
        `quorum signer id must not contain ":", got ${JSON.stringify(s)}`,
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
  if (
    statementContext !== undefined &&
    (typeof statementContext !== "string" ||
      statementContext.length === 0 ||
      statementContext.length > MAX_ACTOR_LENGTH)
  )
    throw new Error(
      `quorum statementContext must be a non-empty string of at most ${MAX_ACTOR_LENGTH} characters, got ${JSON.stringify(statementContext)}`,
    );
  if (statementContext !== undefined && statementContext.includes(":"))
    throw new Error(
      `quorum statementContext must not contain ":", got ${JSON.stringify(statementContext)}`,
    );
  if (signerPublicKeys !== undefined) {
    if (
      typeof signerPublicKeys !== "object" ||
      signerPublicKeys === null ||
      Array.isArray(signerPublicKeys)
    )
      throw new Error(
        "quorum signerPublicKeys must be an object keyed by signer id",
      );
    for (const [signerId, key] of Object.entries(signerPublicKeys)) {
      if (!seen.has(signerId))
        throw new Error(
          `quorum signerPublicKeys has a key for unknown signer: ${JSON.stringify(signerId)}`,
        );
      if (!(key instanceof KeyObject))
        throw new Error(
          `quorum signerPublicKeys[${JSON.stringify(signerId)}] must be a KeyObject`,
        );
      if (key.type !== "public" || key.asymmetricKeyType !== "ed25519")
        throw new Error(
          `quorum signerPublicKeys[${JSON.stringify(signerId)}] must be an Ed25519 public key`,
        );
    }
  }
}

interface TimedApproval {
  readonly signerId: string;
  readonly atMs: number;
  readonly evidence?: string;
  /** True only for entries recorded via `approveSigned()`. */
  readonly verified?: boolean;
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
  // Context bound into every signed statement this quorum verifies:
  // read once from the validated config, never from a per-call
  // argument, so a caller cannot override the binding at vote time.
  // `undefined` keeps the legacy signer-only statement.
  const statementContext = config.statementContext;
  // Defensive copy: a caller mutating its record after construction
  // must not silently re-key the quorum.
  const publicKeys = new Map<string, KeyObject>(
    Object.entries(config.signerPublicKeys ?? {}),
  );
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
    approve(signerId: string, evidence?: string): void {
      if (!signers.has(signerId))
        throw new Error(`unknown quorum signer: ${JSON.stringify(signerId)}`);
      assertValidEvidence(evidence);
      const current = latestBySigner().get(signerId);
      if (current !== undefined && isCounted(current)) return; // still counts — no-op, evidence unchanged
      log.push({
        signerId,
        atMs: resolveNow(),
        ...(evidence !== undefined ? { evidence } : {}),
      });
    },
    approveSigned(
      signerId: string,
      signature: Buffer | Uint8Array,
      evidence?: string,
    ): void {
      if (!signers.has(signerId))
        throw new Error(`unknown quorum signer: ${JSON.stringify(signerId)}`);
      const publicKey = publicKeys.get(signerId);
      if (publicKey === undefined)
        throw new Error(
          `quorum approveSigned: no public key registered for signer ${JSON.stringify(signerId)}`,
        );
      assertValidEvidence(evidence);
      // Buffer extends Uint8Array, so one check covers both shapes.
      if (!(signature instanceof Uint8Array))
        throw new Error(
          "quorum approveSigned: signature must be a Buffer or Uint8Array",
        );
      // The statement is built first so a malformed context fails
      // closed here with approvalStatement's own wording, before any
      // crypto runs or any state is touched.
      const statement = approvalStatement(signerId, statementContext);
      let ok = false;
      try {
        ok = verify(null, statement, publicKey, signature);
      } catch {
        ok = false;
      }
      if (!ok)
        throw new Error(
          `quorum signature verification failed for signer ${JSON.stringify(signerId)}`,
        );
      const current = latestBySigner().get(signerId);
      if (current !== undefined && isCounted(current)) {
        // Still counts: upgrade the entry in place — same timestamp,
        // same evidence, now verified. The approval happened when it
        // happened; the signature only proves it later.
        const idx = log.lastIndexOf(current);
        log[idx] = { ...current, verified: true };
        return;
      }
      log.push({
        signerId,
        atMs: resolveNow(),
        ...(evidence !== undefined ? { evidence } : {}),
        verified: true,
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
        if (log[i]!.signerId === signerId) log.splice(i, 1);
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
    verifiedApprovalCount(): number {
      return countedApprovals().filter((e) => e.verified === true).length;
    },
    verifiedApprovals(): readonly string[] {
      return countedApprovals()
        .filter((e) => e.verified === true)
        .map((e) => e.signerId);
    },
    approvalLog(): ReadonlyArray<ApprovalLogEntry> {
      return log.map((e) => ({
        signerId: e.signerId,
        at: new Date(e.atMs).toISOString(),
        ...(e.evidence !== undefined ? { evidence: e.evidence } : {}),
        ...(e.verified === true ? { verified: true as const } : {}),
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
          ...(e.evidence !== undefined ? { evidence: e.evidence } : {}),
          ...(e.verified === true ? { verified: true as const } : {}),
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
 * whose entries are exactly `{ signerId, at }` plus an optional
 * `evidence` and an optional `verified: true`, name a signer from the
 * snapshot's own signer list, carry a canonical-ISO timestamp, carry
 * an `evidence` that is present but not a non-empty string or is
 * longer than {@link MAX_EVIDENCE_LENGTH} characters, carry a
 * `verified` that is present but not `true`, are exact duplicates of
 * an earlier entry (same signer, same timestamp), or are out of record
 * order (timestamps must be non-decreasing).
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
      if (key !== "signerId" && key !== "at" && key !== "evidence" && key !== "verified")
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
    let evidence: string | undefined;
    if (entry.evidence !== undefined) {
      if (
        typeof entry.evidence !== "string" ||
        entry.evidence.length === 0 ||
        entry.evidence.length > MAX_EVIDENCE_LENGTH
      )
        fail(
          `${tag}: evidence must be a non-empty string of at most ${MAX_EVIDENCE_LENGTH} characters`,
        );
      evidence = entry.evidence as string;
    }
    let verified: true | undefined;
    if (entry.verified !== undefined) {
      if (entry.verified !== true)
        fail(`${tag}: verified must be true when present`);
      verified = true;
    }
    const pairKey = `${signerId}\u0000${at}`;
    if (seenPairs.has(pairKey))
      fail(
        `${tag}: duplicate approval entry for signer ${JSON.stringify(signerId)} at ${at}`,
      );
    seenPairs.add(pairKey);
    if (atMs < prevMs)
      fail(`${tag}: approvals must be in non-decreasing timestamp order`);
    prevMs = atMs;
    approvals.push({
      signerId,
      at,
      ...(evidence !== undefined ? { evidence } : {}),
      ...(verified === true ? { verified: true as const } : {}),
    });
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
 *  - an approval entry that is not exactly `{ signerId, at }` plus
 *    an optional `evidence` and an optional `verified: true`, names
 *    an unknown signer, carries a non-canonical-ISO timestamp, an
 *    invalid `evidence`, or a `verified` that is present but not
 *    `true`, is an exact duplicate of an earlier entry (same signer,
 *    same timestamp), or is out of record order (timestamps must be
 *    non-decreasing, the same bar this repo's snapshot parsers set)
 *
 * A `verified: true` flag recorded on an entry survives the restore
 * exactly as recorded — the plain snapshot carries no signature to
 * re-verify it against, so a forged flag restores silently, exactly
 * like any other rewritten field in the plain form; restore only
 * snapshots you trust (see {@link QuorumSnapshot}).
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
    ...(e.evidence !== undefined ? { evidence: e.evidence } : {}),
    ...(e.verified === true ? { verified: true as const } : {}),
  }));
  return buildQuorum(config, entries);
}

/**
 * Field-by-field difference between two quorum snapshots — the
 * governance-audit question ("who voted since the last snapshot I
 * stored, did the threshold move, was anyone revoked?") without
 * hand-written field compares that disagree about what counts as
 * an approval change. Every list is present only when non-empty
 * (an empty object is the identical case there).
 *
 * `approvalsAdded` / `approvalsRemoved` carry detached copies of
 * the entries that moved, in snapshot order; `approvalsModified`
 * carries the `b` version of an entry whose identity is unchanged
 * but whose content moved.
 */
export interface QuorumSnapshotDiff {
  /** Threshold moved (e.g. a 2-of-5 quorum re-chartered to 3-of-5). */
  thresholdChanged?: { from: number; to: number };
  /**
   * Signer set moved (a signer added or removed). Compared as a
   * set: `signers` is config order, not meaning, so a pure
   * reordering is not a change. `from` / `to` keep each snapshot's
   * own order.
   */
  signersChanged?: { from: string[]; to: string[] };
  /**
   * Expiry window moved (set, cleared, or changed value). Absent on
   * either side means "no window", so `undefined` -> a number is a
   * change, not a no-op.
   */
  maxApprovalAgeMsChanged?: {
    from: number | undefined;
    to: number | undefined;
  };
  /** Approval entries present in `b` but not in `a`. */
  approvalsAdded?: ApprovalLogEntry[];
  /** Approval entries present in `a` but not in `b`. */
  approvalsRemoved?: ApprovalLogEntry[];
  /**
   * Entries present in both snapshots under the same identity but
   * with different content. In practice this is the in-place
   * `verified` upgrade: `approveSigned()` on a still-counting
   * approval flips its flag without appending a new entry, so the
   * entry's identity (signer + timestamp) is unchanged while the
   * content moved — reporting it as an add plus a remove would
   * double-count one vote's proof arriving late. The `b` version
   * is reported.
   */
  approvalsModified?: ApprovalLogEntry[];
  /**
   * Master switch: true when any approval moved — added, removed,
   * or modified. Always present, so a caller can branch on this
   * one field without probing the three lists.
   */
  approvalsChanged: boolean;
}

/**
 * Compare two snapshots of a quorum and report what changed
 * between them — the governance-audit question ("who voted since
 * the last snapshot I stored, did the threshold move, was anyone
 * revoked?") without hand-written field compares that disagree
 * about what counts as an approval change.
 *
 * Dimensions compared, and only these: `threshold`, the `signers`
 * set, `maxApprovalAgeMs`, and the approval set. Only `v` is
 * deliberately not reported: the version is schema metadata, not
 * quorum state.
 *
 * An approval's identity is its signer id plus its timestamp
 * (`signerId` + `at`): the audit trail is append-only except for
 * revokes, so identity is stable across snapshots. That makes the
 * three approval cases fall out exactly once each: a fresh approval
 * is one added entry; a revoke removes the signer's entries; an
 * expired signer's re-approval appends a fresh entry while the old
 * one stays in the trail, so it is one added entry, not an
 * add-plus-remove pair; and an in-place `verified` upgrade (same
 * identity, flag flipped) is one modified entry, never an
 * add-plus-remove pair.
 *
 * Both inputs are validated first through the same strict shape
 * bar {@link restoreQuorum} applies (minus the config match — the
 * two snapshots may have been taken under different
 * configurations, that is the point of diffing them): a bad
 * snapshot throws `invalid quorum snapshot: …` instead of being
 * silently compared, and a malformed entry on either side fails
 * the whole diff.
 *
 * Pure: reads both snapshots, never mutates them, and the
 * returned entries are detached copies. This is a comparison, not
 * a lineage check — it does not verify that `b`'s log could have
 * been produced from `a`'s by legal approve/revoke steps (a quorum
 * log legitimately shrinks on revoke, so there is no append-only
 * invariant to enforce);
 * run a snapshot through `restoreQuorum` when the input itself is
 * untrusted.
 *
 *   const before = quorum.snapshot();
 *   quorum.approve("mod-3");
 *   diffQuorumSnapshots(before, quorum.snapshot());
 *   // { approvalsAdded: [{ signerId: "mod-3", at: "…" }],
 *   //   approvalsChanged: true }
 */
export function diffQuorumSnapshots(
  a: QuorumSnapshot,
  b: QuorumSnapshot,
): QuorumSnapshotDiff {
  const va = validateQuorumSnapshotShape(a);
  const vb = validateQuorumSnapshotShape(b);
  const diff: QuorumSnapshotDiff = { approvalsChanged: false };
  if (va.threshold !== vb.threshold) {
    diff.thresholdChanged = { from: va.threshold, to: vb.threshold };
  }
  const signerKey = (signers: readonly string[]): string =>
    JSON.stringify([...new Set(signers)].sort());
  if (signerKey(va.signers) !== signerKey(vb.signers)) {
    diff.signersChanged = { from: [...va.signers], to: [...vb.signers] };
  }
  if (va.maxApprovalAgeMs !== vb.maxApprovalAgeMs) {
    diff.maxApprovalAgeMsChanged = {
      from: va.maxApprovalAgeMs,
      to: vb.maxApprovalAgeMs,
    };
  }
  // Approval identity is signer + timestamp; content is the whole
  // entry (evidence / verified). Same identity with different
  // content is a modification, never an add-plus-remove pair.
  const approvalKey = (e: ApprovalLogEntry): string =>
    `${e.signerId}\u0000${e.at}`;
  const sameEntry = (x: ApprovalLogEntry, y: ApprovalLogEntry): boolean =>
    x.signerId === y.signerId &&
    x.at === y.at &&
    x.evidence === y.evidence &&
    x.verified === y.verified;
  const aByKey = new Map(va.approvals.map((e) => [approvalKey(e), e]));
  const bByKey = new Map(vb.approvals.map((e) => [approvalKey(e), e]));
  const added: ApprovalLogEntry[] = [];
  const removed: ApprovalLogEntry[] = [];
  const modified: ApprovalLogEntry[] = [];
  for (const [key, entry] of bByKey) {
    const before = aByKey.get(key);
    if (before === undefined) added.push({ ...entry });
    else if (!sameEntry(before, entry)) modified.push({ ...entry });
  }
  for (const [key, entry] of aByKey) {
    if (!bByKey.has(key)) removed.push({ ...entry });
  }
  if (added.length > 0) diff.approvalsAdded = added;
  if (removed.length > 0) diff.approvalsRemoved = removed;
  if (modified.length > 0) diff.approvalsModified = modified;
  diff.approvalsChanged =
    added.length > 0 || removed.length > 0 || modified.length > 0;
  return diff;
}

/**
 * Integrity-protected form of a {@link QuorumSnapshot}, produced by
 * {@link exportSignedQuorumSnapshot} and consumed by
 * {@link restoreSignedQuorumSnapshot} (see those functions for the
 * exact contract). Same envelope shape as the sibling
 * `TaskLifecycleSignedSnapshotEnvelope`, the
 * `PayoutEventDedupe` / `PayoutWebhookOutbox` signed snapshots,
 * and the rfc9421 `ReplayCache` signed snapshot.
 *
 * - `v`: envelope format version. Only `1` exists; restore rejects
 *   any other value (including a missing `v`) instead of guessing.
 * - `snapshot`: the wrapped {@link QuorumSnapshot}, exactly as
 *   `Quorum.snapshot()` produces it.
 * - `mac`: lowercase hex HMAC-SHA256 over the canonical JSON of
 *   `snapshot` (object keys sorted recursively, array order
 *   preserved) under the caller's secret — or, when `expiresAt`
 *   is present, over the canonical JSON of
 *   `{ expiresAt, snapshot }`, so the expiry timestamp is inside
 *   the MAC coverage and cannot be extended without the secret.
 * - `expiresAt`: optional canonical ISO-8601 UTC timestamp. When
 *   present the envelope restores only while `now <= expiresAt`
 *   (`now > expiresAt` is expired, checked after the MAC so a
 *   tampered `expiresAt` fails as a MAC mismatch first); absent
 *   means the envelope never expires, exactly as before this
 *   field existed — envelopes exported without it verify
 *   unchanged.
 *
 * Why this exists: the plain snapshot carries the full approval
 * audit trail, including the `verified: true` flags recorded by
 * `approveSigned()`, and nothing in it is authenticated — a
 * rewritten persisted snapshot could flip an unverified claim to
 * "verified", invent approvals, or drop a revocation, and the
 * unsigned {@link restoreQuorum} would still accept it as long as
 * the shape is valid (the flag survives an unsigned restore here
 * — see {@link QuorumSnapshot} — so a flipped flag restores
 * silently too). The envelope MAC covers the whole snapshot, so
 * any such rewrite fails closed at restore.
 *
 * The envelope carries no secret: the secret is caller configuration,
 * never persisted in the envelope, and the same secret must be
 * supplied at restore time. An envelope with any other field is
 * rejected, so a caller cannot smuggle extra data (including a
 * secret) past restore. The MAC is integrity protection only — it
 * proves the snapshot was not rewritten by anyone without the
 * secret — not confidentiality: the snapshot contents are plain
 * JSON, and the envelope itself is plain JSON. A caller that needs
 * the snapshot kept private must encrypt it separately; this
 * envelope does not. The envelope secret need not equal any
 * `auditSecret` or webhook secret (they protect different things
 * and are managed independently).
 */
export interface QuorumSignedSnapshotEnvelope {
  v: 1;
  snapshot: QuorumSnapshot;
  expiresAt?: string;
  mac: string;
}

/**
 * Options for {@link exportSignedQuorumSnapshot}: an optional
 * expiry for the envelope. Exactly one of `expiresAt` /
 * `maxAgeMs` may be set; `now` is only used with `maxAgeMs`. The
 * resolved timestamp is written into the envelope and covered by
 * its MAC, so it cannot be extended without the secret. An envelope
 * exported with neither option never expires. Unknown option keys
 * fail closed: a typo'd `expiry` is reported as itself instead of
 * silently producing a never-expiring envelope.
 */
export interface QuorumExportSignedSnapshotOptions {
  /**
   * Absolute expiry for the envelope, a canonical ISO-8601 UTC
   * timestamp string (`new Date(ms).toISOString()` form — exactly
   * what `Date.parse` round-trips). Mutually exclusive with
   * `maxAgeMs`.
   */
  expiresAt?: string;
  /**
   * Relative expiry in milliseconds from `now` (below): the
   * envelope's `expiresAt` is set to
   * `new Date(now + maxAgeMs).toISOString()`. Mutually exclusive
   * with `expiresAt`. Must be a positive finite number.
   */
  maxAgeMs?: number;
  /**
   * Clock override (milliseconds since the epoch) used only with
   * `maxAgeMs` to compute `expiresAt`; defaults to `Date.now()`.
   * Inject a fixed time for deterministic tests. Supplying it
   * without `maxAgeMs` is a configuration error — there is nothing
   * for it to compute.
   */
  now?: number;
}

/**
 * Options for {@link restoreSignedQuorumSnapshot}: the clock used
 * for the envelope-expiry check. Unknown option keys fail closed:
 * a typo'd clock used to fall back to `Date.now()` silently, so the
 * expiry check ran on wall-clock instead of the injected clock.
 */
export interface QuorumRestoreSignedSnapshotOptions {
  /**
   * Clock override (milliseconds since the epoch) for the
   * `expiresAt` check; defaults to `Date.now()`. An envelope is
   * expired only when `now > Date.parse(expiresAt)` — restoring at
   * exactly `expiresAt` still succeeds, the same inclusive
   * boundary the settlement webhook freshness window uses
   * (`now - at > maxAgeMs` fails).
   */
  now?: number;
}

/**
 * Canonical JSON for snapshot signing: object keys sorted
 * recursively, array order preserved, primitives via
 * `JSON.stringify`. A non-JSON value (notably `undefined`, which
 * `JSON.stringify` would silently drop) throws instead of being
 * silently normalized — a MAC computed over a silently altered
 * document would be worse than no MAC. Same semantics as the
 * sibling `canonicalJsonForSnapshot` in `src/settlementWebhook.ts`
 * and the escrow quorum's canonical form.
 */
function canonicalJsonForQuorumSignedSnapshot(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error(
        "Quorum: cannot canonicalize a non-finite number for snapshot signing",
      );
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJsonForQuorumSignedSnapshot(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalJsonForQuorumSignedSnapshot(record[key])}`,
      )
      .join(",")}}`;
  }
  throw new Error(
    `Quorum: cannot canonicalize a non-JSON value of type ${typeof value} for snapshot signing`,
  );
}

/**
 * Validate a signed-snapshot secret and return its bytes. A secret
 * is a non-empty string (UTF-8) or a non-empty `Buffer` — the same
 * input shapes as the sibling `PayoutEventDedupe` helper, and
 * deliberately without a length floor: this MAC is integrity
 * protection for a persisted snapshot, and the contract rejects
 * only an empty secret, so a shorter caller secret is the caller's
 * risk to take (use a long random secret; the envelope never
 * records how long it was). An empty or wrongly typed secret is a
 * caller-configuration error, thrown before any quorum state is
 * touched.
 */
function quorumSignedSnapshotSecretBytes(secret: unknown): Buffer {
  if (typeof secret === "string") {
    if (secret.length === 0)
      throw new Error(
        "Quorum: signed snapshot secret must not be empty",
      );
    return Buffer.from(secret, "utf8");
  }
  if (Buffer.isBuffer(secret)) {
    if (secret.length === 0)
      throw new Error(
        "Quorum: signed snapshot secret must not be empty",
      );
    return secret;
  }
  throw new Error(
    `Quorum: signed snapshot secret must be a non-empty string or Buffer, got ${typeof secret}`,
  );
}

/**
 * Allowlist of `QuorumExportSignedSnapshotOptions` keys. The set
 * must stay in lockstep with the interface; adding a field there
 * without adding it here makes the new option unusable.
 */
const QUORUM_SIGNED_SNAPSHOT_EXPORT_OPTION_FIELDS = new Set([
  "expiresAt",
  "maxAgeMs",
  "now",
]);

/**
 * Resolve the `expiresAt` for a signed quorum snapshot export from
 * `QuorumExportSignedSnapshotOptions`:
 * `expiresAt` must already be a canonical ISO-8601 UTC string,
 * `maxAgeMs` must be a positive finite number and is resolved
 * against `now` (default `Date.now()`), the two are mutually
 * exclusive, and `now` without `maxAgeMs` is a configuration error.
 * Returns `undefined` when the caller set neither (no expiry).
 * Mirrors the sibling `PayoutEventDedupe` resolver, same wording,
 * same bar.
 *
 * Unknown option keys fail closed: a typo'd `expiry` used to be
 * silently dropped, so the caller believed the envelope expired
 * in 2099 while it actually never expired. The scan runs before
 * any field is read, so a typo is reported as itself.
 */
function resolveQuorumSignedSnapshotExpiresAt(
  opts: QuorumExportSignedSnapshotOptions | undefined,
): string | undefined {
  if (opts === undefined) return undefined;
  if (typeof opts !== "object" || opts === null || Array.isArray(opts))
    throw new Error(
      "Quorum: exportSignedQuorumSnapshot options must be an object",
    );
  for (const key of Object.keys(opts)) {
    if (!QUORUM_SIGNED_SNAPSHOT_EXPORT_OPTION_FIELDS.has(key)) {
      throw new Error(
        `Quorum: exportSignedQuorumSnapshot: unknown option "${key}"`,
      );
    }
  }
  const { expiresAt, maxAgeMs, now } = opts;
  if (expiresAt !== undefined && maxAgeMs !== undefined)
    throw new Error(
      "Quorum: exportSignedQuorumSnapshot options must not combine expiresAt and maxAgeMs",
    );
  if (now !== undefined && maxAgeMs === undefined)
    throw new Error(
      "Quorum: exportSignedQuorumSnapshot option now is only used with maxAgeMs",
    );
  if (
    now !== undefined &&
    (typeof now !== "number" || !Number.isFinite(now))
  )
    throw new Error(
      "Quorum: exportSignedQuorumSnapshot option now must be a finite number of milliseconds since the epoch",
    );
  if (expiresAt !== undefined) {
    if (!isCanonicalIso(expiresAt))
      throw new Error(
        "Quorum: exportSignedQuorumSnapshot option expiresAt must be a canonical ISO-8601 UTC timestamp string",
      );
    return expiresAt;
  }
  if (maxAgeMs !== undefined) {
    if (
      typeof maxAgeMs !== "number" ||
      !Number.isFinite(maxAgeMs) ||
      maxAgeMs <= 0
    )
      throw new Error(
        "Quorum: exportSignedQuorumSnapshot option maxAgeMs must be a positive finite number",
      );
    return new Date((now ?? Date.now()) + maxAgeMs).toISOString();
  }
  return undefined;
}

/**
 * HMAC-SHA256 (hex) over the canonical JSON of a quorum snapshot —
 * or, when `expiresAt` is present, over the canonical JSON of
 * `{ expiresAt, snapshot }`, so the expiry timestamp is inside the
 * MAC coverage and cannot be extended without the secret. Envelopes
 * without `expiresAt` MAC exactly as before, so envelopes exported
 * before this field existed still verify.
 */
function computeQuorumSignedSnapshotMac(
  snapshot: QuorumSnapshot,
  secretBytes: Buffer,
  expiresAt?: string,
): string {
  const macInput =
    expiresAt === undefined ? snapshot : { expiresAt, snapshot };
  return createHmac("sha256", secretBytes)
    .update(canonicalJsonForQuorumSignedSnapshot(macInput), "utf8")
    .digest("hex");
}

/**
 * Compare two hex digests in constant time. `timingSafeEqual` throws
 * on length mismatch, and `Buffer.from(x, "hex")` silently drops
 * non-hex characters, so both guards are applied explicitly: non-hex
 * input, an odd-length digest, or a length mismatch is simply
 * `false`, never a throw — a forged digest shape must fail
 * verification, not crash the caller. Same helper as the sibling
 * `PayoutEventDedupe` one, quorum-scoped.
 */
function constantTimeHexEqual(
  expected: string,
  actual: string | undefined,
): boolean {
  if (actual === undefined) return false;
  if (
    expected.length !== actual.length ||
    expected.length % 2 !== 0 ||
    !/^[0-9a-fA-F]+$/.test(expected) ||
    !/^[0-9a-fA-F]+$/.test(actual)
  ) {
    return false;
  }
  const expectedBytes = Buffer.from(expected, "hex");
  const actualBytes = Buffer.from(actual, "hex");
  return (
    expectedBytes.length === actualBytes.length &&
    timingSafeEqual(expectedBytes, actualBytes)
  );
}

/**
 * Export a quorum's snapshot wrapped in an HMAC-signed envelope
 * (see {@link QuorumSignedSnapshotEnvelope}):
 * `{ v: 1, snapshot, mac }` where `mac` is HMAC-SHA256 over the
 * canonical JSON of the snapshot under `secret`. Persist the
 * envelope (plain JSON) before a restart and restore it with
 * {@link restoreSignedQuorumSnapshot} — a process that restarts
 * keeps its collected approvals, including which were
 * signature-verified, and anyone who rewrites the persisted file
 * without the secret is caught at restore instead of silently
 * forging a `verified: true` approval or inventing votes.
 *
 * The secret is never written into the envelope, and the envelope
 * is integrity protection only, not encryption: the snapshot
 * contents are plain JSON, so the secret must be kept where the
 * snapshot writer keeps its other signing-side secrets. An empty
 * secret is a caller-configuration error. The unsigned `snapshot()`
 * path is unchanged: this envelope is opt-in, and a caller that
 * never signs keeps the old trusted-configuration semantics.
 *
 * A `quorum` that is not a quorum-shaped object is rejected with a
 * named error before the secret is checked, so a mistyped argument
 * is reported as itself instead of dying as a bare `TypeError`
 * from the `snapshot()` call. Only the `snapshot()` method this
 * function actually calls is required, so a duck-typed quorum
 * still exports (same duck-type trade-off as
 * `dispatchArbitration`).
 *
 * `opts` optionally bounds the envelope's life
 * (see {@link QuorumExportSignedSnapshotOptions}): `expiresAt` (an
 * absolute canonical ISO-8601 UTC timestamp) or `maxAgeMs`
 * (relative to `opts.now`, default `Date.now()`). The timestamp
 * is written into the envelope and covered by the MAC, so it
 * cannot be extended without the secret; an envelope exported
 * with neither option never expires, exactly as before.
 */
export function exportSignedQuorumSnapshot(
  quorum: Quorum,
  secret: string | Buffer,
  opts?: QuorumExportSignedSnapshotOptions,
): QuorumSignedSnapshotEnvelope {
  if (
    quorum === null ||
    typeof quorum !== "object" ||
    typeof quorum.snapshot !== "function"
  ) {
    throw new Error(
      `Quorum: exportSignedQuorumSnapshot: quorum must be a Quorum, got ${quorum === null ? "null" : typeof quorum}`,
    );
  }
  const secretBytes = quorumSignedSnapshotSecretBytes(secret);
  const snapshot = quorum.snapshot();
  const expiresAt = resolveQuorumSignedSnapshotExpiresAt(opts);
  const mac = computeQuorumSignedSnapshotMac(snapshot, secretBytes, expiresAt);
  return expiresAt === undefined
    ? { v: 1, snapshot, mac }
    : { v: 1, snapshot, expiresAt, mac };
}

/**
 * Rebuild a quorum from a signed envelope produced by
 * {@link exportSignedQuorumSnapshot} (typically after a
 * `JSON.parse` of the persisted form), under `config` — pass the
 * same configuration the snapshot was taken from; the strict
 * config-match validation of {@link restoreQuorum} still applies
 * after the MAC check.
 *
 * Restore is fail-closed, with authenticity checked first: an
 * envelope with an unknown field (including a smuggled `secret`),
 * a version other than `1`, a malformed `mac`, or a MAC that does
 * not match the snapshot under `secret` throws a descriptive
 * configuration `Error` and no quorum is produced — a tampered
 * approval entry (including a flipped `verified` flag), a tampered
 * threshold/signer list, or a wrong secret all fail here, before
 * any snapshot parsing, so a tampered envelope can never partially
 * install. A MAC-valid envelope whose snapshot is itself malformed
 * then fails through the same strict snapshot validation as
 * {@link restoreQuorum}, again with no quorum produced. The MAC
 * comparison is constant-time over equal-length hex digests; a
 * wrong-length `mac` is rejected as malformed before comparison.
 *
 * When the envelope carries `expiresAt`, restore additionally
 * checks it after the MAC — so a tampered timestamp fails as a
 * MAC mismatch first, never as an expiry — and before any
 * snapshot parsing: the envelope is expired only when
 * `now > Date.parse(expiresAt)`, so restoring at exactly
 * `expiresAt` still succeeds, and an expired envelope throws a
 * descriptive `Error` with no quorum produced. `opts.now`
 * (milliseconds since the epoch, default `Date.now()`) injects
 * the clock for deterministic tests. An envelope without
 * `expiresAt` never expires.
 *
 * The unsigned `restoreQuorum()` and this signed restore do not
 * accept each other's input: an unsigned snapshot has no `mac`
 * (and fields where the envelope expects `snapshot`), and a signed
 * envelope has fields the unsigned path rejects — so a caller
 * cannot silently downgrade a signed restore to the
 * trusted-configuration path.
 *
 * Dataquest difference from escrow-state-machine-ts: this
 * port's unsigned `restoreQuorum()` already keeps `verified: true`
 * flags (see {@link QuorumSnapshot}), so the signed restore
 * delegates to it directly once the MAC and expiry check out —
 * the MAC is what makes the flag trustworthy here, not a
 * separate restore path.
 */
export function restoreSignedQuorumSnapshot(
  config: QuorumConfig,
  envelope: unknown,
  secret: string | Buffer,
  opts?: QuorumRestoreSignedSnapshotOptions,
): Quorum {
  // Unknown restore options fail closed: `now` is the only
  // legal key, and a typo'd clock used to fall back to `Date.now()`
  // silently — the expiry check then ran on wall-clock instead of the
  // injected clock. Checked before any field is consumed.
  if (opts !== undefined) {
    if (typeof opts !== "object" || opts === null || Array.isArray(opts)) {
      throw new Error(
        "Quorum: invalid signed snapshot envelope: restore options must be an object",
      );
    }
    for (const key of Object.keys(opts)) {
      if (key !== "now") {
        throw new Error(
          `Quorum: invalid signed snapshot envelope: unknown option "${key}"`,
        );
      }
    }
  }
  const secretBytes = quorumSignedSnapshotSecretBytes(secret);
  const fail = (detail: string): never => {
    throw new Error(
      `Quorum: invalid signed snapshot envelope: ${detail}`,
    );
  };
  if (
    typeof envelope !== "object" ||
    envelope === null ||
    Array.isArray(envelope)
  )
    fail("expected an object of the form { v: 1, snapshot, mac }");
  const record = envelope as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (
      key !== "v" &&
      key !== "snapshot" &&
      key !== "mac" &&
      key !== "expiresAt"
    )
      fail(`unknown field "${key}"`);
  }
  if (record.v !== 1)
    fail(
      `unsupported envelope version ${JSON.stringify(record.v) ?? String(record.v)} (expected 1)`,
    );
  const expiresAtRaw = record.expiresAt;
  let expiresAt: string | undefined;
  if (expiresAtRaw !== undefined) {
    if (typeof expiresAtRaw === "string" && isCanonicalIso(expiresAtRaw)) {
      expiresAt = expiresAtRaw;
    } else {
      fail("expiresAt must be a canonical ISO-8601 UTC timestamp string");
    }
  }
  const mac = record.mac;
  if (typeof mac !== "string" || !/^[0-9a-f]{64}$/.test(mac))
    throw new Error(
      "Quorum: invalid signed snapshot envelope: mac must be a 64-character lowercase hex HMAC-SHA256 digest",
    );
  const snapshot = record.snapshot;
  if (
    typeof snapshot !== "object" ||
    snapshot === null ||
    Array.isArray(snapshot)
  )
    fail('"snapshot" must be an object');
  const expectedMac = computeQuorumSignedSnapshotMac(
    snapshot as QuorumSnapshot,
    secretBytes,
    expiresAt,
  );
  if (!constantTimeHexEqual(expectedMac, mac))
    throw new Error(
      "Quorum: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong",
    );
  // MAC verified — now the expiry check, then the same strict
  // structural validation as restoreQuorum(). The flags survive
  // here because the MAC proves this snapshot was written by a
  // holder of the secret, so a `verified: true` in it was recorded
  // by a real approveSigned().
  if (expiresAt !== undefined) {
    const now = opts?.now ?? Date.now();
    if (typeof now !== "number" || !Number.isFinite(now))
      throw new Error(
        "Quorum: invalid signed snapshot envelope: restore option now must be a finite number of milliseconds since the epoch",
      );
    if (now > Date.parse(expiresAt))
      throw new Error(
        `Quorum: signed snapshot envelope expired at ${expiresAt}`,
      );
  }
  return restoreQuorum(config, snapshot);
}
