/**
 * Wiring between the M-of-N approval quorum and the task lifecycle.
 *
 * `createQuorum` (src/quorum.ts) models only the counting rule — who has
 * approved — with no knowledge of the task. This module is the caller-side
 * orchestration that gates the arbitration transitions on that count:
 * arbitration dispatch requires the quorum to be reached, otherwise the
 * task is left completely untouched.
 *
 * Honesty note: by default the quorum records caller-trust approvals
 * (plain `approve()` performs no signature verification — see README
 * FAQ); `approveSigned()` verifies Ed25519 signatures when the caller
 * registers public keys in `QuorumConfig.signerPublicKeys`, and the
 * opt-in `opts.requireVerifiedApprovals` (backlog #1536) gates the
 * dispatch on verified votes only. Either way there is no key
 * management and no DAO governance, and a verified vote proves only
 * that the signer held the key — signature authenticity, not
 * arbitration fairness. This module wires the *count* to the
 * dispatch; it does not make plain approvals cryptographic.
 */

import {
  TaskLifecycle,
  type ArbitrationSplitCents,
  type DispatchOptions,
  type TaskState,
} from "./taskLifecycle.js";
import type { Quorum } from "./quorum.js";

/** The three arbitration outcomes the DISPUTED state can reach. */
export type ArbitrationOutcome = "approve" | "reject" | "split";

/**
 * Audit metadata forwarded to the arbitration dispatch.
 *
 * The same injectable timestamp (`at`) and caller-asserted actor
 * (`actor`) the plain `TaskLifecycle.dispatch` accepts (see
 * {@link DispatchOptions}) — plus the retry-safety fields:
 *
 * - `evidence`: the arbitration-only evidence reference, forwarded
 *   verbatim. The dispatch's own arbitration-only validation still
 *   applies (evidence on a non-arbitration event is impossible here —
 *   this module only ever dispatches `ARBITRATE_APPROVE` /
 *   `ARBITRATE_REJECT` / `ARBITRATE_SPLIT`), and a task constructed with
 *   `requireArbitrationEvidence: true` still refuses an unevidenced
 *   ruling. An invalid `evidence` (empty, non-string, overlong) throws
 *   before anything is appended.
 * - `split`: the arbitrated division for outcome `"split"` only
 *   (`{ workerCents, refundCents }`, whole integer cents — see
 *   {@link ArbitrationSplitCents}). Forwarded to the dispatch as its
 *   `splitCents` option, so the dispatch's own validation applies:
 *   required on `ARBITRATE_SPLIT`, rejected on any other event, and
 *   the two shares must sum exactly to the quote on the last `ACCEPT`
 *   entry (BigInt-compared). Carrying `split` with outcome `"approve"`
 *   or `"reject"` throws the dispatch's split-scope error before
 *   anything is appended; omitting it with outcome `"split"` throws
 *   the dispatch's split-required error. The object is copied by the
 *   dispatch, so mutating it afterwards cannot rewrite the entry.
 * - `idempotencyKey`: a duplicate key makes a repeated arbitration
 *   dispatch a pure no-op (returns the current state, appends nothing).
 *   The key is consumed only when the arbitration dispatch itself
 *   succeeds: a quorum-gated rejection throws before the task is ever
 *   touched, so the caller can gather approvals and retry with the same
 *   key without it being "used up".
 * - `expectedSeq`: optimistic-concurrency guard. It is checked here
 *   *before* the quorum gate — a stale seq raises
 *   `dispatch conflict: expected seq <n> but task is at seq <m>`
 *   instead of the quorum error, so a caller that re-reads the task
 *   can retry with the fresh seq. A conflict is a pure rejection (no
 *   mutation, no key consumed). The dispatch re-checks the same guard
 *   after the gate, so a seq that moved between the two checks still
 *   fails loudly instead of advancing a state the caller never saw.
 * - `requireVerifiedApprovals`: gate on signature-verified votes only
 *   (backlog #1536, mirroring escrow-state-machine-ts #1525). When
 *   `true`, the quorum gate re-counts using the quorum's verified-only
 *   view (`verifiedApprovalCount()` / `verifiedApprovals()` — same
 *   expiry semantics as `hasQuorum()`) instead of `hasQuorum()` /
 *   `approvalCount()` / `approvals()`: a below-threshold verified count
 *   throws `arbitration requires quorum: <verified>/<threshold>
 *   verified approvals` and the task is left untouched, and a
 *   below-threshold rejection never consumes the `idempotencyKey`
 *   (same as the plain gate). `hasQuorum()` / `approvalCount()` /
 *   `approvals()` keep reporting the full count — the option changes
 *   only what the gate requires, never what the quorum reports. A
 *   duck-typed quorum without `verifiedApprovalCount()` /
 *   `verifiedApprovals()` fails closed under this option instead of
 *   being trusted on its plain count. Default `false` / omitted: the
 *   historical behavior — verified and unverified approvals count
 *   identically. The flag is consumed here and never forwarded to the
 *   task dispatch (the dispatch rejects unknown option keys).
 *   Verified means the signer held the key: it is signature
 *   authenticity, not arbitration fairness, and it says nothing about
 *   whether the outcome is just. Unlike escrow, this port's unsigned
 *   restore keeps `verified: true` flags exactly as recorded, so a
 *   restored quorum reads the restored verified count — the flag is
 *   only as trustworthy as the snapshot itself (see
 *   {@link QuorumSnapshot}).
 *
 * Validation is the dispatch's own: an invalid `at`/`actor`/
 * `evidence`/`idempotencyKey`/`expectedSeq` throws before anything is
 * appended. Note the guard ordering documented above — the quorum check
 * itself always runs before option validation, except for the
 * `expectedSeq` pre-check, which runs first by design, and the
 * `requireVerifiedApprovals` type check, which runs before either gate
 * (a non-boolean value reports its own error whatever the quorum
 * state, because the value decides which gate runs at all).
 */
export type ArbitrationDispatchOptions = Pick<
  DispatchOptions,
  "at" | "actor" | "evidence" | "idempotencyKey" | "expectedSeq"
> & {
  requireVerifiedApprovals?: boolean;
  /**
   * Arbitrated division for outcome `"split"` only, forwarded to the
   * dispatch as its `splitCents` option (see the `split` bullet in the
   * module docs above). Carrying it with `"approve"` / `"reject"`,
   * or omitting it with `"split"`, is refused by the dispatch.
   */
  split?: ArbitrationSplitCents;
};

const OUTCOME_EVENTS = {
  approve: "ARBITRATE_APPROVE",
  reject: "ARBITRATE_REJECT",
  split: "ARBITRATE_SPLIT",
} as const;

/**
 * Dispatch an arbitration event only if the quorum has been reached.
 *
 * - Outcome must be `"approve"`, `"reject"`, or `"split"`; anything
 *   else throws a caller error (nothing is dispatched). Outcome
 *   `"split"` additionally requires `opts.split` — the arbitrated
 *   division — and `"approve"` / `"reject"` refuse it; the dispatch
 *   enforces both, so a mismatched combination reports the
 *   dispatch's own error (split-required or split-scope) with the
 *   task untouched.
 * - `task` must be a `TaskLifecycle` and `quorum` a `Quorum` (an object
 *   with `hasQuorum()` / `approvalCount()` / `approvals()`); anything
 *   else throws `invalid dispatchArbitration: …` — a null or foreign
 *   object at the arbitration entry used to die as a bare `TypeError`
 *   (`reading 'dispatch'` / `reading 'hasQuorum'`), never as a caller
 *   error. The shape guard runs after the outcome validation above
 *   and before the quorum gate below, so an invalid outcome still
 *   reports its own error first and a below-threshold quorum still
 *   reports its own error for a well-formed task/quorum pair. The
 *   guard reads only the three `Quorum` methods this function itself
 *   calls, so a duck-typed quorum with exactly that surface still
 *   passes; anything missing a method fails here instead of crashing
 *   mid-message.
 * - `expectedSeq` (when given) is checked before the quorum gate: a
 *   stale seq throws `dispatch conflict: expected seq <n> but task is
 *   at seq <m>` (the same wording the dispatch itself uses), and a
 *   malformed value throws `invalid dispatch options: …`. The task is
 *   left untouched either way.
 * - If `quorum.hasQuorum()` is false, throws
 *   `arbitration requires quorum: <approvals>/<threshold> approvals` and
 *   the task's state and history are left unchanged — the failed gating
 *   never touches the audit log, and never consumes an idempotency key.
 *   With `opts.requireVerifiedApprovals: true` the same shape is
 *   re-counted on verified votes only (`verifiedApprovalCount()` /
 *   `verifiedApprovals()`): a below-threshold verified count throws
 *   `arbitration requires quorum: <verified>/<threshold> verified
 *   approvals` instead. This module writes no quorum note onto the
 *   audit entry (unlike escrow-state-machine-ts, which appends one):
 *   `opts` carries no `note` field, so there is no note in which a
 *   plain signer could be listed — the gate, not a note, is what
 *   distinguishes verified from plain votes here.
 * - On success, dispatches `ARBITRATE_APPROVE` / `ARBITRATE_REJECT` /
 *   `ARBITRATE_SPLIT` and returns the new state — `APPROVED` /
 *   `REJECTED`, or `SPLIT_SETTLED` for a split (a terminal state: the
 *   quote is fully divided, worker share paid and remainder refunded,
 *   so nothing stays payable).
 * - `opts` optionally forwards retry-safety metadata to that dispatch
 *   (see {@link ArbitrationDispatchOptions}): an injectable audit
 *   timestamp and/or actor, an arbitration-only `evidence` reference,
 *   an `idempotencyKey` that turns a repeated (e.g. timed-out)
 *   arbitration call into a pure no-op instead of an
 *   `invalid transition` failure, and/or an `expectedSeq`
 *   optimistic-concurrency guard. For outcome `"split"`, `opts.split`
 *   is forwarded as the dispatch's `splitCents` (the dispatch
 *   validates it: required, split-only, shares summing to the quote).
 *   The key is consumed only on a
 *   successful dispatch — the quorum gate below runs first, so a
 *   below-threshold rejection never "uses up" the key and the caller
 *   can gather approvals and retry with the same key. Omitting `opts`
 *   keeps the exact historical behavior. `requireVerifiedApprovals`
 *   is consumed by the gate and never forwarded to the dispatch.
 *
 * Outcome scoping: unlike escrow-state-machine-ts, this repo's quorum
 * has no structured `statementScope` — votes are bound to one
 * arbitration through the `statementContext` string (see
 * `src/quorum.ts`): configure the quorum with e.g.
 * `"task-042:split"` and a signature minted under `"task-042:approve"`
 * fails verification under it, so a vote minted for a full approval
 * cannot be replayed as a vote for a split (and vice versa). The
 * context is caller configuration, not something this function can
 * inspect — a quorum built without one binds its votes to the signer
 * only, exactly as for approve/reject.
 *
 * The task's own transition rules still apply: calling from a state
 * other than DISPUTED fails with the usual `invalid transition` error —
 * a reached quorum does not override the state machine.
 */
export function dispatchArbitration(
  task: TaskLifecycle,
  quorum: Quorum,
  outcome: ArbitrationOutcome,
  opts?: ArbitrationDispatchOptions,
): TaskState {
  const event = OUTCOME_EVENTS[outcome];
  if (event === undefined) {
    throw new Error(
      `invalid arbitration outcome: ${JSON.stringify(outcome)} (expected "approve", "reject", or "split")`,
    );
  }
  if (!(task instanceof TaskLifecycle)) {
    throw new Error(
      `invalid dispatchArbitration: task must be a TaskLifecycle, got ${task === null ? "null" : typeof task}`,
    );
  }
  if (
    quorum === null ||
    typeof quorum !== "object" ||
    typeof quorum.hasQuorum !== "function" ||
    typeof quorum.approvalCount !== "function" ||
    typeof quorum.approvals !== "function"
  ) {
    throw new Error(
      `invalid dispatchArbitration: quorum must be a Quorum, got ${quorum === null ? "null" : typeof quorum}`,
    );
  }
  // Verified-only gate (backlog #1536): the option decides which gate
  // runs, so a non-boolean value is validated fail-fast before either
  // gate — a below-threshold quorum with a bad value reports the value
  // error, not the quorum error. The check sits after the shape guard
  // above and before the expectedSeq pre-check below.
  const requireVerified = opts?.requireVerifiedApprovals;
  if (
    requireVerified !== undefined &&
    typeof requireVerified !== "boolean"
  ) {
    throw new Error(
      `invalid dispatchArbitration: requireVerifiedApprovals must be a boolean, got ${typeof requireVerified}`,
    );
  }
  // expectedSeq pre-check (backlog #1509): the optimistic-concurrency
  // guard runs before the quorum gate, so a caller that pinned the seq
  // it read learns the task moved on instead of being told it lacks
  // votes. The dispatch re-checks the same guard after the gate, so a
  // seq that moved in between still fails loudly. A conflict is a pure
  // rejection: no mutation, no key consumed, no listener notified. The
  // seq of a task is its history length (entries are numbered from 1,
  // so the length IS the last entry's seq; empty history = 0).
  if (opts?.expectedSeq !== undefined) {
    if (
      typeof opts.expectedSeq !== "number" ||
      !Number.isInteger(opts.expectedSeq) ||
      opts.expectedSeq < 0
    ) {
      throw new Error(
        `invalid dispatch options: expectedSeq must be a non-negative integer, got ${String(opts.expectedSeq)}`,
      );
    }
    if (opts.expectedSeq !== task.history.length) {
      throw new Error(
        `dispatch conflict: expected seq ${opts.expectedSeq} but task is at seq ${task.history.length}`,
      );
    }
  }
  if (requireVerified === true) {
    // Verified-only gate: the threshold is re-counted on
    // signature-verified votes only, with the same expiry semantics as
    // hasQuorum() (the quorum's own verified views share the counted
    // set) — the plain gate is skipped entirely, so a below-threshold
    // verified count reports the verified error even when the plain
    // count would also fail. A duck-typed quorum without those views
    // fails closed here instead of being trusted on its plain count.
    if (
      typeof quorum.verifiedApprovalCount !== "function" ||
      typeof quorum.verifiedApprovals !== "function"
    ) {
      throw new Error(
        "invalid dispatchArbitration: quorum must provide verifiedApprovalCount() and verifiedApprovals() when requireVerifiedApprovals is set",
      );
    }
    const verifiedCount = quorum.verifiedApprovalCount();
    if (verifiedCount < quorum.threshold) {
      throw new Error(
        `arbitration requires quorum: ${verifiedCount}/${quorum.threshold} verified approvals`,
      );
    }
  } else if (!quorum.hasQuorum()) {
    throw new Error(
      `arbitration requires quorum: ${quorum.approvalCount()}/${quorum.threshold} approvals`,
    );
  }
  // `requireVerifiedApprovals` is consumed by the gate above and never
  // forwarded: the dispatch rejects unknown option keys, so strip it
  // before forwarding the rest. `split` is forwarded under the
  // dispatch's own name, `splitCents` (the dispatch validates it:
  // required on ARBITRATE_SPLIT, refused elsewhere). An empty
  // remainder forwards as `undefined` to preserve the exact no-opts
  // call shape.
  const {
    requireVerifiedApprovals: _requireVerifiedApprovals,
    split,
    ...forwardOpts
  } = opts ?? {};
  const dispatchOpts: DispatchOptions =
    split === undefined
      ? forwardOpts
      : { ...forwardOpts, splitCents: split };
  return task.dispatch(
    event,
    Object.keys(dispatchOpts).length === 0 ? undefined : dispatchOpts,
  );
}
