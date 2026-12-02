import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  createQuorum,
  dispatchArbitration,
  type Quorum,
  type TaskLifecycleOptions,
} from "../src/index.js";

/**
 * Quorum-gated arbitration dispatch (backlog #1509): `dispatchArbitration`
 * refuses to rule on a DISPUTED task until the M-of-N quorum is reached,
 * then forwards ARBITRATE_APPROVE / ARBITRATE_REJECT / ARBITRATE_SPLIT
 * with the caller's audit metadata — the dataquest mirror of
 * escrow-state-machine-ts's `src/arbitration.ts`.
 *
 * Rules under test:
 *  - below threshold: throws `arbitration requires quorum: n/m
 *    approvals` and the task's state/history/idempotency keys are
 *    untouched (the same key still works once the quorum is reached)
 *  - at threshold: "approve" lands APPROVED, "reject" lands REJECTED
 *  - the same idempotencyKey retried (same payload) is a pure no-op;
 *    the same key with different evidence is a `dispatch conflict`
 *  - expectedSeq is checked BEFORE the quorum gate: a stale seq
 *    reports the conflict even with a below-threshold quorum, and a
 *    matching seq passes through to a successful dispatch
 *  - invalid outcome / foreign task / foreign quorum throw caller
 *    errors, never bare TypeErrors
 *  - a reached quorum does not override the state machine: ruling
 *    from a non-DISPUTED task still throws `invalid transition`
 *  - evidence is forwarded verbatim onto the ruling's audit entry,
 *    and the requireArbitrationEvidence gate still refuses an
 *    unevidenced ruling through this entry point
 */

/** Drive a task from DRAFT to DISPUTED, with optional ctor options. */
function toDisputed(id: string, opts?: TaskLifecycleOptions): TaskLifecycle {
  const t = new TaskLifecycle(id, opts);
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch("ACCEPT", { actor: "contributor" });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("REJECT", { actor: "reviewer" });
  t.dispatch("DISPUTE", { actor: "contributor" });
  assert.equal(t.state, "DISPUTED");
  return t;
}

const SIGNERS = ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5"];

function quorum5(threshold = 5): Quorum {
  return createQuorum({ threshold, signers: SIGNERS });
}

function approveAll(q: Quorum, signers: string[]): void {
  for (const s of signers) q.approve(s);
}

test("below threshold: throws and the task is untouched, key unconsumed", () => {
  const t = toDisputed("arb-q-1");
  const q = quorum5();
  approveAll(q, ["mod-1"]);
  const before = t.history.length;
  assert.throws(
    () => dispatchArbitration(t, q, "approve"),
    /arbitration requires quorum: 1\/5 approvals/,
  );
  assert.equal(t.state, "DISPUTED");
  assert.equal(t.history.length, before);
  // The failed gating never consumed an idempotency key: the same key
  // still executes once the quorum is reached.
  approveAll(q, ["mod-2", "mod-3", "mod-4", "mod-5"]);
  const state = dispatchArbitration(t, q, "approve", {
    idempotencyKey: "arb-key-1",
    actor: "senior-moderator",
  });
  assert.equal(state, "APPROVED");
  assert.equal(t.history.length, before + 1);
  assert.equal(t.history[t.history.length - 1]!.event, "ARBITRATE_APPROVE");
});

test("at threshold: approve lands APPROVED, reject lands REJECTED", () => {
  const tApprove = toDisputed("arb-q-2a");
  const qApprove = quorum5();
  approveAll(qApprove, SIGNERS);
  assert.equal(dispatchArbitration(tApprove, qApprove, "approve"), "APPROVED");
  assert.equal(tApprove.state, "APPROVED");

  const tReject = toDisputed("arb-q-2b");
  const qReject = quorum5();
  approveAll(qReject, SIGNERS);
  assert.equal(dispatchArbitration(tReject, qReject, "reject"), "REJECTED");
  assert.equal(tReject.state, "REJECTED");
});

test("the same idempotencyKey retried is a pure no-op", () => {
  const t = toDisputed("arb-q-3");
  const q = quorum5();
  approveAll(q, SIGNERS);
  const opts = {
    idempotencyKey: "arb-key-3",
    actor: "senior-moderator",
    evidence: "review-notes#42",
  } as const;
  assert.equal(dispatchArbitration(t, q, "approve", opts), "APPROVED");
  const afterFirst = t.history.length;
  assert.equal(dispatchArbitration(t, q, "approve", opts), "APPROVED");
  assert.equal(t.history.length, afterFirst);
});

test("the same idempotencyKey with different evidence is a conflict", () => {
  const t = toDisputed("arb-q-4");
  const q = quorum5();
  approveAll(q, SIGNERS);
  dispatchArbitration(t, q, "approve", {
    idempotencyKey: "arb-key-4",
    actor: "senior-moderator",
    evidence: "review-notes#42",
  });
  const afterFirst = t.history.length;
  assert.throws(
    () =>
      dispatchArbitration(t, q, "approve", {
        idempotencyKey: "arb-key-4",
        actor: "senior-moderator",
        evidence: "review-notes#43",
      }),
    /dispatch conflict: idempotency key "arb-key-4" was already used for ARBITRATE_APPROVE, got ARBITRATE_APPROVE/,
  );
  assert.equal(t.history.length, afterFirst);
});

test("expectedSeq conflict is checked before the quorum gate", () => {
  const t = toDisputed("arb-q-5");
  const q = quorum5();
  approveAll(q, ["mod-1"]); // 1/5 — below threshold
  const seq = t.history.length;
  // A stale seq reports the conflict, not the quorum error.
  assert.throws(
    () => dispatchArbitration(t, q, "approve", { expectedSeq: seq - 1 }),
    new RegExp(
      `dispatch conflict: expected seq ${seq - 1} but task is at seq ${seq}`,
    ),
  );
  assert.equal(t.state, "DISPUTED");
  assert.equal(t.history.length, seq);
  // A malformed expectedSeq is also reported before the quorum gate.
  assert.throws(
    () =>
      dispatchArbitration(t, q, "approve", {
        expectedSeq: -1,
      }),
    /invalid dispatch options: expectedSeq must be a non-negative integer, got -1/,
  );
  // A matching seq passes the pre-check and reaches the quorum gate.
  assert.throws(
    () => dispatchArbitration(t, q, "approve", { expectedSeq: seq }),
    /arbitration requires quorum: 1\/5 approvals/,
  );
});

test("expectedSeq match plus reached quorum dispatches", () => {
  const t = toDisputed("arb-q-6");
  const q = quorum5();
  approveAll(q, SIGNERS);
  const seq = t.history.length;
  assert.equal(
    dispatchArbitration(t, q, "reject", { expectedSeq: seq }),
    "REJECTED",
  );
  assert.equal(t.history.length, seq + 1);
});

test("invalid outcome and foreign task/quorum throw caller errors", () => {
  const t = toDisputed("arb-q-7");
  const q = quorum5();
  approveAll(q, SIGNERS);
  assert.throws(
    () =>
      dispatchArbitration(
        t,
        q,
        "release" as unknown as "approve",
      ),
    /invalid arbitration outcome: "release" \(expected "approve", "reject", or "split"\)/,
  );
  assert.throws(
    () =>
      dispatchArbitration(
        { state: "DISPUTED" } as unknown as TaskLifecycle,
        q,
        "approve",
      ),
    /invalid dispatchArbitration: task must be a TaskLifecycle, got object/,
  );
  assert.throws(
    () => dispatchArbitration(t, null as unknown as Quorum, "approve"),
    /invalid dispatchArbitration: quorum must be a Quorum, got null/,
  );
  assert.throws(
    () =>
      dispatchArbitration(
        t,
        { hasQuorum: () => true } as unknown as Quorum,
        "approve",
      ),
    /invalid dispatchArbitration: quorum must be a Quorum, got object/,
  );
  assert.equal(t.state, "DISPUTED");
});

test("a reached quorum does not override the state machine", () => {
  const t = new TaskLifecycle("arb-q-8");
  t.dispatch("PUBLISH", { actor: "researcher" }); // OPEN, not DISPUTED
  const q = quorum5();
  approveAll(q, SIGNERS);
  assert.equal(q.hasQuorum(), true);
  assert.throws(
    () => dispatchArbitration(t, q, "approve"),
    /invalid transition: ARBITRATE_APPROVE from OPEN/,
  );
  assert.equal(t.state, "OPEN");
  assert.equal(t.history.length, 1);
});

test("evidence is forwarded verbatim onto the ruling entry", () => {
  const t = toDisputed("arb-q-9");
  const q = quorum5();
  approveAll(q, SIGNERS);
  dispatchArbitration(t, q, "approve", {
    actor: "senior-moderator",
    evidence: "review-notes#42",
  });
  const entry = t.history[t.history.length - 1]!;
  assert.equal(entry.event, "ARBITRATE_APPROVE");
  assert.equal(entry.actor, "senior-moderator");
  assert.equal(entry.evidence, "review-notes#42");
});

test("requireArbitrationEvidence still refuses an unevidenced ruling", () => {
  const t = toDisputed("arb-q-10", { requireArbitrationEvidence: true });
  const q = quorum5();
  approveAll(q, SIGNERS);
  const before = t.history.length;
  assert.throws(
    () => dispatchArbitration(t, q, "approve"),
    /arbitration evidence required: dispatch\("ARBITRATE_APPROVE"\) requires a non-empty evidence reference when requireArbitrationEvidence is enabled/,
  );
  assert.equal(t.state, "DISPUTED");
  assert.equal(t.history.length, before);
  assert.equal(
    dispatchArbitration(t, q, "approve", { evidence: "review-notes#42" }),
    "APPROVED",
  );
});
