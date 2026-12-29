import assert from "node:assert/strict";
import test from "node:test";

import {
  TaskBiddingManager,
  TaskLifecycle,
  type ContributorReputation,
  type ContributorTier,
} from "../src/index.js";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const T0 = "2026-06-01T00:00:00.000Z";

function at(msFromT0: number): string {
  return new Date(Date.parse(T0) + msFromT0).toISOString();
}

function openTask(id = "task-1"): TaskLifecycle {
  const t = new TaskLifecycle(id);
  t.dispatch("PUBLISH", { actor: "researcher", at: T0 });
  return t;
}

function reputation(
  contributorId: string,
  score: number,
  tier: ContributorTier,
): ContributorReputation {
  return {
    contributorId,
    score,
    tier,
    confidence: 0.8,
    positiveEvidence: 10,
    negativeEvidence: 1,
    counts: {
      tasks: 5,
      paidCompletions: 5,
      firstPassApprovals: 5,
      approvalsAfterRework: 0,
      disputesUpheld: 0,
      rejections: 0,
      resubmits: 0,
      disputesSplit: 0,
      expiriesAfterAccept: 0,
      disputesRejected: 0,
      abandonments: 0,
      expiriesOutsideContributorControl: 0,
      futureDatedSignals: 0,
    },
    reasons: [],
    taskIds: [],
  };
}

test("bidding: re-bidding updates the existing bid instead of double-counting", () => {
  const mgr = new TaskBiddingManager();
  const task = openTask();
  const first = mgr.placeBid(task, {
    contributorId: "alice",
    quoteAmount: 120,
    estimatedDurationMs: 2 * DAY,
    message: "can start today",
    at: at(HOUR),
  });
  const updated = mgr.placeBid(task, {
    contributorId: "alice",
    quoteAmount: 99.5,
    estimatedDurationMs: DAY,
    at: at(2 * HOUR),
  });
  assert.equal(updated.id, first.id);
  assert.equal(updated.revision, 2);
  assert.equal(updated.quoteAmount, 99.5);
  assert.equal(updated.quoteMinorUnits, 9950);
  assert.equal(updated.message, undefined);
  assert.equal(updated.placedAt, at(HOUR));
  assert.equal(updated.updatedAt, at(2 * HOUR));
  assert.equal(mgr.bidsForTask(task.id).length, 1);
  assert.equal(mgr.activeBidCount("alice"), 1);
  assert.deepEqual(
    mgr.auditTrail().map((e) => e.type),
    ["BID_PLACED", "BID_UPDATED"],
  );
});

test("bidding: per-contributor active cap fails closed, update and withdraw free room", () => {
  const mgr = new TaskBiddingManager({ maxActiveBidsPerContributor: 2 });
  const t1 = openTask("task-1");
  const t2 = openTask("task-2");
  const t3 = openTask("task-3");
  const b1 = mgr.placeBid(t1, {
    contributorId: "alice",
    quoteAmount: 10,
    estimatedDurationMs: DAY,
    at: at(HOUR),
  });
  mgr.placeBid(t2, {
    contributorId: "alice",
    quoteAmount: 10,
    estimatedDurationMs: DAY,
    at: at(HOUR),
  });
  assert.throws(
    () =>
      mgr.placeBid(t3, {
        contributorId: "alice",
        quoteAmount: 10,
        estimatedDurationMs: DAY,
        at: at(HOUR),
      }),
    /BID_CAP_EXCEEDED/,
  );
  // Updating an existing bid is exempt from the cap.
  mgr.placeBid(t1, {
    contributorId: "alice",
    quoteAmount: 9,
    estimatedDurationMs: DAY,
    at: at(2 * HOUR),
  });
  // Withdrawing frees a slot; only the owner may withdraw.
  assert.throws(
    () => mgr.withdrawBid(t1, b1.id, { contributorId: "bob", at: at(3 * HOUR) }),
    /belongs to "alice"/,
  );
  const withdrawn = mgr.withdrawBid(t1, b1.id, {
    contributorId: "alice",
    at: at(3 * HOUR),
  });
  assert.equal(withdrawn.status, "withdrawn");
  mgr.placeBid(t3, {
    contributorId: "alice",
    quoteAmount: 10,
    estimatedDurationMs: DAY,
    at: at(4 * HOUR),
  });
  assert.equal(mgr.activeBidCount("alice"), 2);
});

test("bidding: validation fails closed on quote, duration, message, state, expiry", () => {
  const mgr = new TaskBiddingManager({ maxBidMessageLength: 10 });
  const task = openTask();
  const base = { contributorId: "alice", quoteAmount: 10, estimatedDurationMs: DAY };
  assert.throws(() => mgr.placeBid(task, { ...base, quoteAmount: 0 }), /quoteAmount/);
  assert.throws(
    () => mgr.placeBid(task, { ...base, quoteAmount: 10.005 }),
    /two decimal/,
  );
  assert.throws(
    () => mgr.placeBid(task, { ...base, estimatedDurationMs: 0 }),
    /estimatedDurationMs/,
  );
  assert.throws(
    () => mgr.placeBid(task, { ...base, message: "x".repeat(11) }),
    /message must be at most 10/,
  );
  assert.throws(
    () => mgr.placeBid(task, { ...base, at: at(DAY), ttlMs: DAY, expiresAt: at(2 * DAY) }),
    /mutually exclusive/,
  );
  assert.throws(
    () => mgr.placeBid(task, { ...base, at: at(DAY), expiresAt: at(DAY) }),
    /must be after placement/,
  );
  const draft = new TaskLifecycle("draft-1");
  assert.throws(() => mgr.placeBid(draft, base), /BID_TASK_NOT_OPEN/);
  assert.equal(mgr.bids().length, 0);
});

test("bidding: bid expiry is clamped to the task OPEN deadline and expired bids cannot be accepted", () => {
  const mgr = new TaskBiddingManager();
  const task = openTask();
  task.setSlaDeadline(at(2 * DAY), "OPEN");
  const bid = mgr.placeBid(task, {
    contributorId: "alice",
    quoteAmount: 50,
    estimatedDurationMs: DAY,
    ttlMs: 30 * DAY,
    at: at(HOUR),
  });
  // Clamped: a bid never outlives its task.
  assert.equal(bid.expiresAt, at(2 * DAY));
  // At the deadline instant the bid is already expired (half-open).
  assert.throws(
    () =>
      mgr.acceptBid(task, bid.id, { requesterId: "researcher", at: at(2 * DAY) }),
    /TASK_EXPIRED/,
  );
  assert.equal(mgr.getBid(bid.id)?.status, "expired");
  assert.equal(mgr.getBid(bid.id)?.closeReason, "TASK_EXPIRED");
  assert.equal(task.state, "OPEN");
  // And no new bids at/past the task deadline.
  assert.throws(
    () =>
      mgr.placeBid(task, {
        contributorId: "bob",
        quoteAmount: 40,
        estimatedDurationMs: DAY,
        at: at(2 * DAY),
      }),
    /TASK_EXPIRED/,
  );
});

test("bidding: own-clock expiry sweeps with BID_EXPIRED and is idempotent", () => {
  const mgr = new TaskBiddingManager();
  const task = openTask();
  const bid = mgr.placeBid(task, {
    contributorId: "alice",
    quoteAmount: 50,
    estimatedDurationMs: DAY,
    ttlMs: DAY,
    at: at(HOUR),
  });
  assert.deepEqual(mgr.expireBids(task, at(HOUR + DAY - 1)), []);
  assert.deepEqual(mgr.expireBids(task, at(HOUR + DAY)), [bid.id]);
  assert.deepEqual(mgr.expireBids(task, at(HOUR + 2 * DAY)), []);
  assert.equal(mgr.getBid(bid.id)?.closeReason, "BID_EXPIRED");
  assert.throws(
    () =>
      mgr.acceptBid(task, bid.id, {
        requesterId: "researcher",
        at: at(HOUR + DAY),
      }),
    /BID_EXPIRED/,
  );
  const shortlist = mgr.shortlist(task, { now: at(HOUR + DAY) });
  assert.equal(shortlist.ranked.length, 0);
  assert.deepEqual(shortlist.excluded, [
    { bidId: bid.id, contributorId: "alice", reason: "BID_EXPIRED" },
  ]);
});

test("bidding: shortlist ranking is the pinned key — reputation, quote, duration, placedAt, id", () => {
  const mgr = new TaskBiddingManager();
  const task = openTask();
  // alice: best reputation, highest quote. bob/carol: same reputation,
  // carol cheaper. dave: newcomer (neutral 50), cheapest of all.
  // erin: restricted — excluded by name despite the lowest quote.
  mgr.placeBid(task, { contributorId: "alice", quoteAmount: 200, estimatedDurationMs: DAY, at: at(HOUR) });
  mgr.placeBid(task, { contributorId: "bob", quoteAmount: 150, estimatedDurationMs: DAY, at: at(HOUR) });
  mgr.placeBid(task, { contributorId: "carol", quoteAmount: 140, estimatedDurationMs: 2 * DAY, at: at(HOUR) });
  mgr.placeBid(task, { contributorId: "dave", quoteAmount: 100, estimatedDurationMs: DAY, at: at(HOUR) });
  const erin = mgr.placeBid(task, { contributorId: "erin", quoteAmount: 10, estimatedDurationMs: DAY, at: at(HOUR) });

  const reputations = [
    reputation("alice", 90, "trusted"),
    reputation("bob", 70, "standard"),
    reputation("carol", 70, "standard"),
    reputation("erin", 20, "restricted"),
  ];
  const shortlist = mgr.shortlist(task, { now: at(2 * HOUR), reputations });
  assert.deepEqual(
    shortlist.ranked.map((e) => [e.rank, e.bid.contributorId, e.reputationScore]),
    [
      [1, "alice", 90],
      [2, "carol", 70],
      [3, "bob", 70],
      [4, "dave", 50],
    ],
  );
  assert.equal(shortlist.ranked[3]?.reputationKnown, false);
  assert.equal(shortlist.ranked[3]?.reputationTier, "new");
  assert.deepEqual(shortlist.excluded, [
    { bidId: erin.id, contributorId: "erin", reason: "REPUTATION_RESTRICTED" },
  ]);
  // Limit keeps the head of the same order.
  const top2 = mgr.shortlist(task, { now: at(2 * HOUR), reputations, limit: 2 });
  assert.deepEqual(
    top2.ranked.map((e) => e.bid.contributorId),
    ["alice", "carol"],
  );
});

test("bidding: acceptance assigns atomically, names losers, second acceptance fails closed", () => {
  const mgr = new TaskBiddingManager();
  const task = openTask();
  const alice = mgr.placeBid(task, {
    contributorId: "alice",
    quoteAmount: 120,
    estimatedDurationMs: DAY,
    at: at(HOUR),
  });
  const bob = mgr.placeBid(task, {
    contributorId: "bob",
    quoteAmount: 110,
    estimatedDurationMs: DAY,
    at: at(HOUR),
  });
  const carol = mgr.placeBid(task, {
    contributorId: "carol",
    quoteAmount: 130,
    estimatedDurationMs: DAY,
    ttlMs: HOUR,
    at: at(HOUR),
  });

  const result = mgr.acceptBid(task, alice.id, {
    requesterId: "researcher",
    at: at(3 * HOUR),
  });
  assert.equal(result.taskState, "ACCEPTED");
  assert.equal(task.state, "ACCEPTED");
  assert.deepEqual(result.rejectedBidIds, [bob.id]);
  assert.deepEqual(result.expiredBidIds, [carol.id]);
  assert.equal(result.bid.status, "accepted");
  assert.equal(result.bid.acceptedBy, "researcher");
  assert.equal(mgr.getBid(bob.id)?.status, "rejected");
  assert.equal(mgr.getBid(bob.id)?.closeReason, "not-selected");
  assert.equal(mgr.getBid(carol.id)?.closeReason, "BID_EXPIRED");

  // The lifecycle recorded the assignment with the winning quote.
  const acceptEntry = task.history.find((e) => e.event === "ACCEPT");
  assert.equal(acceptEntry?.actor, "alice");
  assert.equal(acceptEntry?.quotedAmount, 120);

  // Concurrent second acceptance: task no longer OPEN, nothing moves.
  assert.throws(
    () => mgr.acceptBid(task, bob.id, { requesterId: "researcher", at: at(4 * HOUR) }),
    /BID_NOT_ACTIVE|BID_TASK_NOT_OPEN/,
  );
  assert.deepEqual(
    mgr.auditTrail().map((e) => e.type),
    [
      "BID_PLACED",
      "BID_PLACED",
      "BID_PLACED",
      "BID_EXPIRED",
      "BID_REJECTED",
      "BID_ACCEPTED",
    ],
  );
});

test("bidding: self-acceptance and restricted winner are refused, task untouched", () => {
  const mgr = new TaskBiddingManager();
  const task = openTask();
  const bid = mgr.placeBid(task, {
    contributorId: "alice",
    quoteAmount: 50,
    estimatedDurationMs: DAY,
    at: at(HOUR),
  });
  assert.throws(
    () => mgr.acceptBid(task, bid.id, { requesterId: "alice", at: at(2 * HOUR) }),
    /cannot accept their own bid/,
  );
  assert.throws(
    () =>
      mgr.acceptBid(task, bid.id, {
        requesterId: "researcher",
        at: at(2 * HOUR),
        reputations: [reputation("alice", 20, "restricted")],
      }),
    /REPUTATION_RESTRICTED/,
  );
  assert.equal(task.state, "OPEN");
  assert.equal(mgr.getBid(bid.id)?.status, "active");
});

test("bidding: a lifecycle refusal during acceptance leaves every bid untouched", () => {
  const mgr = new TaskBiddingManager();
  const task = new TaskLifecycle("task-1", {
    rolePolicy: { ACCEPT: ["mallory"] },
  });
  task.dispatch("PUBLISH", { actor: "researcher", at: T0 });
  const alice = mgr.placeBid(task, {
    contributorId: "alice",
    quoteAmount: 50,
    estimatedDurationMs: DAY,
    at: at(HOUR),
  });
  const bob = mgr.placeBid(task, {
    contributorId: "bob",
    quoteAmount: 60,
    estimatedDurationMs: DAY,
    at: at(HOUR),
  });
  assert.throws(
    () => mgr.acceptBid(task, alice.id, { requesterId: "researcher", at: at(2 * HOUR) }),
    /not authorized/,
  );
  assert.equal(task.state, "OPEN");
  assert.equal(mgr.getBid(alice.id)?.status, "active");
  assert.equal(mgr.getBid(bob.id)?.status, "active");
});
