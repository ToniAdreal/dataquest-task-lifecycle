import assert from "node:assert/strict";
import test from "node:test";

import {
  AnnotationConsensus,
  AnnotationConsensusError,
  cohensKappa,
  fleissKappa,
  interpretKappa,
} from "../src/index.js";

const AT = "2026-06-01T00:00:00.000Z";

function rate(
  engine: AnnotationConsensus,
  taskId: string,
  ratings: Array<[string, string]>,
) {
  let last;
  for (const [contributorId, label] of ratings) {
    last = engine.submitAnnotation({ taskId, contributorId, label, at: AT });
  }
  return last!;
}

/** Register 5 gold tasks and have `who` answer `correct` of them right. */
function goldRun(engine: AnnotationConsensus, who: string, correct: number) {
  for (let i = 0; i < 5; i += 1) {
    engine.registerGoldTask(`gold-${i}`, "cat", AT);
    engine.submitAnnotation({
      taskId: `gold-${i}`,
      contributorId: who,
      label: i < correct ? "cat" : "dog",
      at: AT,
    });
  }
}

test("consensus: 2 of 3 reaches the 0.6 threshold and decides the label", () => {
  const engine = new AnnotationConsensus();
  const result = rate(engine, "t1", [
    ["alice", "cat"],
    ["bob", "cat"],
    ["carol", "dog"],
  ]);
  assert.equal(result.status, "consensus");
  assert.equal(result.label, "cat");
  assert.ok(Math.abs(result.strength - 2 / 3) < 1e-9);
  assert.deepEqual(result.reasons, ["CONSENSUS_REACHED"]);
  assert.equal(engine.adjudicationQueue().length, 0);
});

test("consensus: a tie is named TIE, decides nothing, and queues for adjudication", () => {
  const engine = new AnnotationConsensus();
  const result = rate(engine, "t1", [
    ["alice", "cat"],
    ["bob", "dog"],
  ]);
  assert.equal(result.status, "tie");
  assert.equal(result.label, null);
  assert.deepEqual(result.tiedLabels, ["cat", "dog"]);
  assert.deepEqual(result.reasons, ["TIE"]);
  const queue = engine.adjudicationQueue();
  assert.equal(queue.length, 1);
  assert.equal(queue[0]!.reason, "TIE");
});

test("consensus: a weak plurality is LOW_CONSENSUS, not a silent majority", () => {
  const engine = new AnnotationConsensus();
  // cat leads 2-1-1 but only holds half the weight, under 0.6.
  const result = rate(engine, "t1", [
    ["alice", "cat"],
    ["bob", "cat"],
    ["carol", "dog"],
    ["dave", "bird"],
  ]);
  assert.equal(result.status, "low_consensus");
  assert.equal(result.label, null);
  assert.deepEqual(result.reasons, ["LOW_CONSENSUS"]);
  assert.equal(engine.adjudicationQueue()[0]!.reason, "LOW_CONSENSUS");
});

test("consensus: strength exactly at the threshold passes", () => {
  const engine = new AnnotationConsensus();
  const result = rate(engine, "t1", [
    ["alice", "cat"],
    ["bob", "cat"],
    ["carol", "cat"],
    ["dave", "dog"],
    ["erin", "dog"],
  ]);
  assert.equal(result.strength, 0.6);
  assert.equal(result.status, "consensus");
  assert.equal(result.label, "cat");
});

test("consensus: one rating is INSUFFICIENT_RATINGS and decides nothing", () => {
  const engine = new AnnotationConsensus();
  const result = rate(engine, "t1", [["alice", "cat"]]);
  assert.equal(result.status, "insufficient_ratings");
  assert.equal(result.label, null);
  assert.deepEqual(result.reasons, ["INSUFFICIENT_RATINGS"]);
  // Unknown tasks are insufficient too, never an invented label.
  assert.equal(engine.consensus("nope").status, "insufficient_ratings");
  assert.equal(engine.adjudicationQueue().length, 0);
});

test("annotations: same label resubmission is idempotent, changing it conflicts", () => {
  const engine = new AnnotationConsensus();
  rate(engine, "t1", [["alice", "cat"]]);
  const again = engine.submitAnnotation({
    taskId: "t1",
    contributorId: "alice",
    label: "cat",
    at: AT,
  });
  assert.equal(again.ratings, 1);
  assert.throws(
    () =>
      engine.submitAnnotation({
        taskId: "t1",
        contributorId: "alice",
        label: "dog",
        at: AT,
      }),
    (err: unknown) =>
      err instanceof AnnotationConsensusError &&
      err.code === "ANNOTATION_CONFLICT",
  );
  assert.throws(
    () =>
      engine.submitAnnotation({
        taskId: "t1",
        contributorId: "bob",
        label: "  ",
        at: AT,
      }),
    (err: unknown) =>
      err instanceof AnnotationConsensusError && err.code === "INVALID_INPUT",
  );
});

test("cohensKappa: hand-computed value over 10 paired tasks", () => {
  // A: cat cat cat cat dog dog dog dog bird bird
  // B: cat cat cat dog dog dog dog bird bird bird
  // 8/10 agree -> po = 0.8. Marginals A 4/4/2, B 3/4/3 ->
  // pe = .4*.3 + .4*.4 + .2*.3 = 0.34. kappa = .46/.66 = 0.6969...
  const pairs: Array<[string, string]> = [
    ["cat", "cat"],
    ["cat", "cat"],
    ["cat", "cat"],
    ["cat", "dog"],
    ["dog", "dog"],
    ["dog", "dog"],
    ["dog", "dog"],
    ["dog", "bird"],
    ["bird", "bird"],
    ["bird", "bird"],
  ];
  const result = cohensKappa(pairs);
  assert.equal(result.status, "ok");
  assert.ok(Math.abs(result.observedAgreement! - 0.8) < 1e-9);
  assert.ok(Math.abs(result.expectedAgreement! - 0.34) < 1e-9);
  assert.ok(Math.abs(result.kappa! - 0.46 / 0.66) < 1e-9);
  assert.equal(result.interpretation, "substantial");
});

test("cohensKappa: below the sample minimum the number is not fabricated", () => {
  const result = cohensKappa([
    ["cat", "cat"],
    ["dog", "dog"],
  ]);
  assert.equal(result.status, "insufficient_ratings");
  assert.equal(result.kappa, null);
  assert.equal(result.sampleSize, 2);
  assert.equal(result.requiredSampleSize, 5);
  assert.deepEqual(result.reasons, ["INSUFFICIENT_RATINGS"]);
});

test("cohensKappa: single-label degeneracy is kappa 1, named", () => {
  const result = cohensKappa(Array.from({ length: 6 }, () => ["cat", "cat"] as [string, string]));
  assert.equal(result.kappa, 1);
  assert.deepEqual(result.reasons, ["DEGENERATE_SINGLE_LABEL"]);
});

test("fleissKappa: hand-computed value over 5 subjects, 3 raters each", () => {
  // Subjects: ccc / ddc / bbb / cdb / ddd.
  // Pi: 1, 1/3, 1, 0, 1 -> Pbar = 2/3.
  // Label totals of 15: cat 5, dog 6, bird 4 -> Pe = 77/225.
  // kappa = (150/225 - 77/225) / (148/225) = 73/148 = 0.4932...
  const result = fleissKappa([
    ["cat", "cat", "cat"],
    ["dog", "dog", "cat"],
    ["bird", "bird", "bird"],
    ["cat", "dog", "bird"],
    ["dog", "dog", "dog"],
  ]);
  assert.equal(result.status, "ok");
  assert.ok(Math.abs(result.kappa! - 73 / 148) < 1e-9);
  assert.equal(result.interpretation, "moderate");
});

test("fleissKappa: single-rated subjects carry no agreement and are excluded", () => {
  const result = fleissKappa([
    ["cat"],
    ["dog"],
    ["bird"],
    ["cat"],
    ["dog"],
    ["bird"],
  ]);
  assert.equal(result.status, "insufficient_ratings");
  assert.equal(result.sampleSize, 0);
  assert.equal(result.kappa, null);
});

test("interpretKappa: Landis and Koch bands at the boundaries", () => {
  assert.equal(interpretKappa(-0.1), "poor");
  assert.equal(interpretKappa(0), "slight");
  assert.equal(interpretKappa(0.2), "slight");
  assert.equal(interpretKappa(0.21), "fair");
  assert.equal(interpretKappa(0.6), "moderate");
  assert.equal(interpretKappa(0.8), "substantial");
  assert.equal(interpretKappa(0.81), "almost_perfect");
});

test("pairwise and overall agreement exclude gold tasks", () => {
  const engine = new AnnotationConsensus();
  // 5 real tasks where alice and bob always agree...
  for (let i = 0; i < 5; i += 1) {
    rate(engine, `t${i}`, [
      ["alice", i % 2 === 0 ? "cat" : "dog"],
      ["bob", i % 2 === 0 ? "cat" : "dog"],
    ]);
  }
  // ...and gold tasks where they disagree, which must not count.
  goldRun(engine, "alice", 5);
  goldRun(engine, "bob", 0);
  const pair = engine.pairwiseAgreement("alice", "bob");
  assert.equal(pair.sampleSize, 5);
  assert.equal(pair.kappa, 1);
  const overall = engine.overallAgreement();
  assert.equal(overall.sampleSize, 5);
  assert.equal(overall.kappa, 1);
});

test("gold calibration: enough attempts below threshold downweights, named", () => {
  const engine = new AnnotationConsensus();
  goldRun(engine, "mallory", 2); // 2/5 = 0.4 accuracy
  const calibration = engine.calibration("mallory");
  assert.equal(calibration.status, "downweighted");
  assert.equal(calibration.goldAccuracy, 0.4);
  assert.equal(calibration.weight, 0.4);
  assert.equal(
    calibration.reputationSignal.code,
    "GOLD_CALIBRATION_DOWNWEIGHT",
  );
});

test("gold calibration: at the threshold keeps full weight; too few attempts is pending", () => {
  const engine = new AnnotationConsensus();
  goldRun(engine, "alice", 4); // 4/5 = 0.8, exactly the threshold
  assert.equal(engine.calibration("alice").status, "calibrated");
  assert.equal(engine.calibration("alice").weight, 1);
  assert.equal(
    engine.calibration("alice").reputationSignal.code,
    "GOLD_CALIBRATION_PASS",
  );

  const fresh = new AnnotationConsensus();
  fresh.registerGoldTask("g1", "cat", AT);
  fresh.submitAnnotation({
    taskId: "g1",
    contributorId: "newcomer",
    label: "dog",
    at: AT,
  });
  const pending = fresh.calibration("newcomer");
  assert.equal(pending.status, "insufficient_gold");
  assert.equal(pending.weight, 1);
  assert.equal(pending.reputationSignal.code, "GOLD_CALIBRATION_PENDING");
  // Never rated gold at all: accuracy is null, not zero.
  assert.equal(fresh.calibration("ghost").goldAccuracy, null);
});

test("gold calibration: the weight floor discounts but never erases a voice", () => {
  const engine = new AnnotationConsensus();
  goldRun(engine, "mallory", 0);
  assert.equal(engine.calibration("mallory").weight, 0.25);
});

test("downweighted rater cannot force a tie against a calibrated rater", () => {
  const engine = new AnnotationConsensus();
  goldRun(engine, "mallory", 2); // weight 0.4
  goldRun(engine, "alice", 5); // weight 1
  const result = rate(engine, "t1", [
    ["alice", "cat"],
    ["mallory", "dog"],
  ]);
  // Raw 1-1, weighted 1 vs 0.4: cat holds 1/1.4 = 0.714 of the weight.
  assert.equal(result.status, "consensus");
  assert.equal(result.label, "cat");
  assert.deepEqual(result.downweightedRaters, ["mallory"]);
  assert.ok(result.reasons.includes("DOWNWEIGHTED_RATER"));
});

test("gold tasks decide by expected label and conflicting registration fails", () => {
  const engine = new AnnotationConsensus();
  engine.registerGoldTask("g1", "cat", AT);
  engine.registerGoldTask("g1", "cat", AT); // idempotent
  assert.throws(
    () => engine.registerGoldTask("g1", "dog", AT),
    (err: unknown) =>
      err instanceof AnnotationConsensusError &&
      err.code === "GOLD_LABEL_CONFLICT",
  );
  const result = rate(engine, "g1", [
    ["alice", "dog"],
    ["bob", "dog"],
  ]);
  assert.equal(result.status, "gold");
  assert.equal(result.label, "cat");
  assert.equal(engine.adjudicationQueue().length, 0);
});

test("adjudication: resolves a tie, closes the task, feeds rater stats", () => {
  const engine = new AnnotationConsensus();
  rate(engine, "t1", [
    ["alice", "cat"],
    ["bob", "dog"],
  ]);
  const adjudication = engine.adjudicate({
    taskId: "t1",
    adjudicatorId: "judge",
    label: "dog",
    rationale: "whiskers visible in frame 3",
    at: AT,
  });
  assert.equal(adjudication.queuedReason, "TIE");
  const result = engine.consensus("t1");
  assert.equal(result.status, "adjudicated");
  assert.equal(result.label, "dog");
  assert.equal(engine.adjudicationQueue().length, 0);
  // Closed to new ratings.
  assert.throws(
    () =>
      engine.submitAnnotation({
        taskId: "t1",
        contributorId: "carol",
        label: "cat",
        at: AT,
      }),
    (err: unknown) =>
      err instanceof AnnotationConsensusError &&
      err.code === "TASK_ADJUDICATED",
  );
  // Agreement-with-final reflects the adjudicated label.
  assert.deepEqual(engine.annotatorStats("bob").agreementWithFinal, {
    compared: 1,
    agreed: 1,
    rate: 1,
  });
  assert.deepEqual(engine.annotatorStats("alice").agreementWithFinal, {
    compared: 1,
    agreed: 0,
    rate: 0,
  });
});

test("adjudication: a rater cannot adjudicate their own task; consensus tasks are not queued", () => {
  const engine = new AnnotationConsensus();
  rate(engine, "t1", [
    ["alice", "cat"],
    ["bob", "dog"],
  ]);
  assert.throws(
    () =>
      engine.adjudicate({
        taskId: "t1",
        adjudicatorId: "alice",
        label: "cat",
        at: AT,
      }),
    (err: unknown) =>
      err instanceof AnnotationConsensusError &&
      err.code === "ADJUDICATOR_CONFLICT",
  );
  rate(engine, "t2", [
    ["alice", "cat"],
    ["bob", "cat"],
  ]);
  assert.throws(
    () =>
      engine.adjudicate({
        taskId: "t2",
        adjudicatorId: "judge",
        label: "dog",
        at: AT,
      }),
    (err: unknown) =>
      err instanceof AnnotationConsensusError &&
      err.code === "NOT_IN_ADJUDICATION",
  );
});

test("annotatorStats: gold accuracy and agreement with consensus finals", () => {
  const engine = new AnnotationConsensus();
  goldRun(engine, "alice", 5);
  rate(engine, "t1", [
    ["alice", "cat"],
    ["bob", "cat"],
    ["carol", "dog"],
  ]);
  const stats = engine.annotatorStats("alice");
  assert.equal(stats.tasksRated, 6);
  assert.equal(stats.goldAccuracy, 1);
  assert.equal(stats.calibration, "calibrated");
  // 5 gold finals (all cat, all matched) + t1 consensus cat.
  assert.deepEqual(stats.agreementWithFinal, {
    compared: 6,
    agreed: 6,
    rate: 1,
  });
  assert.equal(engine.annotatorStats("ghost").agreementWithFinal.rate, null);
});

test("stats and audit trail account for every state", () => {
  const engine = new AnnotationConsensus();
  goldRun(engine, "mallory", 1);
  rate(engine, "t-consensus", [
    ["alice", "cat"],
    ["bob", "cat"],
  ]);
  rate(engine, "t-tie", [
    ["alice", "cat"],
    ["bob", "dog"],
  ]);
  rate(engine, "t-single", [["alice", "cat"]]);
  const stats = engine.stats();
  assert.equal(stats.goldTasks, 5);
  assert.equal(stats.consensus, 1);
  assert.equal(stats.tie, 1);
  assert.equal(stats.insufficientRatings, 1);
  assert.equal(stats.adjudicationQueue, 1);
  assert.equal(stats.downweightedContributors, 1);
  const audit = engine.auditTrail();
  assert.equal(audit[0]!.type, "gold_task_registered");
  assert.equal(audit[0]!.seq, 1);
  // Defensive copy: mutating the read does not touch the trail.
  audit[0]!.label = "tampered";
  assert.equal(engine.auditTrail()[0]!.label, "cat");
});

test("policy validation fails closed", () => {
  for (const policy of [
    { minRatersPerTask: 1 },
    { consensusThreshold: 0.5 },
    { consensusThreshold: 1.5 },
    { goldAccuracyThreshold: 0 },
    { minRaterWeight: 1 },
    { minCohenPairs: 0 },
  ]) {
    assert.throws(
      () => new AnnotationConsensus(policy),
      (err: unknown) =>
        err instanceof AnnotationConsensusError &&
        err.code === "INVALID_POLICY",
    );
  }
});
