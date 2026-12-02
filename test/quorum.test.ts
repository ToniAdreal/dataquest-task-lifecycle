import test from "node:test";
import assert from "node:assert/strict";
import {
  createQuorum,
  restoreQuorum,
  type QuorumConfig,
} from "../src/index.js";

/**
 * M-of-N approval quorum (backlog #1509), the dataquest mirror of
 * escrow-state-machine-ts's `src/quorum.ts` (backlog #33) — counting
 * rule only, no signature verification (see README FAQ).
 *
 * Rules under test:
 *  - 5/9: the fifth distinct approval reaches quorum; 4/9 does not
 *  - approve is idempotent while the signer's approval still counts
 *    (no double count, timestamp unchanged); unknown signer throws
 *  - invalid configs are all refused up front (threshold bounds,
 *    signer shape/uniqueness/cap, maxApprovalAgeMs, clock, unknown
 *    options, non-object config)
 *  - revoke drops the signer out of the count (and below the
 *    threshold); unknown / never-approved signers throw
 *  - maxApprovalAgeMs: an approval exactly the window old still
 *    counts, strictly older expires; re-approving after expiry
 *    appends a fresh entry and counts again; the log never expires
 *  - snapshot()/restoreQuorum() round-trips (JSON included) and
 *    restores under the same config; mismatched config or malformed
 *    snapshots fail closed
 *  - approvalLog()/snapshot() return detached copies; approvals()
 *    follows each signer's latest approval; remainingApprovals()
 *    never goes negative
 */

const NINE = [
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

function config(overrides?: Partial<QuorumConfig>): QuorumConfig {
  return { threshold: 5, signers: NINE, ...overrides };
}

test("5/9: the fifth distinct approval reaches quorum; 4/9 does not", () => {
  const q = createQuorum(config());
  assert.equal(q.threshold, 5);
  assert.equal(q.signerCount, 9);
  assert.equal(q.hasQuorum(), false);
  assert.equal(q.approvalCount(), 0);
  assert.equal(q.remainingApprovals(), 5);
  assert.deepEqual(q.approvals(), []);
  for (const [i, signer] of ["mod-1", "mod-2", "mod-3", "mod-4"].entries()) {
    q.approve(signer);
    assert.equal(q.approvalCount(), i + 1);
    assert.equal(q.hasQuorum(), false);
    assert.equal(q.remainingApprovals(), 5 - (i + 1));
  }
  q.approve("mod-5");
  assert.equal(q.hasQuorum(), true);
  assert.equal(q.approvalCount(), 5);
  assert.equal(q.remainingApprovals(), 0);
  assert.deepEqual(q.approvals(), [
    "mod-1",
    "mod-2",
    "mod-3",
    "mod-4",
    "mod-5",
  ]);
});

test("approve is idempotent while the signer's approval still counts", () => {
  let nowMs = Date.parse("2026-03-23T10:00:00.000Z");
  const q = createQuorum(config({ now: () => nowMs }));
  q.approve("mod-1");
  const first = q.approvalLog();
  assert.equal(first.length, 1);
  assert.equal(first[0]!.signerId, "mod-1");
  assert.equal(first[0]!.at, "2026-03-23T10:00:00.000Z");
  nowMs += 60_000;
  q.approve("mod-1");
  assert.equal(q.approvalCount(), 1);
  assert.equal(q.approvalLog().length, 1);
  assert.equal(q.approvalLog()[0]!.at, "2026-03-23T10:00:00.000Z");
});

test("approve throws for an unknown signer", () => {
  const q = createQuorum(config());
  assert.throws(
    () => q.approve("mod-10"),
    /unknown quorum signer: "mod-10"/,
  );
  assert.throws(() => q.approve(""), /unknown quorum signer: ""/);
  assert.equal(q.approvalCount(), 0);
  assert.equal(q.approvalLog().length, 0);
});

test("invalid configs are refused up front", () => {
  assert.throws(
    () => createQuorum(config({ threshold: 0 })),
    /quorum threshold must be an integer ≥ 1/,
  );
  assert.throws(
    () => createQuorum(config({ threshold: 10 })),
    /quorum threshold 10 exceeds signer count 9/,
  );
  assert.throws(
    () => createQuorum(config({ threshold: 2.5 })),
    /quorum threshold must be an integer ≥ 1/,
  );
  assert.throws(
    () => createQuorum(config({ signers: [] })),
    /quorum signers must be a non-empty array/,
  );
  assert.throws(
    () => createQuorum(config({ signers: ["mod-1", "mod-1"] })),
    /quorum signer id duplicated: "mod-1"/,
  );
  assert.throws(
    () => createQuorum(config({ signers: ["mod-1", ""] })),
    /quorum signer ids must be non-empty strings/,
  );
  assert.throws(
    () => createQuorum(config({ signers: ["mod-1", "x".repeat(257)] })),
    /quorum signer id must be at most 256 characters, got 257/,
  );
  assert.throws(
    () => createQuorum(config({ maxApprovalAgeMs: 0 })),
    /quorum maxApprovalAgeMs must be a positive finite number/,
  );
  assert.throws(
    () => createQuorum(config({ maxApprovalAgeMs: -1 })),
    /quorum maxApprovalAgeMs must be a positive finite number/,
  );
  assert.throws(
    () => createQuorum(config({ maxApprovalAgeMs: Number.NaN })),
    /quorum maxApprovalAgeMs must be a positive finite number/,
  );
  assert.throws(
    () => createQuorum(config({ maxApprovalAgeMs: Number.POSITIVE_INFINITY })),
    /quorum maxApprovalAgeMs must be a positive finite number/,
  );
  assert.throws(
    () =>
      createQuorum(
        config({ now: "not-a-function" as unknown as () => number }),
      ),
    /quorum now must be a function returning milliseconds/,
  );
  assert.throws(
    () =>
      createQuorum(
        config({
          threshhold: 5,
        } as unknown as Partial<QuorumConfig>),
      ),
    /quorum: unknown option "threshhold"/,
  );
  assert.throws(
    () => createQuorum(null as unknown as QuorumConfig),
    /quorum: config must be an object, got null/,
  );
  assert.throws(
    () => createQuorum([] as unknown as QuorumConfig),
    /quorum: config must be an object, got \[\]/,
  );
});

test("revoke drops the signer out of the count and below the threshold", () => {
  const q = createQuorum(config());
  for (const s of ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5"]) q.approve(s);
  assert.equal(q.hasQuorum(), true);
  q.revoke("mod-3");
  assert.equal(q.hasQuorum(), false);
  assert.equal(q.approvalCount(), 4);
  assert.equal(q.remainingApprovals(), 1);
  assert.deepEqual(q.approvals(), ["mod-1", "mod-2", "mod-4", "mod-5"]);
  assert.equal(q.approvalLog().length, 4);
  // Re-approving after a revoke counts again.
  q.approve("mod-3");
  assert.equal(q.hasQuorum(), true);
  assert.equal(q.approvalCount(), 5);
});

test("revoke throws for unknown signers and for signers that never approved", () => {
  const q = createQuorum(config());
  assert.throws(
    () => q.revoke("mod-10"),
    /unknown quorum signer: "mod-10"/,
  );
  assert.throws(
    () => q.revoke("mod-1"),
    /cannot revoke: signer "mod-1" has not approved/,
  );
  q.approve("mod-1");
  q.revoke("mod-1");
  assert.throws(
    () => q.revoke("mod-1"),
    /cannot revoke: signer "mod-1" has not approved/,
  );
});

test("maxApprovalAgeMs: exactly-at-window still counts, older expires", () => {
  let nowMs = Date.parse("2026-03-23T10:00:00.000Z");
  const q = createQuorum(
    config({ maxApprovalAgeMs: 3_600_000, now: () => nowMs }),
  );
  q.approve("mod-1");
  nowMs += 3_600_000; // exactly the window old
  assert.equal(q.approvalCount(), 1);
  assert.equal(q.hasQuorum(), false); // threshold 5, still 1 counted
  nowMs += 1; // strictly older than the window
  assert.equal(q.approvalCount(), 0);
  assert.deepEqual(q.approvals(), []);
  // The log never expires: the expired approval stays in the trail.
  assert.equal(q.approvalLog().length, 1);
  assert.equal(q.approvalLog()[0]!.signerId, "mod-1");
});

test("re-approving after expiry appends a fresh entry and counts again", () => {
  let nowMs = Date.parse("2026-03-23T10:00:00.000Z");
  const q = createQuorum(
    config({ threshold: 1, maxApprovalAgeMs: 1_000, now: () => nowMs }),
  );
  q.approve("mod-1");
  assert.equal(q.hasQuorum(), true);
  nowMs += 1_001;
  assert.equal(q.hasQuorum(), false);
  q.approve("mod-1");
  assert.equal(q.hasQuorum(), true);
  assert.equal(q.approvalCount(), 1);
  assert.equal(q.approvalLog().length, 2);
  assert.equal(q.approvalLog()[1]!.at, new Date(nowMs).toISOString());
  // approvals() follows the fresh entry's position, not the stale one.
  assert.deepEqual(q.approvals(), ["mod-1"]);
});

test("a non-finite clock reading fails closed on approve and on reads", () => {
  let nowMs = Date.parse("2026-03-23T10:00:00.000Z");
  const q = createQuorum(config({ now: () => nowMs }));
  q.approve("mod-1");
  nowMs = Number.NaN;
  assert.throws(
    () => q.approve("mod-2"),
    /quorum: now must return a finite number of milliseconds since the epoch, got NaN/,
  );
  assert.equal(q.approvalLog().length, 1);
  // Counting reads go through the same clock guard: approve on a good
  // clock, then poison it — the next count must fail, not report zero.
  let nowMs2 = Date.parse("2026-03-23T10:00:00.000Z");
  const q2 = createQuorum(
    config({ threshold: 1, maxApprovalAgeMs: 1_000, now: () => nowMs2 }),
  );
  q2.approve("mod-1");
  assert.equal(q2.hasQuorum(), true);
  nowMs2 = Number.NaN;
  assert.throws(
    () => q2.hasQuorum(),
    /quorum: now must return a finite number of milliseconds since the epoch, got NaN/,
  );
});

test("remainingApprovals never goes negative past the threshold", () => {
  const q = createQuorum(config({ threshold: 2 }));
  q.approve("mod-1");
  q.approve("mod-2");
  q.approve("mod-3");
  assert.equal(q.approvalCount(), 3);
  assert.equal(q.hasQuorum(), true);
  assert.equal(q.remainingApprovals(), 0);
});

test("approvalLog returns a detached copy", () => {
  const q = createQuorum(config());
  q.approve("mod-1");
  const log = q.approvalLog();
  (log as unknown as { signerId: string }[])[0]!.signerId = "mod-9";
  (log as unknown[]).push({
    signerId: "mod-2",
    at: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(q.approvalCount(), 1);
  assert.deepEqual(q.approvals(), ["mod-1"]);
  assert.equal(q.approvalLog()[0]!.signerId, "mod-1");
});

test("snapshot round-trips through JSON and restores the count", () => {
  let nowMs = Date.parse("2026-03-23T10:00:00.000Z");
  const cfg = config({ maxApprovalAgeMs: 3_600_000, now: () => nowMs });
  const q = createQuorum(cfg);
  q.approve("mod-1");
  q.approve("mod-2");
  const snap = q.snapshot();
  assert.equal(snap.v, 1);
  assert.equal(snap.threshold, 5);
  assert.deepEqual(snap.signers, NINE);
  assert.equal(snap.maxApprovalAgeMs, 3_600_000);
  assert.equal(snap.approvals.length, 2);
  const restored = restoreQuorum(
    cfg,
    JSON.parse(JSON.stringify(snap)) as unknown,
  );
  assert.equal(restored.approvalCount(), 2);
  assert.deepEqual(restored.approvals(), ["mod-1", "mod-2"]);
  assert.equal(restored.hasQuorum(), false);
  restored.approve("mod-3");
  restored.approve("mod-4");
  restored.approve("mod-5");
  assert.equal(restored.hasQuorum(), true);
  // The source quorum is untouched by the restore.
  assert.equal(q.approvalCount(), 2);
  // Restoring never refreshes an approval's age: an approval that had
  // expired when the snapshot was taken is still expired after it.
  nowMs += 3_600_001;
  const expired = restoreQuorum(
    cfg,
    JSON.parse(JSON.stringify(snap)) as unknown,
  );
  assert.equal(expired.approvalCount(), 0);
  assert.equal(expired.approvalLog().length, 2);
});

test("snapshot returns a detached copy", () => {
  const q = createQuorum(config());
  q.approve("mod-1");
  const snap = q.snapshot();
  snap.signers.push("mod-10");
  snap.approvals.push({
    signerId: "mod-2",
    at: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(q.signerCount, 9);
  assert.equal(q.approvalCount(), 1);
});

test("restoreQuorum rejects a config mismatch", () => {
  const q = createQuorum(config());
  q.approve("mod-1");
  const snap = q.snapshot();
  assert.throws(
    () => restoreQuorum(config({ threshold: 4 }), snap),
    /invalid quorum snapshot: threshold 5 does not match config threshold 4/,
  );
  assert.throws(
    () =>
      restoreQuorum(
        config({ signers: [...NINE.slice(0, 8), "mod-10"] }),
        snap,
      ),
    /invalid quorum snapshot: signers do not match config signers/,
  );
  assert.throws(
    () => restoreQuorum(config({ maxApprovalAgeMs: 1_000 }), snap),
    /invalid quorum snapshot: maxApprovalAgeMs undefined does not match config maxApprovalAgeMs 1000/,
  );
  // …and the same config restores fine.
  assert.equal(restoreQuorum(config(), snap).approvalCount(), 1);
});

test("restoreQuorum rejects malformed snapshots", () => {
  const good = createQuorum(config());
  good.approve("mod-1");
  const snap = good.snapshot();
  const bad = (mutate: (s: Record<string, unknown>) => void) => {
    const copy = JSON.parse(JSON.stringify(snap)) as Record<string, unknown>;
    mutate(copy);
    return copy as unknown;
  };
  assert.throws(
    () => restoreQuorum(config(), bad((s) => delete s.v)),
    /invalid quorum snapshot: unsupported snapshot version undefined \(expected 1\)/,
  );
  assert.throws(
    () => restoreQuorum(config(), bad((s) => (s.v = 2))),
    /invalid quorum snapshot: unsupported snapshot version 2 \(expected 1\)/,
  );
  assert.throws(
    () => restoreQuorum(config(), bad((s) => (s.extra = true))),
    /invalid quorum snapshot: unknown field "extra"/,
  );
  assert.throws(
    () => restoreQuorum(config(), bad((s) => (s.threshold = 0))),
    /invalid quorum snapshot: threshold must be an integer ≥ 1, got 0/,
  );
  assert.throws(
    () =>
      restoreQuorum(
        config(),
        bad((s) => {
          (s.approvals as { signerId: string; at: string }[]).push({
            signerId: "mod-10",
            at: "2026-03-23T10:00:00.000Z",
          });
        }),
      ),
    /invalid quorum snapshot: approvals\[1\]: unknown signer "mod-10"/,
  );
  assert.throws(
    () =>
      restoreQuorum(
        config(),
        bad((s) => {
          (s.approvals as { at: string }[])[0]!.at = "2026-03-23 10:00:00";
        }),
      ),
    /invalid quorum snapshot: approvals\[0\]: at must be canonical ISO-8601, got 2026-03-23 10:00:00/,
  );
  assert.throws(
    () =>
      restoreQuorum(
        config(),
        bad((s) => {
          (s.approvals as { signerId: string; at: string }[]).push({
            signerId: "mod-1",
            at: (s.approvals as { at: string }[])[0]!.at,
          });
        }),
      ),
    /invalid quorum snapshot: approvals\[1\]: duplicate approval entry for signer "mod-1" at/,
  );
  assert.throws(
    () =>
      restoreQuorum(
        config(),
        bad((s) => {
          (s.approvals as { at: string }[])[0]!.at =
            "2026-03-23T10:00:01.000Z";
          (s.approvals as { signerId: string; at: string }[]).push({
            signerId: "mod-2",
            at: "2026-03-23T10:00:00.000Z",
          });
        }),
      ),
    /invalid quorum snapshot: approvals\[1\]: approvals must be in non-decreasing timestamp order/,
  );
  assert.throws(
    () =>
      restoreQuorum(
        config(),
        bad((s) => {
          (s.approvals as Record<string, unknown>[])[0]!.note = "x";
        }),
      ),
    /invalid quorum snapshot: approvals\[0\]: unknown field "note"/,
  );
  assert.throws(
    () => restoreQuorum(config(), null),
    /invalid quorum snapshot: expected a JSON object/,
  );
});
