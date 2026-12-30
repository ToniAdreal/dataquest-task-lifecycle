import assert from "node:assert/strict";
import test from "node:test";

import { MilestonePlan } from "../src/index.js";

const T0 = "2026-06-01T00:00:00.000Z";

function plan(mode: "sequential" | "parallel" = "sequential"): MilestonePlan {
  return new MilestonePlan({
    taskId: "task-1",
    requesterId: "researcher",
    contributorId: "alice",
    totalMinor: 100_00,
    mode,
    milestones: [
      { id: "m1", title: "Collect sample", amountMinor: 40_00 },
      { id: "m2", title: "Clean data", amountMinor: 35_00 },
      { id: "m3", title: "Report", amountMinor: 25_00 },
    ],
  });
}

function deliver(p: MilestonePlan, id: string): void {
  p.submit(id, { actor: "alice", at: T0, submissionRef: `ref-${id}` });
  p.accept(id, { actor: "researcher", at: T0 });
  p.release(id, { actor: "researcher", at: T0 });
}

test("milestones: amounts must sum exactly to the task total", () => {
  assert.throws(
    () =>
      new MilestonePlan({
        taskId: "t",
        requesterId: "r",
        contributorId: "c",
        totalMinor: 100_00,
        milestones: [{ id: "m1", title: "x", amountMinor: 99_99 }],
      }),
    /MILESTONE_SUM_MISMATCH/,
  );
  assert.throws(
    () =>
      new MilestonePlan({
        taskId: "t",
        requesterId: "r",
        contributorId: "c",
        totalMinor: 100_00,
        milestones: [
          { id: "m1", title: "x", amountMinor: 60_00 },
          { id: "m1", title: "y", amountMinor: 40_00 },
        ],
      }),
    /duplicate milestone id/,
  );
  assert.throws(
    () =>
      new MilestonePlan({
        taskId: "t",
        requesterId: "r",
        contributorId: "c",
        totalMinor: 100_00,
        milestones: [{ id: "m1", title: "x", amountMinor: 100.5 }],
      }),
    /positive safe integer/,
  );
  assert.throws(
    () =>
      new MilestonePlan({
        taskId: "t",
        requesterId: "r",
        contributorId: "c",
        totalMinor: 100_00,
        milestones: [],
      }),
    /non-empty array/,
  );
});

test("milestones: sequential mode blocks submission before earlier release", () => {
  const p = plan();
  assert.throws(
    () => p.submit("m2", { actor: "alice", at: T0 }),
    /MILESTONE_DEPENDENCY_UNMET.*m1/,
  );
  deliver(p, "m1");
  p.submit("m2", { actor: "alice", at: T0 });
  assert.equal(p.milestone("m2").status, "submitted");
});

test("milestones: parallel mode allows any order", () => {
  const p = plan("parallel");
  p.submit("m3", { actor: "alice", at: T0 });
  assert.equal(p.milestone("m3").status, "submitted");
});

test("milestones: only contributor submits, only requester accepts/releases", () => {
  const p = plan();
  assert.throws(
    () => p.submit("m1", { actor: "researcher", at: T0 }),
    /MILESTONE_ACTOR_FORBIDDEN/,
  );
  p.submit("m1", { actor: "alice", at: T0 });
  assert.throws(
    () => p.accept("m1", { actor: "alice", at: T0 }),
    /MILESTONE_ACTOR_FORBIDDEN/,
  );
  p.accept("m1", { actor: "researcher", at: T0 });
  assert.throws(
    () => p.release("m1", { actor: "mallory", at: T0 }),
    /MILESTONE_ACTOR_FORBIDDEN/,
  );
});

test("milestones: illegal transitions are named with current status", () => {
  const p = plan();
  assert.throws(
    () => p.accept("m1", { actor: "researcher", at: T0 }),
    /ILLEGAL_MILESTONE_TRANSITION.*pending/,
  );
  assert.throws(
    () => p.release("m1", { actor: "researcher", at: T0 }),
    /ILLEGAL_MILESTONE_TRANSITION/,
  );
  assert.throws(
    () => p.submit("nope", { actor: "alice", at: T0 }),
    /UNKNOWN_MILESTONE/,
  );
  deliver(p, "m1");
  assert.throws(
    () => p.dispute("m1", { actor: "researcher", at: T0 }),
    /ILLEGAL_MILESTONE_TRANSITION.*released/,
  );
});

test("milestones: requestChanges loops back and counts resubmissions", () => {
  const p = plan();
  p.submit("m1", { actor: "alice", at: T0, submissionRef: "v1" });
  const back = p.requestChanges("m1", {
    actor: "researcher",
    at: T0,
    reason: "missing column",
  });
  assert.equal(back.status, "pending");
  assert.equal(back.resubmissions, 1);
  assert.equal(back.submissionRef, undefined);
  p.submit("m1", { actor: "alice", at: T0, submissionRef: "v2" });
  assert.equal(p.milestone("m1").submissionRef, "v2");
});

test("milestones: dispute freezes only its own milestone (parallel siblings proceed)", () => {
  const p = plan("parallel");
  p.submit("m1", { actor: "alice", at: T0 });
  p.dispute("m1", { actor: "researcher", at: T0, reason: "wrong schema" });
  // The disputed milestone itself is frozen...
  assert.throws(
    () => p.accept("m1", { actor: "researcher", at: T0 }),
    /ILLEGAL_MILESTONE_TRANSITION.*disputed/,
  );
  assert.throws(
    () => p.release("m1", { actor: "researcher", at: T0 }),
    /ILLEGAL_MILESTONE_TRANSITION/,
  );
  // ...but siblings run their full lifecycle and get paid.
  deliver(p, "m2");
  deliver(p, "m3");
  const s = p.settlementSummary();
  assert.equal(s.releasedMinor, 60_00);
  assert.equal(s.lockedMinor, 40_00);
  assert.equal(s.reconciles, true);
  assert.equal(s.complete, false);
});

test("milestones: dispute resolution outcomes release / refund / resubmit", () => {
  const p = plan("parallel");
  for (const id of ["m1", "m2", "m3"]) {
    p.submit(id, { actor: "alice", at: T0 });
    p.dispute(id, { actor: "alice", at: T0, reason: "scope" });
  }
  // Parties cannot arbitrate their own dispute.
  assert.throws(
    () =>
      p.resolveDispute("m1", { actor: "researcher", at: T0, outcome: "refund" }),
    /third-party arbiter/,
  );
  assert.equal(
    p.resolveDispute("m1", { actor: "arbiter", at: T0, outcome: "release" })
      .status,
    "released",
  );
  assert.equal(
    p.resolveDispute("m2", { actor: "arbiter", at: T0, outcome: "refund" })
      .status,
    "refunded",
  );
  const again = p.resolveDispute("m3", {
    actor: "arbiter",
    at: T0,
    outcome: "resubmit",
  });
  assert.equal(again.status, "pending");
  assert.equal(again.resubmissions, 1);
  assert.throws(
    () => p.resolveDispute("m3", { actor: "arbiter", at: T0, outcome: "refund" }),
    /ILLEGAL_MILESTONE_TRANSITION/,
  );
});

test("milestones: settlement summary reconciles at every stage", () => {
  const p = plan();
  let s = p.settlementSummary();
  assert.deepEqual(
    [s.releasedMinor, s.refundedMinor, s.lockedMinor, s.reconciles],
    [0, 0, 100_00, true],
  );
  deliver(p, "m1");
  p.submit("m2", { actor: "alice", at: T0 });
  p.dispute("m2", { actor: "researcher", at: T0 });
  p.resolveDispute("m2", { actor: "arbiter", at: T0, outcome: "refund" });
  s = p.settlementSummary();
  assert.deepEqual(
    [s.releasedMinor, s.refundedMinor, s.lockedMinor, s.reconciles, s.complete],
    [40_00, 35_00, 25_00, true, false],
  );
  assert.equal(s.rows.length, 3);
  assert.equal(s.rows[1]?.refundedMinor, 35_00);
  // A refunded earlier milestone is terminal: sequential plan proceeds.
  deliver(p, "m3");
  s = p.settlementSummary();
  assert.equal(s.complete, true);
  assert.equal(s.lockedMinor, 0);
  assert.equal(s.reconciles, true);
});

test("milestones: reputation signals are counted per milestone", () => {
  const p = plan();
  p.submit("m1", { actor: "alice", at: T0 });
  p.requestChanges("m1", { actor: "researcher", at: T0 });
  deliver(p, "m1");
  p.submit("m2", { actor: "alice", at: T0 });
  p.dispute("m2", { actor: "researcher", at: T0 });
  p.resolveDispute("m2", { actor: "arbiter", at: T0, outcome: "refund" });
  const signals = p.reputationSignals();
  assert.deepEqual(
    signals.map((x) => [x.milestoneId, x.code, x.polarity]),
    [
      ["m1", "MILESTONE_CHANGES_REQUESTED", "negative"],
      ["m1", "MILESTONE_RELEASED", "positive"],
      ["m2", "MILESTONE_DISPUTE_REFUNDED", "negative"],
    ],
  );
  assert.ok(signals.every((x) => x.contributorId === "alice"));
});

test("milestones: audit trail is append-only and reads are defensive copies", () => {
  const p = plan();
  deliver(p, "m1");
  const trail = p.auditTrail();
  assert.deepEqual(
    trail.map((e) => e.type),
    ["plan-created", "submitted", "accepted", "released"],
  );
  assert.deepEqual(
    trail.map((e) => e.seq),
    [1, 2, 3, 4],
  );
  const copy = p.milestones();
  copy[0]!.status = "pending";
  assert.equal(p.milestone("m1").status, "released");
  trail[0]!.type = "released";
  assert.equal(p.auditTrail()[0]?.type, "plan-created");
});
