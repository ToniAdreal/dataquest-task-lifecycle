import assert from "node:assert/strict";
import test from "node:test";

import {
  contributorEligibility,
  contributorReputation,
  scoreContributors,
  TaskLifecycle,
  type TaskEvent,
} from "../src/index.js";

const NOW = "2026-06-01T00:00:00.000Z";
const RECENT = "2026-05-31T00:00:00.000Z";

function task(id: string, steps: Array<[TaskEvent, string, string?]>): TaskLifecycle {
  const t = new TaskLifecycle(id);
  for (const [event, actor, at] of steps) {
    t.dispatch(event, { actor, at: at ?? RECENT });
  }
  return t;
}

function paidTask(id: string, contributor: string, at = RECENT): TaskLifecycle {
  return task(id, [
    ["PUBLISH", "researcher", at],
    ["ACCEPT", contributor, at],
    ["START_CAPTURE", contributor, at],
    ["SUBMIT", contributor, at],
    ["BEGIN_REVIEW", "reviewer", at],
    ["APPROVE", "reviewer", at],
    ["REQUEST_PAYOUT", contributor, at],
    ["PAYOUT_COMPLETE", "system", at],
  ]);
}

function abandonedTask(id: string, contributor: string, at = RECENT): TaskLifecycle {
  return task(id, [
    ["PUBLISH", "researcher", at],
    ["ACCEPT", contributor, at],
    ["START_CAPTURE", contributor, at],
    ["ABANDON", contributor, at],
  ]);
}

const noDecay = { now: NOW, halfLifeDays: Number.POSITIVE_INFINITY } as const;

test("reputation: three first-pass paid tasks earn trusted, with explainable reasons", () => {
  const report = scoreContributors(
    [paidTask("t1", "alice"), paidTask("t2", "alice"), paidTask("t3", "alice")],
    noDecay,
  );
  assert.equal(report.totalTasks, 3);
  assert.equal(report.unattributedTasks, 0);
  assert.equal(report.contributors.length, 1);
  const alice = report.contributors[0]!;
  // Positive evidence: 3 * (first-pass 2 + paid 2) = 12; prior 2/2.
  assert.equal(alice.positiveEvidence, 12);
  assert.equal(alice.negativeEvidence, 0);
  assert.equal(alice.score, (100 * 14) / 16);
  assert.equal(alice.confidence, 12 / 16);
  assert.equal(alice.tier, "trusted");
  assert.equal(alice.counts.tasks, 3);
  assert.equal(alice.counts.firstPassApprovals, 3);
  assert.equal(alice.counts.paidCompletions, 3);
  assert.deepEqual(alice.taskIds, ["t1", "t2", "t3"]);
  assert.deepEqual(
    alice.reasons.map((r) => [r.code, r.count, r.weightedEvidence]),
    [
      ["FIRST_PASS_APPROVAL", 3, 6],
      ["PAID_COMPLETION", 3, 6],
    ],
  );
});

test("reputation: one perfect task is promising but still new, not trusted", () => {
  const alice = contributorReputation([paidTask("t1", "alice")], "alice", noDecay)!;
  assert.equal(alice.score, (100 * 6) / 8);
  assert.equal(alice.tier, "new");
  const eligibility = contributorEligibility(alice);
  assert.equal(eligibility.canAcceptNewTask, true);
  assert.equal(eligibility.maxConcurrentTasks, 1);
  assert.equal(eligibility.requiresEnhancedReview, true);
});

test("reputation: abandonment restricts immediately; a single rejection only watches", () => {
  const bob = contributorReputation([abandonedTask("t1", "bob")], "bob", noDecay)!;
  assert.equal(bob.negativeEvidence, 5);
  assert.equal(bob.score, (100 * 2) / 9);
  assert.equal(bob.tier, "restricted");
  assert.equal(contributorEligibility(bob).canAcceptNewTask, false);
  assert.equal(contributorEligibility(bob).maxConcurrentTasks, 0);

  const rejected = task("t2", [
    ["PUBLISH", "researcher"],
    ["ACCEPT", "carol"],
    ["START_CAPTURE", "carol"],
    ["SUBMIT", "carol"],
    ["BEGIN_REVIEW", "reviewer"],
    ["REJECT", "reviewer"],
  ]);
  const carol = contributorReputation([rejected], "carol", noDecay)!;
  assert.equal(carol.score, (100 * 2) / 7);
  assert.equal(carol.tier, "watch");
});

test("reputation: rework approval, resubmit, and rejection all count once each", () => {
  const reworked = task("t1", [
    ["PUBLISH", "researcher"],
    ["ACCEPT", "alice"],
    ["START_CAPTURE", "alice"],
    ["SUBMIT", "alice"],
    ["BEGIN_REVIEW", "reviewer"],
    ["REJECT", "reviewer"],
    ["RESUBMIT", "alice"],
    ["SUBMIT", "alice"],
    ["BEGIN_REVIEW", "reviewer"],
    ["APPROVE", "reviewer"],
    ["REQUEST_PAYOUT", "alice"],
    ["PAYOUT_COMPLETE", "system"],
  ]);
  const alice = contributorReputation([reworked], "alice", noDecay)!;
  assert.equal(alice.counts.rejections, 1);
  assert.equal(alice.counts.resubmits, 1);
  assert.equal(alice.counts.approvalsAfterRework, 1);
  assert.equal(alice.counts.firstPassApprovals, 0);
  assert.equal(alice.positiveEvidence, 0.5 + 2);
  assert.equal(alice.negativeEvidence, 3 + 1);
});

test("reputation: dispute outcomes are scored by ruling, not by filing", () => {
  const dispute = (id: string, ruling: TaskEvent) =>
    task(id, [
      ["PUBLISH", "researcher"],
      ["ACCEPT", "alice"],
      ["START_CAPTURE", "alice"],
      ["SUBMIT", "alice"],
      ["BEGIN_REVIEW", "reviewer"],
      ["REJECT", "reviewer"],
      ["DISPUTE", "alice"],
      [ruling, "moderator"],
    ]);
  const upheld = contributorReputation(
    [dispute("t1", "ARBITRATE_APPROVE")],
    "alice",
    noDecay,
  )!;
  assert.equal(upheld.counts.disputesUpheld, 1);
  assert.equal(upheld.positiveEvidence, 1.5);
  assert.equal(upheld.negativeEvidence, 3);

  const denied = contributorReputation(
    [dispute("t2", "ARBITRATE_REJECT")],
    "alice",
    noDecay,
  )!;
  assert.equal(denied.counts.disputesRejected, 1);
  assert.equal(denied.negativeEvidence, 3 + 4);
  assert.equal(denied.tier, "restricted");

  const splitTask = new TaskLifecycle("t3");
  splitTask.dispatch("PUBLISH", { actor: "researcher", at: RECENT });
  splitTask.dispatch("ACCEPT", { actor: "alice", at: RECENT, quotedAmount: 10 });
  splitTask.dispatch("START_CAPTURE", { actor: "alice", at: RECENT });
  splitTask.dispatch("SUBMIT", { actor: "alice", at: RECENT });
  splitTask.dispatch("BEGIN_REVIEW", { actor: "reviewer", at: RECENT });
  splitTask.dispatch("REJECT", { actor: "reviewer", at: RECENT });
  splitTask.dispatch("DISPUTE", { actor: "alice", at: RECENT });
  splitTask.dispatch("ARBITRATE_SPLIT", {
    actor: "moderator",
    at: RECENT,
    splitCents: { workerCents: 500, refundCents: 500 },
  });
  const split = contributorReputation([splitTask], "alice", noDecay)!;
  assert.equal(split.counts.disputesSplit, 1);
  assert.equal(split.negativeEvidence, 3 + 2);
});

test("reputation: expiry counts only from contributor-held states", () => {
  const expiredCapturing = task("t1", [
    ["PUBLISH", "researcher"],
    ["ACCEPT", "alice"],
    ["START_CAPTURE", "alice"],
    ["EXPIRE", "system"],
  ]);
  const expiredInReview = task("t2", [
    ["PUBLISH", "researcher"],
    ["ACCEPT", "alice"],
    ["START_CAPTURE", "alice"],
    ["SUBMIT", "alice"],
    ["BEGIN_REVIEW", "reviewer"],
    ["EXPIRE", "system"],
  ]);
  const alice = contributorReputation(
    [expiredCapturing, expiredInReview],
    "alice",
    noDecay,
  )!;
  assert.equal(alice.counts.expiriesAfterAccept, 1);
  assert.equal(alice.counts.expiriesOutsideContributorControl, 1);
  assert.equal(alice.negativeEvidence, 3);
});

test("reputation: unattributed tasks are counted, never scored or invented", () => {
  const open = task("t1", [["PUBLISH", "researcher"]]);
  const anonymous = new TaskLifecycle("t2");
  anonymous.dispatch("PUBLISH", { actor: "researcher", at: RECENT });
  anonymous.dispatch("ACCEPT", { at: RECENT });
  const report = scoreContributors([open, anonymous], noDecay);
  assert.equal(report.unattributedTasks, 2);
  assert.deepEqual(report.contributors, []);
  assert.equal(contributorReputation([open], "nobody", noDecay), undefined);
  const newcomer = contributorEligibility(undefined);
  assert.equal(newcomer.tier, "new");
  assert.equal(newcomer.maxConcurrentTasks, 1);
  assert.match(newcomer.reasons[0]!, /no attributed task history/);
});

test("reputation: evidence decays with the half-life and old records rehabilitate", () => {
  // Exactly one half-life (180 days) before NOW.
  const old = "2025-12-03T00:00:00.000Z";
  const aged = contributorReputation(
    [abandonedTask("t1", "bob", old)],
    "bob",
    { now: NOW },
  )!;
  assert.equal(aged.negativeEvidence, 2.5);
  assert.equal(aged.score, (100 * 2) / 6.5);

  const fresh = contributorReputation(
    [abandonedTask("t1", "bob", RECENT)],
    "bob",
    { now: NOW, halfLifeDays: 1 },
  )!;
  // One day old at a one-day half-life: half weight, give or take the
  // exact RECENT->NOW span of one day.
  assert.ok(Math.abs(fresh.negativeEvidence - 2.5) < 1e-9);
});

test("reputation: future-dated signals clamp to full weight and are flagged", () => {
  const future = paidTask("t1", "alice", "2026-07-01T00:00:00.000Z");
  const alice = contributorReputation([future], "alice", { now: NOW })!;
  assert.equal(alice.positiveEvidence, 4);
  assert.equal(alice.counts.futureDatedSignals, 2);
});

test("reputation: contributors sort by score then id; ids are trimmed, case-sensitive", () => {
  const report = scoreContributors(
    [
      paidTask("t1", "  alice "),
      paidTask("t2", "Alice"),
      abandonedTask("t3", "bob"),
    ],
    noDecay,
  );
  assert.deepEqual(
    report.contributors.map((c) => c.contributorId),
    ["Alice", "alice", "bob"],
  );
  assert.ok(
    contributorReputation([paidTask("t9", "alice")], " alice ", noDecay),
  );
});

test("reputation: custom weights, prior, and tier minimum are honoured", () => {
  const alice = contributorReputation([paidTask("t1", "alice")], "alice", {
    ...noDecay,
    priorAlpha: 1,
    priorBeta: 1,
    minTasksForTier: 1,
    weights: { paidCompletion: 0, firstPassApproval: 6 },
  })!;
  assert.equal(alice.positiveEvidence, 6);
  assert.equal(alice.score, (100 * 7) / 8);
  assert.equal(alice.tier, "trusted");
  // A zero-weighted signal still appears in counts/reasons at 0 evidence.
  assert.equal(alice.counts.paidCompletions, 1);
});

test("reputation: eligibility caps can be overridden per tier", () => {
  const trusted = contributorReputation(
    [paidTask("t1", "alice"), paidTask("t2", "alice"), paidTask("t3", "alice")],
    "alice",
    noDecay,
  )!;
  assert.equal(contributorEligibility(trusted).maxConcurrentTasks, 5);
  assert.equal(
    contributorEligibility(trusted, { maxConcurrentByTier: { trusted: 2 } })
      .maxConcurrentTasks,
    2,
  );
  assert.equal(contributorEligibility(trusted).requiresEnhancedReview, false);
});

test("reputation: invalid input fails closed with named errors", () => {
  const good = paidTask("t1", "alice");
  assert.throws(
    () => scoreContributors([good, good], noDecay),
    /duplicate task id "t1"/,
  );
  assert.throws(
    () => scoreContributors([{} as TaskLifecycle], noDecay),
    /tasks\[0\] must be a TaskLifecycle/,
  );
  assert.throws(
    () => scoreContributors([good], { halfLifeDays: 0 }),
    /halfLifeDays must be a positive number/,
  );
  assert.throws(
    () => scoreContributors([good], { priorAlpha: 0 }),
    /priorAlpha must be a positive finite number/,
  );
  assert.throws(
    () => scoreContributors([good], { minTasksForTier: 1.5 }),
    /minTasksForTier must be an integer/,
  );
  assert.throws(
    () => scoreContributors([good], { weights: { abandonment: -1 } }),
    /weights\.abandonment must be a finite number >= 0/,
  );
  assert.throws(
    () =>
      scoreContributors([good], {
        weights: { nope: 1 } as never,
      }),
    /unknown weight "nope"/,
  );
  assert.throws(
    () => scoreContributors([good], { now: "not-a-date" }),
    /now must be a valid date/,
  );
  assert.throws(
    () => contributorReputation([good], "  ", noDecay),
    /contributorId must be a non-empty string/,
  );
  assert.throws(
    () =>
      contributorEligibility(undefined, {
        maxConcurrentByTier: { new: -1 },
      }),
    /maxConcurrentByTier\.new must be an integer >= 0/,
  );
});

test("reputation: scoring reads tasks without mutating them", () => {
  const tasks = [paidTask("t1", "alice"), abandonedTask("t2", "alice")];
  const before = tasks.map((t) => JSON.stringify(t.toJSON()));
  scoreContributors(tasks, noDecay);
  assert.deepEqual(
    tasks.map((t) => JSON.stringify(t.toJSON())),
    before,
  );
});
