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
 * FAQ); a signature-verified variant is a listed follow-up, not part
 * of this module. Either way there is no key management and no DAO
 * governance. This module wires the *count* to the *dispatch*; it does
 * not make plain approvals cryptographic.
 */

import {
  TaskLifecycle,
  type DispatchOptions,
  type TaskState,
} from "./taskLifecycle.js";
import type { Quorum } from "./quorum.js";

/** The two arbitration outcomes the DISPUTED state can reach. */
export type ArbitrationOutcome = "approve" | "reject";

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
 *   `ARBITRATE_REJECT`), and a task constructed with
 *   `requireArbitrationEvidence: true` still refuses an unevidenced
 *   ruling. An invalid `evidence` (empty, non-string, overlong) throws
 *   before anything is appended.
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
 *
 * Validation is the dispatch's own: an invalid `at`/`actor`/
 * `evidence`/`idempotencyKey`/`expectedSeq` throws before anything is
 * appended. Note the guard ordering documented above — the quorum check
 * itself always runs before option validation, except for the
 * `expectedSeq` pre-check, which runs first by design.
 */
export type ArbitrationDispatchOptions = Pick<
  DispatchOptions,
  "at" | "actor" | "evidence" | "idempotencyKey" | "expectedSeq"
>;

const OUTCOME_EVENTS = {
  approve: "ARBITRATE_APPROVE",
  reject: "ARBITRATE_REJECT",
} as const;

/**
 * Dispatch an arbitration event only if the quorum has been reached.
 *
 * - Outcome must be `"approve"` or `"reject"`; anything else throws a
 *   caller error (nothing is dispatched).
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
 * - On success, dispatches `ARBITRATE_APPROVE` / `ARBITRATE_REJECT`
 *   and returns the new state.
 * - `opts` optionally forwards retry-safety metadata to that dispatch
 *   (see {@link ArbitrationDispatchOptions}): an injectable audit
 *   timestamp and/or actor, an arbitration-only `evidence` reference,
 *   an `idempotencyKey` that turns a repeated (e.g. timed-out)
 *   arbitration call into a pure no-op instead of an
 *   `invalid transition` failure, and/or an `expectedSeq`
 *   optimistic-concurrency guard. The key is consumed only on a
 *   successful dispatch — the quorum gate below runs first, so a
 *   below-threshold rejection never "uses up" the key and the caller
 *   can gather approvals and retry with the same key. Omitting `opts`
 *   keeps the exact historical behavior.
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
      `invalid arbitration outcome: ${JSON.stringify(outcome)} (expected "approve" or "reject")`,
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
  if (!quorum.hasQuorum()) {
    throw new Error(
      `arbitration requires quorum: ${quorum.approvalCount()}/${quorum.threshold} approvals`,
    );
  }
  return task.dispatch(event, opts);
}
