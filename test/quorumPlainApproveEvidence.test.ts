import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import {
  approvalStatement,
  createQuorum,
  MAX_EVIDENCE_LENGTH,
  restoreQuorum,
  type QuorumConfig,
} from "../src/index.js";

/**
 * Plain `approve(signerId, evidence?)` (backlog #1593) — the
 * dataquest port of escrow-state-machine-ts's `approve()` evidence
 * parameter (escrow backlog #831). Until now only `approveSigned()`
 * accepted an evidence reference; plain claims recorded none.
 *
 * Rules under test:
 *  - evidence is recorded verbatim on the approval-log entry and in
 *    the snapshot, and survives a JSON round-trip + restoreQuorum
 *  - re-approving while the approval still counts is a no-op and
 *    does NOT replace the evidence recorded on the original entry
 *    (revoke, then approve again, to change it)
 *  - after expiry, re-approving appends a fresh entry carrying the
 *    new evidence
 *  - invalid evidence (empty string, non-string, overlong) is
 *    rejected outright before anything is recorded
 *  - evidence never affects counting and never marks an entry
 *    verified — it is a reference, not proof
 *  - a later `approveSigned()` upgrade keeps the plain evidence
 *    (same timestamp, same evidence, now verified)
 *  - omitting evidence leaves the entry exactly as before (no
 *    `evidence` field)
 */

const SIGNERS = ["mod-1", "mod-2", "mod-3"];

function config(overrides?: Partial<QuorumConfig>): QuorumConfig {
  return { threshold: 2, signers: SIGNERS, ...overrides };
}

test("plain approve records evidence on the log entry", () => {
  const q = createQuorum(
    config({ now: () => Date.parse("2026-03-23T10:00:00.000Z") }),
  );
  q.approve("mod-1", "vote-record#7");
  const [entry] = q.approvalLog();
  assert.deepEqual(entry, {
    signerId: "mod-1",
    at: "2026-03-23T10:00:00.000Z",
    evidence: "vote-record#7",
  });
  assert.equal("verified" in entry!, false);
  assert.equal(q.approvalCount(), 1);
  assert.equal(q.verifiedApprovalCount(), 0);
});

test("plain approve without evidence leaves the entry unchanged", () => {
  const q = createQuorum(
    config({ now: () => Date.parse("2026-03-23T10:00:00.000Z") }),
  );
  q.approve("mod-1");
  assert.deepEqual(q.approvalLog(), [
    { signerId: "mod-1", at: "2026-03-23T10:00:00.000Z" },
  ]);
});

test("evidence survives snapshot JSON round-trip and restore", () => {
  const q = createQuorum(
    config({ now: () => Date.parse("2026-03-23T10:00:00.000Z") }),
  );
  q.approve("mod-1", "proposal-42");
  q.approve("mod-2");
  const snapshot = JSON.parse(JSON.stringify(q.snapshot()));
  assert.equal(snapshot.approvals[0].evidence, "proposal-42");
  assert.equal("evidence" in snapshot.approvals[1], false);
  const restored = restoreQuorum(
    config({ now: () => Date.parse("2026-03-23T10:00:00.000Z") }),
    snapshot,
  );
  assert.deepEqual(restored.approvalLog(), q.approvalLog());
  assert.deepEqual(restored.snapshot(), q.snapshot());
});

test("re-approving while counted is a no-op and keeps the original evidence", () => {
  let nowMs = Date.parse("2026-03-23T10:00:00.000Z");
  const q = createQuorum(config({ now: () => nowMs }));
  q.approve("mod-1", "vote-record#7");
  nowMs += 60_000;
  q.approve("mod-1", "vote-record#8");
  assert.equal(q.approvalLog().length, 1);
  assert.deepEqual(q.approvalLog()[0], {
    signerId: "mod-1",
    at: "2026-03-23T10:00:00.000Z",
    evidence: "vote-record#7",
  });
  // Revoke, then approve again, to change the evidence.
  q.revoke("mod-1");
  q.approve("mod-1", "vote-record#8");
  assert.equal(q.approvalLog().length, 1);
  assert.equal(q.approvalLog()[0]!.evidence, "vote-record#8");
  assert.equal(q.approvalLog()[0]!.at, "2026-03-23T10:01:00.000Z");
});

test("re-approving after expiry appends a fresh entry with the new evidence", () => {
  let nowMs = Date.parse("2026-03-23T10:00:00.000Z");
  const q = createQuorum(
    config({ now: () => nowMs, maxApprovalAgeMs: 60_000 }),
  );
  q.approve("mod-1", "vote-record#7");
  nowMs += 60_001; // strictly older than the window: expired
  assert.equal(q.approvalCount(), 0);
  q.approve("mod-1", "vote-record#9");
  assert.equal(q.approvalCount(), 1);
  assert.equal(q.approvalLog().length, 2);
  assert.deepEqual(q.approvalLog()[1], {
    signerId: "mod-1",
    at: "2026-03-23T10:01:00.001Z",
    evidence: "vote-record#9",
  });
  // The expired entry stays in the audit trail, evidence intact.
  assert.equal(q.approvalLog()[0]!.evidence, "vote-record#7");
});

test("invalid evidence is rejected before anything is recorded", () => {
  const q = createQuorum(config());
  assert.throws(
    () => q.approve("mod-1", ""),
    /quorum approval evidence must be a non-empty string/,
  );
  assert.throws(
    () => q.approve("mod-1", 42 as unknown as string),
    /quorum approval evidence must be a non-empty string/,
  );
  assert.throws(
    () => q.approve("mod-1", "x".repeat(MAX_EVIDENCE_LENGTH + 1)),
    new RegExp(
      `quorum approval evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${MAX_EVIDENCE_LENGTH + 1}`,
    ),
  );
  // Exactly at the cap is accepted.
  q.approve("mod-1", "x".repeat(MAX_EVIDENCE_LENGTH));
  assert.equal(q.approvalLog().length, 1);
  assert.equal(q.approvalLog()[0]!.evidence!.length, MAX_EVIDENCE_LENGTH);
  // The three rejected calls left no residue beyond the one good entry.
  const rejected = createQuorum(config());
  assert.throws(() => rejected.approve("mod-1", ""), /non-empty string/);
  assert.equal(rejected.approvalLog().length, 0);
  assert.equal(rejected.approvalCount(), 0);
});

test("unknown signer is reported before evidence validation", () => {
  const q = createQuorum(config());
  assert.throws(
    () => q.approve("mallory", ""),
    /unknown quorum signer: "mallory"/,
  );
  assert.equal(q.approvalLog().length, 0);
});

test("evidenced plain votes count toward the threshold but never verify", () => {
  const q = createQuorum(config());
  q.approve("mod-1", "vote-record#7");
  assert.equal(q.hasQuorum(), false);
  q.approve("mod-2", "vote-record#8");
  assert.equal(q.hasQuorum(), true);
  assert.equal(q.approvalCount(), 2);
  assert.equal(q.verifiedApprovalCount(), 0);
  assert.deepEqual(q.verifiedApprovals(), []);
});

test("approveSigned upgrade keeps the plain evidence", () => {
  const pair = generateKeyPairSync("ed25519");
  const signerPublicKeys: Record<string, KeyObject> = {
    "mod-1": pair.publicKey,
  };
  let nowMs = Date.parse("2026-03-23T10:00:00.000Z");
  const q = createQuorum(
    config({ now: () => nowMs, signerPublicKeys }),
  );
  q.approve("mod-1", "vote-record#7");
  const signature = sign(
    null,
    approvalStatement("mod-1"),
    pair.privateKey,
  );
  q.approveSigned("mod-1", signature);
  assert.equal(q.approvalLog().length, 1);
  assert.deepEqual(q.approvalLog()[0], {
    signerId: "mod-1",
    at: "2026-03-23T10:00:00.000Z",
    evidence: "vote-record#7",
    verified: true,
  });
  assert.equal(q.verifiedApprovalCount(), 1);
});
