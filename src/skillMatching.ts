/**
 * Skill-based matching with an explainable score.
 *
 * Reputation (see `reputation.ts`) says how a contributor's past work
 * turned out; bidding (see `bidding.ts`) compares offers. Neither says
 * whether a contributor can do *this* task. This module is that third
 * input, built so every number can be recomputed by hand:
 *
 * - Controlled vocabulary: the caller injects a `SkillTaxonomy` — the
 *   closed set of skill ids this marketplace recognises. Any skill
 *   outside it (in a claim, a requirement, or a task tag) fails closed
 *   with a named `UNKNOWN_SKILL` error instead of silently matching
 *   nothing. Proficiency is an integer 1–5 everywhere; anything else
 *   is rejected.
 * - Claimed vs verified, stored separately: a profile entry carries
 *   the contributor's `claimedLevel` and a `verifiedLevel` derived
 *   from this engine's own task history, never merged into one field.
 *   Derivation rule (recomputable from the inputs): a task counts as
 *   verification evidence for a skill when it carries that skill tag,
 *   its `ACCEPT` actor is the contributor, and its history contains
 *   an approval (`APPROVE` or `ARBITRATE_APPROVE`).
 *   `verifiedLevel = min(5, approved tagged task count)`, and the
 *   contributing task ids are listed on the entry. The verification
 *   source is named on every entry
 *   (`task-history:approved-tagged-tasks`, or `none` when there is no
 *   evidence). When verified evidence exists it overrides the claim
 *   for matching — including downward — because evidence outranks
 *   assertion; the claim is used only when there is no verified
 *   evidence for that skill.
 * - Matching: a required skill the contributor neither claims nor has
 *   verified is a hard exclusion, named `MISSING_REQUIRED_SKILL` per
 *   missing skill — no score compensates for it. A present skill
 *   below the required level is not excluded; the level gap lowers
 *   that skill's score. Per required skill, with effective level `e`
 *   and required level `r`:
 *   `perSkillScore = clamp(80 + 10 * min(max(e - r, 0), 2) - 20 * max(r - e, 0), 0, 100)`
 *   (meeting the requirement scores 80, each level above adds 10 up
 *   to +20, each level below subtracts 20). `skillScore` is the mean
 *   over required skills (50, the neutral value, when a task requires
 *   no skills). The combined score uses pinned weights that are not
 *   caller-tunable, so scores stay comparable across tasks:
 *   `matchScore = 0.7 * skillScore + 0.3 * reputationScore`, where a
 *   contributor with no reputation entry ranks at the neutral prior
 *   50, exactly as in bidding. Every contributing factor appears in
 *   `reasons` with its weighted `contribution`; for an eligible
 *   contributor the contributions sum to `matchScore`.
 * - Composition with bidding: pass `matchContributors(...)` results
 *   to `TaskBiddingManager.shortlist` as `skillMatches`. The match
 *   score then sits FIRST in the shortlist sort key (match score
 *   descending, then quote, duration, placedAt, contributor id);
 *   reputation is not a separate key in that mode because it is
 *   already inside the match score at weight 0.3, and counting it
 *   twice would double-weight track record against fit. Ineligible
 *   matches are excluded from the shortlist with reason
 *   `MISSING_REQUIRED_SKILL`. Without `skillMatches`, the original
 *   reputation-first sort key is unchanged.
 *
 * Honesty boundaries: derived verification is based only on this
 * engine's task history — approved tasks carrying caller-supplied
 * skill tags. It is not external skill certification, not a test, and
 * not identity verification; a tag is only as honest as the caller
 * who attached it, and an approval proves the work was accepted, not
 * that the skill was exercised at any particular depth. Actor strings
 * are caller-declared, not authentication — the same boundary the
 * reputation and bidding modules document.
 */

import type { ContributorReputation } from "./reputation.js";
import { MAX_ACTOR_LENGTH, TaskLifecycle } from "./taskLifecycle.js";

/** Longest skill id accepted into a taxonomy. */
export const MAX_SKILL_ID_LENGTH = 64;

/** Named source of every derived verified level. */
export const SKILL_VERIFICATION_SOURCE =
  "task-history:approved-tagged-tasks" as const;

export type SkillVerificationSource =
  | typeof SKILL_VERIFICATION_SOURCE
  | "none";

/**
 * Pinned match weights. Deliberately not caller-tunable: a match score
 * is only comparable across tasks and contributors if the blend is
 * fixed and documented.
 */
export const SKILL_MATCH_WEIGHTS: Readonly<{
  skill: number;
  reputation: number;
}> = Object.freeze({ skill: 0.7, reputation: 0.3 });

/** Reputation score for a contributor with no reputation entry. */
export const NEUTRAL_REPUTATION_SCORE = 50;

/** Skill score for a task that requires no skills (neutral). */
export const NEUTRAL_SKILL_SCORE = 50;

function fail(message: string): never {
  throw new Error(`invalid skill matching: ${message}`);
}

function assertContributorId(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(`${label} must be a non-empty string`);
  }
  const trimmed = (value as string).trim();
  if (trimmed.length > MAX_ACTOR_LENGTH) {
    fail(`${label} must be at most ${MAX_ACTOR_LENGTH} characters`);
  }
  return trimmed;
}

function assertProficiency(value: unknown, label: string): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 5
  ) {
    fail(`${label} must be an integer proficiency 1-5, got ${String(value)}`);
  }
  return value;
}

/**
 * The controlled vocabulary of skill ids for one marketplace, injected
 * by the caller. Ids are trimmed and case-sensitive (matching
 * contributor-id handling in reputation); duplicates and empty ids are
 * rejected at construction so a typo'd vocabulary fails once, loudly,
 * instead of at every match.
 */
export class SkillTaxonomy {
  readonly skills: readonly string[];
  private readonly _known: ReadonlySet<string>;

  constructor(skills: readonly string[]) {
    if (!Array.isArray(skills) || skills.length === 0) {
      fail("taxonomy must be a non-empty array of skill ids");
    }
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const raw of skills) {
      if (typeof raw !== "string" || raw.trim().length === 0) {
        fail("taxonomy skill ids must be non-empty strings");
      }
      const skill = raw.trim();
      if (skill.length > MAX_SKILL_ID_LENGTH) {
        fail(
          `skill id "${skill}" exceeds ${MAX_SKILL_ID_LENGTH} characters`,
        );
      }
      if (seen.has(skill)) fail(`duplicate skill "${skill}" in taxonomy`);
      seen.add(skill);
      normalized.push(skill);
    }
    this.skills = Object.freeze(normalized);
    this._known = seen;
    Object.freeze(this);
  }

  has(skill: string): boolean {
    return typeof skill === "string" && this._known.has(skill.trim());
  }

  /** Return the trimmed id, or fail closed with `UNKNOWN_SKILL`. */
  assertSkill(skill: unknown, label: string): string {
    if (typeof skill !== "string" || skill.trim().length === 0) {
      fail(`${label} must be a non-empty skill id string`);
    }
    const trimmed = (skill as string).trim();
    if (!this._known.has(trimmed)) {
      throw new Error(
        `UNKNOWN_SKILL: skill "${trimmed}" (${label}) is not in the ` +
          `taxonomy [${this.skills.join(", ")}]`,
      );
    }
    return trimmed;
  }
}

function assertTaxonomy(value: unknown): SkillTaxonomy {
  if (!(value instanceof SkillTaxonomy)) {
    fail("taxonomy must be a SkillTaxonomy");
  }
  return value;
}

/** One skill on a contributor profile: claim and evidence, unmerged. */
export interface ContributorSkillEntry {
  skill: string;
  /** Self-declared proficiency 1–5; absent when never claimed. */
  claimedLevel?: number;
  /**
   * Derived from approved tagged tasks in this engine's history:
   * `min(5, approvedTaskCount)`. 0 means no verified evidence.
   */
  verifiedLevel: number;
  verificationSource: SkillVerificationSource;
  /** Approved tagged tasks behind `verifiedLevel`, in input order. */
  verifiedTaskIds: string[];
  /** Distinct approved tagged tasks counted (before the cap of 5). */
  approvedTaskCount: number;
}

export interface ContributorSkillProfile {
  contributorId: string;
  /** Entries in taxonomy order; only claimed or verified skills appear. */
  skills: ContributorSkillEntry[];
}

/** Caller-supplied claim: skill id -> claimed proficiency 1–5. */
export interface ClaimedSkillProfile {
  contributorId: string;
  claimed: Readonly<Record<string, number>>;
}

/**
 * Skill tags per task id, supplied by the caller (the lifecycle itself
 * records no tags). Every tagged task id must exist in the task list
 * passed alongside, so a typo'd id cannot silently drop evidence.
 */
export type TaskSkillTags = Readonly<Record<string, readonly string[]>>;

interface VerifiedEvidence {
  taskIds: string[];
}

/**
 * Derive verified skill evidence from task histories. Returns, per
 * contributor, per skill, the approved tagged task ids. Attribution
 * mirrors reputation: the contributor is the trimmed `ACCEPT` actor;
 * tasks with no attributable acceptance contribute nothing.
 */
function deriveVerifiedEvidence(
  taxonomy: SkillTaxonomy,
  tasks: readonly TaskLifecycle[],
  taskSkillTags: TaskSkillTags,
): Map<string, Map<string, VerifiedEvidence>> {
  if (!Array.isArray(tasks)) fail("tasks must be an array");
  if (
    typeof taskSkillTags !== "object" ||
    taskSkillTags === null ||
    Array.isArray(taskSkillTags)
  ) {
    fail("taskSkillTags must be an object mapping task id to skill ids");
  }
  const taskById = new Map<string, TaskLifecycle>();
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i]!;
    if (!(task instanceof TaskLifecycle)) {
      fail(`tasks[${i}] must be a TaskLifecycle`);
    }
    if (taskById.has(task.id)) {
      fail(`duplicate task id "${task.id}" would double-count evidence`);
    }
    taskById.set(task.id, task);
  }

  const byContributor = new Map<string, Map<string, VerifiedEvidence>>();
  for (const [taskId, rawTags] of Object.entries(taskSkillTags)) {
    const task = taskById.get(taskId);
    if (task === undefined) {
      fail(`taskSkillTags names unknown task "${taskId}"`);
    }
    if (!Array.isArray(rawTags)) {
      fail(`taskSkillTags["${taskId}"] must be an array of skill ids`);
    }
    const tags: string[] = [];
    const seenTags = new Set<string>();
    for (const raw of rawTags) {
      const skill = taxonomy.assertSkill(raw, `tag on task "${taskId}"`);
      if (seenTags.has(skill)) {
        fail(`duplicate skill tag "${skill}" on task "${taskId}"`);
      }
      seenTags.add(skill);
      tags.push(skill);
    }
    if (tags.length === 0) continue;

    const history = task.history;
    const accept = history.find((entry) => entry.event === "ACCEPT");
    const contributorId = accept?.actor?.trim();
    if (contributorId === undefined || contributorId === "") continue;
    const approved = history.some(
      (entry) =>
        entry.event === "APPROVE" || entry.event === "ARBITRATE_APPROVE",
    );
    if (!approved) continue;

    let bySkill = byContributor.get(contributorId);
    if (bySkill === undefined) {
      bySkill = new Map();
      byContributor.set(contributorId, bySkill);
    }
    for (const skill of tags) {
      let evidence = bySkill.get(skill);
      if (evidence === undefined) {
        evidence = { taskIds: [] };
        bySkill.set(skill, evidence);
      }
      evidence.taskIds.push(taskId);
    }
  }
  return byContributor;
}

/**
 * Build contributor skill profiles from claims plus verified evidence
 * derived from `tasks`/`taskSkillTags`. The profile set is the union
 * of claiming contributors and contributors with verified evidence, so
 * proven skill is visible even without a claim. Profiles are sorted
 * by contributor id; entries follow taxonomy order.
 */
export function buildSkillProfiles(
  taxonomy: SkillTaxonomy,
  claims: readonly ClaimedSkillProfile[],
  tasks: readonly TaskLifecycle[] = [],
  taskSkillTags: TaskSkillTags = {},
): ContributorSkillProfile[] {
  assertTaxonomy(taxonomy);
  if (!Array.isArray(claims)) fail("claims must be an array");

  const claimedByContributor = new Map<string, Map<string, number>>();
  for (const claim of claims) {
    if (typeof claim !== "object" || claim === null || Array.isArray(claim)) {
      fail("each claimed profile must be an object");
    }
    const contributorId = assertContributorId(
      claim.contributorId,
      "claimed profile contributorId",
    );
    if (claimedByContributor.has(contributorId)) {
      fail(`duplicate claimed profile for contributor "${contributorId}"`);
    }
    if (
      typeof claim.claimed !== "object" ||
      claim.claimed === null ||
      Array.isArray(claim.claimed)
    ) {
      fail(`claimed skills for "${contributorId}" must be an object`);
    }
    const bySkill = new Map<string, number>();
    for (const [rawSkill, level] of Object.entries(claim.claimed)) {
      const skill = taxonomy.assertSkill(
        rawSkill,
        `claim by "${contributorId}"`,
      );
      bySkill.set(
        skill,
        assertProficiency(level, `claimed proficiency for "${skill}"`),
      );
    }
    claimedByContributor.set(contributorId, bySkill);
  }

  const verified = deriveVerifiedEvidence(taxonomy, tasks, taskSkillTags);
  const contributorIds = new Set<string>([
    ...claimedByContributor.keys(),
    ...verified.keys(),
  ]);

  const profiles: ContributorSkillProfile[] = [];
  for (const contributorId of contributorIds) {
    const claimed = claimedByContributor.get(contributorId);
    const evidence = verified.get(contributorId);
    const skills: ContributorSkillEntry[] = [];
    for (const skill of taxonomy.skills) {
      const claimedLevel = claimed?.get(skill);
      const taskIds = evidence?.get(skill)?.taskIds ?? [];
      if (claimedLevel === undefined && taskIds.length === 0) continue;
      const entry: ContributorSkillEntry = {
        skill,
        verifiedLevel: Math.min(5, taskIds.length),
        verificationSource:
          taskIds.length > 0 ? SKILL_VERIFICATION_SOURCE : "none",
        verifiedTaskIds: [...taskIds],
        approvedTaskCount: taskIds.length,
      };
      if (claimedLevel !== undefined) entry.claimedLevel = claimedLevel;
      skills.push(Object.freeze(entry));
    }
    profiles.push(
      Object.freeze({ contributorId, skills: Object.freeze(skills) as ContributorSkillEntry[] }),
    );
  }
  profiles.sort((a, b) =>
    a.contributorId < b.contributorId
      ? -1
      : a.contributorId > b.contributorId
        ? 1
        : 0,
  );
  return profiles;
}

/** One required skill for a task. Equal weight with the others. */
export interface SkillRequirement {
  skill: string;
  requiredLevel: number;
}

export type SkillMatchReasonCode =
  | "SKILL_LEVEL"
  | "MISSING_REQUIRED_SKILL"
  | "NO_REQUIRED_SKILLS"
  | "REPUTATION"
  | "REPUTATION_NEUTRAL_PRIOR";

/** One explainability row per contributing factor. */
export interface SkillMatchReason {
  code: SkillMatchReasonCode;
  /** Present on per-skill rows. */
  skill?: string;
  requiredLevel?: number;
  claimedLevel?: number;
  verifiedLevel?: number;
  /** Level actually scored: verified if present, else claimed. */
  effectiveLevel?: number;
  levelSource?: "verified" | "claimed" | "none";
  /** `max(required - effective, 0)`; 0 when the requirement is met. */
  levelGap?: number;
  /** Per-skill score before weighting (per-skill rows only). */
  perSkillScore?: number;
  /**
   * Weighted points this factor adds to `matchScore`. For an eligible
   * contributor the contributions sum to `matchScore`; exclusion rows
   * contribute 0 because an excluded contributor has no score.
   */
  contribution: number;
  detail: string;
}

export interface SkillMatchExclusion {
  code: "MISSING_REQUIRED_SKILL";
  skill: string;
  requiredLevel: number;
}

export interface SkillMatchResult {
  contributorId: string;
  eligible: boolean;
  /** Named hard exclusions; empty exactly when `eligible` is true. */
  exclusions: SkillMatchExclusion[];
  /** Mean per-skill score 0–100; `null` when excluded. */
  skillScore: number | null;
  /** Reputation score used (neutral prior 50 when unknown). */
  reputationScore: number;
  reputationKnown: boolean;
  /** `0.7 * skillScore + 0.3 * reputationScore`; `null` when excluded. */
  matchScore: number | null;
  weights: Readonly<{ skill: number; reputation: number }>;
  reasons: SkillMatchReason[];
}

export interface SkillMatchEntry extends SkillMatchResult {
  /** 1-based position among eligible contributors. */
  rank: number;
}

export interface SkillMatchRanking {
  /** Eligible, by match score desc, skill score desc, reputation desc, id asc. */
  ranked: SkillMatchEntry[];
  /** Hard-excluded, by contributor id asc. Never silently dropped. */
  excluded: SkillMatchResult[];
}

function resolveRequirements(
  taxonomy: SkillTaxonomy,
  requirements: readonly SkillRequirement[],
): SkillRequirement[] {
  if (!Array.isArray(requirements)) fail("requirements must be an array");
  const seen = new Set<string>();
  const resolved: SkillRequirement[] = [];
  for (const requirement of requirements) {
    if (
      typeof requirement !== "object" ||
      requirement === null ||
      Array.isArray(requirement)
    ) {
      fail("each requirement must be an object");
    }
    const skill = taxonomy.assertSkill(requirement.skill, "requirement");
    if (seen.has(skill)) fail(`duplicate requirement for skill "${skill}"`);
    seen.add(skill);
    resolved.push({
      skill,
      requiredLevel: assertProficiency(
        requirement.requiredLevel,
        `required proficiency for "${skill}"`,
      ),
    });
  }
  return resolved;
}

function validateProfile(
  taxonomy: SkillTaxonomy,
  profile: ContributorSkillProfile,
): Map<string, ContributorSkillEntry> {
  if (typeof profile !== "object" || profile === null || Array.isArray(profile)) {
    fail("profile must be an object");
  }
  assertContributorId(profile.contributorId, "profile contributorId");
  if (!Array.isArray(profile.skills)) fail("profile.skills must be an array");
  const bySkill = new Map<string, ContributorSkillEntry>();
  for (const entry of profile.skills) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      fail("each profile skill entry must be an object");
    }
    const skill = taxonomy.assertSkill(entry.skill, "profile entry");
    if (bySkill.has(skill)) {
      fail(`duplicate profile entry for skill "${skill}"`);
    }
    if (entry.claimedLevel !== undefined) {
      assertProficiency(entry.claimedLevel, `claimed proficiency for "${skill}"`);
    }
    if (
      !Number.isInteger(entry.verifiedLevel) ||
      entry.verifiedLevel < 0 ||
      entry.verifiedLevel > 5
    ) {
      fail(`verifiedLevel for "${skill}" must be an integer 0-5`);
    }
    // A verified level must name the one derivation this engine
    // performs; a hand-built profile cannot mint verified evidence
    // under some other source label.
    if (entry.verifiedLevel > 0 && entry.verificationSource !== SKILL_VERIFICATION_SOURCE) {
      fail(
        `verifiedLevel for "${skill}" must name verification source ` +
          `"${SKILL_VERIFICATION_SOURCE}"`,
      );
    }
    if (entry.verifiedLevel === 0 && entry.verificationSource !== "none") {
      fail(`unverified skill "${skill}" must have verification source "none"`);
    }
    bySkill.set(skill, entry);
  }
  return bySkill;
}

function perSkillScore(effectiveLevel: number, requiredLevel: number): number {
  const surplus = Math.min(Math.max(effectiveLevel - requiredLevel, 0), 2);
  const gap = Math.max(requiredLevel - effectiveLevel, 0);
  return Math.min(100, Math.max(0, 80 + 10 * surplus - 20 * gap));
}

function matchOne(
  taxonomy: SkillTaxonomy,
  profile: ContributorSkillProfile,
  requirements: readonly SkillRequirement[],
  reputation: ContributorReputation | undefined,
): SkillMatchResult {
  const contributorId = assertContributorId(
    profile.contributorId,
    "profile contributorId",
  );
  const bySkill = validateProfile(taxonomy, profile);

  let reputationScore = NEUTRAL_REPUTATION_SCORE;
  let reputationKnown = false;
  if (reputation !== undefined) {
    if (
      typeof reputation !== "object" ||
      reputation === null ||
      typeof reputation.score !== "number" ||
      !Number.isFinite(reputation.score) ||
      reputation.score < 0 ||
      reputation.score > 100
    ) {
      fail(`reputation for "${contributorId}" must carry a score 0-100`);
    }
    reputationScore = reputation.score;
    reputationKnown = true;
  }

  const reasons: SkillMatchReason[] = [];
  const exclusions: SkillMatchExclusion[] = [];
  const perSkillScores: number[] = [];

  for (const { skill, requiredLevel } of requirements) {
    const entry = bySkill.get(skill);
    const claimedLevel = entry?.claimedLevel;
    const verifiedLevel = entry?.verifiedLevel ?? 0;
    const hasSkill = claimedLevel !== undefined || verifiedLevel > 0;
    if (!hasSkill) {
      exclusions.push({ code: "MISSING_REQUIRED_SKILL", skill, requiredLevel });
      reasons.push({
        code: "MISSING_REQUIRED_SKILL",
        skill,
        requiredLevel,
        verifiedLevel: 0,
        effectiveLevel: 0,
        levelSource: "none",
        levelGap: requiredLevel,
        contribution: 0,
        detail:
          `required skill "${skill}" (level ${requiredLevel}) is neither ` +
          "claimed nor verified; hard exclusion",
      });
      continue;
    }
    const levelSource = verifiedLevel > 0 ? "verified" : "claimed";
    const effectiveLevel = verifiedLevel > 0 ? verifiedLevel : claimedLevel!;
    const gap = Math.max(requiredLevel - effectiveLevel, 0);
    const score = perSkillScore(effectiveLevel, requiredLevel);
    perSkillScores.push(score);
    const reason: SkillMatchReason = {
      code: "SKILL_LEVEL",
      skill,
      requiredLevel,
      verifiedLevel,
      effectiveLevel,
      levelSource,
      levelGap: gap,
      perSkillScore: score,
      contribution:
        (SKILL_MATCH_WEIGHTS.skill * score) / requirements.length,
      detail:
        `"${skill}": effective level ${effectiveLevel} (${levelSource}) ` +
        `vs required ${requiredLevel}` +
        (gap > 0 ? `, gap ${gap}` : ", requirement met") +
        `; per-skill score ${score}`,
    };
    if (claimedLevel !== undefined) reason.claimedLevel = claimedLevel;
    reasons.push(reason);
  }

  const eligible = exclusions.length === 0;
  let skillScore: number | null;
  if (!eligible) {
    skillScore = null;
    // Excluded contributors have no score for contributions to sum to.
    for (const reason of reasons) reason.contribution = 0;
  } else if (requirements.length === 0) {
    skillScore = NEUTRAL_SKILL_SCORE;
    reasons.push({
      code: "NO_REQUIRED_SKILLS",
      contribution: SKILL_MATCH_WEIGHTS.skill * NEUTRAL_SKILL_SCORE,
      detail:
        `task requires no skills; skill score is the neutral ` +
        `${NEUTRAL_SKILL_SCORE}`,
    });
  } else {
    skillScore =
      perSkillScores.reduce((sum, score) => sum + score, 0) /
      perSkillScores.length;
  }

  reasons.push({
    code: reputationKnown ? "REPUTATION" : "REPUTATION_NEUTRAL_PRIOR",
    contribution: eligible
      ? SKILL_MATCH_WEIGHTS.reputation * reputationScore
      : 0,
    detail: reputationKnown
      ? `reputation score ${reputationScore} at weight ${SKILL_MATCH_WEIGHTS.reputation}`
      : `no reputation entry; neutral prior ${NEUTRAL_REPUTATION_SCORE} ` +
        `at weight ${SKILL_MATCH_WEIGHTS.reputation}`,
  });

  return Object.freeze({
    contributorId,
    eligible,
    exclusions,
    skillScore,
    reputationScore,
    reputationKnown,
    matchScore: eligible
      ? SKILL_MATCH_WEIGHTS.skill * skillScore! +
        SKILL_MATCH_WEIGHTS.reputation * reputationScore
      : null,
    weights: SKILL_MATCH_WEIGHTS,
    reasons,
  });
}

/**
 * Match one contributor profile against a task's skill requirements.
 * `reputation` is that contributor's record from `scoreContributors`
 * (or `undefined` for the neutral prior).
 */
export function matchContributor(
  taxonomy: SkillTaxonomy,
  profile: ContributorSkillProfile,
  requirements: readonly SkillRequirement[],
  reputation?: ContributorReputation,
): SkillMatchResult {
  assertTaxonomy(taxonomy);
  return matchOne(
    taxonomy,
    profile,
    resolveRequirements(taxonomy, requirements),
    reputation,
  );
}

/**
 * Match many profiles against one task's requirements and rank the
 * eligible ones. Reputations are matched by contributor id; a
 * contributor with no entry ranks at the neutral prior, and duplicate
 * profiles or reputation records fail closed rather than double-count.
 */
export function matchContributors(
  taxonomy: SkillTaxonomy,
  profiles: readonly ContributorSkillProfile[],
  requirements: readonly SkillRequirement[],
  reputations: readonly ContributorReputation[] = [],
): SkillMatchRanking {
  assertTaxonomy(taxonomy);
  if (!Array.isArray(profiles)) fail("profiles must be an array");
  if (!Array.isArray(reputations)) fail("reputations must be an array");
  const resolved = resolveRequirements(taxonomy, requirements);

  const reputationById = new Map<string, ContributorReputation>();
  for (const reputation of reputations) {
    if (
      typeof reputation !== "object" ||
      reputation === null ||
      typeof reputation.contributorId !== "string"
    ) {
      fail("each reputation needs a contributorId");
    }
    const id = reputation.contributorId.trim();
    if (reputationById.has(id)) {
      fail(`duplicate reputation record for contributor "${id}"`);
    }
    reputationById.set(id, reputation);
  }

  const seenProfiles = new Set<string>();
  const results: SkillMatchResult[] = [];
  for (const profile of profiles) {
    const id =
      typeof profile === "object" && profile !== null
        ? assertContributorId(profile.contributorId, "profile contributorId")
        : fail("profile must be an object");
    if (seenProfiles.has(id)) fail(`duplicate profile for contributor "${id}"`);
    seenProfiles.add(id);
    results.push(matchOne(taxonomy, profile, resolved, reputationById.get(id)));
  }

  const ranked: SkillMatchEntry[] = results
    .filter((result) => result.eligible)
    .sort(
      (a, b) =>
        b.matchScore! - a.matchScore! ||
        b.skillScore! - a.skillScore! ||
        b.reputationScore - a.reputationScore ||
        (a.contributorId < b.contributorId
          ? -1
          : a.contributorId > b.contributorId
            ? 1
            : 0),
    )
    .map((result, index) => Object.freeze({ ...result, rank: index + 1 }));
  const excluded = results
    .filter((result) => !result.eligible)
    .sort((a, b) =>
      a.contributorId < b.contributorId
        ? -1
        : a.contributorId > b.contributorId
          ? 1
          : 0,
    );
  return Object.freeze({ ranked, excluded });
}
