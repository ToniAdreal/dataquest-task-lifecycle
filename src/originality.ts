/**
 * Submission originality and duplicate detection for marketplace tasks.
 *
 * A data marketplace pays per accepted submission, so the cheapest
 * fraud is submitting someone else's work — or the same work twice
 * under a second task. This module is the screening surface that
 * sits in front of acceptance:
 *
 * - `normalizeSubmissionText` — Unicode NFKC, case folding,
 *   punctuation/whitespace collapsing, so trivial respelling
 *   (extra spaces, curly quotes, full-width characters) cannot
 *   launder a copy into a "different" submission.
 * - Exact duplicates — SHA-256 over the normalized text; an exact
 *   hash match is reported as `exact_duplicate` with similarity 1.
 * - Near duplicates — word shingles (default 5-grams) with exact
 *   Jaccard similarity over shingle sets, so a copy with a few
 *   words changed still scores high and the report names how many
 *   shingles are shared. Short submissions fall back to unigram
 *   shingles so a 3-word answer is still comparable.
 * - MinHash signatures — a fixed-size (default 64) deterministic
 *   signature per submission whose agreement rate estimates the
 *   Jaccard similarity, for cheap pre-screening before the exact
 *   set comparison. The estimate is reported next to the exact
 *   score, never instead of it.
 * - Relationship-aware verdicts — the same contributor revising
 *   their own submission on the same task is a `self_revision`
 *   (allowed, not fraud); the same contributor recycling work
 *   across tasks is `recycled`; a different contributor matching
 *   is `cross_contributor_copy`. Verdicts combine relationship and
 *   similarity: `original`, `review` (similarity in the review
 *   band), or `duplicate` (at/above the duplicate threshold), each
 *   with explainable reasons naming the best match.
 * - `SubmissionOriginalityIndex` — register accepted submissions,
 *   `check` a candidate without registering it, or
 *   `checkAndRegister` in one step. Every check lands in an
 *   append-only audit trail; reads return defensive copies.
 *
 * Honesty boundaries: this is lexical similarity over caller-
 * supplied text in a single process. It does not detect paraphrase
 * by a language model, translation, or image/audio copies, and a
 * high score is evidence for human review, not proof of intent —
 * two contributors answering a templated task can legitimately
 * overlap, which is why the review band exists. Contributor and
 * task ids are caller-declared, not authentication.
 */

import { createHash } from "node:crypto";

export type OriginalityVerdict = "original" | "review" | "duplicate";

export type OriginalityRelationship =
  | "self_revision"
  | "recycled"
  | "cross_contributor_copy"
  | "none";

export interface OriginalityPolicy {
  /** Word-shingle size. Default 5. */
  shingleSize?: number;
  /** Similarity at/above which a match is a duplicate. Default 0.8. */
  duplicateThreshold?: number;
  /** Similarity at/above which a match needs review. Default 0.5. */
  reviewThreshold?: number;
  /** MinHash signature length. Default 64. */
  minHashSize?: number;
}

export interface ResolvedOriginalityPolicy {
  shingleSize: number;
  duplicateThreshold: number;
  reviewThreshold: number;
  minHashSize: number;
}

export const DEFAULT_ORIGINALITY_POLICY: ResolvedOriginalityPolicy = {
  shingleSize: 5,
  duplicateThreshold: 0.8,
  reviewThreshold: 0.5,
  minHashSize: 64,
};

export interface SubmissionInput {
  submissionId: string;
  taskId: string;
  contributorId: string;
  text: string;
  submittedAt?: string;
}

export interface RegisteredSubmission {
  submissionId: string;
  taskId: string;
  contributorId: string;
  submittedAt?: string;
  /** SHA-256 hex of the normalized text. */
  contentHash: string;
  wordCount: number;
  shingleCount: number;
}

export interface OriginalityMatch {
  submissionId: string;
  taskId: string;
  contributorId: string;
  relationship: Exclude<OriginalityRelationship, "none">;
  exactDuplicate: boolean;
  /** Exact Jaccard similarity over shingle sets, 0..1. */
  similarity: number;
  /** MinHash agreement rate estimating the same similarity, 0..1. */
  estimatedSimilarity: number;
  sharedShingles: number;
}

export interface OriginalityReport {
  submissionId: string;
  verdict: OriginalityVerdict;
  relationship: OriginalityRelationship;
  /** Best (highest-similarity) match, when any shingle is shared. */
  bestMatch?: OriginalityMatch;
  /** All matches at/above the review threshold, best first. */
  matches: OriginalityMatch[];
  reasons: string[];
  contentHash: string;
  wordCount: number;
  shingleCount: number;
  checkedAgainst: number;
}

export interface OriginalityAuditEntry {
  seq: number;
  type: "registered" | "checked";
  submissionId: string;
  verdict?: OriginalityVerdict;
  bestSimilarity?: number;
  at: string;
}

export class OriginalityError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "OriginalityError";
    this.code = code;
  }
}

function fail(code: string, message: string): never {
  throw new OriginalityError(code, message);
}

function requireId(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail("ORIGINALITY_INVALID_INPUT", `${field} must be a non-empty string`);
  }
  return value as string;
}

export function resolveOriginalityPolicy(
  policy: OriginalityPolicy = {},
): ResolvedOriginalityPolicy {
  if (policy === null || typeof policy !== "object" || Array.isArray(policy)) {
    fail("ORIGINALITY_INVALID_POLICY", "policy must be an object");
  }
  const allowed = new Set([
    "shingleSize",
    "duplicateThreshold",
    "reviewThreshold",
    "minHashSize",
  ]);
  for (const key of Object.keys(policy)) {
    if (!allowed.has(key)) {
      fail("ORIGINALITY_INVALID_POLICY", `unknown policy field: ${key}`);
    }
  }
  const resolved: ResolvedOriginalityPolicy = {
    shingleSize: policy.shingleSize ?? DEFAULT_ORIGINALITY_POLICY.shingleSize,
    duplicateThreshold:
      policy.duplicateThreshold ?? DEFAULT_ORIGINALITY_POLICY.duplicateThreshold,
    reviewThreshold:
      policy.reviewThreshold ?? DEFAULT_ORIGINALITY_POLICY.reviewThreshold,
    minHashSize: policy.minHashSize ?? DEFAULT_ORIGINALITY_POLICY.minHashSize,
  };
  if (
    !Number.isInteger(resolved.shingleSize) ||
    resolved.shingleSize < 1 ||
    resolved.shingleSize > 20
  ) {
    fail("ORIGINALITY_INVALID_POLICY", "shingleSize must be an integer 1..20");
  }
  if (
    !Number.isInteger(resolved.minHashSize) ||
    resolved.minHashSize < 8 ||
    resolved.minHashSize > 1024
  ) {
    fail("ORIGINALITY_INVALID_POLICY", "minHashSize must be an integer 8..1024");
  }
  for (const [field, value] of [
    ["duplicateThreshold", resolved.duplicateThreshold],
    ["reviewThreshold", resolved.reviewThreshold],
  ] as const) {
    if (typeof value !== "number" || !(value > 0) || value > 1) {
      fail("ORIGINALITY_INVALID_POLICY", `${field} must be in (0, 1]`);
    }
  }
  if (resolved.reviewThreshold > resolved.duplicateThreshold) {
    fail(
      "ORIGINALITY_INVALID_POLICY",
      "reviewThreshold must not exceed duplicateThreshold",
    );
  }
  return resolved;
}

/** NFKC + case fold + punctuation/whitespace collapse. */
export function normalizeSubmissionText(text: string): string {
  if (typeof text !== "string") {
    fail("ORIGINALITY_INVALID_INPUT", "text must be a string");
  }
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function submissionWords(text: string): string[] {
  const normalized = normalizeSubmissionText(text);
  return normalized.length === 0 ? [] : normalized.split(" ");
}

export function contentHashOf(text: string): string {
  return createHash("sha256")
    .update(normalizeSubmissionText(text), "utf8")
    .digest("hex");
}

/**
 * Word shingles of the normalized text. Submissions shorter than
 * the shingle size fall back to unigrams so they stay comparable.
 */
export function shinglesOf(text: string, shingleSize = 5): Set<string> {
  const words = submissionWords(text);
  const size = words.length < shingleSize ? 1 : shingleSize;
  const shingles = new Set<string>();
  for (let i = 0; i + size <= words.length; i += 1) {
    shingles.add(words.slice(i, i + size).join(" "));
  }
  return shingles;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const item of small) if (large.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** FNV-1a 32-bit, seeded per MinHash slot by mixing the slot index. */
function seededHash(value: string, seed: number): number {
  let hash = (0x811c9dc5 ^ Math.imul(seed + 1, 0x9e3779b1)) >>> 0;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // Final avalanche so adjacent seeds decorrelate.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  return hash >>> 0;
}

export function minHashSignature(
  shingles: Set<string>,
  size = DEFAULT_ORIGINALITY_POLICY.minHashSize,
): number[] {
  const signature = new Array<number>(size).fill(0xffffffff);
  for (const shingle of shingles) {
    for (let slot = 0; slot < size; slot += 1) {
      const value = seededHash(shingle, slot);
      if (value < (signature[slot] as number)) signature[slot] = value;
    }
  }
  return signature;
}

export function minHashEstimate(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) {
    fail(
      "ORIGINALITY_INVALID_INPUT",
      "minHash signatures must be non-empty and equal length",
    );
  }
  let agree = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] === b[i]) agree += 1;
  return agree / a.length;
}

interface StoredSubmission {
  record: RegisteredSubmission;
  shingles: Set<string>;
  signature: number[];
}

export class SubmissionOriginalityIndex {
  readonly #policy: ResolvedOriginalityPolicy;
  readonly #byId = new Map<string, StoredSubmission>();
  readonly #audit: OriginalityAuditEntry[] = [];
  readonly #now: () => string;

  constructor(
    policy: OriginalityPolicy = {},
    options: { now?: () => string } = {},
  ) {
    this.#policy = resolveOriginalityPolicy(policy);
    this.#now = options.now ?? (() => new Date().toISOString());
  }

  get policy(): ResolvedOriginalityPolicy {
    return { ...this.#policy };
  }

  get size(): number {
    return this.#byId.size;
  }

  #prepare(input: SubmissionInput): StoredSubmission {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      fail("ORIGINALITY_INVALID_INPUT", "submission must be an object");
    }
    const allowed = new Set([
      "submissionId",
      "taskId",
      "contributorId",
      "text",
      "submittedAt",
    ]);
    for (const key of Object.keys(input)) {
      if (!allowed.has(key)) {
        fail("ORIGINALITY_INVALID_INPUT", `unknown submission field: ${key}`);
      }
    }
    const submissionId = requireId(input.submissionId, "submissionId");
    const taskId = requireId(input.taskId, "taskId");
    const contributorId = requireId(input.contributorId, "contributorId");
    if (typeof input.text !== "string") {
      fail("ORIGINALITY_INVALID_INPUT", "text must be a string");
    }
    const words = submissionWords(input.text);
    if (words.length === 0) {
      fail(
        "ORIGINALITY_EMPTY_SUBMISSION",
        "submission text has no words after normalization",
      );
    }
    const shingles = shinglesOf(input.text, this.#policy.shingleSize);
    const record: RegisteredSubmission = {
      submissionId,
      taskId,
      contributorId,
      ...(input.submittedAt !== undefined
        ? { submittedAt: requireId(input.submittedAt, "submittedAt") }
        : {}),
      contentHash: contentHashOf(input.text),
      wordCount: words.length,
      shingleCount: shingles.size,
    };
    return {
      record,
      shingles,
      signature: minHashSignature(shingles, this.#policy.minHashSize),
    };
  }

  register(input: SubmissionInput): RegisteredSubmission {
    const stored = this.#prepare(input);
    if (this.#byId.has(stored.record.submissionId)) {
      fail(
        "ORIGINALITY_DUPLICATE_ID",
        `submission already registered: ${stored.record.submissionId}`,
      );
    }
    this.#byId.set(stored.record.submissionId, stored);
    this.#audit.push({
      seq: this.#audit.length + 1,
      type: "registered",
      submissionId: stored.record.submissionId,
      at: this.#now(),
    });
    return { ...stored.record };
  }

  check(input: SubmissionInput): OriginalityReport {
    const candidate = this.#prepare(input);
    const matches: OriginalityMatch[] = [];
    let best: OriginalityMatch | undefined;
    for (const stored of this.#byId.values()) {
      if (stored.record.submissionId === candidate.record.submissionId) {
        continue;
      }
      const exactDuplicate =
        stored.record.contentHash === candidate.record.contentHash;
      let shared = 0;
      const [small, large] =
        candidate.shingles.size <= stored.shingles.size
          ? [candidate.shingles, stored.shingles]
          : [stored.shingles, candidate.shingles];
      for (const shingle of small) if (large.has(shingle)) shared += 1;
      if (shared === 0 && !exactDuplicate) continue;
      const similarity = exactDuplicate
        ? 1
        : jaccardSimilarity(candidate.shingles, stored.shingles);
      const relationship: OriginalityMatch["relationship"] =
        stored.record.contributorId !== candidate.record.contributorId
          ? "cross_contributor_copy"
          : stored.record.taskId === candidate.record.taskId
            ? "self_revision"
            : "recycled";
      const match: OriginalityMatch = {
        submissionId: stored.record.submissionId,
        taskId: stored.record.taskId,
        contributorId: stored.record.contributorId,
        relationship,
        exactDuplicate,
        similarity,
        estimatedSimilarity: minHashEstimate(
          candidate.signature,
          stored.signature,
        ),
        sharedShingles: shared,
      };
      if (best === undefined || similarity > best.similarity) best = match;
      if (similarity >= this.#policy.reviewThreshold) matches.push(match);
    }
    matches.sort(
      (a, b) =>
        b.similarity - a.similarity ||
        a.submissionId.localeCompare(b.submissionId),
    );

    // Self-revisions never convict: judge on the best non-self match.
    const judged = matches.find((m) => m.relationship !== "self_revision");
    const reasons: string[] = [];
    let verdict: OriginalityVerdict = "original";
    if (judged !== undefined) {
      if (judged.similarity >= this.#policy.duplicateThreshold) {
        verdict = "duplicate";
      } else {
        verdict = "review";
      }
      reasons.push(
        judged.exactDuplicate
          ? `exact duplicate of ${judged.submissionId} (normalized content hash match)`
          : `similarity ${judged.similarity.toFixed(3)} to ${judged.submissionId} (${judged.sharedShingles} shared shingles)`,
        judged.relationship === "cross_contributor_copy"
          ? `matched submission belongs to a different contributor (${judged.contributorId})`
          : `same contributor resubmitted work from task ${judged.taskId}`,
      );
    } else if (best !== undefined && best.relationship === "self_revision") {
      reasons.push(
        `matches own earlier submission ${best.submissionId} on the same task (self revision)`,
      );
    } else {
      reasons.push(
        `no registered submission at or above review threshold ${this.#policy.reviewThreshold}`,
      );
    }

    const report: OriginalityReport = {
      submissionId: candidate.record.submissionId,
      verdict,
      relationship: judged?.relationship ?? best?.relationship ?? "none",
      ...(best !== undefined ? { bestMatch: { ...best } } : {}),
      matches: matches.map((m) => ({ ...m })),
      reasons,
      contentHash: candidate.record.contentHash,
      wordCount: candidate.record.wordCount,
      shingleCount: candidate.record.shingleCount,
      checkedAgainst: this.#byId.size,
    };
    this.#audit.push({
      seq: this.#audit.length + 1,
      type: "checked",
      submissionId: candidate.record.submissionId,
      verdict,
      ...(best !== undefined ? { bestSimilarity: best.similarity } : {}),
      at: this.#now(),
    });
    return report;
  }

  /** Check, then register regardless of verdict; caller gates payout. */
  checkAndRegister(input: SubmissionInput): {
    report: OriginalityReport;
    record: RegisteredSubmission;
  } {
    const report = this.check(input);
    const record = this.register(input);
    return { report, record };
  }

  get(submissionId: string): RegisteredSubmission | undefined {
    const stored = this.#byId.get(submissionId);
    return stored === undefined ? undefined : { ...stored.record };
  }

  submissions(): RegisteredSubmission[] {
    return [...this.#byId.values()].map((s) => ({ ...s.record }));
  }

  auditTrail(): OriginalityAuditEntry[] {
    return this.#audit.map((entry) => ({ ...entry }));
  }

  stats(): {
    registered: number;
    checks: number;
    duplicatesFlagged: number;
    reviewsFlagged: number;
  } {
    let checks = 0;
    let duplicatesFlagged = 0;
    let reviewsFlagged = 0;
    for (const entry of this.#audit) {
      if (entry.type !== "checked") continue;
      checks += 1;
      if (entry.verdict === "duplicate") duplicatesFlagged += 1;
      if (entry.verdict === "review") reviewsFlagged += 1;
    }
    return {
      registered: this.#byId.size,
      checks,
      duplicatesFlagged,
      reviewsFlagged,
    };
  }
}
