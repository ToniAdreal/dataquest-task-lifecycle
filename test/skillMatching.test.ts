import assert from "node:assert/strict";
import test from "node:test";

import {
  buildSkillProfiles,
  matchContributor,
  matchContributors,
  SKILL_MATCH_WEIGHTS,
  SKILL_VERIFICATION_SOURCE,
  SkillTaxonomy,
  TaskBiddingManager,
  TaskLifecycle,
  type ContributorReputation,
  type ContributorTier,
  type SkillMatchResult,
} from "../src/index.js";

const T0 = "2026-06-01T00:00:00.000Z";
const DAY = 24 * 3600_000;

const taxonomy = new SkillTaxonomy(["python", "sql", "annotation"]);

function close(actual: number, expected: number): void {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `expected ${actual} to be within 1e-9 of ${expected}`,
  );
}

function reputation(
  contributorId: string,
  score: number,
  tier: ContributorTier = "standard",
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

function approvedTask(id: string, contributor: string): TaskLifecycle {
  const t = new TaskLifecycle(id);
  t.dispatch("PUBLISH", { actor: "researcher", at: T0 });
  t.dispatch("ACCEPT", { actor: contributor, at: T0 });
  t.dispatch("START_CAPTURE", { actor: contributor, at: T0 });
  t.dispatch("SUBMIT", { actor: contributor, at: T0 });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer", at: T0 });
  t.dispatch("APPROVE", { actor: "reviewer", at: T0 });
  return t;
}

test("skill matching: missing required skill is a named hard exclusion", () => {
  const profiles = buildSkillProfiles(taxonomy, [
    { contributorId: "alice", claimed: { python: 5 } },
    { contributorId: "bob", claimed: { python: 3, sql: 3 } },
  ]);
  const requirements = [
    { skill: "python", requiredLevel: 3 },
    { skill: "sql", requiredLevel: 2 },
  ];
  const ranking = matchContributors(taxonomy, profiles, requirements, [
    reputation("alice", 100, "trusted"),
    reputation("bob", 60),
  ]);
  // Even a perfect reputation cannot compensate for the missing skill.
  assert.deepEqual(
    ranking.ranked.map((entry) => entry.contributorId),
    ["bob"],
  );
  assert.equal(ranking.excluded.length, 1);
  const alice = ranking.excluded[0]!;
  assert.equal(alice.eligible, false);
  assert.equal(alice.matchScore, null);
  assert.equal(alice.skillScore, null);
  assert.deepEqual(alice.exclusions, [
    { code: "MISSING_REQUIRED_SKILL", skill: "sql", requiredLevel: 2 },
  ]);
  const exclusionReason = alice.reasons.find(
    (reason) => reason.code === "MISSING_REQUIRED_SKILL",
  )!;
  assert.equal(exclusionReason.skill, "sql");
  assert.equal(exclusionReason.levelSource, "none");
  assert.match(exclusionReason.detail, /hard exclusion/);
});

test("skill matching: level gap and surplus recompute the score by hand", () => {
  const [profile] = buildSkillProfiles(taxonomy, [
    { contributorId: "alice", claimed: { python: 2, sql: 5 } },
  ]);
  const result = matchContributor(
    taxonomy,
    profile!,
    [
      { skill: "python", requiredLevel: 4 },
      { skill: "sql", requiredLevel: 3 },
    ],
    reputation("alice", 80),
  );
  // python: gap 2 -> 80 - 40 = 40. sql: surplus 2 -> 80 + 20 = 100.
  // skillScore = (40 + 100) / 2 = 70.
  // matchScore = 0.7 * 70 + 0.3 * 80 = 49 + 24 = 73.
  assert.equal(result.eligible, true);
  close(result.skillScore!, 70);
  close(result.matchScore!, 73);
  assert.deepEqual(SKILL_MATCH_WEIGHTS, { skill: 0.7, reputation: 0.3 });
  assert.ok(Object.isFrozen(SKILL_MATCH_WEIGHTS));
  const python = result.reasons.find((reason) => reason.skill === "python")!;
  assert.equal(python.levelGap, 2);
  assert.equal(python.perSkillScore, 40);
  close(python.contribution, (0.7 * 40) / 2);
  const sql = result.reasons.find((reason) => reason.skill === "sql")!;
  assert.equal(sql.levelGap, 0);
  assert.equal(sql.perSkillScore, 100);
});

test("skill matching: claimed and verified levels stay separate, verified overrides", () => {
  const tasks = [
    approvedTask("t1", "alice"),
    approvedTask("t2", "alice"),
    // Accepted but never approved: no verification evidence.
    (() => {
      const t = new TaskLifecycle("t3");
      t.dispatch("PUBLISH", { actor: "researcher", at: T0 });
      t.dispatch("ACCEPT", { actor: "alice", at: T0 });
      return t;
    })(),
    approvedTask("t4", "bob"),
  ];
  const profiles = buildSkillProfiles(
    taxonomy,
    [{ contributorId: "alice", claimed: { python: 5 } }],
    tasks,
    { t1: ["python"], t2: ["python"], t3: ["python"], t4: ["sql"] },
  );
  const alice = profiles.find((p) => p.contributorId === "alice")!;
  assert.deepEqual(alice.skills, [
    {
      skill: "python",
      claimedLevel: 5,
      verifiedLevel: 2,
      verificationSource: SKILL_VERIFICATION_SOURCE,
      verifiedTaskIds: ["t1", "t2"],
      approvedTaskCount: 2,
    },
  ]);
  // Bob never claimed anything; verified evidence alone creates a profile.
  const bob = profiles.find((p) => p.contributorId === "bob")!;
  assert.equal(bob.skills[0]!.claimedLevel, undefined);
  assert.equal(bob.skills[0]!.verifiedLevel, 1);
  assert.equal(bob.skills[0]!.verificationSource, SKILL_VERIFICATION_SOURCE);

  // Matching scores the verified level 2, not the claimed 5:
  // required 4, gap 2 -> per-skill 40.
  const result = matchContributor(taxonomy, alice, [
    { skill: "python", requiredLevel: 4 },
  ]);
  const reason = result.reasons[0]!;
  assert.equal(reason.claimedLevel, 5);
  assert.equal(reason.verifiedLevel, 2);
  assert.equal(reason.effectiveLevel, 2);
  assert.equal(reason.levelSource, "verified");
  assert.equal(reason.perSkillScore, 40);

  // Claimed-only skill: source "none", claim is the effective level.
  const [carol] = buildSkillProfiles(taxonomy, [
    { contributorId: "carol", claimed: { annotation: 4 } },
  ]);
  assert.equal(carol!.skills[0]!.verifiedLevel, 0);
  assert.equal(carol!.skills[0]!.verificationSource, "none");
  const carolMatch = matchContributor(taxonomy, carol!, [
    { skill: "annotation", requiredLevel: 4 },
  ]);
  assert.equal(carolMatch.reasons[0]!.levelSource, "claimed");
  assert.equal(carolMatch.reasons[0]!.perSkillScore, 80);
});

test("skill matching: verified level caps at 5 however many tasks approve", () => {
  const tasks = Array.from({ length: 7 }, (_, i) =>
    approvedTask(`t${i + 1}`, "alice"),
  );
  const tags = Object.fromEntries(tasks.map((t) => [t.id, ["python"]]));
  const [alice] = buildSkillProfiles(taxonomy, [], tasks, tags);
  assert.equal(alice!.skills[0]!.verifiedLevel, 5);
  assert.equal(alice!.skills[0]!.approvedTaskCount, 7);
  assert.equal(alice!.skills[0]!.verifiedTaskIds.length, 7);
});

test("skill matching: unknown skills fail closed wherever they appear", () => {
  assert.throws(
    () =>
      buildSkillProfiles(taxonomy, [
        { contributorId: "alice", claimed: { rust: 3 } },
      ]),
    /UNKNOWN_SKILL: skill "rust"/,
  );
  const [alice] = buildSkillProfiles(taxonomy, [
    { contributorId: "alice", claimed: { python: 3 } },
  ]);
  assert.throws(
    () =>
      matchContributor(taxonomy, alice!, [
        { skill: "rust", requiredLevel: 1 },
      ]),
    /UNKNOWN_SKILL: skill "rust"/,
  );
  assert.throws(
    () =>
      buildSkillProfiles(taxonomy, [], [approvedTask("t1", "alice")], {
        t1: ["rust"],
      }),
    /UNKNOWN_SKILL: skill "rust"/,
  );
  assert.throws(
    () =>
      matchContributor(
        taxonomy,
        {
          contributorId: "mallory",
          skills: [
            {
              skill: "rust",
              claimedLevel: 5,
              verifiedLevel: 0,
              verificationSource: "none",
              verifiedTaskIds: [],
              approvedTaskCount: 0,
            },
          ],
        },
        [{ skill: "python", requiredLevel: 1 }],
      ),
    /UNKNOWN_SKILL: skill "rust"/,
  );
  // A hand-built profile cannot mint verified evidence under another label.
  assert.throws(
    () =>
      matchContributor(
        taxonomy,
        {
          contributorId: "mallory",
          skills: [
            {
              skill: "python",
              verifiedLevel: 5,
              verificationSource: "none",
              verifiedTaskIds: [],
              approvedTaskCount: 0,
            },
          ],
        },
        [{ skill: "python", requiredLevel: 1 }],
      ),
    /must name verification source/,
  );
});

test("skill matching: proficiency outside integer 1-5 is rejected", () => {
  for (const bad of [0, 6, 2.5, Number.NaN]) {
    assert.throws(
      () =>
        buildSkillProfiles(taxonomy, [
          { contributorId: "alice", claimed: { python: bad } },
        ]),
      /integer proficiency 1-5/,
    );
  }
  const [alice] = buildSkillProfiles(taxonomy, [
    { contributorId: "alice", claimed: { python: 3 } },
  ]);
  assert.throws(
    () =>
      matchContributor(taxonomy, alice!, [
        { skill: "python", requiredLevel: 0 },
      ]),
    /integer proficiency 1-5/,
  );
  assert.throws(() => new SkillTaxonomy([]), /non-empty array/);
  assert.throws(
    () => new SkillTaxonomy(["python", " python "]),
    /duplicate skill "python"/,
  );
  assert.throws(
    () =>
      matchContributor(taxonomy, alice!, [
        { skill: "python", requiredLevel: 1 },
        { skill: "python", requiredLevel: 2 },
      ]),
    /duplicate requirement/,
  );
});

test("skill matching: reasons cover every factor and sum to the score", () => {
  const [alice] = buildSkillProfiles(taxonomy, [
    { contributorId: "alice", claimed: { python: 4, sql: 2 } },
  ]);
  const result = matchContributor(
    taxonomy,
    alice!,
    [
      { skill: "python", requiredLevel: 3 },
      { skill: "sql", requiredLevel: 3 },
    ],
    reputation("alice", 90),
  );
  assert.deepEqual(
    result.reasons.map((reason) => reason.code),
    ["SKILL_LEVEL", "SKILL_LEVEL", "REPUTATION"],
  );
  close(
    result.reasons.reduce((sum, reason) => sum + reason.contribution, 0),
    result.matchScore!,
  );
  for (const reason of result.reasons.slice(0, 2)) {
    assert.ok(reason.skill !== undefined);
    assert.ok(reason.requiredLevel !== undefined);
    assert.ok(reason.effectiveLevel !== undefined);
    assert.ok(reason.perSkillScore !== undefined);
    assert.ok(reason.detail.length > 0);
  }

  // No reputation entry: neutral prior 50, named in the reasons.
  const newcomer = matchContributor(taxonomy, alice!, [
    { skill: "python", requiredLevel: 3 },
  ]);
  assert.equal(newcomer.reputationScore, 50);
  assert.equal(newcomer.reputationKnown, false);
  assert.equal(
    newcomer.reasons.at(-1)!.code,
    "REPUTATION_NEUTRAL_PRIOR",
  );
  close(
    newcomer.reasons.reduce((sum, reason) => sum + reason.contribution, 0),
    newcomer.matchScore!,
  );

  // No required skills: neutral skill score, still fully explained.
  const open = matchContributor(taxonomy, alice!, [], reputation("alice", 90));
  close(open.skillScore!, 50);
  close(open.matchScore!, 0.7 * 50 + 0.3 * 90);
  assert.deepEqual(
    open.reasons.map((reason) => reason.code),
    ["NO_REQUIRED_SKILLS", "REPUTATION"],
  );
});

test("skill matching: match score is first in the bidding shortlist sort key", () => {
  const profiles = buildSkillProfiles(taxonomy, [
    { contributorId: "alice", claimed: { python: 3 } },
    { contributorId: "bob", claimed: { python: 5 } },
    { contributorId: "carol", claimed: { sql: 5 } },
  ]);
  const reputations = [
    reputation("alice", 90, "trusted"),
    reputation("bob", 70),
    reputation("carol", 99, "trusted"),
  ];
  const ranking = matchContributors(
    taxonomy,
    profiles,
    [{ skill: "python", requiredLevel: 3 }],
    reputations,
  );
  // alice: skill 80 -> 0.7*80 + 0.3*90 = 83. bob: skill 100 -> 91.
  close(ranking.ranked[0]!.matchScore!, 91);
  assert.equal(ranking.ranked[0]!.contributorId, "bob");

  const task = new TaskLifecycle("task-1");
  task.dispatch("PUBLISH", { actor: "researcher", at: T0 });
  const mgr = new TaskBiddingManager();
  // alice is cheaper AND higher-reputation; bob must still rank first
  // because match score is the first key. carol is cheapest of all but
  // missing the required skill. dave has no supplied match.
  mgr.placeBid(task, {
    contributorId: "alice",
    quoteAmount: 100,
    estimatedDurationMs: DAY,
    at: T0,
  });
  mgr.placeBid(task, {
    contributorId: "bob",
    quoteAmount: 200,
    estimatedDurationMs: DAY,
    at: T0,
  });
  mgr.placeBid(task, {
    contributorId: "carol",
    quoteAmount: 10,
    estimatedDurationMs: DAY,
    at: T0,
  });
  mgr.placeBid(task, {
    contributorId: "dave",
    quoteAmount: 10,
    estimatedDurationMs: DAY,
    at: T0,
  });

  const shortlist = mgr.shortlist(task, {
    now: T0,
    reputations,
    skillMatches: [...ranking.ranked, ...ranking.excluded],
  });
  assert.deepEqual(
    shortlist.ranked.map((entry) => [entry.rank, entry.bid.contributorId]),
    [
      [1, "bob"],
      [2, "alice"],
    ],
  );
  close(shortlist.ranked[0]!.matchScore!, 91);
  close(shortlist.ranked[0]!.skillScore!, 100);
  assert.deepEqual(
    shortlist.excluded.map((entry) => [entry.contributorId, entry.reason]),
    [
      ["carol", "MISSING_REQUIRED_SKILL"],
      ["dave", "SKILL_MATCH_MISSING"],
    ],
  );
  assert.match(shortlist.excluded[0]!.detail!, /python/);

  // Without skillMatches the original reputation-first key is unchanged:
  // carol (99) leads, and no match fields appear.
  const plain = mgr.shortlist(task, { now: T0, reputations });
  assert.equal(plain.ranked[0]!.bid.contributorId, "carol");
  assert.equal(plain.ranked[0]!.matchScore, undefined);
});

test("skill matching: equal match scores fall through to quote, not reputation", () => {
  const literal = (
    contributorId: string,
    matchScore: number,
  ): SkillMatchResult => ({
    contributorId,
    eligible: true,
    exclusions: [],
    skillScore: matchScore,
    reputationScore: 50,
    reputationKnown: false,
    matchScore,
    weights: SKILL_MATCH_WEIGHTS,
    reasons: [],
  });
  const task = new TaskLifecycle("task-1");
  task.dispatch("PUBLISH", { actor: "researcher", at: T0 });
  const mgr = new TaskBiddingManager();
  mgr.placeBid(task, {
    contributorId: "gina",
    quoteAmount: 200,
    estimatedDurationMs: DAY,
    at: T0,
  });
  mgr.placeBid(task, {
    contributorId: "hank",
    quoteAmount: 100,
    estimatedDurationMs: DAY,
    at: T0,
  });
  const shortlist = mgr.shortlist(task, {
    now: T0,
    // gina's reputation is far higher, but reputation is already inside
    // the (equal) match scores, so the cheaper bid wins the tie.
    reputations: [reputation("gina", 95, "trusted"), reputation("hank", 60)],
    skillMatches: [literal("gina", 80), literal("hank", 80)],
  });
  assert.deepEqual(
    shortlist.ranked.map((entry) => entry.bid.contributorId),
    ["hank", "gina"],
  );
  assert.throws(
    () =>
      mgr.shortlist(task, {
        now: T0,
        skillMatches: [literal("gina", 80), literal("gina", 81)],
      }),
    /duplicate skill match/,
  );
});
