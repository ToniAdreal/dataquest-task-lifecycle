import test from "node:test";
import assert from "node:assert/strict";
import {
  assertTransitionOracle,
  checkFuzzInvariants,
  DEFAULT_FUZZ_SEEDS,
  FUZZ_EXPECTED_EDGES,
  FuzzInvariantError,
  generateFuzzSteps,
  replayFuzzSteps,
  runFuzz,
  runFuzzSeeds,
  shrinkFuzzSteps,
  TaskLifecycle,
  type FuzzStep,
} from "../src/index.js";
import { parseFuzzCliArgs, runFuzzCli } from "../src/fuzzCli.js";

/**
 * Seeded property fuzz harness (backlog #1839): the default seed set
 * must pass every invariant with full state/edge coverage, failures
 * must reproduce deterministically from seed + step table, and the
 * invariant checker must bite on deliberately injected violations.
 */

test("fuzz: default seed set passes with full coverage", () => {
  const { aggregate } = runFuzzSeeds(DEFAULT_FUZZ_SEEDS);
  assert.equal(aggregate.steps, DEFAULT_FUZZ_SEEDS.length * 240);
  assert.equal(aggregate.invariantChecks, aggregate.steps);
  assert.equal(aggregate.statesVisited.length, 14);
  assert.equal(aggregate.edgesCovered.length, FUZZ_EXPECTED_EDGES.length);
  assert.deepEqual(aggregate.terminalStates, [
    "ABANDONED",
    "EXPIRED",
    "PAID",
    "SPLIT_SETTLED",
  ]);
  // The generated mix really contains every step class.
  assert.ok(aggregate.illegalAttempts > 0, "illegal attempts generated");
  assert.ok(aggregate.duplicateSteps > 0, "duplicate deliveries generated");
  assert.ok(aggregate.duplicateNoops > 0, "idempotent no-ops observed");
  assert.ok(aggregate.advanceTimeSteps > 0, "time advances generated");
  for (const cls of [
    "invalid-transition",
    "seq-conflict",
    "budget",
    "settlement-gate",
  ]) {
    assert.ok(
      (aggregate.rejectedByClass[cls] ?? 0) > 0,
      `rejection class ${cls} exercised`,
    );
  }
});

test("fuzz: same seed reproduces identical steps and report", () => {
  assert.deepEqual(generateFuzzSteps(1839), generateFuzzSteps(1839));
  assert.deepEqual(runFuzz(1839), runFuzz(1839));
  assert.notDeepEqual(generateFuzzSteps(1839), generateFuzzSteps(1840));
});

test("fuzz: replaying a recorded step table matches the original run", () => {
  const steps = generateFuzzSteps(42, { steps: 160 });
  const replayed = replayFuzzSteps(42, steps);
  assert.deepEqual(replayed, runFuzz(42, { steps: 160 }));
  assert.deepEqual(replayFuzzSteps(42, steps), replayed);
});

test("fuzz: generator mixes legal and illegal attempts", () => {
  let dispatches = 0;
  let illegal = 0;
  let duplicates = 0;
  let advances = 0;
  for (const seed of DEFAULT_FUZZ_SEEDS) {
    for (const step of generateFuzzSteps(seed)) {
      if (step.kind === "dispatch") {
        dispatches++;
        if (step.illegalAttempt) illegal++;
      } else if (step.kind === "duplicate") {
        duplicates++;
      } else {
        advances++;
      }
    }
  }
  assert.ok(dispatches > 0 && illegal > 0 && illegal < dispatches);
  const illegalShare = illegal / dispatches;
  assert.ok(
    illegalShare > 0.1 && illegalShare < 0.6,
    `illegal share ${illegalShare} stays a mix, not a degenerate stream`,
  );
  assert.ok(duplicates > 0 && advances > 0);
});

test("fuzz: transition oracle agrees with the implementation table", () => {
  assert.equal(FUZZ_EXPECTED_EDGES.length, 24);
  assert.doesNotThrow(() => assertTransitionOracle());
});

function settledTask(): TaskLifecycle {
  const task = new TaskLifecycle("fuzz-tamper");
  const at = (h: number) => `2026-01-01T0${h}:00:00.000Z`;
  task.dispatch("PUBLISH", { at: at(0) });
  task.dispatch("ACCEPT", { at: at(1), quotedAmount: 100 });
  task.dispatch("START_CAPTURE", { at: at(2) });
  task.dispatch("SUBMIT", { at: at(3) });
  task.dispatch("BEGIN_REVIEW", { at: at(4) });
  task.dispatch("REJECT", { at: at(5) });
  task.dispatch("DISPUTE", { at: at(6) });
  task.dispatch("ARBITRATE_SPLIT", {
    at: at(7),
    splitCents: { workerCents: 7000, refundCents: 3000 },
  });
  return task;
}

test("fuzz: invariant checker catches an injected illegal transition", () => {
  const task = settledTask();
  const history = task.history.map((e) => ({ ...e }));
  // Rewrite the SUBMIT entry as an APPROVE out of CAPTURING — an
  // edge that does not exist. The oracle must name it.
  history[3] = { ...history[3]!, event: "APPROVE", to: "APPROVED" };
  assert.throws(
    () =>
      checkFuzzInvariants({ id: task.id, state: task.state, history }),
    /invariant transition-oracle/,
  );
});

test("fuzz: invariant checker catches split-sum and hash-chain tampering", () => {
  const task = settledTask();
  const splitTampered = task.history.map((e) => ({ ...e }));
  const splitEntry = splitTampered[splitTampered.length - 1]!;
  splitEntry.splitCents = { workerCents: 7001, refundCents: 3000 };
  assert.throws(
    () =>
      checkFuzzInvariants({
        id: task.id,
        state: task.state,
        history: splitTampered,
      }),
    /invariant money-conservation/,
  );

  const noteTampered = task.history.map((e) => ({ ...e }));
  noteTampered[0] = { ...noteTampered[0]!, note: "rewritten" };
  assert.throws(
    () =>
      checkFuzzInvariants({
        id: task.id,
        state: task.state,
        history: noteTampered,
      }),
    /invariant hash-chain/,
  );

  // The untampered snapshot passes and recomputes the money exactly.
  const money = checkFuzzInvariants({
    id: task.id,
    state: task.state,
    history: task.history,
  });
  assert.equal(money.quotedCents, 10000);
  assert.equal(money.paidCents, 0);
  assert.equal(money.remainingCents, undefined);
});

test("fuzz: failure carries a replayable repro that shrinks", () => {
  const gate = (task: TaskLifecycle): void => {
    if (task.state === "CAPTURING" && task.history.length >= 3) {
      throw new Error("invariant test-gate: CAPTURING reached");
    }
  };
  let failure: FuzzInvariantError | undefined;
  try {
    runFuzz(1839, { extraInvariant: gate });
  } catch (err) {
    assert.ok(err instanceof FuzzInvariantError);
    failure = err;
  }
  assert.ok(failure !== undefined, "gate must trip on seed 1839");
  assert.equal(failure.invariant, "test-gate");
  assert.equal(failure.seed, 1839);
  assert.equal(failure.repro.length, failure.stepIndex + 1);

  // The repro prefix reproduces the same failure deterministically.
  assert.throws(
    () => replayFuzzSteps(1839, failure.repro, { extraInvariant: gate }),
    (err: unknown) =>
      err instanceof FuzzInvariantError && err.invariant === "test-gate",
  );

  // Shrinking keeps the failure and removes steps.
  const stillFails = (candidate: FuzzStep[]): boolean => {
    try {
      replayFuzzSteps(1839, candidate, { extraInvariant: gate });
      return false;
    } catch (err) {
      return err instanceof FuzzInvariantError && err.invariant === "test-gate";
    }
  };
  const shrunk = shrinkFuzzSteps(failure.repro, stillFails);
  assert.ok(shrunk.length < failure.repro.length, "shrink removed steps");
  assert.ok(stillFails(shrunk), "shrunk repro still fails");
  // Locally minimal: removing any single remaining step loses it.
  for (let i = 0; i < shrunk.length; i++) {
    assert.equal(
      stillFails(shrunk.filter((_, j) => j !== i)),
      false,
      `step ${i} of the shrunk repro is load-bearing`,
    );
  }
});

test("fuzz CLI: argument parsing and exit codes", () => {
  const defaults = parseFuzzCliArgs([]);
  assert.deepEqual(defaults.seeds, [...DEFAULT_FUZZ_SEEDS]);
  assert.equal(defaults.steps, 240);
  assert.equal(defaults.json, false);

  const long = parseFuzzCliArgs(["--long"]);
  assert.equal(long.seeds.length, 200);
  assert.equal(long.steps, 400);

  const custom = parseFuzzCliArgs(["--seeds", "5,6", "--steps", "30", "--json"]);
  assert.deepEqual(custom.seeds, [5, 6]);
  assert.equal(custom.steps, 30);
  assert.equal(custom.json, true);

  assert.equal(runFuzzCli(["--seeds", "1839", "--steps", "60"]), 0);
  assert.equal(runFuzzCli(["--bogus"]), 2);
});
