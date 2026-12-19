import test from "node:test";
import assert from "node:assert/strict";
import {
  PayoutWebhookOutbox,
  retryPayoutWebhookOutbox,
} from "../src/index.js";

/**
 * Payout webhook retry engine — capability pins (backlog #1810).
 *
 * The retry runner's basic contract is pinned in
 * `payoutWebhookOutboxRetry.test.ts` (backoff sequence, dead-letter
 * exclusion, abort during the between-rounds sleep, in-flight bound)
 * and its dry-run / clock contracts in the DryRun and Clock suites.
 * This suite pins the engine-level behaviours those suites do not:
 *  - an abort fired *while a delivery is in flight* lets the round
 *    finish every pair, then stops: no next round, no re-delivery,
 *    and the round's acknowledgements stay acknowledged
 *  - a pair acknowledged in an early round is never called again
 *    by later rounds (the per-round `pending()` re-read is what
 *    guarantees it, not the summary arithmetic)
 *  - the summary counts are invariant under `maxConcurrency`:
 *    the same mixed-outcome scenario at concurrency 1 and 3
 *    produces byte-identical summaries and per-pair attempt counts
 *  - each round re-reads `pending()`: a pair that becomes pending
 *    mid-run (recorded by another delivery's side effect) is
 *    picked up by the next round
 *  - the injected `sleepImpl` receives the runner's own signal
 *  - a dry run still validates `maxRounds`/`backoffMs` even though
 *    it never uses them
 *  - the worked example quoted in the README ("Reliable payout
 *    webhook delivery") reproduces exactly: fail, backoff 1000,
 *    fail, backoff 2000, success
 */

const A = "https://payouts.example/hooks/payout";
const B = "https://ledger.example/hooks/payout";
const EVT_1 = "evt-0001";
const EVT_2 = "evt-0002";
const EVT_3 = "evt-0003";
const EVT_4 = "evt-0004";

function fail(
  outbox: PayoutWebhookOutbox,
  endpoint: string,
  eventId: string,
): void {
  outbox.recordAttempt({
    endpoint,
    eventId,
    ok: false,
    error: "server responded with status 500",
  });
}

test("abort fired mid-round finishes the round, then stops (no next round)", async () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 10 });
  fail(outbox, A, EVT_1);
  fail(outbox, B, EVT_2);
  fail(outbox, A, EVT_3);

  const controller = new AbortController();
  const calls: string[] = [];
  const summary = await retryPayoutWebhookOutbox(
    outbox,
    async (endpoint, eventId) => {
      calls.push(eventId);
      // The operator aborts while the first delivery is in flight.
      // The runner must not cancel this round: every pair in the
      // round snapshot is still attempted exactly once.
      if (calls.length === 1) controller.abort();
      return eventId === EVT_2;
    },
    {
      maxRounds: 3,
      backoffMs: 1000,
      signal: controller.signal,
      sleepImpl: async () => {},
    },
  );

  // All three round-1 pairs were attempted exactly once (order is
  // pending() order, not asserted here); round 2 never started, so
  // EVT_1/EVT_3 (still pending) were not called a second time.
  assert.deepEqual([...calls].sort(), [EVT_1, EVT_2, EVT_3]);
  assert.deepEqual(summary, {
    attempted: 3,
    acknowledged: 1,
    stillPending: 2,
    deadLettered: 0,
    aborted: true,
  });
  // The round's acknowledgement survived the abort.
  assert.deepEqual(
    outbox
      .pending()
      .map((e) => e.eventId)
      .sort(),
    [EVT_1, EVT_3],
  );
});

test("a pair acknowledged in round 1 is never called again by later rounds", async () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 10 });
  fail(outbox, A, EVT_1);
  fail(outbox, B, EVT_2);

  const calls = new Map<string, number>();
  const summary = await retryPayoutWebhookOutbox(
    outbox,
    async (_endpoint, eventId) => {
      calls.set(eventId, (calls.get(eventId) ?? 0) + 1);
      // EVT_1 succeeds immediately; EVT_2 needs its second round.
      return eventId === EVT_1 || calls.get(eventId) === 2;
    },
    { maxRounds: 3, backoffMs: 0, sleepImpl: async () => {} },
  );

  assert.equal(calls.get(EVT_1), 1, "acknowledged pair was re-delivered");
  assert.equal(calls.get(EVT_2), 2);
  assert.deepEqual(summary, {
    attempted: 3,
    acknowledged: 2,
    stillPending: 0,
    deadLettered: 0,
    aborted: false,
  });
});

test("summary counts are identical at maxConcurrency 1 and 3", async () => {
  async function runScenario(maxConcurrency: number) {
    const outbox = new PayoutWebhookOutbox({ maxAttempts: 10 });
    fail(outbox, A, EVT_1);
    fail(outbox, B, EVT_2);
    fail(outbox, A, EVT_3);
    fail(outbox, B, EVT_4);
    const calls = new Map<string, number>();
    const summary = await retryPayoutWebhookOutbox(
      outbox,
      async (_endpoint, eventId) => {
        calls.set(eventId, (calls.get(eventId) ?? 0) + 1);
        if (eventId === EVT_1) return true;
        if (eventId === EVT_3) throw new Error("connection reset");
        if (eventId === EVT_4) return calls.get(eventId) === 2;
        return false; // EVT_2 never succeeds
      },
      { maxRounds: 2, backoffMs: 0, maxConcurrency, sleepImpl: async () => {} },
    );
    return {
      summary,
      attempts: outbox
        .pending()
        .map((e) => [e.eventId, e.attempts] as const)
        .sort(),
    };
  }

  const serial = await runScenario(1);
  const pooled = await runScenario(3);
  assert.deepEqual(pooled, serial);
  // Round 1: 4 calls (EVT_1 acked). Round 2: EVT_2/3/4 re-attempted
  // (EVT_4 acked). 7 attempts, 2 acknowledged, 2 still pending.
  assert.deepEqual(serial.summary, {
    attempted: 7,
    acknowledged: 2,
    stillPending: 2,
    deadLettered: 0,
    aborted: false,
  });
});

test("a pair that becomes pending mid-run is picked up by the next round", async () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 10 });
  fail(outbox, A, EVT_1);

  const calls: string[] = [];
  const summary = await retryPayoutWebhookOutbox(
    outbox,
    async (_endpoint, eventId) => {
      calls.push(eventId);
      if (eventId === EVT_1) {
        // A concurrent delivery path records a fresh failure for a
        // new pair while round 1 is running. The runner re-reads
        // pending() per round, so round 2 must see it.
        fail(outbox, B, EVT_2);
        return true;
      }
      return true;
    },
    { maxRounds: 2, backoffMs: 0, sleepImpl: async () => {} },
  );

  assert.deepEqual(calls, [EVT_1, EVT_2]);
  assert.deepEqual(summary, {
    attempted: 2,
    acknowledged: 2,
    stillPending: 0,
    deadLettered: 0,
    aborted: false,
  });
});

test("sleepImpl receives the runner's own AbortSignal", async () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 10 });
  fail(outbox, A, EVT_1);
  const controller = new AbortController();
  const seen: (AbortSignal | undefined)[] = [];
  await retryPayoutWebhookOutbox(outbox, async () => false, {
    maxRounds: 2,
    backoffMs: 1000,
    signal: controller.signal,
    sleepImpl: async (_ms, signal) => {
      seen.push(signal);
    },
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0], controller.signal);
});

test("dry run still validates maxRounds and backoffMs before selecting", async () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 10 });
  fail(outbox, A, EVT_1);
  let calls = 0;
  const deliverOne = async () => {
    calls += 1;
    return true;
  };
  await assert.rejects(
    retryPayoutWebhookOutbox(outbox, deliverOne, {
      dryRun: true,
      maxRounds: 0,
    }),
    /maxRounds must be a positive integer/,
  );
  await assert.rejects(
    retryPayoutWebhookOutbox(outbox, deliverOne, {
      dryRun: true,
      backoffMs: -1,
    }),
    /backoffMs must be a non-negative number/,
  );
  assert.equal(calls, 0);
  assert.equal(outbox.pending().length, 1);
});

test("backoff keeps doubling across four rounds (500, 1000, 2000)", async () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 10 });
  fail(outbox, A, EVT_1);
  const sleeps: number[] = [];
  const summary = await retryPayoutWebhookOutbox(outbox, async () => false, {
    maxRounds: 4,
    backoffMs: 500,
    jitterMs: 0,
    sleepImpl: async (ms) => {
      sleeps.push(ms);
    },
  });
  assert.deepEqual(sleeps, [500, 1000, 2000]);
  assert.equal(summary.attempted, 4);
  assert.equal(outbox.pending()[0]!.attempts, 5);
});

test("worked example: fail, backoff, fail, backoff, success (README numbers)", async () => {
  // One pending pair (already failed once at send time). The
  // receiver answers 500 twice more, then 200. This is the exact
  // scenario quoted in the README's "Reliable payout webhook
  // delivery" section; if the numbers here move, the README moves.
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 5 });
  fail(outbox, A, EVT_1);

  const script = [false, false, true];
  const sleeps: number[] = [];
  const summary = await retryPayoutWebhookOutbox(
    outbox,
    async () => script.shift()!,
    {
      maxRounds: 3,
      backoffMs: 1000,
      jitterMs: 0,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
      },
    },
  );

  assert.deepEqual(sleeps, [1000, 2000]);
  assert.deepEqual(summary, {
    attempted: 3,
    acknowledged: 1,
    stillPending: 0,
    deadLettered: 0,
    aborted: false,
  });
  assert.equal(outbox.pending().length, 0);
  assert.equal(outbox.deadLetter().length, 0);
});
