import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  TaskLifecycle,
  approvalStatement,
  createQuorum,
  dispatchArbitration,
  exportSignedQuorumSnapshot,
  restoreQuorum,
  restoreSignedQuorumSnapshot,
  type Quorum,
  type TaskLifecycleOptions,
} from "../src/index.js";

const SIGNERS = [
  "mod-1", "mod-2", "mod-3", "mod-4", "mod-5",
  "mod-6", "mod-7", "mod-8", "mod-9",
];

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

interface KeyPair {
  publicKey: import("node:crypto").KeyObject;
  privateKey: import("node:crypto").KeyObject;
}

function ed25519Keys(): KeyPair {
  return generateKeyPairSync("ed25519");
}

/** Mutable clock: the test sets `clock.current` to move time explicitly. */
function mutableClock(startMs: number): { now: () => number; current: number } {
  const clock = { now: () => clock.current, current: startMs };
  return clock;
}

/**
 * Quorum with Ed25519 keys registered for `keyedSigners`, plus a
 * mutable clock when one is passed. `keys` signs the canonical
 * statement for a signer.
 */
function keyedQuorum(
  threshold: number,
  keyedSigners: string[],
  extra: Record<string, unknown> = {},
) {
  const keys = new Map<string, KeyPair>();
  const signerPublicKeys: Record<string, import("node:crypto").KeyObject> = {};
  for (const id of keyedSigners) {
    const pair = ed25519Keys();
    keys.set(id, pair);
    signerPublicKeys[id] = pair.publicKey;
  }
  const quorum = createQuorum({
    threshold,
    signers: SIGNERS,
    signerPublicKeys,
    ...extra,
  });
  return { quorum, keys };
}

/** Sign the canonical approval statement for `signerId` with `pair`. */
function signApproval(pair: KeyPair, signerId: string): Buffer {
  return sign(null, approvalStatement(signerId), pair.privateKey);
}

describe("dispatchArbitration requireVerifiedApprovals", () => {
  it("dispatches when every counted vote is verified", () => {
    const task = toDisputed("arb-ver-1");
    const { quorum, keys } = keyedQuorum(2, ["mod-1", "mod-2"]);
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    quorum.approveSigned("mod-2", signApproval(keys.get("mod-2")!, "mod-2"));

    const state = dispatchArbitration(task, quorum, "approve", {
      requireVerifiedApprovals: true,
    });
    assert.equal(state, "APPROVED");
    const last = task.history[task.history.length - 1];
    assert.equal(last!.event, "ARBITRATE_APPROVE");
  });

  it("refuses when verified votes are short even though the plain count reaches the threshold", () => {
    const task = toDisputed("arb-ver-2");
    const { quorum, keys } = keyedQuorum(2, ["mod-1"]);
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    quorum.approve("mod-2"); // plain claim: counts for hasQuorum, not for the verified gate
    assert.equal(quorum.approvalCount(), 2);
    assert.equal(quorum.hasQuorum(), true);
    assert.equal(quorum.verifiedApprovalCount(), 1);
    const historyBefore = task.history.length;

    assert.throws(
      () =>
        dispatchArbitration(task, quorum, "approve", {
          requireVerifiedApprovals: true,
        }),
      /arbitration requires quorum: 1\/2 verified approvals/,
    );

    assert.equal(task.state, "DISPUTED");
    assert.equal(task.history.length, historyBefore);
  });

  it("dispatches when verified votes exactly reach the threshold among mixed votes", () => {
    const task = toDisputed("arb-ver-3");
    const { quorum, keys } = keyedQuorum(2, ["mod-1", "mod-3"]);
    quorum.approve("mod-2"); // plain claim first, in approval-time order
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    quorum.approveSigned("mod-3", signApproval(keys.get("mod-3")!, "mod-3"));

    const state = dispatchArbitration(task, quorum, "reject", {
      requireVerifiedApprovals: true,
    });
    assert.equal(state, "REJECTED");
    // The quorum's own read-only views are unchanged: they still
    // report the full count — the option changes only what the gate
    // requires, never what the quorum reports.
    assert.equal(quorum.approvalCount(), 3);
    assert.deepStrictEqual(quorum.approvals(), ["mod-2", "mod-1", "mod-3"]);
    assert.equal(quorum.verifiedApprovalCount(), 2);
    assert.deepStrictEqual(quorum.verifiedApprovals(), ["mod-1", "mod-3"]);
  });

  it("does not count an expired verified approval", () => {
    const clock = mutableClock(1_000);
    const task = toDisputed("arb-ver-4");
    const { quorum, keys } = keyedQuorum(2, ["mod-1", "mod-2"], {
      now: clock.now,
      maxApprovalAgeMs: 1_000,
    });
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    quorum.approveSigned("mod-2", signApproval(keys.get("mod-2")!, "mod-2"));
    // Both verified votes are inside the window: the gate passes.
    assert.equal(quorum.verifiedApprovalCount(), 2);

    // Past the window both stop counting — same expiry semantics as
    // hasQuorum(), and the plain gate agrees.
    clock.current = 2_001;
    assert.equal(quorum.verifiedApprovalCount(), 0);
    assert.equal(quorum.approvalCount(), 0);
    assert.equal(quorum.hasQuorum(), false);

    assert.throws(
      () =>
        dispatchArbitration(task, quorum, "approve", {
          requireVerifiedApprovals: true,
        }),
      /arbitration requires quorum: 0\/2 verified approvals/,
    );
    assert.equal(task.state, "DISPUTED");

    // A fresh verified vote after expiry restores the count.
    clock.current = 3_000;
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    quorum.approveSigned("mod-2", signApproval(keys.get("mod-2")!, "mod-2"));
    assert.equal(quorum.verifiedApprovalCount(), 2);
    assert.equal(
      dispatchArbitration(task, quorum, "approve", {
        requireVerifiedApprovals: true,
      }),
      "APPROVED",
    );
  });

  it("counts a plain claim upgraded in place by approveSigned", () => {
    const task = toDisputed("arb-ver-5");
    const { quorum, keys } = keyedQuorum(1, ["mod-1"]);
    quorum.approve("mod-1");
    assert.equal(quorum.verifiedApprovalCount(), 0);

    // The signature only proves the earlier approval; the entry keeps
    // its timestamp and becomes verified.
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    assert.equal(quorum.verifiedApprovalCount(), 1);
    assert.deepStrictEqual(quorum.verifiedApprovals(), ["mod-1"]);

    assert.equal(
      dispatchArbitration(task, quorum, "approve", {
        requireVerifiedApprovals: true,
      }),
      "APPROVED",
    );
  });

  it("does not count a revoked verified approval", () => {
    const task = toDisputed("arb-ver-6");
    const { quorum, keys } = keyedQuorum(2, ["mod-1", "mod-2"]);
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    quorum.approveSigned("mod-2", signApproval(keys.get("mod-2")!, "mod-2"));
    quorum.revoke("mod-2");
    assert.equal(quorum.verifiedApprovalCount(), 1);
    assert.deepStrictEqual(quorum.verifiedApprovals(), ["mod-1"]);

    assert.throws(
      () =>
        dispatchArbitration(task, quorum, "approve", {
          requireVerifiedApprovals: true,
        }),
      /arbitration requires quorum: 1\/2 verified approvals/,
    );
    assert.equal(task.state, "DISPUTED");
  });

  it("keeps the historical behavior when the option is omitted or false", () => {
    // Plain claims alone still approve: the default gate counts
    // verified and unverified approvals identically.
    const task = toDisputed("arb-ver-7");
    const quorum = createQuorum({ threshold: 2, signers: SIGNERS });
    quorum.approve("mod-1");
    quorum.approve("mod-2");

    assert.equal(dispatchArbitration(task, quorum, "approve"), "APPROVED");

    const task2 = toDisputed("arb-ver-7b");
    const quorum2 = createQuorum({ threshold: 2, signers: SIGNERS });
    quorum2.approve("mod-1");
    quorum2.approve("mod-2");
    assert.equal(
      dispatchArbitration(task2, quorum2, "reject", {
        requireVerifiedApprovals: false,
      }),
      "REJECTED",
    );
  });

  it("fails fast on a non-boolean option value", () => {
    const task = toDisputed("arb-ver-8");
    const { quorum, keys } = keyedQuorum(1, ["mod-1"]);
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));

    for (const bad of ["yes", 1, 0, null, {}, []]) {
      assert.throws(
        () =>
          dispatchArbitration(task, quorum, "approve", {
            requireVerifiedApprovals: bad as unknown as boolean,
          }),
        /invalid dispatchArbitration: requireVerifiedApprovals must be a boolean, got /,
      );
      // Fail-fast means the task is untouched even though the
      // quorum is reached.
      assert.equal(task.state, "DISPUTED");
    }
    // The bad values are reported before the gate: a below-threshold
    // quorum with a bad value reports the value error, not quorum.
    const short = createQuorum({ threshold: 5, signers: SIGNERS });
    assert.throws(
      () =>
        dispatchArbitration(task, short, "approve", {
          requireVerifiedApprovals: "yes" as unknown as boolean,
        }),
      /invalid dispatchArbitration: requireVerifiedApprovals must be a boolean, got string/,
    );
  });

  it("fails closed on a duck-typed quorum without the verified views", () => {
    const task = toDisputed("arb-ver-9");
    const quorum = createQuorum({ threshold: 1, signers: SIGNERS });
    quorum.approve("mod-1");
    // Only the three methods the plain gate reads survive.
    const duckTyped = {
      threshold: quorum.threshold,
      hasQuorum: quorum.hasQuorum.bind(quorum),
      approvalCount: quorum.approvalCount.bind(quorum),
      approvals: quorum.approvals.bind(quorum),
    };

    assert.throws(
      () =>
        dispatchArbitration(
          task,
          duckTyped as unknown as Quorum,
          "approve",
          { requireVerifiedApprovals: true },
        ),
      /invalid dispatchArbitration: quorum must provide verifiedApprovalCount\(\) and verifiedApprovals\(\) when requireVerifiedApprovals is set/,
    );
    assert.equal(task.state, "DISPUTED");

    // The same duck-typed quorum still dispatches under the plain gate.
    assert.equal(
      dispatchArbitration(task, duckTyped as unknown as Quorum, "approve"),
      "APPROVED",
    );
  });

  it("does not consume the idempotency key on a verified-gate rejection", () => {
    const task = toDisputed("arb-ver-10");
    const { quorum, keys } = keyedQuorum(2, ["mod-1", "mod-2"]);
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    quorum.approve("mod-2"); // plain claim: not enough verified votes

    assert.throws(
      () =>
        dispatchArbitration(task, quorum, "approve", {
          requireVerifiedApprovals: true,
          idempotencyKey: "arb-retry-1",
        }),
      /arbitration requires quorum: 1\/2 verified approvals/,
    );

    // Gather the missing verified vote and retry with the same key:
    // the key was never consumed, so the retry succeeds.
    quorum.approveSigned("mod-2", signApproval(keys.get("mod-2")!, "mod-2"));
    assert.equal(
      dispatchArbitration(task, quorum, "approve", {
        requireVerifiedApprovals: true,
        idempotencyKey: "arb-retry-1",
      }),
      "APPROVED",
    );
  });

  it("forwards the remaining opts to the dispatch without the flag", () => {
    // The flag is stripped before forwarding: the dispatch rejects
    // unknown option keys, so a leaked flag would surface here as
    // `invalid dispatch options: unknown option "requireVerifiedApprovals"`.
    const task = toDisputed("arb-ver-11");
    const { quorum, keys } = keyedQuorum(1, ["mod-1"]);
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));

    dispatchArbitration(task, quorum, "reject", {
      requireVerifiedApprovals: true,
      actor: "mod-1",
      evidence: "review-notes#42",
      idempotencyKey: "arb-opts-1",
    });
    const last = task.history[task.history.length - 1];
    assert.equal(last!.event, "ARBITRATE_REJECT");
    assert.equal(last!.actor, "mod-1");
    assert.equal(last!.evidence, "review-notes#42");
  });

  it("verified views read the restored flags after a restore (dataquest divergence from escrow)", () => {
    // Unlike escrow-state-machine-ts #1525, this port's unsigned
    // restore keeps `verified: true` flags exactly as recorded (see
    // src/quorum.ts: the plain snapshot is unauthenticated either
    // way, so the flag is only as trustworthy as the snapshot
    // itself). The verified-only gate therefore trusts a restored
    // quorum's flags — restore only snapshots you trust, or use the
    // signed envelope, which preserves the flags the same way with
    // the MAC proving they were written by a holder of the secret.
    const { quorum, keys } = keyedQuorum(1, ["mod-1"]);
    quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    assert.equal(quorum.verifiedApprovalCount(), 1);

    const config = {
      threshold: 1,
      signers: SIGNERS,
      signerPublicKeys: { "mod-1": keys.get("mod-1")!.publicKey },
    };
    const restored = restoreQuorum(config, quorum.snapshot());
    assert.equal(restored.approvalCount(), 1);
    assert.equal(restored.verifiedApprovalCount(), 1);
    assert.deepStrictEqual(restored.verifiedApprovals(), ["mod-1"]);

    const task = toDisputed("arb-ver-12");
    assert.equal(
      dispatchArbitration(task, restored, "approve", {
        requireVerifiedApprovals: true,
      }),
      "APPROVED",
    );

    // The signed-envelope restore preserves the flags the same way.
    const envelope = exportSignedQuorumSnapshot(quorum, "test-secret");
    const signedRestored = restoreSignedQuorumSnapshot(
      config,
      envelope,
      "test-secret",
    );
    assert.equal(signedRestored.verifiedApprovalCount(), 1);
    const task2 = toDisputed("arb-ver-12b");
    assert.equal(
      dispatchArbitration(task2, signedRestored, "reject", {
        requireVerifiedApprovals: true,
      }),
      "REJECTED",
    );

    // Re-earning the flag on a restored quorum is an in-place upgrade:
    // the count stays 1, no duplicate entry appears.
    restored.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
    assert.equal(restored.verifiedApprovalCount(), 1);
    assert.equal(restored.approvalLog().length, 1);
  });
});
