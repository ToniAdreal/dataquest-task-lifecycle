import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_GOLD_STANDARD_QC_POLICY,
  GoldStandardQc,
  GoldStandardQcError,
} from "../src/index.js";

const AT = "2027-01-02T00:00:00.000Z";

function engineWithGold(count: number, policy = {}) {
  const qc = new GoldStandardQc(policy);
  for (let i = 1; i <= count; i += 1) {
    qc.registerGoldItem({ itemId: `gold-${i}`, expectedAnswer: `answer-${i}` }, AT);
  }
  return qc;
}

function regular(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}-${i + 1}`);
}

/** Answer every gold assignment in a plan; `correct` decides each. */
function answerGold(
  qc: GoldStandardQc,
  contributorId: string,
  correct: (goldIndex: number) => boolean,
) {
  const gold = qc
    .operatorAssignments(contributorId)
    .filter((a) => a.kind === "gold" && a.status === "pending");
  gold.forEach((assignment, i) => {
    const n = assignment.taskId.replace("gold-", "");
    qc.submitAnswer(
      assignment.assignmentId,
      contributorId,
      correct(i) ? `answer-${n}` : "wrong",
      AT,
    );
  });
  return gold.length;
}

test("gold qc: gold items are blind-injected at the ratio, evenly spread", () => {
  const qc = engineWithGold(5);
  const plan = qc.planQueue("alice", regular("task", 18), AT);
  assert.equal(plan.regularCount, 18);
  assert.equal(plan.goldCount, 2);
  assert.equal(plan.assignments.length, 20);
  // Contributor view: no kind, no answer, positions are sequential.
  for (const [i, assignment] of plan.assignments.entries()) {
    assert.equal(assignment.position, i);
    assert.deepEqual(Object.keys(assignment).sort(), [
      "assignmentId",
      "position",
      "taskId",
    ]);
  }
  const goldPositions = qc
    .operatorAssignments("alice")
    .map((a, i) => (a.kind === "gold" ? i : -1))
    .filter((i) => i >= 0);
  assert.deepEqual(goldPositions, [6, 13]);
  assert.equal(JSON.stringify(plan).includes("answer-"), false);
});

test("gold qc: the ratio deficit carries across small queues", () => {
  const qc = engineWithGold(5);
  // 4 regular tasks owe 4/9 of a gold item: none yet, deficit kept.
  const first = qc.planQueue("alice", regular("a", 4), AT);
  assert.equal(first.goldCount, 0);
  // 5 more owe 5/9; with the carried 4/9 that is exactly one gold.
  const second = qc.planQueue("alice", regular("b", 5), AT);
  assert.equal(second.goldCount, 1);
});

test("gold qc: insufficient unused gold pool fails atomically", () => {
  const qc = engineWithGold(1);
  assert.throws(
    () => qc.planQueue("alice", regular("task", 18), AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError &&
      error.code === "INSUFFICIENT_GOLD_POOL",
  );
  assert.equal(qc.operatorAssignments("alice").length, 0);
  assert.equal(qc.stats().plannedAssignments, 0);
});

test("gold qc: a gold item is never assigned twice to one contributor", () => {
  const qc = engineWithGold(2);
  qc.planQueue("alice", regular("a", 9), AT);
  qc.planQueue("alice", regular("b", 9), AT);
  const goldIds = qc
    .operatorAssignments("alice")
    .filter((a) => a.kind === "gold")
    .map((a) => a.taskId);
  assert.deepEqual(goldIds.sort(), ["gold-1", "gold-2"]);
  // A third queue needs a third unused gold item and fails named.
  assert.throws(
    () => qc.planQueue("alice", regular("c", 9), AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError &&
      error.code === "INSUFFICIENT_GOLD_POOL",
  );
  // Another contributor can still receive the same gold items.
  assert.equal(qc.planQueue("bob", regular("a", 9), AT).goldCount, 1);
});

test("gold qc: insufficient sample is named, accuracy is not fabricated", () => {
  const qc = engineWithGold(10);
  qc.planQueue("alice", regular("task", 27), AT);
  assert.equal(answerGold(qc, "alice", () => false), 3);
  const assessment = qc.assessment("alice");
  assert.equal(assessment.status, "insufficient_gold");
  assert.equal(assessment.reason, "INSUFFICIENT_GOLD");
  assert.equal(assessment.accuracy, null);
  assert.equal(assessment.assignable, true);
  assert.equal(assessment.goldAttempts, 3);
});

test("gold qc: accuracy exactly at the threshold passes the gate", () => {
  const qc = engineWithGold(10);
  qc.planQueue("alice", regular("task", 45), AT);
  // 4 of 5 correct = 0.8, exactly the default threshold.
  assert.equal(answerGold(qc, "alice", (i) => i < 4), 5);
  const assessment = qc.assessment("alice");
  assert.equal(assessment.accuracy, 0.8);
  assert.equal(assessment.status, "active");
  assert.equal(assessment.reason, "GOLD_ACCURACY_PASS");
});

test("gold qc: below the gate pauses assignment with a named reason", () => {
  const qc = engineWithGold(10);
  qc.planQueue("alice", regular("task", 45), AT);
  answerGold(qc, "alice", (i) => i < 3); // 3/5 = 0.6 < 0.8
  const assessment = qc.assessment("alice");
  assert.equal(assessment.status, "paused");
  assert.equal(assessment.reason, "GOLD_ACCURACY_BELOW_GATE");
  assert.equal(assessment.assignable, false);
  assert.throws(
    () => qc.planQueue("alice", regular("more", 9), AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError &&
      error.code === "GOLD_ACCURACY_BELOW_GATE",
  );
  assert.deepEqual(qc.stats().pausedContributors, ["alice"]);
  const paused = qc.auditTrail().filter((e) => e.type === "ASSIGNMENT_PAUSED");
  assert.equal(paused.length, 1);
});

test("gold qc: the rolling window lets a degraded contributor be caught late", () => {
  const qc = engineWithGold(30, { windowSize: 5, minGoldAttempts: 5 });
  qc.planQueue("alice", regular("a", 45), AT);
  answerGold(qc, "alice", () => true);
  assert.equal(qc.assessment("alice").status, "active");
  qc.planQueue("alice", regular("b", 45), AT);
  answerGold(qc, "alice", () => false);
  const assessment = qc.assessment("alice");
  assert.equal(assessment.goldAttempts, 10);
  assert.equal(assessment.windowAttempts, 5);
  assert.equal(assessment.accuracy, 0);
  assert.equal(assessment.status, "paused");
});

test("gold qc: submission receipt and audit never leak the expected answer", () => {
  const qc = engineWithGold(10);
  const plan = qc.planQueue("alice", regular("task", 9), AT);
  const gold = qc
    .operatorAssignments("alice")
    .find((a) => a.kind === "gold");
  assert.ok(gold);
  const receipt = qc.submitAnswer(gold.assignmentId, "alice", "wrong", AT);
  assert.deepEqual(Object.keys(receipt).sort(), [
    "accepted",
    "assignmentId",
    "contributorId",
    "submittedAt",
  ]);
  const surfaces = JSON.stringify([
    plan,
    receipt,
    qc.assessment("alice"),
    qc.operatorAssignments("alice"),
    qc.auditTrail(),
    qc.stats(),
  ]);
  assert.equal(surfaces.includes("answer-"), false);
  const scored = qc.auditTrail().find((e) => e.type === "GOLD_SCORED");
  assert.equal(scored?.correct, false);
});

test("gold qc: appeal reinstatement opens a fresh probation epoch", () => {
  const qc = engineWithGold(20);
  qc.planQueue("alice", regular("task", 45), AT);
  answerGold(qc, "alice", () => false);
  assert.equal(qc.assessment("alice").status, "paused");
  const appeal = qc.fileAppeal({
    appealId: "appeal-1",
    contributorId: "alice",
    reason: "instructions were ambiguous",
    at: AT,
  });
  assert.equal(appeal.status, "pending");
  assert.throws(
    () =>
      qc.fileAppeal({
        appealId: "appeal-2",
        contributorId: "alice",
        reason: "again",
        at: AT,
      }),
    (error: unknown) =>
      error instanceof GoldStandardQcError && error.code === "APPEAL_CONFLICT",
  );
  const resolved = qc.resolveAppeal("appeal-1", {
    decision: "reinstate",
    reviewerId: "ops-lead",
    at: AT,
  });
  assert.equal(resolved.status, "reinstated");
  const assessment = qc.assessment("alice");
  assert.equal(assessment.status, "insufficient_gold");
  assert.equal(assessment.goldAttempts, 0);
  assert.equal(assessment.epoch, 1);
  assert.equal(assessment.assignable, true);
  // Assignable again, and accuracy must be re-earned.
  assert.equal(qc.planQueue("alice", regular("new", 9), AT).goldCount, 1);
});

test("gold qc: an upheld appeal keeps the pause in force", () => {
  const qc = engineWithGold(20);
  qc.planQueue("alice", regular("task", 45), AT);
  answerGold(qc, "alice", () => false);
  qc.fileAppeal({
    appealId: "appeal-1",
    contributorId: "alice",
    reason: "please",
    at: AT,
  });
  const resolved = qc.resolveAppeal("appeal-1", {
    decision: "uphold",
    reviewerId: "ops-lead",
    note: "gold items were unambiguous",
    at: AT,
  });
  assert.equal(resolved.status, "upheld");
  assert.equal(qc.assessment("alice").status, "paused");
  assert.throws(
    () => qc.planQueue("alice", regular("more", 9), AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError &&
      error.code === "GOLD_ACCURACY_BELOW_GATE",
  );
  // Appealing while not paused is a named conflict.
  assert.throws(
    () =>
      qc.fileAppeal({
        appealId: "appeal-9",
        contributorId: "bob",
        reason: "not paused",
        at: AT,
      }),
    (error: unknown) =>
      error instanceof GoldStandardQcError && error.code === "APPEAL_CONFLICT",
  );
});

test("gold qc: conflicts and malformed input fail closed", () => {
  const qc = engineWithGold(3);
  // Same item, same answer: no-op. Different answer: named conflict.
  qc.registerGoldItem({ itemId: "gold-1", expectedAnswer: "answer-1" }, AT);
  assert.throws(
    () => qc.registerGoldItem({ itemId: "gold-1", expectedAnswer: "other" }, AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError &&
      error.code === "GOLD_ITEM_CONFLICT",
  );
  // A gold item smuggled in as a regular task is rejected.
  assert.throws(
    () => qc.planQueue("alice", ["gold-1", ...regular("t", 8)], AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError && error.code === "INVALID_INPUT",
  );
  // Duplicate regular tasks are rejected.
  assert.throws(
    () => qc.planQueue("alice", ["t-1", "t-1"], AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError && error.code === "INVALID_INPUT",
  );
  const plan = qc.planQueue("alice", regular("t", 9), AT);
  const first = plan.assignments[0] as (typeof plan.assignments)[number];
  // Wrong contributor and double submission are named conflicts.
  assert.throws(
    () => qc.submitAnswer(first.assignmentId, "mallory", "x", AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError &&
      error.code === "ASSIGNMENT_CONFLICT",
  );
  qc.submitAnswer(first.assignmentId, "alice", "x", AT);
  assert.throws(
    () => qc.submitAnswer(first.assignmentId, "alice", "x", AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError &&
      error.code === "ASSIGNMENT_CONFLICT",
  );
  assert.throws(
    () => qc.submitAnswer("asg-9999", "alice", "x", AT),
    (error: unknown) =>
      error instanceof GoldStandardQcError &&
      error.code === "UNKNOWN_ASSIGNMENT",
  );
});

test("gold qc: malformed policy is rejected, defaults are pinned", () => {
  assert.deepEqual(DEFAULT_GOLD_STANDARD_QC_POLICY, {
    goldRatio: 0.1,
    minGoldAttempts: 5,
    accuracyThreshold: 0.8,
    windowSize: 20,
  });
  for (const policy of [
    { goldRatio: 0 },
    { goldRatio: 0.9 },
    { accuracyThreshold: 0 },
    { accuracyThreshold: 1.5 },
    { minGoldAttempts: 0 },
    { windowSize: 3, minGoldAttempts: 5 },
    { unknownField: true },
  ]) {
    assert.throws(
      () => new GoldStandardQc(policy as never),
      (error: unknown) =>
        error instanceof GoldStandardQcError && error.code === "INVALID_POLICY",
    );
  }
});
