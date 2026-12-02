import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  buildPayoutWebhook,
  deliverPayoutWebhook,
  deliverPayoutWebhookToMany,
} from "../src/index.js";
import type { DeliverWebhookResult, PayoutWebhook } from "../src/index.js";

/**
 * Single-endpoint overall deadline (backlog #1515): the fan-out's
 * `overallDeadlineMs` (`deliverPayoutWebhookToMany`, backlog #559)
 * finally has its single-endpoint peer on `deliverPayoutWebhook`.
 *
 * Rules under test:
 *  - a hanging fetch plus a short deadline reports the deadline
 *    error text (not the plain abort text) with `deadlineExceeded:
 *    true` and exactly the attempts made so far
 *  - a generous deadline leaves a successful delivery untouched
 *    (no `deadlineExceeded` flag) and a retry that succeeds before
 *    the deadline keeps its attempts
 *  - invalid values (0, negative, non-integer, NaN, Infinity, a
 *    non-number) throw a configuration error before any request
 *    (zero fetch calls)
 *  - an external `signal` that aborts before the deadline still
 *    reports the plain abort text with no `deadlineExceeded` flag —
 *    whichever fires first wins
 *  - a deadline that fires during a backoff sleep, or during a later
 *    attempt, stops the delivery there: no further attempt is
 *    started and the attempts already made are kept
 *  - without a deadline the per-attempt timeout and the
 *    non-retryable-status paths behave exactly as before
 *  - every test injects fetch/sleep stubs: no real network, and the
 *    only real timers are the short deadline budgets themselves
 */

const SECRET = "whsec_test_payout_overall_deadline_20261201";
const HOOK_URL = "https://accounting.example.com/hooks/payout";
const DEADLINE_ERROR = (ms: number) =>
  `payout webhook delivery timed out: overall deadline of ${ms}ms exceeded`;

/** Drive a task from DRAFT all the way to PAID and build its webhook. */
function goldenWebhook(): PayoutWebhook {
  const t = new TaskLifecycle("task-overall-deadline");
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch("ACCEPT", { actor: "contributor" });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-overall-deadline-1",
    payoutAmount: 4200,
  });
  return buildPayoutWebhook(t, SECRET, {
    eventId: "evt-overall-deadline-1",
    now: new Date("2026-12-01T00:00:00.000Z"),
  });
}

const res = (status: number) => new Response("{}", { status });

interface RecordedCall {
  url: string;
  init: RequestInit;
}

/**
 * A fetch stub whose request never completes on its own: it settles
 * only when the composed per-attempt signal it receives aborts, exactly
 * like a real `fetch` against a server that never responds.
 */
function hangingFetch(): {
  fetchImpl: typeof fetch;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return await new Promise<Response>((_resolve, reject) => {
      const sig = init.signal;
      if (sig?.aborted) {
        reject(new Error("The operation was aborted"));
        return;
      }
      sig?.addEventListener(
        "abort",
        () => reject(new Error("The operation was aborted")),
        { once: true },
      );
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

/** First call answers 500; every later call hangs until aborted. */
function failThenHangFetch(): {
  fetchImpl: typeof fetch;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (calls.length === 1) return res(500);
    return await new Promise<Response>((_resolve, reject) => {
      const sig = init.signal;
      if (sig?.aborted) {
        reject(new Error("The operation was aborted"));
        return;
      }
      sig?.addEventListener(
        "abort",
        () => reject(new Error("The operation was aborted")),
        { once: true },
      );
    });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

/**
 * A fetch stub driven by a script of responses (the last entry repeats
 * once the script is exhausted), recording every call.
 */
function stubFetch(script: Response[]): {
  fetchImpl: typeof fetch;
  calls: RecordedCall[];
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const step = script[Math.min(calls.length - 1, script.length - 1)]!;
    return new Response(step.body, { status: step.status });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

/** A sleep stub that records delays and resolves immediately. */
function stubSleep(): {
  sleepImpl: (ms: number) => Promise<void>;
  delays: number[];
} {
  const delays: number[] = [];
  return {
    delays,
    sleepImpl: async (ms: number) => {
      delays.push(ms);
    },
  };
}

/**
 * A sleep stub that records the delay and then never resolves — the
 * backoff wait the deadline must interrupt. Its promise is never
 * awaited past the abort, and it holds no timer, so it cannot keep
 * the test process alive.
 */
function hangingSleep(): {
  sleepImpl: (ms: number) => Promise<void>;
  delays: number[];
} {
  const delays: number[] = [];
  return {
    delays,
    sleepImpl: (ms: number) => {
      delays.push(ms);
      return new Promise<void>(() => {});
    },
  };
}

const noSleep = async () => {};

test("hanging fetch + short deadline reports the deadline error with attempts 1", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = hangingFetch();
  const result = await deliverPayoutWebhook(HOOK_URL, webhook, {
    fetchImpl,
    sleepImpl: noSleep,
    maxAttempts: 3,
    overallDeadlineMs: 50,
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 1);
  assert.equal(result.error, DEADLINE_ERROR(50));
  assert.equal(result.deadlineExceeded, true);
  assert.equal(result.status, undefined);
  assert.equal(calls.length, 1, "the deadline aborts the attempt, it does not retry it");
});

test("generous deadline leaves a successful delivery untouched", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = stubFetch([res(200)]);
  const result: DeliverWebhookResult = await deliverPayoutWebhook(
    HOOK_URL,
    webhook,
    {
      fetchImpl,
      sleepImpl: noSleep,
      overallDeadlineMs: 60_000,
    },
  );
  assert.equal(result.deadlineExceeded, undefined);
  assert.deepEqual(result, { ok: true, attempts: 1, status: 200 });
  assert.equal(calls.length, 1);
});

test("invalid overallDeadlineMs values throw before any request", async () => {
  const bad = [
    0,
    -1,
    1.5,
    Number.NaN,
    Infinity,
    "100" as unknown as number,
  ];
  for (const overallDeadlineMs of bad) {
    const webhook = goldenWebhook();
    const { fetchImpl, calls } = stubFetch([res(200)]);
    await assert.rejects(
      () =>
        deliverPayoutWebhook(HOOK_URL, webhook, {
          fetchImpl,
          sleepImpl: noSleep,
          overallDeadlineMs,
        }),
      /cannot deliver payout webhook: overallDeadlineMs must be a positive number/,
    );
    assert.equal(
      calls.length,
      0,
      `overallDeadlineMs=${String(overallDeadlineMs)} made no request`,
    );
  }
});

test("external signal aborting before the deadline keeps the plain abort text", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = hangingFetch();
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 10);
  const result = await deliverPayoutWebhook(HOOK_URL, webhook, {
    fetchImpl,
    sleepImpl: noSleep,
    signal: controller.signal,
    overallDeadlineMs: 60_000,
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 1);
  assert.equal(result.error, "payout webhook delivery aborted");
  assert.equal(result.deadlineExceeded, undefined);
  assert.equal(calls.length, 1);
});

test("deadline firing during the backoff sleep stops the delivery with attempts kept", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = stubFetch([res(500)]);
  const { sleepImpl, delays } = hangingSleep();
  const result = await deliverPayoutWebhook(HOOK_URL, webhook, {
    fetchImpl,
    sleepImpl,
    maxAttempts: 3,
    backoffMs: 1000,
    overallDeadlineMs: 50,
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 1);
  assert.equal(result.error, DEADLINE_ERROR(50));
  assert.equal(result.deadlineExceeded, true);
  assert.equal(result.status, 500);
  assert.equal(calls.length, 1, "no retry is started after the deadline");
  assert.deepEqual(delays, [1000], "the backoff was entered, then interrupted");
});

test("deadline firing during the second attempt keeps the attempts already made", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = failThenHangFetch();
  const { sleepImpl } = stubSleep();
  const result = await deliverPayoutWebhook(HOOK_URL, webhook, {
    fetchImpl,
    sleepImpl,
    maxAttempts: 5,
    backoffMs: 0,
    overallDeadlineMs: 50,
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 2);
  assert.equal(result.error, DEADLINE_ERROR(50));
  assert.equal(result.deadlineExceeded, true);
  assert.equal(calls.length, 2, "attempts 3-5 are never started");
});

test("without a deadline the per-attempt timeout still reports its own text", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = hangingFetch();
  const result = await deliverPayoutWebhook(HOOK_URL, webhook, {
    fetchImpl,
    sleepImpl: noSleep,
    maxAttempts: 1,
    timeoutMs: 50,
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 1);
  assert.equal(result.error, "webhook delivery timed out after 50ms");
  assert.equal(result.deadlineExceeded, undefined);
  assert.equal(calls.length, 1);
});

test("a 400 still fails immediately with no retry even with a deadline set", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = stubFetch([res(400)]);
  const result: DeliverWebhookResult = await deliverPayoutWebhook(
    HOOK_URL,
    webhook,
    {
      fetchImpl,
      sleepImpl: noSleep,
      maxAttempts: 3,
      overallDeadlineMs: 60_000,
    },
  );
  assert.equal(result.deadlineExceeded, undefined);
  assert.deepEqual(result, {
    ok: false,
    attempts: 1,
    status: 400,
    error: "webhook delivery failed with status 400 (not retried)",
  });
  assert.equal(calls.length, 1);
});

test("retry succeeding before the deadline keeps its attempts and no flag", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = stubFetch([res(500), res(200)]);
  const { sleepImpl } = stubSleep();
  const result: DeliverWebhookResult = await deliverPayoutWebhook(
    HOOK_URL,
    webhook,
    {
      fetchImpl,
      sleepImpl,
      maxAttempts: 3,
      backoffMs: 0,
      overallDeadlineMs: 60_000,
    },
  );
  assert.equal(result.deadlineExceeded, undefined);
  assert.deepEqual(result, { ok: true, attempts: 2, status: 200 });
  assert.equal(calls.length, 2);
});

test("deadline shorter than the per-attempt timeout wins with the deadline text", async () => {
  const webhook = goldenWebhook();
  const { fetchImpl, calls } = hangingFetch();
  const result = await deliverPayoutWebhook(HOOK_URL, webhook, {
    fetchImpl,
    sleepImpl: noSleep,
    maxAttempts: 3,
    timeoutMs: 60_000,
    overallDeadlineMs: 50,
  });
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 1);
  assert.equal(result.error, DEADLINE_ERROR(50));
  assert.equal(result.deadlineExceeded, true);
  assert.equal(calls.length, 1);
});

test("fan-out inherits the shared integer deadline rule (backlog #1515 follow-through)", async () => {
  // The fan-out's own overallDeadlineMs check now lives in the shared
  // resolver: a non-integer deadline throws the single-delivery
  // configuration error before any request, same as a single delivery.
  const t = new TaskLifecycle("task-overall-deadline-fanout");
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch("ACCEPT", { actor: "contributor" });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-overall-deadline-fanout-1",
    payoutAmount: 4200,
  });
  const calls: string[] = [];
  await assert.rejects(
    () =>
      deliverPayoutWebhookToMany(
        t,
        [{ url: HOOK_URL, secret: SECRET }],
        {
          fetchImpl: async (url) => {
            calls.push(url);
            return res(200);
          },
          sleepImpl: noSleep,
          now: new Date("2026-12-01T00:00:00.000Z"),
          overallDeadlineMs: 1.5,
        },
      ),
    /cannot deliver payout webhook: overallDeadlineMs must be a positive number/,
  );
  assert.equal(calls.length, 0, "a non-integer deadline made no request");
});
