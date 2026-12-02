import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import {
  TaskLifecycle,
  approvalStatement,
  createQuorum,
  dispatchArbitration,
  restoreQuorum,
  MAX_EVIDENCE_LENGTH,
  type QuorumConfig,
} from "../src/index.js";

/**
 * Signature-verified quorum approvals (backlog #1524), the dataquest
 * port of escrow-state-machine-ts's `approveSigned()` (backlog #987)
 * plus its `statementContext` binding: Ed25519 public keys registered
 * in `QuorumConfig.signerPublicKeys`, votes collected with
 * `approveSigned()` over the canonical statement
 * `dataquest-quorum:approve:<signerId>` (or
 * `dataquest-quorum:approve:<signerId>:<statementContext>` when a
 * context is configured), log entries marked `verified: true`.
 *
 * Rules under test:
 *  - the canonical statement pins the exact bytes, in the
 *    `dataquest-quorum` domain — an escrow-domain signature never
 *    verifies here (cross-repo replay rejected)
 *  - a valid signature counts and the log/snapshot mark the entry
 *    `verified: true`; evidence rides along when given
 *  - a wrong key, a tampered statement, a cross-signer signature, or
 *    a signature minted under another (or no) context is rejected
 *    and records nothing
 *  - `approveSigned` without a registered key, or for an unknown
 *    signer, throws a caller error
 *  - misconfigured keys fail fast at construction (non-KeyObject, a
 *    private key, a non-Ed25519 public key, a key for an unknown
 *    signer, a non-object record), as do a bad `statementContext`
 *    and unknown config fields
 *  - verified and unverified approvals count identically toward the
 *    threshold; plain `approve()` is unchanged (no flag, still
 *    counts, idempotent)
 *  - a valid signature upgrades a still-counting unverified approval
 *    in place (same timestamp, now verified); after expiry it appends
 *    a fresh verified entry
 *  - snapshot / restore round-trips (JSON included) retain the
 *    `verified` flag and the evidence; malformed flags/evidence in a
 *    snapshot fail closed; keys are never in a snapshot
 *  - revoke drops a verified vote; re-presenting the same signature
 *    afterwards re-approves (no revoked-signature tombstone in this
 *    port — see `Quorum.approveSigned`)
 *  - a verified quorum gates `dispatchArbitration` exactly like an
 *    unverified one
 */

const SIGNERS = [
  "mod-1",
  "mod-2",
  "mod-3",
  "mod-4",
  "mod-5",
  "mod-6",
  "mod-7",
  "mod-8",
  "mod-9",
];

/** Deterministic clock: each call returns the next value from `ticks`. */
function scriptedClock(ticks: number[]): () => number {
  let i = 0;
  return () => ticks[Math.min(i++, ticks.length - 1)]!;
}

/** Mutable clock: the test sets `clock.current` to move time explicitly. */
function mutableClock(startMs: number): { now: () => number; current: number } {
  const clock = { now: () => clock.current, current: startMs };
  return clock;
}

interface KeyPair {
  publicKey: KeyObject;
  privateKey: KeyObject;
}

function ed25519Keys(): KeyPair {
  return generateKeyPairSync("ed25519");
}

/** Quorum with Ed25519 keys registered for the given signers. */
function keyedQuorum(
  threshold: number,
  keyedSigners: string[],
  extra: Record<string, unknown> = {},
) {
  const keys = new Map<string, KeyPair>();
  const signerPublicKeys: Record<string, KeyObject> = {};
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
  } as QuorumConfig);
  return { quorum, keys };
}

/** Sign the canonical approval statement for `signerId` with `pair`. */
function signApproval(
  pair: KeyPair,
  signerId: string,
  statementContext?: string,
): Buffer {
  return sign(null, approvalStatement(signerId, statementContext), pair.privateKey);
}

/** Drive a task from DRAFT to DISPUTED. */
function toDisputed(id: string): TaskLifecycle {
  const t = new TaskLifecycle(id);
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

test("approvalStatement pins the exact canonical bytes", () => {
  assert.equal(
    approvalStatement("mod-1").toString("utf8"),
    "dataquest-quorum:approve:mod-1",
  );
  assert.equal(
    approvalStatement("mod-1", "task-042:approve").toString("utf8"),
    "dataquest-quorum:approve:mod-1:task-042:approve",
  );
  assert.notEqual(
    approvalStatement("mod-1").toString("utf8"),
    approvalStatement("mod-2").toString("utf8"),
  );
  // The domain differs from escrow's, so the two statements can never
  // collide even for the same signer id.
  assert.notEqual(
    approvalStatement("mod-1").toString("utf8"),
    "escrow-quorum:approve:mod-1",
  );
});

test("approvalStatement rejects a malformed signer id or context", () => {
  assert.throws(
    () => approvalStatement(""),
    /invalid approval statement: signerId must be a non-empty string/,
  );
  assert.throws(
    () => approvalStatement(42 as unknown as string),
    /invalid approval statement: signerId must be a non-empty string/,
  );
  assert.throws(
    () => approvalStatement("mod-1", ""),
    /invalid approval statement: statementContext must be a non-empty string/,
  );
  assert.throws(
    () => approvalStatement("mod-1", "x".repeat(257)),
    /invalid approval statement: statementContext must be a non-empty string/,
  );
});

test("valid signature counts and the log marks the entry verified", () => {
  const { quorum, keys } = keyedQuorum(2, ["mod-1", "mod-2"], {
    now: scriptedClock([1_000, 2_000]),
  });
  quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
  quorum.approveSigned("mod-2", signApproval(keys.get("mod-2")!, "mod-2"));
  assert.equal(quorum.approvalCount(), 2);
  assert.equal(quorum.hasQuorum(), true);
  assert.deepStrictEqual(quorum.approvals(), ["mod-1", "mod-2"]);
  assert.deepStrictEqual(quorum.approvalLog(), [
    { signerId: "mod-1", at: new Date(1_000).toISOString(), verified: true },
    { signerId: "mod-2", at: new Date(2_000).toISOString(), verified: true },
  ]);
});

test("valid signature with evidence records evidence and verified", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  quorum.approveSigned(
    "mod-1",
    signApproval(keys.get("mod-1")!, "mod-1"),
    "review-notes#42",
  );
  assert.deepStrictEqual(quorum.approvalLog(), [
    {
      signerId: "mod-1",
      at: new Date(1_000).toISOString(),
      evidence: "review-notes#42",
      verified: true,
    },
  ]);
  assert.deepStrictEqual(quorum.snapshot().approvals, [
    {
      signerId: "mod-1",
      at: new Date(1_000).toISOString(),
      evidence: "review-notes#42",
      verified: true,
    },
  ]);
});

test("signature from an unregistered key is rejected and records nothing", () => {
  const { quorum } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  const stranger = ed25519Keys();
  assert.throws(
    () => quorum.approveSigned("mod-1", signApproval(stranger, "mod-1")),
    /quorum signature verification failed for signer "mod-1"/,
  );
  assert.equal(quorum.approvalCount(), 0);
  assert.deepStrictEqual(quorum.approvalLog(), []);
});

test("signature over a tampered statement is rejected and records nothing", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  const pair = keys.get("mod-1")!;
  const tampered = sign(
    null,
    Buffer.from("dataquest-quorum:approve:mod-1:tampered", "utf8"),
    pair.privateKey,
  );
  assert.throws(
    () => quorum.approveSigned("mod-1", tampered),
    /quorum signature verification failed for signer "mod-1"/,
  );
  assert.equal(quorum.approvalCount(), 0);
  assert.deepStrictEqual(quorum.approvalLog(), []);
});

test("signature for another signer is rejected", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1", "mod-2"], {
    now: scriptedClock([1_000]),
  });
  // mod-2's key over mod-2's statement, presented as mod-1's vote.
  const cross = signApproval(keys.get("mod-2")!, "mod-2");
  assert.throws(
    () => quorum.approveSigned("mod-1", cross),
    /quorum signature verification failed for signer "mod-1"/,
  );
  assert.equal(quorum.approvalCount(), 0);
});

test("mod-1's statement signed with mod-2's key is rejected", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1", "mod-2"], {
    now: scriptedClock([1_000]),
  });
  const wrongKey = signApproval(keys.get("mod-2")!, "mod-1");
  assert.throws(
    () => quorum.approveSigned("mod-1", wrongKey),
    /quorum signature verification failed for signer "mod-1"/,
  );
  assert.equal(quorum.approvalCount(), 0);
});

test("approveSigned without a registered public key throws", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  assert.throws(
    () =>
      quorum.approveSigned("mod-2", signApproval(keys.get("mod-1")!, "mod-2")),
    /quorum approveSigned: no public key registered for signer "mod-2"/,
  );
  assert.equal(quorum.approvalCount(), 0);
});

test("approveSigned for an unknown signer throws the unknown-signer error", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  assert.throws(
    () =>
      quorum.approveSigned(
        "mod-99",
        signApproval(keys.get("mod-1")!, "mod-99"),
      ),
    /unknown quorum signer: "mod-99"/,
  );
});

test("approveSigned rejects a non-Buffer signature before verifying", () => {
  const { quorum } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  assert.throws(
    () =>
      quorum.approveSigned(
        "mod-1",
        "not-a-signature" as unknown as Buffer,
      ),
    /quorum approveSigned: signature must be a Buffer or Uint8Array/,
  );
  assert.equal(quorum.approvalCount(), 0);
  assert.deepStrictEqual(quorum.approvalLog(), []);
});

test("approveSigned rejects invalid evidence and records nothing", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  const pair = keys.get("mod-1")!;
  assert.throws(
    () =>
      quorum.approveSigned(
        "mod-1",
        signApproval(pair, "mod-1"),
        "",
      ),
    /quorum approval evidence must be a non-empty string/,
  );
  assert.throws(
    () =>
      quorum.approveSigned(
        "mod-1",
        signApproval(pair, "mod-1"),
        "x".repeat(MAX_EVIDENCE_LENGTH + 1),
      ),
    new RegExp(
      `quorum approval evidence must be at most ${MAX_EVIDENCE_LENGTH} characters`,
    ),
  );
  assert.equal(quorum.approvalCount(), 0);
  assert.deepStrictEqual(quorum.approvalLog(), []);
});

test("construction rejects a non-KeyObject public key", () => {
  const bogus = { type: "public" };
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        signerPublicKeys: { "mod-1": bogus as unknown as KeyObject },
      }),
    /quorum signerPublicKeys\["mod-1"\] must be a KeyObject/,
  );
});

test("construction rejects a private key", () => {
  const pair = ed25519Keys();
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        signerPublicKeys: { "mod-1": pair.privateKey },
      }),
    /quorum signerPublicKeys\["mod-1"\] must be an Ed25519 public key/,
  );
});

test("construction rejects a non-Ed25519 public key", () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        signerPublicKeys: { "mod-1": rsa.publicKey },
      }),
    /quorum signerPublicKeys\["mod-1"\] must be an Ed25519 public key/,
  );
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        signerPublicKeys: { "mod-1": ec.publicKey },
      }),
    /quorum signerPublicKeys\["mod-1"\] must be an Ed25519 public key/,
  );
});

test("construction rejects a key for an unknown signer", () => {
  const pair = ed25519Keys();
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        signerPublicKeys: { "mod-99": pair.publicKey },
      }),
    /quorum signerPublicKeys has a key for unknown signer: "mod-99"/,
  );
});

test("construction rejects a non-object signerPublicKeys record", () => {
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        signerPublicKeys: ["not-a-record"] as unknown as Record<
          string,
          KeyObject
        >,
      }),
    /quorum signerPublicKeys must be an object keyed by signer id/,
  );
});

test("construction rejects a bad statementContext", () => {
  for (const bad of ["", "x".repeat(257), 42]) {
    assert.throws(
      () =>
        createQuorum({
          threshold: 1,
          signers: ["mod-1"],
          statementContext: bad as unknown as string,
        }),
      /quorum statementContext must be a non-empty string/,
    );
  }
});

test("unknown config fields fail closed, including signerPublicKeys typos", () => {
  const pair = ed25519Keys();
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        signerPublicKey: { "mod-1": pair.publicKey },
      } as unknown as QuorumConfig),
    /quorum: unknown option "signerPublicKey"/,
  );
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        statementcontext: "task-042",
      } as unknown as QuorumConfig),
    /quorum: unknown option "statementcontext"/,
  );
});

test("verified and unverified approvals count identically", () => {
  const { quorum, keys } = keyedQuorum(2, ["mod-1"], {
    now: scriptedClock([1_000, 2_000]),
  });
  quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
  assert.equal(quorum.approvalCount(), 1);
  assert.equal(quorum.hasQuorum(), false);
  quorum.approve("mod-2"); // caller-trust claim, no key registered
  assert.equal(quorum.approvalCount(), 2);
  assert.equal(quorum.hasQuorum(), true);
  assert.deepStrictEqual(quorum.approvalLog(), [
    { signerId: "mod-1", at: new Date(1_000).toISOString(), verified: true },
    { signerId: "mod-2", at: new Date(2_000).toISOString() },
  ]);
});

test("plain approve() is unchanged: no flag, still counts, idempotent", () => {
  const { quorum, keys } = keyedQuorum(2, ["mod-1"], {
    now: scriptedClock([1_000, 2_000, 3_000]),
  });
  quorum.approve("mod-2");
  quorum.approve("mod-2"); // still counts — no-op
  assert.equal(quorum.approvalCount(), 1);
  assert.deepStrictEqual(quorum.approvalLog(), [
    { signerId: "mod-2", at: new Date(1_000).toISOString() },
  ]);
  // A plain claim stays unflagged even next to a verified vote.
  quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
  assert.deepStrictEqual(quorum.approvalLog(), [
    { signerId: "mod-2", at: new Date(1_000).toISOString() },
    { signerId: "mod-1", at: new Date(2_000).toISOString(), verified: true },
  ]);
});

test("approveSigned upgrades a still-counting unverified approval in place", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000, 2_000]),
  });
  quorum.approve("mod-1");
  quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
  assert.equal(quorum.approvalCount(), 1);
  assert.deepStrictEqual(quorum.approvalLog(), [
    { signerId: "mod-1", at: new Date(1_000).toISOString(), verified: true },
  ]);
});

test("snapshot round-trip retains verified flags and evidence, never keys", () => {
  const { quorum, keys } = keyedQuorum(2, ["mod-1"], {
    now: scriptedClock([1_000, 2_000]),
  });
  quorum.approveSigned(
    "mod-1",
    signApproval(keys.get("mod-1")!, "mod-1"),
    "review-notes#42",
  );
  quorum.approve("mod-2");
  const snapshot = quorum.snapshot();
  assert.equal(JSON.stringify(snapshot).includes("private"), false);
  assert.equal(JSON.stringify(snapshot).includes("publicKey"), false);
  const restored = restoreQuorum(
    {
      threshold: 2,
      signers: SIGNERS,
      signerPublicKeys: {
        "mod-1": keys.get("mod-1")!.publicKey,
      },
      now: scriptedClock([3_000]),
    },
    JSON.parse(JSON.stringify(snapshot)),
  );
  assert.deepStrictEqual(restored.approvalLog(), [
    {
      signerId: "mod-1",
      at: new Date(1_000).toISOString(),
      evidence: "review-notes#42",
      verified: true,
    },
    { signerId: "mod-2", at: new Date(2_000).toISOString() },
  ]);
  assert.equal(restored.approvalCount(), 2);
  assert.equal(restored.hasQuorum(), true);
  // The restored quorum still verifies fresh signatures under the
  // restoring config's keys.
  restored.revoke("mod-1");
  restored.approveSigned(
    "mod-1",
    signApproval(keys.get("mod-1")!, "mod-1"),
  );
  assert.deepStrictEqual(restored.approvalLog(), [
    { signerId: "mod-2", at: new Date(2_000).toISOString() },
    { signerId: "mod-1", at: new Date(3_000).toISOString(), verified: true },
  ]);
});

test("snapshot restore rejects a forged verified flag and bad evidence", () => {
  const { quorum } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  quorum.approve("mod-1");
  const snapshot = quorum.snapshot();
  const forged = JSON.parse(JSON.stringify(snapshot)) as {
    approvals: Record<string, unknown>[];
  };
  forged.approvals[0]!.verified = false;
  assert.throws(
    () =>
      restoreQuorum(
        { threshold: 1, signers: SIGNERS },
        forged,
      ),
    /invalid quorum snapshot: approvals\[0\]: verified must be true when present/,
  );
  const badEvidence = JSON.parse(JSON.stringify(snapshot)) as {
    approvals: Record<string, unknown>[];
  };
  badEvidence.approvals[0]!.evidence = "";
  assert.throws(
    () =>
      restoreQuorum(
        { threshold: 1, signers: SIGNERS },
        badEvidence,
      ),
    /invalid quorum snapshot: approvals\[0\]: evidence must be a non-empty string/,
  );
  const unknownField = JSON.parse(JSON.stringify(snapshot)) as {
    approvals: Record<string, unknown>[];
  };
  unknownField.approvals[0]!.signature = "deadbeef";
  assert.throws(
    () =>
      restoreQuorum(
        { threshold: 1, signers: SIGNERS },
        unknownField,
      ),
    /invalid quorum snapshot: approvals\[0\]: unknown field "signature"/,
  );
});

test("revoke drops a verified vote; the same signature re-approves after", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000, 2_000]),
  });
  const signature = signApproval(keys.get("mod-1")!, "mod-1");
  quorum.approveSigned("mod-1", signature);
  assert.equal(quorum.approvalCount(), 1);
  quorum.revoke("mod-1");
  assert.equal(quorum.approvalCount(), 0);
  assert.deepStrictEqual(quorum.approvalLog(), []);
  // No revoked-signature tombstone in this port: the same deterministic
  // signature verifies again and re-approves (documented in
  // `Quorum.approveSigned` — a caller that needs a withdrawn vote to
  // stay withdrawn must not re-present its signature).
  quorum.approveSigned("mod-1", signature);
  assert.equal(quorum.approvalCount(), 1);
  assert.deepStrictEqual(quorum.approvalLog(), [
    { signerId: "mod-1", at: new Date(2_000).toISOString(), verified: true },
  ]);
});

test("verified approval expires with maxApprovalAgeMs; re-signing appends fresh", () => {
  const clock = mutableClock(Date.parse("2026-03-23T10:00:00.000Z"));
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: clock.now,
    maxApprovalAgeMs: 60_000,
  });
  quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
  assert.equal(quorum.approvalCount(), 1);
  clock.current += 60_001;
  assert.equal(quorum.approvalCount(), 0);
  assert.equal(quorum.hasQuorum(), false);
  // The expired entry stays in the log, unflagged by expiry itself.
  assert.deepStrictEqual(quorum.approvalLog(), [
    {
      signerId: "mod-1",
      at: new Date(Date.parse("2026-03-23T10:00:00.000Z")).toISOString(),
      verified: true,
    },
  ]);
  quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
  assert.equal(quorum.approvalCount(), 1);
  assert.equal(quorum.approvalLog().length, 2);
  assert.equal(quorum.approvalLog()[1]!.verified, true);
});

test("cross-repo replay: an escrow-domain signature is rejected here", () => {
  const { quorum, keys } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  const pair = keys.get("mod-1")!;
  // The exact statement escrow-state-machine-ts signs, minted with
  // the same key that is registered in this quorum.
  const escrowStatement = sign(
    null,
    Buffer.from("escrow-quorum:approve:mod-1", "utf8"),
    pair.privateKey,
  );
  assert.throws(
    () => quorum.approveSigned("mod-1", escrowStatement),
    /quorum signature verification failed for signer "mod-1"/,
  );
  assert.equal(quorum.approvalCount(), 0);
  assert.deepStrictEqual(quorum.approvalLog(), []);
});

test("statementContext binds the signature to one arbitration", () => {
  const context = "task-042:approve";
  const { quorum, keys } = keyedQuorum(
    1,
    ["mod-1"],
    { now: scriptedClock([1_000, 2_000, 3_000]), statementContext: context },
  );
  const pair = keys.get("mod-1")!;
  // Minted without a context: rejected by the context-bound quorum.
  assert.throws(
    () => quorum.approveSigned("mod-1", signApproval(pair, "mod-1")),
    /quorum signature verification failed for signer "mod-1"/,
  );
  // Minted under a different context: rejected.
  assert.throws(
    () =>
      quorum.approveSigned(
        "mod-1",
        signApproval(pair, "mod-1", "task-043:approve"),
      ),
    /quorum signature verification failed for signer "mod-1"/,
  );
  // Minted under the configured context: verifies.
  quorum.approveSigned("mod-1", signApproval(pair, "mod-1", context));
  assert.equal(quorum.approvalCount(), 1);
  assert.deepStrictEqual(quorum.approvalLog(), [
    { signerId: "mod-1", at: new Date(1_000).toISOString(), verified: true },
  ]);
  // And a context-bound signature does not verify in a context-less
  // quorum: the bytes differ.
  const { quorum: plain } = keyedQuorum(1, ["mod-1"], {
    now: scriptedClock([1_000]),
  });
  assert.throws(
    () =>
      plain.approveSigned("mod-1", signApproval(pair, "mod-1", context)),
    /quorum signature verification failed for signer "mod-1"/,
  );
  assert.equal(plain.approvalCount(), 0);
});

test("verified quorum gates dispatchArbitration exactly like an unverified one", () => {
  const { quorum, keys } = keyedQuorum(2, ["mod-1", "mod-2"]);
  const task = toDisputed("task-042");
  quorum.approveSigned("mod-1", signApproval(keys.get("mod-1")!, "mod-1"));
  assert.throws(
    () => dispatchArbitration(task, quorum, "approve"),
    /arbitration requires quorum: 1\/2 approvals/,
  );
  assert.equal(task.state, "DISPUTED");
  quorum.approveSigned("mod-2", signApproval(keys.get("mod-2")!, "mod-2"));
  assert.equal(
    dispatchArbitration(task, quorum, "approve", {
      actor: "senior-moderator",
    }),
    "APPROVED",
  );
  assert.equal(task.state, "APPROVED");
});
