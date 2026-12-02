import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  TaskLifecycle,
  approvalStatement,
  createQuorum,
  dispatchArbitration,
  historyFromNdjson,
  historyToNdjson,
  parseHistory,
  settleArbitrationSplitCents,
  verifyHistoryChain,
  type Quorum,
  type TaskLifecycleOptions,
} from "../src/index.js";

/**
 * Quorum-gated arbitrated split (backlog #1541), the dataquest port of
 * escrow-state-machine-ts #1449: `dispatchArbitration(task, quorum,
 * "split", { split })` divides the task's quoted amount between the
 * worker and the refund and lands the task in the terminal
 * `SPLIT_SETTLED` state — the partial-settlement ruling the
 * approve/reject pair cannot express.
 *
 * Rules under test:
 *  - below threshold: throws `arbitration requires quorum: n/m
 *    approvals` and the task's state/history/idempotency keys are
 *    untouched (the same key still works once the quorum is reached)
 *  - a split without amounts, or with amounts that do not sum to the
 *    quote, is refused with the split's own error and consumes no key
 *  - malformed shares (negative, fractional, non-numeric, unknown
 *    field, overflowing sum) fail closed with shape/mismatch errors
 *  - split amounts on an approve/reject ruling are refused, and a
 *    split from a non-DISPUTED state throws `invalid transition`
 *  - a malformed split reports its shape error before the transition
 *    error (shape validation runs up front, like the other options)
 *  - the golden 70/30 split settles the task into SPLIT_SETTLED, a
 *    terminal state, and records the split verbatim on the audit
 *    entry under the hash chain
 *  - 100/0 and 0/100 boundary splits are legal; a zero-quote split
 *    divides nothing and still settles; a split with no quote on the
 *    last ACCEPT entry fails closed
 *  - the split is scoped through the quorum's `statementContext`:
 *    a vote minted for "…:approve" does not verify under a "…:split"
 *    quorum (no cross-outcome replay)
 *  - the same idempotencyKey retried (same split) is a pure no-op;
 *    the same key with a different split is a `dispatch conflict`
 *  - mutating the caller's split object after dispatch cannot rewrite
 *    the entry; snapshot and NDJSON round-trips preserve the split
 *  - the parsers reject a split on a non-split entry and a malformed
 *    split on a split entry; rewriting a split breaks the hash chain
 *  - `settleArbitrationSplitCents` is the pure settlement math:
 *    worker leg + full refund, conservation verdict, fail-fast inputs
 *  - the requireArbitrationEvidence gate covers the split ruling too
 */

const SIGNERS = ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5"];

/** Drive a task from DRAFT to DISPUTED, quoting `quoted` on ACCEPT. */
function toDisputed(
  id: string,
  // `null` means no quote on the ACCEPT entry (a plain `undefined`
  // would trigger the 106.3 default, so it cannot express "no quote").
  quoted: number | null = 106.3,
  opts?: TaskLifecycleOptions,
): TaskLifecycle {
  const t = new TaskLifecycle(id, opts);
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch(
    "ACCEPT",
    quoted === null
      ? { actor: "contributor" }
      : { actor: "contributor", quotedAmount: quoted },
  );
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("REJECT", { actor: "reviewer" });
  t.dispatch("DISPUTE", { actor: "contributor" });
  assert.equal(t.state, "DISPUTED");
  return t;
}

function quorum5(threshold = 5): Quorum {
  return createQuorum({ threshold, signers: SIGNERS });
}

function approveAll(q: Quorum, signers: string[]): void {
  for (const s of signers) q.approve(s);
}

/** 70/30 split of the golden 106.30 quote, in cents. */
const SPLIT_70_30 = { workerCents: 7441, refundCents: 3189 };

describe("ARBITRATE_SPLIT dispatch (backlog #1541)", () => {
  it("throws without quorum and leaves state/history untouched", () => {
    const t = toDisputed("split-q-1");
    const q = quorum5();
    approveAll(q, ["mod-1"]);
    const before = t.history.length;
    assert.throws(
      () => dispatchArbitration(t, q, "split", { split: SPLIT_70_30 }),
      /arbitration requires quorum: 1\/5 approvals/,
    );
    assert.equal(t.state, "DISPUTED");
    assert.equal(t.history.length, before);
    // The failed gating never consumed an idempotency key: the same
    // key still executes once the quorum is reached.
    approveAll(q, ["mod-2", "mod-3", "mod-4", "mod-5"]);
    const state = dispatchArbitration(t, q, "split", {
      split: SPLIT_70_30,
      idempotencyKey: "split-key-1",
      actor: "senior-moderator",
    });
    assert.equal(state, "SPLIT_SETTLED");
    assert.equal(t.history.length, before + 1);
    assert.equal(t.history[t.history.length - 1]!.event, "ARBITRATE_SPLIT");
  });

  it("split without amounts throws and leaves the task untouched", () => {
    const t = toDisputed("split-q-2");
    const q = quorum5();
    approveAll(q, SIGNERS);
    const before = t.history.length;
    assert.throws(
      () => dispatchArbitration(t, q, "split"),
      /split is required on ARBITRATE_SPLIT: the split amounts are the event/,
    );
    assert.equal(t.state, "DISPUTED");
    assert.equal(t.history.length, before);
  });

  it("split summing below the quote throws and consumes no key", () => {
    const t = toDisputed("split-q-3");
    const q = quorum5();
    approveAll(q, SIGNERS);
    const before = t.history.length;
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { workerCents: 7000, refundCents: 3000 },
          idempotencyKey: "split-key-3",
        }),
      /split amounts must equal the quoted amount: worker 7000 \+ refund 3000 = 10000 cents but the quote is 10630 cents/,
    );
    assert.equal(t.state, "DISPUTED");
    assert.equal(t.history.length, before);
    // The rejected split consumed nothing: the same key still
    // executes with the corrected division.
    assert.equal(
      dispatchArbitration(t, q, "split", {
        split: SPLIT_70_30,
        idempotencyKey: "split-key-3",
      }),
      "SPLIT_SETTLED",
    );
  });

  it("split summing above the quote throws", () => {
    const t = toDisputed("split-q-4");
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { workerCents: 8000, refundCents: 3189 },
        }),
      /split amounts must equal the quoted amount: worker 8000 \+ refund 3189 = 11189 cents but the quote is 10630 cents/,
    );
    assert.equal(t.state, "DISPUTED");
  });

  it("negative shares throw a shape error", () => {
    const t = toDisputed("split-q-5");
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { workerCents: -1, refundCents: 10631 },
        }),
      /invalid dispatch options: splitCents workerCents must be a non-negative safe integer number of cents, got -1/,
    );
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { workerCents: 10631, refundCents: -1 },
        }),
      /invalid dispatch options: splitCents refundCents must be a non-negative safe integer number of cents, got -1/,
    );
    assert.equal(t.state, "DISPUTED");
  });

  it("fractional and non-numeric shares throw a shape error", () => {
    const t = toDisputed("split-q-6");
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { workerCents: 7441.5, refundCents: 3188.5 },
        }),
      /invalid dispatch options: splitCents workerCents must be a non-negative safe integer number of cents, got 7441.5/,
    );
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: {
            workerCents: "7441" as unknown as number,
            refundCents: 3189,
          },
        }),
      /invalid dispatch options: splitCents workerCents must be a non-negative safe integer number of cents, got "7441"/,
    );
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { workerCents: 7441 } as unknown as {
            workerCents: number;
            refundCents: number;
          },
        }),
      /invalid dispatch options: splitCents refundCents must be a non-negative safe integer number of cents, got undefined/,
    );
    assert.equal(t.state, "DISPUTED");
  });

  it("an unknown field in the split object fails closed", () => {
    const t = toDisputed("split-q-7");
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { ...SPLIT_70_30, feeCents: 0 } as unknown as {
            workerCents: number;
            refundCents: number;
          },
        }),
      /invalid dispatch options: splitCents has unknown field "feeCents"/,
    );
    assert.equal(t.state, "DISPUTED");
  });

  it("an overflowing sum is rejected as a mismatch, not rounded", () => {
    const t = toDisputed("split-q-8");
    const q = quorum5();
    approveAll(q, SIGNERS);
    // Two safe-integer shares whose sum overflows MAX_SAFE_INTEGER:
    // the BigInt comparison rejects them as a mismatch instead of
    // silently rounding to a wrong total.
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: {
            workerCents: Number.MAX_SAFE_INTEGER,
            refundCents: Number.MAX_SAFE_INTEGER,
          },
        }),
      /split amounts must equal the quoted amount: worker 9007199254740991 \+ refund 9007199254740991 = 18014398509481982 cents but the quote is 10630 cents/,
    );
    assert.equal(t.state, "DISPUTED");
  });

  it("split amounts on an approve/reject outcome are rejected", () => {
    const t = toDisputed("split-q-9");
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.throws(
      () =>
        dispatchArbitration(t, q, "approve", {
          split: SPLIT_70_30,
        }),
      /invalid dispatch options: splitCents only allowed on ARBITRATE_SPLIT events, got ARBITRATE_APPROVE/,
    );
    assert.throws(
      () =>
        t.dispatch("ARBITRATE_REJECT", {
          splitCents: SPLIT_70_30,
        }),
      /invalid dispatch options: splitCents only allowed on ARBITRATE_SPLIT events, got ARBITRATE_REJECT/,
    );
    assert.equal(t.state, "DISPUTED");
  });

  it("split from a non-DISPUTED state throws invalid transition", () => {
    const t = new TaskLifecycle("split-q-10");
    t.dispatch("PUBLISH", { actor: "researcher" });
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.throws(
      () => dispatchArbitration(t, q, "split", { split: SPLIT_70_30 }),
      /invalid transition: ARBITRATE_SPLIT from OPEN/,
    );
    assert.equal(t.state, "OPEN");
  });

  it("a malformed split reports its shape error before the transition", () => {
    const t = new TaskLifecycle("split-q-11");
    t.dispatch("PUBLISH", { actor: "researcher" });
    const q = quorum5();
    approveAll(q, SIGNERS);
    // Shape validation runs up front, before the transition check —
    // the caller learns the split is malformed, not that the state
    // is wrong.
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { workerCents: -5, refundCents: 10635 },
        }),
      /invalid dispatch options: splitCents workerCents must be a non-negative safe integer number of cents, got -5/,
    );
    assert.equal(t.state, "OPEN");
  });

  it("a 70/30 split settles the task and records the split", () => {
    const t = toDisputed("split-q-12");
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.equal(
      dispatchArbitration(t, q, "split", {
        split: SPLIT_70_30,
        actor: "senior-moderator",
        evidence: "review-notes#42",
      }),
      "SPLIT_SETTLED",
    );
    assert.equal(t.state, "SPLIT_SETTLED");
    assert.equal(t.isTerminal, true);
    const entry = t.history[t.history.length - 1]!;
    assert.equal(entry.event, "ARBITRATE_SPLIT");
    assert.equal(entry.from, "DISPUTED");
    assert.equal(entry.to, "SPLIT_SETTLED");
    assert.deepEqual(entry.splitCents, SPLIT_70_30);
    assert.equal(entry.evidence, "review-notes#42");
    assert.equal(verifyHistoryChain(t.history), true);
  });

  it("100/0 and 0/100 boundary splits are legal", () => {
    const tFull = toDisputed("split-q-13a");
    const qFull = quorum5();
    approveAll(qFull, SIGNERS);
    assert.equal(
      dispatchArbitration(tFull, qFull, "split", {
        split: { workerCents: 10630, refundCents: 0 },
      }),
      "SPLIT_SETTLED",
    );
    const tNone = toDisputed("split-q-13b");
    const qNone = quorum5();
    approveAll(qNone, SIGNERS);
    assert.equal(
      dispatchArbitration(tNone, qNone, "split", {
        split: { workerCents: 0, refundCents: 10630 },
      }),
      "SPLIT_SETTLED",
    );
    assert.deepEqual(
      tNone.history[tNone.history.length - 1]!.splitCents,
      { workerCents: 0, refundCents: 10630 },
    );
  });

  it("a zero-balance split divides nothing and still settles", () => {
    const t = toDisputed("split-q-14", 0);
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.equal(
      dispatchArbitration(t, q, "split", {
        split: { workerCents: 0, refundCents: 0 },
      }),
      "SPLIT_SETTLED",
    );
    assert.deepEqual(t.history[t.history.length - 1]!.splitCents, {
      workerCents: 0,
      refundCents: 0,
    });
  });

  it("a split with no quote on the last ACCEPT fails closed", () => {
    const t = toDisputed("split-q-15", null);
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.throws(
      () => dispatchArbitration(t, q, "split", { split: SPLIT_70_30 }),
      /split requires a quote: ARBITRATE_SPLIT needs a quotedAmount on the last ACCEPT entry, got none/,
    );
    assert.equal(t.state, "DISPUTED");
  });

  it("a split-scoped quorum refuses an approve-minted vote", () => {
    const t = toDisputed("split-q-16");
    const keys = [generateKeyPairSync("ed25519"), generateKeyPairSync("ed25519")];
    const q = createQuorum({
      threshold: 2,
      signers: ["mod-1", "mod-2"],
      signerPublicKeys: {
        "mod-1": keys[0]!.publicKey,
        "mod-2": keys[1]!.publicKey,
      },
      statementContext: "task-042:split",
    });
    // A vote minted for the approve outcome does not verify under a
    // split-scoped quorum: no cross-outcome replay.
    const approveMinted = sign(
      null,
      approvalStatement("mod-1", "task-042:approve"),
      keys[0]!.privateKey,
    );
    assert.throws(
      () => q.approveSigned("mod-1", approveMinted),
      /quorum signature verification failed for signer "mod-1"/,
    );
    assert.equal(q.approvalCount(), 0);
    // Votes minted for the split outcome verify and gate the split.
    for (const [i, signer] of ["mod-1", "mod-2"].entries()) {
      const sig = sign(
        null,
        approvalStatement(signer, "task-042:split"),
        keys[i]!.privateKey,
      );
      q.approveSigned(signer, sig);
    }
    assert.equal(q.hasQuorum(), true);
    assert.equal(
      dispatchArbitration(t, q, "split", { split: SPLIT_70_30 }),
      "SPLIT_SETTLED",
    );
  });

  it("a repeated split with the same idempotency key is a pure no-op", () => {
    const t = toDisputed("split-q-17");
    const q = quorum5();
    approveAll(q, SIGNERS);
    const opts = {
      split: SPLIT_70_30,
      idempotencyKey: "split-key-17",
      actor: "senior-moderator",
    } as const;
    assert.equal(dispatchArbitration(t, q, "split", opts), "SPLIT_SETTLED");
    const afterFirst = t.history.length;
    assert.equal(dispatchArbitration(t, q, "split", opts), "SPLIT_SETTLED");
    assert.equal(t.history.length, afterFirst);
  });

  it("the same idempotency key with a different split is a conflict", () => {
    const t = toDisputed("split-q-18");
    const q = quorum5();
    approveAll(q, SIGNERS);
    dispatchArbitration(t, q, "split", {
      split: SPLIT_70_30,
      idempotencyKey: "split-key-18",
      actor: "senior-moderator",
    });
    // The dedupe check runs before the transition check, so the
    // conflict surfaces even though the task is terminal now — the
    // key is bound to the first division, not to any split.
    assert.throws(
      () =>
        dispatchArbitration(t, q, "split", {
          split: { workerCents: 5000, refundCents: 5630 },
          idempotencyKey: "split-key-18",
          actor: "senior-moderator",
        }),
      /dispatch conflict: idempotency key "split-key-18" was already used for ARBITRATE_SPLIT, got ARBITRATE_SPLIT/,
    );
    assert.equal(t.history.length, 8);
  });

  it("mutating the caller's split object cannot rewrite the entry", () => {
    const t = toDisputed("split-q-19");
    const q = quorum5();
    approveAll(q, SIGNERS);
    const split = { ...SPLIT_70_30 };
    assert.equal(
      dispatchArbitration(t, q, "split", { split }),
      "SPLIT_SETTLED",
    );
    split.workerCents = 1;
    split.refundCents = 10629;
    assert.deepEqual(
      t.history[t.history.length - 1]!.splitCents,
      SPLIT_70_30,
    );
    assert.equal(verifyHistoryChain(t.history), true);
  });

  it("snapshot and NDJSON round-trips preserve the split", () => {
    const t = toDisputed("split-q-20");
    const q = quorum5();
    approveAll(q, SIGNERS);
    dispatchArbitration(t, q, "split", {
      split: SPLIT_70_30,
      idempotencyKey: "split-key-20",
    });
    const restored = TaskLifecycle.fromJSON(
      JSON.parse(JSON.stringify(t.toJSON())) as never,
    );
    assert.equal(restored.state, "SPLIT_SETTLED");
    assert.deepEqual(
      restored.history[restored.history.length - 1]!.splitCents,
      SPLIT_70_30,
    );
    assert.equal(verifyHistoryChain(restored.history), true);
    // The consumed key stays bound to the split: a retry with a
    // different division conflicts after restore too.
    const q2 = quorum5();
    approveAll(q2, SIGNERS);
    assert.throws(
      () =>
        dispatchArbitration(restored, q2, "split", {
          split: { workerCents: 5000, refundCents: 5630 },
          idempotencyKey: "split-key-20",
        }),
      /dispatch conflict: idempotency key "split-key-20" was already used for ARBITRATE_SPLIT, got ARBITRATE_SPLIT/,
    );
    const ndjson = historyToNdjson(t.history);
    const reparsed = historyFromNdjson(ndjson);
    assert.deepEqual(reparsed, parseHistory(t.history));
    assert.deepEqual(
      reparsed[reparsed.length - 1]!.splitCents,
      SPLIT_70_30,
    );
  });

  it("the parser rejects splitCents on a non-split entry", () => {
    const t = toDisputed("split-q-21");
    const q = quorum5();
    approveAll(q, SIGNERS);
    dispatchArbitration(t, q, "split", { split: SPLIT_70_30 });
    const tampered = JSON.parse(JSON.stringify(t.history)) as never[];
    const accept = tampered[1] as unknown as Record<string, unknown>;
    accept.splitCents = { ...SPLIT_70_30 };
    assert.throws(
      () => parseHistory(tampered),
      /splitCents only allowed on ARBITRATE_SPLIT entries/,
    );
  });

  it("the parser rejects a malformed splitCents on a split entry", () => {
    const t = toDisputed("split-q-22");
    const q = quorum5();
    approveAll(q, SIGNERS);
    dispatchArbitration(t, q, "split", { split: SPLIT_70_30 });
    const tampered = JSON.parse(JSON.stringify(t.history)) as never[];
    const splitEntry = tampered[tampered.length - 1] as unknown as Record<
      string,
      unknown
    >;
    splitEntry.splitCents = { workerCents: 7441.5, refundCents: 3188.5 };
    assert.throws(
      () => parseHistory(tampered),
      /splitCents workerCents must be a non-negative safe integer number of cents, got 7441.5/,
    );
  });

  it("rewriting a split breaks the hash chain", () => {
    const t = toDisputed("split-q-23");
    const q = quorum5();
    approveAll(q, SIGNERS);
    dispatchArbitration(t, q, "split", { split: SPLIT_70_30 });
    const tampered = JSON.parse(JSON.stringify(t.history)) as never[];
    const splitEntry = tampered[tampered.length - 1] as unknown as Record<
      string,
      unknown
    >;
    // Same total, different division: the chain must catch it —
    // splitCents is inside the canonical entry bytes.
    splitEntry.splitCents = { workerCents: 5000, refundCents: 5630 };
    assert.equal(verifyHistoryChain(tampered), false);
  });

  it("requireArbitrationEvidence also gates the split ruling", () => {
    const t = toDisputed("split-q-24", 106.3, {
      requireArbitrationEvidence: true,
    });
    const q = quorum5();
    approveAll(q, SIGNERS);
    assert.throws(
      () => dispatchArbitration(t, q, "split", { split: SPLIT_70_30 }),
      /arbitration evidence required: dispatch\("ARBITRATE_SPLIT"\) requires a non-empty evidence reference when requireArbitrationEvidence is enabled/,
    );
    assert.equal(t.state, "DISPUTED");
    assert.equal(
      dispatchArbitration(t, q, "split", {
        split: SPLIT_70_30,
        evidence: "review-notes#42",
      }),
      "SPLIT_SETTLED",
    );
    assert.equal(
      t.history[t.history.length - 1]!.evidence,
      "review-notes#42",
    );
  });
});

describe("settleArbitrationSplitCents (backlog #1541)", () => {
  it("settles the golden 70/30 split with conservation", () => {
    assert.deepEqual(
      settleArbitrationSplitCents({ grossCents: 10630, workerCents: 7441 }),
      {
        grossCents: 10630,
        workerCents: 7441,
        refundCents: 3189,
        balanced: true,
      },
    );
  });

  it("a zero worker share settles cleanly as a full refund", () => {
    assert.deepEqual(
      settleArbitrationSplitCents({ grossCents: 10630, workerCents: 0 }),
      {
        grossCents: 10630,
        workerCents: 0,
        refundCents: 10630,
        balanced: true,
      },
    );
  });

  it("a worker share above the gross throws", () => {
    assert.throws(
      () =>
        settleArbitrationSplitCents({
          grossCents: 10630,
          workerCents: 10631,
        }),
      /invalid settleArbitrationSplitCents: workerCents must not exceed grossCents, got workerCents 10631 and grossCents 10630/,
    );
  });

  it("invalid inputs fail fast", () => {
    assert.throws(
      () => settleArbitrationSplitCents(null as never),
      /invalid settleArbitrationSplitCents: inputs must be an object \{ grossCents, workerCents \}, got null/,
    );
    assert.throws(
      () =>
        settleArbitrationSplitCents({
          grossCents: 10630,
          workerCents: 7441,
          feeCents: 0,
        } as never),
      /invalid settleArbitrationSplitCents: inputs has unknown field "feeCents"/,
    );
    assert.throws(
      () =>
        settleArbitrationSplitCents({ grossCents: -1, workerCents: 0 }),
      /invalid settleArbitrationSplitCents: grossCents must be a non-negative safe integer number of cents, got -1/,
    );
    assert.throws(
      () =>
        settleArbitrationSplitCents({
          grossCents: 10630,
          workerCents: 7441.5,
        }),
      /invalid settleArbitrationSplitCents: workerCents must be a non-negative safe integer number of cents, got 7441.5/,
    );
  });
});
