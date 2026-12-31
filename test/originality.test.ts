import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contentHashOf,
  jaccardSimilarity,
  minHashEstimate,
  minHashSignature,
  normalizeSubmissionText,
  OriginalityError,
  shinglesOf,
  SubmissionOriginalityIndex,
} from "../src/originality.js";

const LONG =
  "the quick brown fox jumps over the lazy dog near the river bank " +
  "while the morning sun rises over the quiet village and the farmers " +
  "prepare their fields for the coming season of rain and harvest";

function index(): SubmissionOriginalityIndex {
  let tick = 0;
  return new SubmissionOriginalityIndex(
    {},
    { now: () => `2026-12-31T00:00:0${tick++}.000Z` },
  );
}

test("normalization folds case, punctuation, width and whitespace", () => {
  assert.equal(
    normalizeSubmissionText("  Hello,   WORLD！ “quoted” "),
    "hello world quoted",
  );
  assert.equal(contentHashOf("Hello, world!"), contentHashOf("hello world"));
});

test("exact cross-contributor copy is a duplicate with similarity 1", () => {
  const idx = index();
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: LONG });
  const report = idx.check({
    submissionId: "s2",
    taskId: "t1",
    contributorId: "bob",
    text: LONG.toUpperCase() + "!!!",
  });
  assert.equal(report.verdict, "duplicate");
  assert.equal(report.relationship, "cross_contributor_copy");
  assert.equal(report.bestMatch?.exactDuplicate, true);
  assert.equal(report.bestMatch?.similarity, 1);
  assert.match(report.reasons[0] as string, /exact duplicate of s1/);
});

test("near copy with a few words changed still flags duplicate", () => {
  const idx = index();
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: LONG });
  const tweaked = LONG.replace("quick brown fox", "quick red fox");
  const report = idx.check({
    submissionId: "s2",
    taskId: "t2",
    contributorId: "bob",
    text: tweaked,
  });
  assert.equal(report.verdict, "duplicate");
  assert.ok((report.bestMatch?.similarity ?? 0) >= 0.8);
  assert.ok((report.bestMatch?.sharedShingles ?? 0) > 0);
});

test("partial overlap lands in the review band", () => {
  const idx = index();
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: LONG });
  const half = LONG.split(" ").slice(0, 30).join(" ") +
    " entirely different closing words about mountains oceans deserts forests cities";
  const report = idx.check({
    submissionId: "s2",
    taskId: "t1",
    contributorId: "bob",
    text: half,
  });
  assert.equal(report.verdict, "review");
  assert.ok((report.bestMatch?.similarity ?? 0) >= 0.5);
  assert.ok((report.bestMatch?.similarity ?? 1) < 0.8);
});

test("unrelated submission is original with no best match", () => {
  const idx = index();
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: LONG });
  const report = idx.check({
    submissionId: "s2",
    taskId: "t1",
    contributorId: "bob",
    text: "quantum entanglement enables correlations between distant particles measured in laboratories",
  });
  assert.equal(report.verdict, "original");
  assert.equal(report.relationship, "none");
  assert.equal(report.bestMatch, undefined);
  assert.equal(report.checkedAgainst, 1);
});

test("self revision on the same task is allowed, not a duplicate", () => {
  const idx = index();
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: LONG });
  const report = idx.check({
    submissionId: "s2",
    taskId: "t1",
    contributorId: "alice",
    text: LONG,
  });
  assert.equal(report.verdict, "original");
  assert.equal(report.relationship, "self_revision");
  assert.match(report.reasons[0] as string, /self revision/);
});

test("same contributor recycling across tasks is flagged", () => {
  const idx = index();
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: LONG });
  const report = idx.check({
    submissionId: "s2",
    taskId: "t9",
    contributorId: "alice",
    text: LONG,
  });
  assert.equal(report.verdict, "duplicate");
  assert.equal(report.relationship, "recycled");
});

test("self revision does not mask a cross-contributor copy", () => {
  const idx = index();
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: LONG });
  idx.register({ submissionId: "s2", taskId: "t1", contributorId: "bob", text: LONG });
  const report = idx.check({
    submissionId: "s3",
    taskId: "t1",
    contributorId: "bob",
    text: LONG,
  });
  assert.equal(report.verdict, "duplicate");
  assert.equal(report.relationship, "cross_contributor_copy");
});

test("short submissions compare via unigram fallback", () => {
  const idx = index();
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: "yes it works" });
  const report = idx.check({
    submissionId: "s2",
    taskId: "t1",
    contributorId: "bob",
    text: "yes it works",
  });
  assert.equal(report.verdict, "duplicate");
  assert.equal(report.shingleCount, 3);
});

test("minhash estimate tracks exact jaccard", () => {
  const a = shinglesOf(LONG, 5);
  const b = shinglesOf(LONG.replace("quick brown fox", "quick red fox"), 5);
  const exact = jaccardSimilarity(a, b);
  const estimate = minHashEstimate(minHashSignature(a), minHashSignature(b));
  assert.ok(Math.abs(estimate - exact) < 0.2, `${estimate} vs ${exact}`);
  assert.equal(minHashEstimate(minHashSignature(a), minHashSignature(a)), 1);
});

test("checkAndRegister registers and stats/audit accumulate", () => {
  const idx = index();
  const first = idx.checkAndRegister({
    submissionId: "s1",
    taskId: "t1",
    contributorId: "alice",
    text: LONG,
  });
  assert.equal(first.report.verdict, "original");
  const second = idx.checkAndRegister({
    submissionId: "s2",
    taskId: "t1",
    contributorId: "bob",
    text: LONG,
  });
  assert.equal(second.report.verdict, "duplicate");
  assert.deepEqual(idx.stats(), {
    registered: 2,
    checks: 2,
    duplicatesFlagged: 1,
    reviewsFlagged: 0,
  });
  assert.equal(idx.auditTrail().length, 4);
  assert.equal(idx.get("s1")?.contributorId, "alice");
  assert.equal(idx.submissions().length, 2);
});

test("validation fails closed with named codes", () => {
  const idx = index();
  assert.throws(
    () => idx.register({ submissionId: "s1", taskId: "t1", contributorId: "a", text: "!!! " }),
    (err: unknown) =>
      err instanceof OriginalityError && err.code === "ORIGINALITY_EMPTY_SUBMISSION",
  );
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "a", text: LONG });
  assert.throws(
    () => idx.register({ submissionId: "s1", taskId: "t1", contributorId: "a", text: LONG }),
    (err: unknown) =>
      err instanceof OriginalityError && err.code === "ORIGINALITY_DUPLICATE_ID",
  );
  assert.throws(
    () => new SubmissionOriginalityIndex({ reviewThreshold: 0.9, duplicateThreshold: 0.8 }),
    (err: unknown) =>
      err instanceof OriginalityError && err.code === "ORIGINALITY_INVALID_POLICY",
  );
  assert.throws(
    () =>
      idx.check({
        submissionId: "s9",
        taskId: "t1",
        contributorId: "a",
        text: LONG,
        // @ts-expect-error unknown field is rejected at runtime
        extra: true,
      }),
    (err: unknown) =>
      err instanceof OriginalityError && err.code === "ORIGINALITY_INVALID_INPUT",
  );
});

test("custom thresholds are honored", () => {
  const idx = new SubmissionOriginalityIndex({
    duplicateThreshold: 0.99,
    reviewThreshold: 0.9,
  });
  idx.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text: LONG });
  const report = idx.check({
    submissionId: "s2",
    taskId: "t1",
    contributorId: "bob",
    text: LONG.replace("quick brown fox", "quick red fox"),
  });
  assert.equal(report.verdict, "original");
  assert.equal(idx.policy.duplicateThreshold, 0.99);
});
