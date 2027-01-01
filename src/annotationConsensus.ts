/**
 * Annotation consensus and inter-rater agreement for marketplace tasks.
 *
 * When several contributors label the same task, a silent majority vote
 * hides exactly the cases a marketplace should look at: ties, weak
 * pluralities, and raters who cannot pass known-answer (gold) tasks.
 * This module is the quality surface for multi-rater annotation:
 *
 * - Consensus recomputation — each task's labels are tallied raw and
 *   weighted by rater calibration. A label is the consensus only when
 *   its weighted share reaches the policy threshold; a tie for first
 *   place is named `TIE` and a weak plurality is named
 *   `LOW_CONSENSUS`, and both route to adjudication instead of an
 *   arbitrary pick. Fewer ratings than the policy minimum is named
 *   `INSUFFICIENT_RATINGS` and decides nothing.
 * - Inter-rater agreement — Cohen's kappa for a pair of raters over
 *   the tasks both rated, and Fleiss' kappa across all raters per
 *   task. Below the policy sample minimum the result is
 *   `INSUFFICIENT_RATINGS` with `kappa: null`: no number is
 *   fabricated from two data points. Gold tasks are excluded from
 *   agreement statistics, since known answers would inflate them.
 * - Gold-task calibration — tasks with a known expected label are
 *   registered as gold. A contributor's gold accuracy is tracked;
 *   once they have enough gold attempts, accuracy below the policy
 *   threshold downweights their labels in consensus (weight = their
 *   accuracy, floored so a voice is discounted, never erased) and
 *   the downweight is named wherever it applies. The calibration
 *   result is also exposed as a named reputation signal so callers
 *   can feed it into contributor reputation alongside task-history
 *   signals.
 * - Adjudication — tie and low-consensus tasks form a queue. An
 *   adjudicator who did not rate the task resolves it with a final
 *   label; the resolution closes the task to new ratings, becomes
 *   the task's final label, and feeds each rater's
 *   agreement-with-final statistics.
 *
 * Honesty boundaries: kappa measures agreement between raters, not
 * correctness of the labels — raters can agree and all be wrong,
 * which is what gold tasks and adjudication are for. Thresholds,
 * sample minimums, and the downweight formula are sample policy,
 * not any annotation standard. Contributor, task, and adjudicator
 * ids are caller-declared, not authentication, and all state is
 * in-process.
 */

export interface AnnotationConsensusPolicy {
  /** Ratings required before a task can reach consensus. Default 2. */
  minRatersPerTask?: number;
  /**
   * Weighted share the leading label must reach (at or above) to be
   * the consensus. Must be in (0.5, 1]. Default 0.6.
   */
  consensusThreshold?: number;
  /** Paired tasks required for a Cohen's kappa. Default 5. */
  minCohenPairs?: number;
  /** Multi-rated tasks required for a Fleiss' kappa. Default 5. */
  minFleissSubjects?: number;
  /** Gold attempts required before calibration applies. Default 5. */
  minGoldTasks?: number;
  /**
   * Gold accuracy at or above which a rater keeps full weight.
   * Below it (with enough gold attempts) the rater is downweighted.
   * Default 0.8.
   */
  goldAccuracyThreshold?: number;
  /** Floor for a downweighted rater's weight, in (0, 1). Default 0.25. */
  minRaterWeight?: number;
}

export interface ResolvedAnnotationConsensusPolicy {
  minRatersPerTask: number;
  consensusThreshold: number;
  minCohenPairs: number;
  minFleissSubjects: number;
  minGoldTasks: number;
  goldAccuracyThreshold: number;
  minRaterWeight: number;
}

export const DEFAULT_ANNOTATION_CONSENSUS_POLICY: ResolvedAnnotationConsensusPolicy =
  Object.freeze({
    minRatersPerTask: 2,
    consensusThreshold: 0.6,
    minCohenPairs: 5,
    minFleissSubjects: 5,
    minGoldTasks: 5,
    goldAccuracyThreshold: 0.8,
    minRaterWeight: 0.25,
  });

export type AnnotationConsensusErrorCode =
  | "INVALID_POLICY"
  | "INVALID_INPUT"
  | "ANNOTATION_CONFLICT"
  | "GOLD_LABEL_CONFLICT"
  | "TASK_ADJUDICATED"
  | "NOT_IN_ADJUDICATION"
  | "ADJUDICATOR_CONFLICT";

export class AnnotationConsensusError extends Error {
  readonly code: AnnotationConsensusErrorCode;
  constructor(code: AnnotationConsensusErrorCode, message: string) {
    super(message);
    this.name = "AnnotationConsensusError";
    this.code = code;
  }
}

export type ConsensusStatus =
  | "consensus"
  | "tie"
  | "low_consensus"
  | "insufficient_ratings"
  | "gold"
  | "adjudicated";

export type ConsensusReasonCode =
  | "CONSENSUS_REACHED"
  | "TIE"
  | "LOW_CONSENSUS"
  | "INSUFFICIENT_RATINGS"
  | "GOLD_TASK"
  | "ADJUDICATED"
  | "DOWNWEIGHTED_RATER";

export interface LabelTally {
  label: string;
  /** Raw number of raters who chose this label. */
  count: number;
  /** Sum of calibration weights behind this label. */
  weightedScore: number;
  /** weightedScore / total weight, 0 when there are no ratings. */
  weightedShare: number;
}

export interface TaskConsensus {
  taskId: string;
  status: ConsensusStatus;
  /**
   * The decided label: the consensus label, the gold expected label,
   * or the adjudicated label. Null while undecided — a tie or weak
   * plurality never silently picks one.
   */
  label: string | null;
  /** Labels tied for first place; non-empty only on a tie. */
  tiedLabels: string[];
  ratings: number;
  /** Weighted share of the leading label, 0 with no ratings. */
  strength: number;
  tallies: LabelTally[];
  /** Raters whose gold calibration downweighted their label here. */
  downweightedRaters: string[];
  reasons: ConsensusReasonCode[];
}

export type KappaStatus = "ok" | "insufficient_ratings";

export type KappaInterpretation =
  | "poor"
  | "slight"
  | "fair"
  | "moderate"
  | "substantial"
  | "almost_perfect";

export interface KappaResult {
  status: KappaStatus;
  /** Null when the sample is insufficient — never fabricated. */
  kappa: number | null;
  /** Observed agreement proportion, null when insufficient. */
  observedAgreement: number | null;
  /** Chance-expected agreement proportion, null when insufficient. */
  expectedAgreement: number | null;
  /** Paired tasks (Cohen) or multi-rated tasks (Fleiss) behind the result. */
  sampleSize: number;
  /** Sample size the policy required. */
  requiredSampleSize: number;
  interpretation: KappaInterpretation | null;
  reasons: Array<"INSUFFICIENT_RATINGS" | "DEGENERATE_SINGLE_LABEL">;
}

export type CalibrationStatus =
  | "insufficient_gold"
  | "calibrated"
  | "downweighted";

export interface ContributorCalibration {
  contributorId: string;
  goldTotal: number;
  goldCorrect: number;
  /** Null until the contributor has rated at least one gold task. */
  goldAccuracy: number | null;
  status: CalibrationStatus;
  /** Weight this contributor's labels carry in consensus. */
  weight: number;
  /**
   * Named signal for contributor reputation: pass, pending, or
   * downweight, so calibration can sit next to task-history signals
   * instead of living in a parallel score table.
   */
  reputationSignal: {
    code:
      | "GOLD_CALIBRATION_PASS"
      | "GOLD_CALIBRATION_PENDING"
      | "GOLD_CALIBRATION_DOWNWEIGHT";
    contributorId: string;
    weight: number;
    goldAccuracy: number | null;
    goldTotal: number;
  };
}

export interface AnnotatorStats {
  contributorId: string;
  tasksRated: number;
  goldTotal: number;
  goldCorrect: number;
  goldAccuracy: number | null;
  calibration: CalibrationStatus;
  weight: number;
  /**
   * Agreement with decided final labels (consensus, gold expected,
   * or adjudicated) on tasks this contributor rated. Rate is null
   * until at least one rated task has a final label.
   */
  agreementWithFinal: {
    compared: number;
    agreed: number;
    rate: number | null;
  };
}

export interface AdjudicationQueueEntry {
  taskId: string;
  reason: "TIE" | "LOW_CONSENSUS";
  tiedLabels: string[];
  ratings: number;
  strength: number;
  tallies: LabelTally[];
}

export interface Adjudication {
  taskId: string;
  adjudicatorId: string;
  label: string;
  rationale: string | null;
  at: string;
  /** What the queue said when the adjudicator took the task. */
  queuedReason: "TIE" | "LOW_CONSENSUS";
}

export interface AnnotationAuditEntry {
  seq: number;
  type: "gold_task_registered" | "annotation_submitted" | "task_adjudicated";
  taskId: string;
  contributorId: string | null;
  label: string | null;
  at: string;
}

export interface AnnotationConsensusStats {
  tasks: number;
  goldTasks: number;
  annotations: number;
  contributors: number;
  consensus: number;
  tie: number;
  lowConsensus: number;
  insufficientRatings: number;
  adjudicated: number;
  adjudicationQueue: number;
  downweightedContributors: number;
}

interface StoredAnnotation {
  taskId: string;
  contributorId: string;
  label: string;
  at: string;
}

function resolvePolicy(
  policy: AnnotationConsensusPolicy = {},
): ResolvedAnnotationConsensusPolicy {
  const resolved = { ...DEFAULT_ANNOTATION_CONSENSUS_POLICY, ...policy };
  const bad = (msg: string): never => {
    throw new AnnotationConsensusError("INVALID_POLICY", msg);
  };
  for (const key of [
    "minRatersPerTask",
    "minCohenPairs",
    "minFleissSubjects",
    "minGoldTasks",
  ] as const) {
    if (!Number.isInteger(resolved[key]) || resolved[key] < 1) {
      bad(`${key} must be a positive integer`);
    }
  }
  if (resolved.minRatersPerTask < 2) {
    bad("minRatersPerTask must be at least 2: one rater is not a consensus");
  }
  if (
    !(resolved.consensusThreshold > 0.5 && resolved.consensusThreshold <= 1)
  ) {
    bad("consensusThreshold must be in (0.5, 1]");
  }
  if (
    !(resolved.goldAccuracyThreshold > 0 && resolved.goldAccuracyThreshold <= 1)
  ) {
    bad("goldAccuracyThreshold must be in (0, 1]");
  }
  if (!(resolved.minRaterWeight > 0 && resolved.minRaterWeight < 1)) {
    bad("minRaterWeight must be in (0, 1)");
  }
  return Object.freeze(resolved);
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AnnotationConsensusError(
      "INVALID_INPUT",
      `${field} must be a non-empty string`,
    );
  }
  return value.trim();
}

function resolveAt(at: string | undefined): string {
  if (at === undefined) return new Date().toISOString();
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) {
    throw new AnnotationConsensusError(
      "INVALID_INPUT",
      `at must be a parseable date string, got ${JSON.stringify(at)}`,
    );
  }
  return parsed.toISOString();
}

/** Landis & Koch bands, as sample policy for reading a kappa value. */
export function interpretKappa(kappa: number): KappaInterpretation {
  if (kappa < 0) return "poor";
  if (kappa <= 0.2) return "slight";
  if (kappa <= 0.4) return "fair";
  if (kappa <= 0.6) return "moderate";
  if (kappa <= 0.8) return "substantial";
  return "almost_perfect";
}

function kappaResult(
  sampleSize: number,
  requiredSampleSize: number,
  observed: number,
  expected: number,
): KappaResult {
  if (sampleSize < requiredSampleSize) {
    return {
      status: "insufficient_ratings",
      kappa: null,
      observedAgreement: null,
      expectedAgreement: null,
      sampleSize,
      requiredSampleSize,
      interpretation: null,
      reasons: ["INSUFFICIENT_RATINGS"],
    };
  }
  // Expected agreement of 1 means every rating used one label; then
  // observed agreement is necessarily 1 and kappa is defined as 1
  // rather than 0/0, with the degeneracy named.
  const degenerate = expected >= 1;
  const kappa = degenerate ? 1 : (observed - expected) / (1 - expected);
  return {
    status: "ok",
    kappa,
    observedAgreement: observed,
    expectedAgreement: expected,
    sampleSize,
    requiredSampleSize,
    interpretation: interpretKappa(kappa),
    reasons: degenerate ? ["DEGENERATE_SINGLE_LABEL"] : [],
  };
}

/**
 * Cohen's kappa over paired labels: one [raterA, raterB] pair per
 * task both raters labeled.
 */
export function cohensKappa(
  pairs: ReadonlyArray<readonly [string, string]>,
  policy: AnnotationConsensusPolicy = {},
): KappaResult {
  const { minCohenPairs } = resolvePolicy(policy);
  const n = pairs.length;
  if (n === 0) return kappaResult(0, minCohenPairs, 0, 0);
  let agreed = 0;
  const marginalA = new Map<string, number>();
  const marginalB = new Map<string, number>();
  for (const [a, b] of pairs) {
    if (a === b) agreed += 1;
    marginalA.set(a, (marginalA.get(a) ?? 0) + 1);
    marginalB.set(b, (marginalB.get(b) ?? 0) + 1);
  }
  let expected = 0;
  for (const [label, countA] of marginalA) {
    expected += (countA / n) * ((marginalB.get(label) ?? 0) / n);
  }
  return kappaResult(n, minCohenPairs, agreed / n, expected);
}

/**
 * Fleiss' kappa over subjects, each subject being the labels its
 * raters gave. Subjects with fewer than two ratings carry no
 * agreement information and are excluded from the sample; the
 * generalized per-subject form allows varying rater counts.
 */
export function fleissKappa(
  subjects: ReadonlyArray<ReadonlyArray<string>>,
  policy: AnnotationConsensusPolicy = {},
): KappaResult {
  const { minFleissSubjects } = resolvePolicy(policy);
  const usable = subjects.filter((labels) => labels.length >= 2);
  if (usable.length === 0) return kappaResult(0, minFleissSubjects, 0, 0);
  let pSum = 0;
  let totalRatings = 0;
  const labelTotals = new Map<string, number>();
  for (const labels of usable) {
    const counts = new Map<string, number>();
    for (const label of labels) {
      counts.set(label, (counts.get(label) ?? 0) + 1);
      labelTotals.set(label, (labelTotals.get(label) ?? 0) + 1);
    }
    const ni = labels.length;
    totalRatings += ni;
    let squares = 0;
    for (const count of counts.values()) squares += count * count;
    pSum += (squares - ni) / (ni * (ni - 1));
  }
  const observed = pSum / usable.length;
  let expected = 0;
  for (const total of labelTotals.values()) {
    const p = total / totalRatings;
    expected += p * p;
  }
  return kappaResult(usable.length, minFleissSubjects, observed, expected);
}

export class AnnotationConsensus {
  readonly policy: ResolvedAnnotationConsensusPolicy;
  readonly #annotations = new Map<string, StoredAnnotation[]>();
  readonly #goldLabels = new Map<string, string>();
  readonly #adjudications = new Map<string, Adjudication>();
  readonly #audit: AnnotationAuditEntry[] = [];

  constructor(policy: AnnotationConsensusPolicy = {}) {
    this.policy = resolvePolicy(policy);
  }

  /**
   * Register a known-answer task. Ratings on it calibrate their
   * raters instead of deciding the task. Re-registering the same
   * label is idempotent; a different label is a named conflict, and
   * an adjudicated task cannot become gold after the fact.
   */
  registerGoldTask(taskId: string, expectedLabel: string, at?: string): void {
    const task = requireText(taskId, "taskId");
    const label = requireText(expectedLabel, "expectedLabel");
    if (this.#adjudications.has(task)) {
      throw new AnnotationConsensusError(
        "TASK_ADJUDICATED",
        `task ${task} is adjudicated and cannot become a gold task`,
      );
    }
    const existing = this.#goldLabels.get(task);
    if (existing !== undefined) {
      if (existing === label) return;
      throw new AnnotationConsensusError(
        "GOLD_LABEL_CONFLICT",
        `gold task ${task} already expects ${JSON.stringify(existing)}, not ${JSON.stringify(label)}`,
      );
    }
    this.#goldLabels.set(task, label);
    this.#record("gold_task_registered", task, null, label, at);
  }

  isGoldTask(taskId: string): boolean {
    return this.#goldLabels.has(requireText(taskId, "taskId"));
  }

  /**
   * Submit one contributor's label for one task. The same
   * contributor re-submitting the same label is idempotent;
   * changing a label is a named conflict, never a silent overwrite.
   * Adjudicated tasks are closed to new ratings.
   */
  submitAnnotation(input: {
    taskId: string;
    contributorId: string;
    label: string;
    at?: string;
  }): TaskConsensus {
    const taskId = requireText(input.taskId, "taskId");
    const contributorId = requireText(input.contributorId, "contributorId");
    const label = requireText(input.label, "label");
    if (this.#adjudications.has(taskId)) {
      throw new AnnotationConsensusError(
        "TASK_ADJUDICATED",
        `task ${taskId} is adjudicated and closed to new ratings`,
      );
    }
    const existing = (this.#annotations.get(taskId) ?? []).find(
      (a) => a.contributorId === contributorId,
    );
    if (existing) {
      if (existing.label === label) return this.consensus(taskId);
      throw new AnnotationConsensusError(
        "ANNOTATION_CONFLICT",
        `contributor ${contributorId} already labeled task ${taskId} as ${JSON.stringify(existing.label)}`,
      );
    }
    const stored: StoredAnnotation = {
      taskId,
      contributorId,
      label,
      at: resolveAt(input.at),
    };
    const list = this.#annotations.get(taskId) ?? [];
    list.push(stored);
    this.#annotations.set(taskId, list);
    this.#record("annotation_submitted", taskId, contributorId, label, input.at);
    return this.consensus(taskId);
  }

  /** Gold calibration and consensus weight for one contributor. */
  calibration(contributorId: string): ContributorCalibration {
    const id = requireText(contributorId, "contributorId");
    let goldTotal = 0;
    let goldCorrect = 0;
    for (const [taskId, expected] of this.#goldLabels) {
      const mine = (this.#annotations.get(taskId) ?? []).find(
        (a) => a.contributorId === id,
      );
      if (!mine) continue;
      goldTotal += 1;
      if (mine.label === expected) goldCorrect += 1;
    }
    const goldAccuracy = goldTotal === 0 ? null : goldCorrect / goldTotal;
    let status: CalibrationStatus;
    let weight: number;
    if (goldTotal < this.policy.minGoldTasks || goldAccuracy === null) {
      // Not enough evidence to judge: full weight, named as pending
      // rather than silently trusted or silently punished.
      status = "insufficient_gold";
      weight = 1;
    } else if (goldAccuracy >= this.policy.goldAccuracyThreshold) {
      status = "calibrated";
      weight = 1;
    } else {
      status = "downweighted";
      weight = Math.max(this.policy.minRaterWeight, goldAccuracy);
    }
    return {
      contributorId: id,
      goldTotal,
      goldCorrect,
      goldAccuracy,
      status,
      weight,
      reputationSignal: {
        code:
          status === "calibrated"
            ? "GOLD_CALIBRATION_PASS"
            : status === "downweighted"
              ? "GOLD_CALIBRATION_DOWNWEIGHT"
              : "GOLD_CALIBRATION_PENDING",
        contributorId: id,
        weight,
        goldAccuracy,
        goldTotal,
      },
    };
  }

  /** Recomputed consensus for one task; unknown tasks are insufficient. */
  consensus(taskId: string): TaskConsensus {
    const task = requireText(taskId, "taskId");
    const annotations = this.#annotations.get(task) ?? [];
    const tallies = this.#tallies(annotations);
    const downweightedRaters = annotations
      .filter((a) => this.calibration(a.contributorId).status === "downweighted")
      .map((a) => a.contributorId)
      .sort();
    const base = {
      taskId: task,
      ratings: annotations.length,
      tallies,
      downweightedRaters,
    };
    const strength = tallies.length === 0 ? 0 : tallies[0]!.weightedShare;

    const adjudication = this.#adjudications.get(task);
    if (adjudication) {
      return {
        ...base,
        status: "adjudicated",
        label: adjudication.label,
        tiedLabels: [],
        strength,
        reasons: ["ADJUDICATED"],
      };
    }
    const goldLabel = this.#goldLabels.get(task);
    if (goldLabel !== undefined) {
      return {
        ...base,
        status: "gold",
        label: goldLabel,
        tiedLabels: [],
        strength,
        reasons: ["GOLD_TASK"],
      };
    }
    if (annotations.length < this.policy.minRatersPerTask) {
      return {
        ...base,
        status: "insufficient_ratings",
        label: null,
        tiedLabels: [],
        strength,
        reasons: ["INSUFFICIENT_RATINGS"],
      };
    }
    const topScore = tallies[0]!.weightedScore;
    const tied = tallies
      .filter((t) => Math.abs(t.weightedScore - topScore) < 1e-9)
      .map((t) => t.label)
      .sort();
    const downweightReason: ConsensusReasonCode[] =
      downweightedRaters.length > 0 ? ["DOWNWEIGHTED_RATER"] : [];
    if (tied.length > 1) {
      return {
        ...base,
        status: "tie",
        label: null,
        tiedLabels: tied,
        strength,
        reasons: ["TIE", ...downweightReason],
      };
    }
    if (strength < this.policy.consensusThreshold) {
      return {
        ...base,
        status: "low_consensus",
        label: null,
        tiedLabels: [],
        strength,
        reasons: ["LOW_CONSENSUS", ...downweightReason],
      };
    }
    return {
      ...base,
      status: "consensus",
      label: tallies[0]!.label,
      tiedLabels: [],
      strength,
      reasons: ["CONSENSUS_REACHED", ...downweightReason],
    };
  }

  /** Tie and low-consensus tasks awaiting an adjudicator, weakest first. */
  adjudicationQueue(): AdjudicationQueueEntry[] {
    const queue: AdjudicationQueueEntry[] = [];
    for (const taskId of this.#annotations.keys()) {
      const result = this.consensus(taskId);
      if (result.status === "tie" || result.status === "low_consensus") {
        queue.push({
          taskId,
          reason: result.status === "tie" ? "TIE" : "LOW_CONSENSUS",
          tiedLabels: result.tiedLabels,
          ratings: result.ratings,
          strength: result.strength,
          tallies: result.tallies,
        });
      }
    }
    return queue.sort(
      (a, b) => a.strength - b.strength || a.taskId.localeCompare(b.taskId),
    );
  }

  /**
   * Resolve a queued task with a final label. The adjudicator must
   * not have rated the task, and only queued tasks can be
   * adjudicated — consensus and gold tasks already have a label.
   */
  adjudicate(input: {
    taskId: string;
    adjudicatorId: string;
    label: string;
    rationale?: string;
    at?: string;
  }): Adjudication {
    const taskId = requireText(input.taskId, "taskId");
    const adjudicatorId = requireText(input.adjudicatorId, "adjudicatorId");
    const label = requireText(input.label, "label");
    const current = this.consensus(taskId);
    if (current.status !== "tie" && current.status !== "low_consensus") {
      throw new AnnotationConsensusError(
        "NOT_IN_ADJUDICATION",
        `task ${taskId} is ${current.status}, not awaiting adjudication`,
      );
    }
    const rated = (this.#annotations.get(taskId) ?? []).some(
      (a) => a.contributorId === adjudicatorId,
    );
    if (rated) {
      throw new AnnotationConsensusError(
        "ADJUDICATOR_CONFLICT",
        `adjudicator ${adjudicatorId} rated task ${taskId} and cannot adjudicate it`,
      );
    }
    const adjudication: Adjudication = {
      taskId,
      adjudicatorId,
      label,
      rationale:
        input.rationale === undefined
          ? null
          : requireText(input.rationale, "rationale"),
      at: resolveAt(input.at),
      queuedReason: current.status === "tie" ? "TIE" : "LOW_CONSENSUS",
    };
    this.#adjudications.set(taskId, adjudication);
    this.#record("task_adjudicated", taskId, adjudicatorId, label, input.at);
    return { ...adjudication };
  }

  adjudication(taskId: string): Adjudication | null {
    const found = this.#adjudications.get(requireText(taskId, "taskId"));
    return found ? { ...found } : null;
  }

  /** Cohen's kappa between two raters over non-gold tasks both rated. */
  pairwiseAgreement(
    contributorA: string,
    contributorB: string,
  ): KappaResult & { contributorA: string; contributorB: string } {
    const a = requireText(contributorA, "contributorA");
    const b = requireText(contributorB, "contributorB");
    const pairs: Array<[string, string]> = [];
    for (const [taskId, annotations] of this.#annotations) {
      if (this.#goldLabels.has(taskId)) continue;
      const labelA = annotations.find((x) => x.contributorId === a)?.label;
      const labelB = annotations.find((x) => x.contributorId === b)?.label;
      if (labelA !== undefined && labelB !== undefined) {
        pairs.push([labelA, labelB]);
      }
    }
    return {
      ...cohensKappa(pairs, this.policy),
      contributorA: a,
      contributorB: b,
    };
  }

  /** Fleiss' kappa across raters over non-gold multi-rated tasks. */
  overallAgreement(): KappaResult {
    const subjects: string[][] = [];
    for (const [taskId, annotations] of this.#annotations) {
      if (this.#goldLabels.has(taskId)) continue;
      subjects.push(annotations.map((a) => a.label));
    }
    return fleissKappa(subjects, this.policy);
  }

  annotatorStats(contributorId: string): AnnotatorStats {
    const id = requireText(contributorId, "contributorId");
    const calibration = this.calibration(id);
    let tasksRated = 0;
    let compared = 0;
    let agreed = 0;
    for (const [taskId, annotations] of this.#annotations) {
      const mine = annotations.find((a) => a.contributorId === id);
      if (!mine) continue;
      tasksRated += 1;
      const finalLabel = this.consensus(taskId).label;
      if (finalLabel === null) continue;
      compared += 1;
      if (mine.label === finalLabel) agreed += 1;
    }
    return {
      contributorId: id,
      tasksRated,
      goldTotal: calibration.goldTotal,
      goldCorrect: calibration.goldCorrect,
      goldAccuracy: calibration.goldAccuracy,
      calibration: calibration.status,
      weight: calibration.weight,
      agreementWithFinal: {
        compared,
        agreed,
        rate: compared === 0 ? null : agreed / compared,
      },
    };
  }

  stats(): AnnotationConsensusStats {
    const contributors = new Set<string>();
    let annotations = 0;
    for (const list of this.#annotations.values()) {
      annotations += list.length;
      for (const a of list) contributors.add(a.contributorId);
    }
    const taskIds = new Set([
      ...this.#annotations.keys(),
      ...this.#goldLabels.keys(),
    ]);
    const counts = {
      consensus: 0,
      tie: 0,
      lowConsensus: 0,
      insufficientRatings: 0,
      adjudicated: 0,
    };
    for (const taskId of taskIds) {
      switch (this.consensus(taskId).status) {
        case "consensus":
          counts.consensus += 1;
          break;
        case "tie":
          counts.tie += 1;
          break;
        case "low_consensus":
          counts.lowConsensus += 1;
          break;
        case "insufficient_ratings":
          counts.insufficientRatings += 1;
          break;
        case "adjudicated":
          counts.adjudicated += 1;
          break;
        case "gold":
          break;
      }
    }
    return {
      tasks: taskIds.size,
      goldTasks: this.#goldLabels.size,
      annotations,
      contributors: contributors.size,
      ...counts,
      adjudicationQueue: counts.tie + counts.lowConsensus,
      downweightedContributors: [...contributors].filter(
        (id) => this.calibration(id).status === "downweighted",
      ).length,
    };
  }

  /** Append-only audit trail; reads return defensive copies. */
  auditTrail(): AnnotationAuditEntry[] {
    return this.#audit.map((entry) => ({ ...entry }));
  }

  #tallies(annotations: StoredAnnotation[]): LabelTally[] {
    const byLabel = new Map<string, { count: number; weightedScore: number }>();
    let totalWeight = 0;
    for (const annotation of annotations) {
      const weight = this.calibration(annotation.contributorId).weight;
      totalWeight += weight;
      const tally = byLabel.get(annotation.label) ?? {
        count: 0,
        weightedScore: 0,
      };
      tally.count += 1;
      tally.weightedScore += weight;
      byLabel.set(annotation.label, tally);
    }
    return [...byLabel.entries()]
      .map(([label, tally]) => ({
        label,
        count: tally.count,
        weightedScore: tally.weightedScore,
        weightedShare: totalWeight === 0 ? 0 : tally.weightedScore / totalWeight,
      }))
      .sort(
        (a, b) =>
          b.weightedScore - a.weightedScore || a.label.localeCompare(b.label),
      );
  }

  #record(
    type: AnnotationAuditEntry["type"],
    taskId: string,
    contributorId: string | null,
    label: string | null,
    at: string | undefined,
  ): void {
    this.#audit.push({
      seq: this.#audit.length + 1,
      type,
      taskId,
      contributorId,
      label,
      at: resolveAt(at),
    });
  }
}
