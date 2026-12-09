import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  allowedEvents,
  transitionTable,
  type TaskEvent,
  type TaskHistoryEntry,
  type TaskState,
} from "../src/index.js";

/**
 * Deterministic property-style tests: fixed-seed random walks through the
 * task lifecycle must never break structural or behavioral invariants.
 *
 * Seed 20261005 is written down in the source so any run is byte-identical;
 * a second run of the same generator is asserted equal to the first.
 */

/** Fixed seed — change this and every expectation below is reproducible. */
const SEED = 20261005;
/**
 * Number of random walks per run. Raised from 200 by backlog #1428:
 * the new EXPIRE edges on IN_REVIEW / APPROVED / PAYOUT_PENDING
 * make the PAID path rarer (a walk must dodge EXPIRE at seven
 * states in a row), and with seed 20261005 the first PAID walk
 * lands at walk 512 — 200 walks never see it. At 2000 walks the
 * seed yields 11 PAID, 452 ABANDONED, 1534 EXPIRED and 3
 * SPLIT_SETTLED, so the "every terminal state" assertion below
 * keeps a real margin (SPLIT_SETTLED is the thin edge: the first
 * split-settled walk lands at walk 621).
 */
const WALKS = 2000;
/** Hard step cap per walk — a walk must terminate well before this. */
const MAX_STEPS = 100;

/** mulberry32: tiny, deterministic, good-enough PRNG for test walks. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every event the transition table ever names (for the terminal-lock test). */
const ALL_EVENTS: TaskEvent[] = [
  ...new Set(transitionTable().map((e) => e.event)),
];

const ACTORS = ["contributor", "reviewer", "moderator", "system", "admin"];

interface WalkResult {
  id: string;
  events: TaskEvent[];
  finalState: TaskState;
  historyLength: number;
}

/**
 * Walk dispatch: the events that need caller-supplied amounts get
 * them here. Every ACCEPT quotes 106.30, a split always carries the
 * 70/30 division (7441/3189) that sums to it — a walk's single ACCEPT
 * is the last ACCEPT, so ARBITRATE_SPLIT always has a quote to sum
 * against — and every PARTIAL_PAYOUT pays a fixed 10.00 installment
 * (the amount is mandatory on that event, backlog #1635). Every other
 * event takes the plain actor (plus the walk note when the caller
 * passes one).
 */
function walkDispatch(
  task: TaskLifecycle,
  event: TaskEvent,
  actor: string,
  note?: string,
): TaskState {
  const opts: {
    actor: string;
    note?: string;
    quotedAmount?: number;
    payoutAmount?: number;
    splitCents?: { workerCents: number; refundCents: number };
  } = { actor };
  if (note !== undefined) opts.note = note;
  if (event === "ACCEPT") opts.quotedAmount = 106.3;
  if (event === "PARTIAL_PAYOUT") opts.payoutAmount = 10;
  if (event === "ARBITRATE_SPLIT") {
    opts.splitCents = { workerCents: 7441, refundCents: 3189 };
  }
  return task.dispatch(event, opts);
}

/** One random walk over *legal* events only (from allowedEvents). */
function runWalk(id: string, rand: () => number): WalkResult {
  const task = new TaskLifecycle(id);
  const events: TaskEvent[] = [];
  let steps = 0;
  while (!task.isTerminal && steps < MAX_STEPS) {
    const allowed = allowedEvents(task.state);
    const event = allowed[Math.floor(rand() * allowed.length)]!;
    const actor = ACTORS[Math.floor(rand() * ACTORS.length)]!;
    const note = rand() < 0.5 ? `walk ${id} step ${steps}` : undefined;
    walkDispatch(task, event, actor, note);
    events.push(event);
    steps++;
  }
  return { id, events, finalState: task.state, historyLength: task.history.length };
}

/** Structural invariants of the append-only audit history. */
function assertHistoryIntegrity(task: TaskLifecycle): void {
  const history: TaskHistoryEntry[] = [...task.history];
  assert.equal(history.length, task.history.length, "history readable");
  let prevTo: TaskState | null = null;
  let prevAt = -Infinity;
  for (const [i, e] of history.entries()) {
    assert.equal(e.seq, i + 1, `seq strictly increments (${task.id})`);
    if (prevTo === null) {
      assert.equal(e.from, "DRAFT", `walk starts at DRAFT (${task.id})`);
    } else {
      assert.equal(
        e.from,
        prevTo,
        `from/to chain is continuous (${task.id} seq ${e.seq})`,
      );
    }
    const ms = Date.parse(e.at);
    assert.ok(!Number.isNaN(ms), `timestamp is valid ISO (${task.id} seq ${e.seq})`);
    assert.equal(
      new Date(ms).toISOString(),
      e.at,
      `timestamp is canonical ISO (${task.id} seq ${e.seq})`,
    );
    assert.ok(ms >= prevAt, `timestamps are non-decreasing (${task.id} seq ${e.seq})`);
    prevAt = ms;
    prevTo = e.to;
  }
  if (prevTo !== null) {
    assert.equal(prevTo, task.state, `history ends at current state (${task.id})`);
  }
}

test("deterministic walks: no walk ever deadlocks, history stays intact", () => {
  const rand = mulberry32(SEED);
  const terminalStates = new Set<TaskState>();
  for (let i = 0; i < WALKS; i++) {
    const task = new TaskLifecycle(`walk-${i}`);
    let steps = 0;
    while (!task.isTerminal && steps < MAX_STEPS) {
      const allowed = allowedEvents(task.state);
      assert.ok(
        allowed.length > 0,
        `non-terminal state must offer events (${task.state})`,
      );
      const event = allowed[Math.floor(rand() * allowed.length)]!;
      walkDispatch(
        task,
        event,
        ACTORS[Math.floor(rand() * ACTORS.length)]!,
      );
      steps++;
    }
    assert.ok(
      task.isTerminal,
      `walk-${i} terminated instead of hitting the step cap`,
    );
    assert.ok(
      steps <= MAX_STEPS,
      `walk-${i} took ${steps} steps (cap ${MAX_STEPS})`,
    );
    terminalStates.add(task.state);
    assertHistoryIntegrity(task);
  }
  // Seed 20261005 covers all four terminal states: the walks are not
  // collapsing onto a single path. (Backlog #1428: this needs WALKS =
  // 2000 — the first PAID walk with this seed lands at walk 512.
  // Backlog #1541: DISPUTED now has a third outgoing edge,
  // ARBITRATE_SPLIT, so some walks settle SPLIT_SETTLED instead of
  // continuing to APPROVED or REJECTED.)
  assert.deepEqual(
    [...terminalStates].sort(),
    ["ABANDONED", "EXPIRED", "PAID", "SPLIT_SETTLED"],
    "walks reach every terminal state",
  );
});

test("deterministic walks: terminal states lock every event", () => {
  const rand = mulberry32(SEED);
  let locked = 0;
  for (let i = 0; i < WALKS; i++) {
    const task = new TaskLifecycle(`lock-${i}`);
    let steps = 0;
    while (!task.isTerminal && steps < MAX_STEPS) {
      const allowed = allowedEvents(task.state);
      walkDispatch(
        task,
        allowed[Math.floor(rand() * allowed.length)]!,
        ACTORS[Math.floor(rand() * ACTORS.length)]!,
      );
      steps++;
    }
    assert.ok(task.isTerminal, `lock-${i} reached a terminal state`);
    // The split amounts are supplied, so the split gates pass and
    // the transition check is what rejects every event — including
    // ARBITRATE_SPLIT, whose quote lookup runs after the transition
    // check (a quoteless terminal task still reports the lock, not
    // the missing quote).
    for (const event of ALL_EVENTS) {
      assert.throws(
        () =>
          task.dispatch(
            event,
            event === "ARBITRATE_SPLIT"
              ? { splitCents: { workerCents: 7441, refundCents: 3189 } }
              : undefined,
          ),
        /invalid transition/,
        `${event} must be rejected in terminal ${task.state}`,
      );
    }
    locked++;
  }
  assert.equal(locked, WALKS, "every terminal task was locked");
});

test("deterministic walks: fromHistory replays to the same final state", () => {
  const rand = mulberry32(SEED);
  for (let i = 0; i < WALKS; i++) {
    const task = new TaskLifecycle(`replay-${i}`);
    let steps = 0;
    while (!task.isTerminal && steps < MAX_STEPS) {
      const allowed = allowedEvents(task.state);
      const event = allowed[Math.floor(rand() * allowed.length)]!;
      const actor = ACTORS[Math.floor(rand() * ACTORS.length)]!;
      const note = rand() < 0.5 ? `replay ${i} step ${steps}` : undefined;
      walkDispatch(task, event, actor, note);
      steps++;
    }
    const rebuilt = TaskLifecycle.fromHistory(`replay-${i}`, task.history);
    assert.equal(
      rebuilt.state,
      task.state,
      `history is the source of truth (${task.id})`,
    );
    assert.deepEqual(
      [...rebuilt.history],
      [...task.history],
      `replayed history deep-equals live history (${task.id})`,
    );
  }
});

test("deterministic walks: same seed reproduces identical walks", () => {
  const a = mulberry32(SEED);
  const b = mulberry32(SEED);
  for (let i = 0; i < WALKS; i++) {
    const ra = runWalk(`repro-a-${i}`, a);
    const rb = runWalk(`repro-b-${i}`, b);
    assert.deepEqual(
      rb.events,
      ra.events,
      `identical event path with seed ${SEED}`,
    );
    assert.equal(
      rb.finalState,
      ra.finalState,
      `identical final state with seed ${SEED}`,
    );
    assert.equal(
      rb.historyLength,
      ra.historyLength,
      `identical history length with seed ${SEED}`,
    );
  }
});
