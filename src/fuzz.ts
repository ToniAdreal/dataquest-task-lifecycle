/**
 * Seeded property-based fuzz harness for the task-lifecycle state
 * machine (backlog #1839).
 *
 * The hand-written suites pin individual behaviours; this harness
 * checks the invariants that must hold under *arbitrary* event
 * sequences: legal and illegal events mixed, logical-time advances,
 * and duplicate deliveries (idempotency-key retries). A seeded PRNG
 * generates a fully serializable step table, the runner executes it
 * against real `TaskLifecycle` instances, and after every step an
 * invariant checker re-derives the expected state from the audit
 * history alone:
 *
 * - the recorded history is a walk over an *independent* oracle copy
 *   of the transition table (below), so relaxing a transition guard
 *   in `taskLifecycle.ts` cannot silently re-define legality here;
 * - seq numbers are contiguous, from/to links continuous, timestamps
 *   canonical and non-decreasing, and the hash chain verifies;
 * - a rejected dispatch mutates nothing, an accepted dispatch appends
 *   exactly one entry, and a duplicate delivery under a consumed
 *   idempotency key is an exact no-op;
 * - money is conserved: the quote, cumulative paid amount, split
 *   sums, and `remainingOwed` all agree with an independent
 *   recomputation over the history, in integer minor units;
 * - budget counters (resubmits, disputes, state visits) never exceed
 *   their budgets and never move backwards;
 * - time alone never moves a task (SLA deadlines are advisory), and
 *   every task rebuilds identically from its history and from a JSON
 *   snapshot round-trip.
 *
 * Determinism: generation and execution read no wall clock — every
 * dispatch carries an explicit `at` from a logical clock — so the
 * same seed always produces the same steps, the same report, and the
 * same failure. A failure throws {@link FuzzInvariantError} carrying
 * the seed and the step prefix that reproduces it;
 * {@link shrinkFuzzSteps} greedily removes steps while the failure
 * persists to minimise the reproduction.
 *
 * Honest boundary: this is in-process, model-level fuzzing of one
 * task at a time. It does not fuzz concurrent dispatchers racing on
 * one instance, persistence-layer corruption, or wall-clock SLA
 * behaviour — those need different harnesses.
 */

import {
  TaskLifecycle,
  allowedEvents,
  fromMinorUnits,
  remainingOwed,
  toMinorUnits,
  transitionTable,
  verifyHistoryChain,
  type ArbitrationSplitCents,
  type DispatchOptions,
  type TaskEvent,
  type TaskHistoryEntry,
  type TaskLifecycleOptions,
  type TaskState,
} from "./taskLifecycle.js";

/** Every state the machine may occupy (oracle copy, see header). */
export const FUZZ_ALL_STATES: readonly TaskState[] = [
  "DRAFT",
  "OPEN",
  "ACCEPTED",
  "CAPTURING",
  "SUBMITTED",
  "IN_REVIEW",
  "APPROVED",
  "PAYOUT_PENDING",
  "PAID",
  "REJECTED",
  "DISPUTED",
  "SPLIT_SETTLED",
  "ABANDONED",
  "EXPIRED",
];

/** Every event the machine may be offered (oracle copy). */
export const FUZZ_ALL_EVENTS: readonly TaskEvent[] = [
  "PUBLISH",
  "ACCEPT",
  "START_CAPTURE",
  "SUBMIT",
  "BEGIN_REVIEW",
  "APPROVE",
  "REJECT",
  "RESUBMIT",
  "REQUEST_PAYOUT",
  "PAYOUT_COMPLETE",
  "PARTIAL_PAYOUT",
  "DISPUTE",
  "ARBITRATE_APPROVE",
  "ARBITRATE_REJECT",
  "ARBITRATE_SPLIT",
  "ABANDON",
  "EXPIRE",
];

/**
 * Independent oracle copy of the legal transition edges. This table
 * is deliberately *not* derived from `transitionTable()`: the fuzz
 * harness exists to catch a guard that was relaxed by mistake, and
 * an oracle read from the implementation under test would ratify
 * the mistake. `runFuzz` asserts the two tables agree before the
 * first step, so an intentional transition change must update both.
 */
export const FUZZ_EXPECTED_EDGES: ReadonlyArray<{
  from: TaskState;
  event: TaskEvent;
  to: TaskState;
}> = [
  { from: "DRAFT", event: "PUBLISH", to: "OPEN" },
  { from: "OPEN", event: "ACCEPT", to: "ACCEPTED" },
  { from: "OPEN", event: "EXPIRE", to: "EXPIRED" },
  { from: "ACCEPTED", event: "START_CAPTURE", to: "CAPTURING" },
  { from: "ACCEPTED", event: "ABANDON", to: "ABANDONED" },
  { from: "ACCEPTED", event: "EXPIRE", to: "EXPIRED" },
  { from: "CAPTURING", event: "SUBMIT", to: "SUBMITTED" },
  { from: "CAPTURING", event: "ABANDON", to: "ABANDONED" },
  { from: "CAPTURING", event: "EXPIRE", to: "EXPIRED" },
  { from: "SUBMITTED", event: "BEGIN_REVIEW", to: "IN_REVIEW" },
  { from: "SUBMITTED", event: "EXPIRE", to: "EXPIRED" },
  { from: "IN_REVIEW", event: "APPROVE", to: "APPROVED" },
  { from: "IN_REVIEW", event: "REJECT", to: "REJECTED" },
  { from: "IN_REVIEW", event: "EXPIRE", to: "EXPIRED" },
  { from: "APPROVED", event: "REQUEST_PAYOUT", to: "PAYOUT_PENDING" },
  { from: "APPROVED", event: "EXPIRE", to: "EXPIRED" },
  { from: "PAYOUT_PENDING", event: "PAYOUT_COMPLETE", to: "PAID" },
  { from: "PAYOUT_PENDING", event: "PARTIAL_PAYOUT", to: "PAYOUT_PENDING" },
  { from: "PAYOUT_PENDING", event: "EXPIRE", to: "EXPIRED" },
  { from: "REJECTED", event: "DISPUTE", to: "DISPUTED" },
  { from: "REJECTED", event: "RESUBMIT", to: "CAPTURING" },
  { from: "DISPUTED", event: "ARBITRATE_APPROVE", to: "APPROVED" },
  { from: "DISPUTED", event: "ARBITRATE_REJECT", to: "REJECTED" },
  { from: "DISPUTED", event: "ARBITRATE_SPLIT", to: "SPLIT_SETTLED" },
];

const ORACLE_TARGET = new Map<string, TaskState>(
  FUZZ_EXPECTED_EDGES.map((e) => [`${e.from}|${e.event}`, e.to]),
);
const ORACLE_TERMINAL: ReadonlySet<TaskState> = new Set([
  "PAID",
  "SPLIT_SETTLED",
  "ABANDONED",
  "EXPIRED",
]);

/** Seeds run by `npm test` and by `npm run fuzz` with no arguments. */
export const DEFAULT_FUZZ_SEEDS: readonly number[] = [
  1839, 20261221, 42, 7, 1001, 555, 9001, 31337, 271828, 161803, 12345,
  67890, 20261005, 999983, 424242, 8675309, 13579, 24680, 112358, 777,
];

/** Default generated steps per seed. */
export const DEFAULT_FUZZ_STEPS = 240;

/**
 * Budgets every fuzz task runs under, so budget-exhaustion rejections
 * are part of the generated mix instead of an untested corner.
 */
export const DEFAULT_FUZZ_TASK_OPTIONS: TaskLifecycleOptions = {
  maxResubmits: 1,
  maxDisputes: 1,
  maxVisitsByState: { CAPTURING: 3, REJECTED: 3 },
};

/** mulberry32: tiny deterministic PRNG, identical across runs/platforms. */
export function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One serializable fuzz step. Steps replay verbatim, byte for byte. */
export type FuzzStep =
  | {
      kind: "dispatch";
      taskIndex: number;
      event: TaskEvent;
      actor: string;
      at: string;
      quotedAmount?: number;
      payoutAmount?: number;
      payoutRef?: string;
      evidence?: string;
      splitCents?: ArbitrationSplitCents;
      idempotencyKey?: string;
      expectedSeq?: number;
      /** True when the generator picked this event as an illegal attempt. */
      illegalAttempt: boolean;
    }
  | {
      kind: "duplicate";
      taskIndex: number;
      /** Index (in the step table) of the dispatch being redelivered. */
      duplicateOf: number;
      event: TaskEvent;
      actor: string;
      at: string;
      quotedAmount?: number;
      payoutAmount?: number;
      payoutRef?: string;
      evidence?: string;
      splitCents?: ArbitrationSplitCents;
      idempotencyKey?: string;
    }
  | { kind: "advance-time"; taskIndex: number; advanceMs: number; at: string };

export interface FuzzRunOptions {
  /** Steps to generate per seed (ignored when replaying a step table). */
  steps?: number;
  /** Task options every fuzz task is constructed with. */
  taskOptions?: TaskLifecycleOptions;
  /**
   * Extra invariant hook, run after the built-in invariants at every
   * step. Throwing from the hook fails the run exactly like a
   * built-in invariant failure (used by the harness's own tests to
   * prove failure reporting and shrinking work).
   */
  extraInvariant?: (task: TaskLifecycle, stepIndex: number) => void;
}

export interface FuzzReport {
  seed: number;
  steps: number;
  tasks: number;
  accepted: number;
  rejected: number;
  rejectedByClass: Record<string, number>;
  duplicateNoops: number;
  duplicateSteps: number;
  illegalAttempts: number;
  advanceTimeSteps: number;
  invariantChecks: number;
  statesVisited: TaskState[];
  edgesCovered: string[];
  terminalStates: TaskState[];
  maxHistoryLength: number;
}

/** Invariant failure with a deterministic reproduction attached. */
export class FuzzInvariantError extends Error {
  readonly seed: number;
  readonly stepIndex: number;
  readonly invariant: string;
  /** Step prefix that reproduces the failure when replayed. */
  readonly repro: FuzzStep[];
  constructor(
    seed: number,
    stepIndex: number,
    invariant: string,
    detail: string,
    repro: FuzzStep[],
  ) {
    super(
      `fuzz invariant "${invariant}" failed at seed ${seed} step ${stepIndex}: ${detail}`,
    );
    this.name = "FuzzInvariantError";
    this.seed = seed;
    this.stepIndex = stepIndex;
    this.invariant = invariant;
    this.repro = repro;
  }
}

const ACTORS = ["contributor", "reviewer", "moderator", "system", "admin"];
const QUOTES = [50, 106.3, 200, 0.01, 999.99];
const INSTALLMENTS = [1, 5, 10, 25, 40];
const CLOCK_START_MS = Date.UTC(2026, 0, 1, 0, 0, 0);

function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)]!;
}

function lastQuoteCents(task: TaskLifecycle): number | undefined {
  let quote: number | undefined;
  for (const entry of task.history) {
    if (entry.event === "ACCEPT") quote = entry.quotedAmount;
  }
  return quote === undefined ? undefined : toMinorUnits(quote);
}

function paidCents(task: TaskLifecycle): number {
  let paid = 0;
  for (const entry of task.history) {
    if (
      (entry.event === "PARTIAL_PAYOUT" || entry.event === "PAYOUT_COMPLETE") &&
      entry.payoutAmount !== undefined
    ) {
      paid += toMinorUnits(entry.payoutAmount);
    }
  }
  return paid;
}

/**
 * Generate the deterministic step table for a seed. Generation is
 * state-aware — a shadow task tracks where the sequence currently
 * stands so legal events can be favoured — but the emitted steps are
 * plain data: replaying them needs no generator and no shadow.
 */
export function generateFuzzSteps(
  seed: number,
  options: FuzzRunOptions = {},
): FuzzStep[] {
  const totalSteps = options.steps ?? DEFAULT_FUZZ_STEPS;
  const taskOptions = options.taskOptions ?? DEFAULT_FUZZ_TASK_OPTIONS;
  const rand = createSeededRandom(seed);
  const steps: FuzzStep[] = [];
  let clockMs = CLOCK_START_MS;
  let taskIndex = 0;
  let shadow = new TaskLifecycle(`fuzz-${seed}-0`, taskOptions);
  const dispatchStepIndexes: number[] = [];

  const advanceClock = (maxMs: number): string => {
    clockMs += Math.floor(rand() * maxMs);
    return new Date(clockMs).toISOString();
  };

  for (let i = 0; i < totalSteps; i++) {
    if (shadow.isTerminal) {
      taskIndex++;
      shadow = new TaskLifecycle(`fuzz-${seed}-${taskIndex}`, taskOptions);
    }
    const roll = rand();
    if (roll < 0.08 && dispatchStepIndexes.length > 0) {
      // Duplicate delivery: redeliver an earlier dispatch verbatim
      // (fresh timestamp — a legitimate retry may carry one).
      const ofIndex = pick(rand, dispatchStepIndexes);
      const original = steps[ofIndex]!;
      if (original.kind !== "dispatch") continue;
      const step: FuzzStep = {
        kind: "duplicate",
        taskIndex: original.taskIndex,
        duplicateOf: ofIndex,
        event: original.event,
        actor: original.actor,
        at: advanceClock(3_600_000),
        ...(original.quotedAmount !== undefined
          ? { quotedAmount: original.quotedAmount }
          : {}),
        ...(original.payoutAmount !== undefined
          ? { payoutAmount: original.payoutAmount }
          : {}),
        ...(original.payoutRef !== undefined
          ? { payoutRef: original.payoutRef }
          : {}),
        ...(original.evidence !== undefined
          ? { evidence: original.evidence }
          : {}),
        ...(original.splitCents !== undefined
          ? { splitCents: { ...original.splitCents } }
          : {}),
        ...(original.idempotencyKey !== undefined
          ? { idempotencyKey: original.idempotencyKey }
          : {}),
      };
      steps.push(step);
      continue;
    }
    if (roll < 0.16) {
      const advanceMs = Math.floor(rand() * 7 * 24 * 3_600_000);
      clockMs += advanceMs;
      steps.push({
        kind: "advance-time",
        taskIndex,
        advanceMs,
        at: new Date(clockMs).toISOString(),
      });
      continue;
    }
    const legal = allowedEvents(shadow.state);
    const favourLegal = rand() < 0.65 && legal.length > 0;
    // Weighted legal pick: progress events outweigh the early exits
    // (EXPIRE/ABANDON) so walks reach the payout and dispute states
    // often enough to exercise installments, splits, and budgets.
    const pickLegal = (): TaskEvent => {
      const weight = (e: TaskEvent): number =>
        e === "PARTIAL_PAYOUT"
          ? 6
          : e === "RESUBMIT" || e === "DISPUTE"
            ? 4
            : e === "EXPIRE" || e === "ABANDON"
              ? 1
              : 3;
      const total = legal.reduce((acc, e) => acc + weight(e), 0);
      let roll = rand() * total;
      for (const e of legal) {
        roll -= weight(e);
        if (roll < 0) return e;
      }
      return legal[legal.length - 1]!;
    };
    const event = favourLegal ? pickLegal() : pick(rand, FUZZ_ALL_EVENTS);
    const illegalAttempt = !ORACLE_TARGET.has(`${shadow.state}|${event}`);
    const step: Extract<FuzzStep, { kind: "dispatch" }> = {
      kind: "dispatch",
      taskIndex,
      event,
      actor: pick(rand, ACTORS),
      at: advanceClock(3_600_000),
      illegalAttempt,
    };
    if (event === "ACCEPT") step.quotedAmount = pick(rand, QUOTES);
    if (event === "PARTIAL_PAYOUT") step.payoutAmount = pick(rand, INSTALLMENTS);
    if (event === "PAYOUT_COMPLETE") {
      const quote = lastQuoteCents(shadow);
      if (quote !== undefined && rand() < 0.6) {
        step.payoutAmount = fromMinorUnits(Math.max(0, quote - paidCents(shadow)));
      } else {
        step.payoutAmount = pick(rand, INSTALLMENTS);
      }
      if (rand() < 0.5) step.payoutRef = `fz-pay-${seed}-${i}`;
    }
    if (
      event === "ARBITRATE_APPROVE" ||
      event === "ARBITRATE_REJECT" ||
      event === "ARBITRATE_SPLIT"
    ) {
      if (rand() < 0.5) step.evidence = `fz-case-${seed}-${i}`;
    }
    if (event === "ARBITRATE_SPLIT") {
      const quote = lastQuoteCents(shadow) ?? 10630;
      const wrongSum = rand() < 0.25;
      const worker = Math.floor(quote * rand());
      step.splitCents = {
        workerCents: worker,
        refundCents: wrongSum ? quote - worker + 1 : quote - worker,
      };
    }
    if (rand() < 0.25) step.idempotencyKey = `fz-${seed}-${i}`;
    if (rand() < 0.15) {
      step.expectedSeq =
        rand() < 0.5
          ? shadow.history.length
          : Math.max(0, shadow.history.length - 1);
    }
    steps.push(step);
    dispatchStepIndexes.push(steps.length - 1);
    try {
      shadow.dispatch(event, stepToDispatchOptions(step));
    } catch {
      // A rejected shadow dispatch is part of the mix; the runner
      // re-derives the same outcome from the recorded step.
    }
  }
  return steps;
}

function stepToDispatchOptions(
  step: Extract<FuzzStep, { kind: "dispatch" | "duplicate" }>,
): DispatchOptions {
  const opts: DispatchOptions = { actor: step.actor, at: step.at };
  if (step.quotedAmount !== undefined) opts.quotedAmount = step.quotedAmount;
  if (step.payoutAmount !== undefined) opts.payoutAmount = step.payoutAmount;
  if (step.payoutRef !== undefined) opts.payoutRef = step.payoutRef;
  if (step.evidence !== undefined) opts.evidence = step.evidence;
  if (step.splitCents !== undefined) opts.splitCents = { ...step.splitCents };
  if (step.idempotencyKey !== undefined) opts.idempotencyKey = step.idempotencyKey;
  if (step.kind === "dispatch" && step.expectedSeq !== undefined) {
    opts.expectedSeq = step.expectedSeq;
  }
  return opts;
}

export interface FuzzTaskSnapshot {
  id: string;
  state: TaskState;
  history: readonly TaskHistoryEntry[];
}

export interface FuzzMoneyRecomputation {
  quotedCents: number | undefined;
  paidCents: number;
  paidRecorded: boolean;
  remainingCents: number | undefined;
}

/**
 * Pure invariant checker over a task snapshot. Throws a plain Error
 * naming the broken invariant; the runner wraps it with seed/step
 * context. Exported so tests (and callers) can feed it tampered
 * snapshots and watch each invariant bite.
 */
export function checkFuzzInvariants(
  snapshot: FuzzTaskSnapshot,
  taskOptions: TaskLifecycleOptions = DEFAULT_FUZZ_TASK_OPTIONS,
): FuzzMoneyRecomputation {
  const { state, history } = snapshot;
  const fail = (invariant: string, detail: string): never => {
    throw new Error(`invariant ${invariant}: ${detail}`);
  };
  if (!FUZZ_ALL_STATES.includes(state)) {
    fail("known-state", `unknown state ${JSON.stringify(state)}`);
  }
  if (ORACLE_TERMINAL.has(state)) {
    const outgoing = FUZZ_EXPECTED_EDGES.filter((e) => e.from === state);
    if (outgoing.length > 0) {
      fail("terminal-lock", `terminal ${state} has oracle outgoing edges`);
    }
  }
  let prevTo: TaskState | null = null;
  let prevAtMs = -Infinity;
  let quotedCents: number | undefined;
  let paid = 0;
  let paidRecorded = false;
  let resubmits = 0;
  let disputes = 0;
  const visits = new Map<TaskState, number>();
  const countVisit = (s: TaskState) => visits.set(s, (visits.get(s) ?? 0) + 1);
  for (const [i, entry] of history.entries()) {
    if (entry.seq !== i + 1) {
      fail("history-structure", `entry ${i} has seq ${entry.seq}, expected ${i + 1}`);
    }
    if (prevTo === null) {
      if (entry.from !== "DRAFT") {
        fail("history-structure", `first entry from=${entry.from}, expected DRAFT`);
      }
      countVisit(entry.from);
    } else if (entry.from !== prevTo) {
      fail(
        "history-structure",
        `entry seq ${entry.seq} from=${entry.from}, previous to=${prevTo}`,
      );
    }
    const oracleTo = ORACLE_TARGET.get(`${entry.from}|${entry.event}`);
    if (oracleTo === undefined) {
      fail(
        "transition-oracle",
        `entry seq ${entry.seq}: ${entry.event} from ${entry.from} is not a legal edge`,
      );
    }
    if (oracleTo !== entry.to) {
      fail(
        "transition-oracle",
        `entry seq ${entry.seq}: ${entry.from} --${entry.event}--> ${entry.to}, oracle says ${oracleTo}`,
      );
    }
    const atMs = Date.parse(entry.at);
    if (Number.isNaN(atMs) || new Date(atMs).toISOString() !== entry.at) {
      fail("history-structure", `entry seq ${entry.seq} at=${entry.at} is not canonical ISO`);
    }
    if (atMs < prevAtMs) {
      fail("history-structure", `entry seq ${entry.seq} timestamp moves backwards`);
    }
    prevAtMs = atMs;
    prevTo = entry.to;
    countVisit(entry.to);
    if (entry.event === "RESUBMIT") resubmits++;
    if (entry.event === "DISPUTE") disputes++;
    for (const amount of [entry.quotedAmount, entry.payoutAmount]) {
      if (amount !== undefined) {
        if (!Number.isFinite(amount) || amount < 0) {
          fail("money-conservation", `entry seq ${entry.seq} amount ${amount} is not a valid amount`);
        }
        if (fromMinorUnits(toMinorUnits(amount)) !== amount) {
          fail("money-conservation", `entry seq ${entry.seq} amount ${amount} is not minor-unit exact`);
        }
      }
    }
    if (entry.event === "ACCEPT") {
      quotedCents =
        entry.quotedAmount === undefined
          ? undefined
          : toMinorUnits(entry.quotedAmount);
    }
    if (entry.event === "PARTIAL_PAYOUT" || entry.event === "PAYOUT_COMPLETE") {
      if (entry.payoutAmount !== undefined) {
        paid += toMinorUnits(entry.payoutAmount);
        paidRecorded = true;
      }
    }
    if (entry.event === "ARBITRATE_SPLIT") {
      const split = entry.splitCents;
      if (split === undefined) {
        fail("money-conservation", `entry seq ${entry.seq} split carries no splitCents`);
      }
      if (
        !Number.isSafeInteger(split!.workerCents) ||
        !Number.isSafeInteger(split!.refundCents) ||
        split!.workerCents < 0 ||
        split!.refundCents < 0
      ) {
        fail("money-conservation", `entry seq ${entry.seq} split shares are not non-negative integer cents`);
      }
      if (quotedCents !== undefined && split!.workerCents + split!.refundCents !== quotedCents) {
        fail(
          "money-conservation",
          `entry seq ${entry.seq} split sums to ${split!.workerCents + split!.refundCents}, quote is ${quotedCents}`,
        );
      }
    }
  }
  if (prevTo !== null && prevTo !== state) {
    fail("history-structure", `history ends at ${prevTo}, task state is ${state}`);
  }
  if (prevTo === null && state !== "DRAFT") {
    fail("history-structure", `empty history but state is ${state}`);
  }
  let chainOk = false;
  try {
    chainOk = verifyHistoryChain(history);
  } catch {
    chainOk = false;
  }
  if (!chainOk) {
    fail("hash-chain", "verifyHistoryChain rejected the recorded history");
  }
  if (taskOptions.maxResubmits !== undefined && resubmits > taskOptions.maxResubmits) {
    fail("budgets", `resubmits ${resubmits} exceed budget ${taskOptions.maxResubmits}`);
  }
  if (taskOptions.maxDisputes !== undefined && disputes > taskOptions.maxDisputes) {
    fail("budgets", `disputes ${disputes} exceed budget ${taskOptions.maxDisputes}`);
  }
  if (taskOptions.maxVisitsByState !== undefined) {
    for (const [s, budget] of Object.entries(taskOptions.maxVisitsByState)) {
      const used = visits.get(s as TaskState) ?? 0;
      if (budget !== undefined && used > budget) {
        fail("budgets", `visits to ${s} = ${used} exceed budget ${budget}`);
      }
    }
  }
  return {
    quotedCents,
    paidCents: paid,
    paidRecorded,
    remainingCents:
      quotedCents === undefined || !paidRecorded ? undefined : quotedCents - paid,
  };
}

/** Assert the implementation's transition table matches the oracle. */
export function assertTransitionOracle(): void {
  const impl = new Set(
    transitionTable().map((e) => `${e.from}|${e.event}|${e.to}`),
  );
  const oracle = new Set(
    FUZZ_EXPECTED_EDGES.map((e) => `${e.from}|${e.event}|${e.to}`),
  );
  const missing = [...oracle].filter((e) => !impl.has(e));
  const extra = [...impl].filter((e) => !oracle.has(e));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `invariant transition-oracle: table drift (missing: ${missing.join(", ") || "none"}; extra: ${extra.join(", ") || "none"})`,
    );
  }
}

function rejectionClass(message: string): string {
  if (message.startsWith("invalid transition")) return "invalid-transition";
  if (message.startsWith("dispatch conflict")) return "seq-conflict";
  if (message.startsWith("invalid dispatch options")) return "invalid-options";
  if (/budget|exhausted|maxResubmits|maxDisputes|maxVisits/i.test(message)) {
    return "budget";
  }
  if (/payout|split|quote/i.test(message)) return "settlement-gate";
  return "other";
}

/**
 * Execute a step table against fresh tasks, checking invariants
 * after every step. This is the replay path: a recorded table (or a
 * failure's repro prefix) runs through exactly this code.
 */
export function replayFuzzSteps(
  seed: number,
  steps: readonly FuzzStep[],
  options: FuzzRunOptions = {},
): FuzzReport {
  const taskOptions = options.taskOptions ?? DEFAULT_FUZZ_TASK_OPTIONS;
  assertTransitionOracle();
  const tasks = new Map<number, TaskLifecycle>();
  const consumedKeys = new Map<number, Set<string>>();
  const prevCounters = new Map<number, { resubmits: number; disputes: number; history: number }>();
  const taskFor = (taskIndex: number): TaskLifecycle => {
    let task = tasks.get(taskIndex);
    if (task === undefined) {
      task = new TaskLifecycle(`fuzz-${seed}-${taskIndex}`, taskOptions);
      tasks.set(taskIndex, task);
      consumedKeys.set(taskIndex, new Set());
      prevCounters.set(taskIndex, { resubmits: 0, disputes: 0, history: 0 });
    }
    return task;
  };

  const report: FuzzReport = {
    seed,
    steps: steps.length,
    tasks: 0,
    accepted: 0,
    rejected: 0,
    rejectedByClass: {},
    duplicateNoops: 0,
    duplicateSteps: 0,
    illegalAttempts: 0,
    advanceTimeSteps: 0,
    invariantChecks: 0,
    statesVisited: [],
    edgesCovered: [],
    terminalStates: [],
    maxHistoryLength: 0,
  };
  const statesSeen = new Set<TaskState>();
  const edgesSeen = new Set<string>();
  const terminalsSeen = new Set<TaskState>();

  const runChecks = (
    task: TaskLifecycle,
    taskIndex: number,
    stepIndex: number,
  ): void => {
    report.invariantChecks++;
    try {
      const money = checkFuzzInvariants(
        { id: task.id, state: task.state, history: task.history },
        taskOptions,
      );
      const owed = remainingOwed(task);
      if (money.remainingCents === undefined) {
        if (owed !== undefined) {
          throw new Error(
            `invariant money-conservation: remainingOwed=${JSON.stringify(owed)} but recomputation has no balance`,
          );
        }
      } else if (
        owed === undefined ||
        owed.quoted !== money.quotedCents ||
        owed.paid !== money.paidCents ||
        owed.remaining !== money.remainingCents
      ) {
        throw new Error(
          `invariant money-conservation: remainingOwed=${JSON.stringify(owed)} disagrees with recomputation quoted=${money.quotedCents} paid=${money.paidCents} remaining=${money.remainingCents}`,
        );
      }
      const prev = prevCounters.get(taskIndex)!;
      const counters = {
        resubmits: task.resubmitCount,
        disputes: task.disputeCount,
        history: task.history.length,
      };
      if (
        counters.resubmits < prev.resubmits ||
        counters.disputes < prev.disputes ||
        counters.history < prev.history
      ) {
        throw new Error(
          `invariant counter-monotonicity: counters moved backwards (${JSON.stringify(prev)} -> ${JSON.stringify(counters)})`,
        );
      }
      prevCounters.set(taskIndex, counters);
      options.extraInvariant?.(task, stepIndex);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const invariant = message.startsWith("invariant ")
        ? message.slice("invariant ".length).split(":")[0]!
        : "extra-invariant";
      throw new FuzzInvariantError(
        seed,
        stepIndex,
        invariant,
        message,
        steps.slice(0, stepIndex + 1),
      );
    }
    statesSeen.add(task.state);
    if (task.isTerminal) terminalsSeen.add(task.state);
    report.maxHistoryLength = Math.max(report.maxHistoryLength, task.history.length);
    for (const entry of task.history) {
      edgesSeen.add(`${entry.from}--${entry.event}-->${entry.to}`);
    }
  };

  for (const [stepIndex, step] of steps.entries()) {
    const task = taskFor(step.taskIndex);
    const beforeState = task.state;
    const beforeLength = task.history.length;
    if (step.kind === "advance-time") {
      report.advanceTimeSteps++;
      if (task.state !== beforeState || task.history.length !== beforeLength) {
        throw new FuzzInvariantError(
          seed,
          stepIndex,
          "time-is-advisory",
          "advance-time step mutated the task",
          steps.slice(0, stepIndex + 1),
        );
      }
      runChecks(task, step.taskIndex, stepIndex);
      continue;
    }
    if (step.kind === "duplicate") report.duplicateSteps++;
    if (step.kind === "dispatch" && step.illegalAttempt) report.illegalAttempts++;
    if (step.kind === "duplicate" && !ORACLE_TARGET.has(`${beforeState}|${step.event}`)) {
      report.illegalAttempts++;
    }
    const keys = consumedKeys.get(step.taskIndex)!;
    const keyAlreadyConsumed =
      step.idempotencyKey !== undefined && keys.has(step.idempotencyKey);
    let threw: Error | undefined;
    try {
      task.dispatch(step.event, stepToDispatchOptions(step));
    } catch (err) {
      threw = err instanceof Error ? err : new Error(String(err));
    }
    if (threw !== undefined) {
      report.rejected++;
      const cls = rejectionClass(threw.message);
      report.rejectedByClass[cls] = (report.rejectedByClass[cls] ?? 0) + 1;
      if (task.state !== beforeState || task.history.length !== beforeLength) {
        throw new FuzzInvariantError(
          seed,
          stepIndex,
          "rejection-purity",
          `rejected ${step.event} (${threw.message}) mutated state ${beforeState}->${task.state} or history ${beforeLength}->${task.history.length}`,
          steps.slice(0, stepIndex + 1),
        );
      }
    } else if (task.history.length === beforeLength) {
      if (!keyAlreadyConsumed) {
        throw new FuzzInvariantError(
          seed,
          stepIndex,
          "silent-noop",
          `${step.event} returned without appending and no consumed idempotency key explains it`,
          steps.slice(0, stepIndex + 1),
        );
      }
      report.duplicateNoops++;
      if (task.state !== beforeState) {
        throw new FuzzInvariantError(
          seed,
          stepIndex,
          "duplicate-noop",
          `duplicate ${step.event} changed state ${beforeState}->${task.state}`,
          steps.slice(0, stepIndex + 1),
        );
      }
    } else if (task.history.length === beforeLength + 1) {
      report.accepted++;
      if (step.idempotencyKey !== undefined) keys.add(step.idempotencyKey);
    } else {
      throw new FuzzInvariantError(
        seed,
        stepIndex,
        "append-exactly-one",
        `${step.event} appended ${task.history.length - beforeLength} entries`,
        steps.slice(0, stepIndex + 1),
      );
    }
    runChecks(task, step.taskIndex, stepIndex);
  }

  // End-of-run equivalence: every task rebuilds from its history and
  // from a JSON snapshot round-trip with an identical history
  // (compared canonically — rebuilds may reorder entry keys, which
  // is not a content difference).
  const canonical = (value: unknown): string =>
    JSON.stringify(value, (_k, v: unknown) =>
      v !== null && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
              a < b ? -1 : 1,
            ),
          )
        : v,
    );
  for (const task of tasks.values()) {
    const rebuilt = TaskLifecycle.fromHistory(task.id, task.history, taskOptions);
    if (
      rebuilt.state !== task.state ||
      canonical(rebuilt.history) !== canonical(task.history)
    ) {
      throw new FuzzInvariantError(
        seed,
        steps.length - 1,
        "replay-equivalence",
        `fromHistory rebuild of ${task.id} diverged`,
        [...steps],
      );
    }
    const restored = TaskLifecycle.fromJSON(task.toJSON());
    if (
      restored.state !== task.state ||
      canonical(restored.history) !== canonical(task.history)
    ) {
      throw new FuzzInvariantError(
        seed,
        steps.length - 1,
        "snapshot-equivalence",
        `fromJSON restore of ${task.id} diverged`,
        [...steps],
      );
    }
  }

  report.tasks = tasks.size;
  report.statesVisited = [...statesSeen].sort();
  report.edgesCovered = [...edgesSeen].sort();
  report.terminalStates = [...terminalsSeen].sort();
  return report;
}

/** Generate and run one seed end to end. */
export function runFuzz(seed: number, options: FuzzRunOptions = {}): FuzzReport {
  return replayFuzzSteps(seed, generateFuzzSteps(seed, options), options);
}

/** Run a seed set and aggregate coverage across it. */
export function runFuzzSeeds(
  seeds: readonly number[],
  options: FuzzRunOptions = {},
): { reports: FuzzReport[]; aggregate: Omit<FuzzReport, "seed"> } {
  const reports = seeds.map((seed) => runFuzz(seed, options));
  const sum = (pickFn: (r: FuzzReport) => number) =>
    reports.reduce((acc, r) => acc + pickFn(r), 0);
  const rejectedByClass: Record<string, number> = {};
  for (const r of reports) {
    for (const [cls, n] of Object.entries(r.rejectedByClass)) {
      rejectedByClass[cls] = (rejectedByClass[cls] ?? 0) + n;
    }
  }
  return {
    reports,
    aggregate: {
      steps: sum((r) => r.steps),
      tasks: sum((r) => r.tasks),
      accepted: sum((r) => r.accepted),
      rejected: sum((r) => r.rejected),
      rejectedByClass,
      duplicateNoops: sum((r) => r.duplicateNoops),
      duplicateSteps: sum((r) => r.duplicateSteps),
      illegalAttempts: sum((r) => r.illegalAttempts),
      advanceTimeSteps: sum((r) => r.advanceTimeSteps),
      invariantChecks: sum((r) => r.invariantChecks),
      statesVisited: [...new Set(reports.flatMap((r) => r.statesVisited))].sort(),
      edgesCovered: [...new Set(reports.flatMap((r) => r.edgesCovered))].sort(),
      terminalStates: [...new Set(reports.flatMap((r) => r.terminalStates))].sort(),
      maxHistoryLength: Math.max(...reports.map((r) => r.maxHistoryLength)),
    },
  };
}

/**
 * Greedily shrink a failing step table: repeatedly try removing each
 * step (and later each remaining step again) while `fails` still
 * holds, so the result is a locally minimal reproduction. Bounded
 * and deterministic; `fails` is expected to replay the candidate.
 */
export function shrinkFuzzSteps(
  steps: readonly FuzzStep[],
  fails: (candidate: FuzzStep[]) => boolean,
): FuzzStep[] {
  let current = [...steps];
  let improved = true;
  while (improved) {
    improved = false;
    for (let i = 0; i < current.length; i++) {
      const candidate = current.filter((_, j) => j !== i);
      if (candidate.length > 0 && fails(candidate)) {
        current = candidate;
        improved = true;
        break;
      }
    }
  }
  return current;
}
