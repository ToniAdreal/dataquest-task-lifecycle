/**
 * CLI entry for the seeded property fuzz harness (backlog #1839).
 *
 * Usage:
 *   npm run fuzz                      # default seed set (CI面)
 *   npm run fuzz -- --long            # long run: 200 seeds x 400 steps
 *   npm run fuzz -- --seeds 1,2,3 --steps 300
 *   npm run fuzz -- --seed-count 50 --seed-start 1000 --json
 *
 * Exit code 0 when every seed passes; 1 on the first invariant
 * failure, with the seed and the reproducing step prefix printed so
 * the failure can be replayed deterministically.
 */

import { fileURLToPath } from "node:url";
import {
  DEFAULT_FUZZ_SEEDS,
  DEFAULT_FUZZ_STEPS,
  FuzzInvariantError,
  runFuzzSeeds,
} from "./fuzz.js";

export interface FuzzCliArgs {
  seeds: number[];
  steps: number;
  json: boolean;
}

export function parseFuzzCliArgs(argv: readonly string[]): FuzzCliArgs {
  let seeds: number[] = [...DEFAULT_FUZZ_SEEDS];
  let steps = DEFAULT_FUZZ_STEPS;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--long") {
      seeds = Array.from({ length: 200 }, (_, k) => 100_000 + k);
      steps = 400;
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--seeds") {
      const value = argv[++i];
      if (value === undefined) throw new Error("--seeds needs a comma list");
      seeds = value.split(",").map((s) => {
        const n = Number(s);
        if (!Number.isInteger(n)) throw new Error(`--seeds: bad seed ${s}`);
        return n;
      });
    } else if (arg === "--seed-count") {
      const count = Number(argv[++i]);
      if (!Number.isInteger(count) || count <= 0) {
        throw new Error("--seed-count needs a positive integer");
      }
      const startIndex = argv.indexOf("--seed-start");
      const start = startIndex >= 0 ? Number(argv[startIndex + 1]) : 1;
      if (!Number.isInteger(start)) throw new Error("--seed-start needs an integer");
      seeds = Array.from({ length: count }, (_, k) => start + k);
    } else if (arg === "--seed-start") {
      i++; // consumed by --seed-count handling above
    } else if (arg === "--steps") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n <= 0) {
        throw new Error("--steps needs a positive integer");
      }
      steps = n;
    } else {
      throw new Error(`unknown argument ${arg}`);
    }
  }
  return { seeds, steps, json };
}

export function runFuzzCli(argv: readonly string[]): number {
  let args: FuzzCliArgs;
  try {
    args = parseFuzzCliArgs(argv);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 2;
  }
  try {
    const { reports, aggregate } = runFuzzSeeds(args.seeds, {
      steps: args.steps,
    });
    if (args.json) {
      console.log(JSON.stringify({ reports, aggregate }, null, 2));
    } else {
      console.log(
        `fuzz PASS: ${args.seeds.length} seeds x ${args.steps} steps = ${aggregate.steps} steps, ${aggregate.tasks} tasks`,
      );
      console.log(
        `accepted ${aggregate.accepted}, rejected ${aggregate.rejected} ${JSON.stringify(aggregate.rejectedByClass)}`,
      );
      console.log(
        `illegal attempts ${aggregate.illegalAttempts}, duplicate steps ${aggregate.duplicateSteps} (no-ops ${aggregate.duplicateNoops}), advance-time steps ${aggregate.advanceTimeSteps}`,
      );
      console.log(
        `coverage: ${aggregate.statesVisited.length}/14 states, ${aggregate.edgesCovered.length}/24 edges, terminal states ${aggregate.terminalStates.join(", ")}`,
      );
      console.log(
        `invariant checks ${aggregate.invariantChecks}, max history length ${aggregate.maxHistoryLength}`,
      );
    }
    return 0;
  } catch (err) {
    if (err instanceof FuzzInvariantError) {
      console.error(err.message);
      console.error(
        `reproduce: replay seed ${err.seed} steps[0..${err.stepIndex}] (${err.repro.length} steps)`,
      );
      console.error(JSON.stringify(err.repro, null, 2));
      return 1;
    }
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];
if (invokedDirectly) {
  process.exitCode = runFuzzCli(process.argv.slice(2));
}
