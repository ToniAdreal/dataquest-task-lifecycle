import test from "node:test";
import assert from "node:assert/strict";
import {
  PayoutWebhookOutbox,
  type PayoutWebhookOutboxStats,
} from "../src/index.js";

/**
 * `PayoutWebhookOutbox.stats()` observability counts (backlog #1124,
 * the dataquest-side mirror of escrow #1120).
 *
 * `stats()` returns `{ size, pending, deadLettered, totalAttempts }`:
 *  - `size` is the same number as the `size` getter (pending +
 *    dead-lettered)
 *  - `pending` counts pairs with `attempts < maxAttempts`, the same
 *    population as `pending()`, without materializing the list
 *  - `deadLettered` counts pairs with `attempts >= maxAttempts`,
 *    the same population as `deadLetter()`
 *  - `totalAttempts` sums `attempts` over every tracked pair,
 *    dead-lettered pairs included — a pair that failed three times
 *    contributes 3, not 1
 *  - pure read: calling `stats()` changes nothing in the ledger,
 *    and the returned object is a fresh copy
 *
 * Backlog #1804 adds the shape pins below: the exact field set and
 * key order under the `PayoutWebhookOutboxStats` type, the size
 * identity held across a scripted sequence, the inclusive
 * `attempts >= maxAttempts` boundary at `maxAttempts: 1`, a
 * redriven 0-attempt pair staying pending under that cap, restore
 * re-deriving the boundary under looser and tighter caps (an
 * over-cap restored entry counting dead at its full recorded
 * value), `stats()` never reading the clock, rejected attempts
 * moving no counter, counters staying out of the snapshot (and
 * smuggled counter fields rejected by name), and dead-first
 * capacity eviction showing up in the counts immediately.
 */

const A = "https://payouts.example/hooks/payout";
const B = "https://ledger.example/hooks/payout";
const EVT_1 = "evt-0001";
const EVT_2 = "evt-0002";
const EVT_3 = "evt-0003";

function fail(
  outbox: PayoutWebhookOutbox,
  endpoint: string,
  eventId: string,
  times = 1,
  at = 1_000_000,
): void {
  for (let i = 0; i < times; i++) {
    outbox.recordAttempt({
      endpoint,
      eventId,
      ok: false,
      error: "server responded with status 500",
      at: at + i,
    });
  }
}

test("empty outbox reports all zeros", () => {
  const outbox = new PayoutWebhookOutbox();
  assert.deepEqual(outbox.stats(), {
    size: 0,
    pending: 0,
    deadLettered: 0,
    totalAttempts: 0,
  });
  assert.equal(outbox.size, 0);
});

test("mixed ledger counts pending, dead-lettered and attempts separately", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 1); // pending, 1 attempt
  fail(outbox, A, EVT_2, 2); // pending, 2 attempts
  fail(outbox, B, EVT_3, 3); // dead-lettered, 3 attempts (capped)

  assert.deepEqual(outbox.stats(), {
    size: 3,
    pending: 2,
    deadLettered: 1,
    totalAttempts: 6,
  });
  assert.equal(outbox.stats().size, outbox.size);
  assert.equal(outbox.pending().length, 2);
  assert.equal(outbox.deadLetter().length, 1);
});

test("dead-lettered pairs keep counting their capped attempts", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 3);
  // Further failures refresh lastError/lastAt but attempts stay capped.
  fail(outbox, A, EVT_1, 2, 2_000_000);
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 0,
    deadLettered: 1,
    totalAttempts: 3,
  });
  assert.equal(outbox.deadLetter()[0]!.attempts, 3);
});

test("counts follow recordAttempt across the pending to dead-letter boundary", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 1);
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 1,
    deadLettered: 0,
    totalAttempts: 1,
  });
  fail(outbox, A, EVT_1, 1);
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 1,
    deadLettered: 0,
    totalAttempts: 2,
  });
  fail(outbox, A, EVT_1, 1);
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 0,
    deadLettered: 1,
    totalAttempts: 3,
  });
});

test("acknowledge drops the pair and the counts follow", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 2);
  fail(outbox, B, EVT_2, 3);
  assert.deepEqual(outbox.stats(), {
    size: 2,
    pending: 1,
    deadLettered: 1,
    totalAttempts: 5,
  });
  outbox.acknowledge(A, EVT_1);
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 0,
    deadLettered: 1,
    totalAttempts: 3,
  });
  outbox.acknowledge(B, EVT_2);
  assert.deepEqual(outbox.stats(), {
    size: 0,
    pending: 0,
    deadLettered: 0,
    totalAttempts: 0,
  });
});

test("a successful attempt clears the pair and the counts follow", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 2);
  fail(outbox, A, EVT_2, 1);
  assert.deepEqual(outbox.stats(), {
    size: 2,
    pending: 2,
    deadLettered: 0,
    totalAttempts: 3,
  });
  outbox.recordAttempt({ endpoint: A, eventId: EVT_1, ok: true });
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 1,
    deadLettered: 0,
    totalAttempts: 1,
  });
});

test("clear resets every count to zero", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 3);
  fail(outbox, B, EVT_2, 1);
  assert.equal(outbox.stats().size, 2);
  outbox.clear();
  assert.deepEqual(outbox.stats(), {
    size: 0,
    pending: 0,
    deadLettered: 0,
    totalAttempts: 0,
  });
});

test("stats is a pure read: the ledger is byte-identical afterwards", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 2);
  fail(outbox, B, EVT_2, 3);
  const pendingBefore = JSON.stringify(outbox.pending());
  const deadBefore = JSON.stringify(outbox.deadLetter());
  const snapshotBefore = JSON.stringify(outbox.exportSnapshot());
  const stats = outbox.stats();
  assert.equal(JSON.stringify(outbox.pending()), pendingBefore);
  assert.equal(JSON.stringify(outbox.deadLetter()), deadBefore);
  assert.equal(JSON.stringify(outbox.exportSnapshot()), snapshotBefore);
  // Mutating the returned object does not touch the ledger either.
  stats.pending = 999;
  stats.totalAttempts = 999;
  assert.deepEqual(outbox.stats(), {
    size: 2,
    pending: 1,
    deadLettered: 1,
    totalAttempts: 5,
  });
});

test("restore preserves the counts, re-derived under the new maxAttempts", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 2); // pending under maxAttempts 3
  fail(outbox, B, EVT_2, 3); // dead-lettered under maxAttempts 3
  const snapshot = JSON.parse(JSON.stringify(outbox.exportSnapshot()));

  const same = PayoutWebhookOutbox.restore(snapshot, { maxAttempts: 3 });
  assert.deepEqual(same.stats(), outbox.stats());

  // Under a tighter cap the 2-attempt pair is dead-lettered too,
  // while totalAttempts is unchanged: the boundary is derived,
  // the attempts are carried.
  const tighter = PayoutWebhookOutbox.restore(snapshot, { maxAttempts: 2 });
  assert.deepEqual(tighter.stats(), {
    size: 2,
    pending: 0,
    deadLettered: 2,
    totalAttempts: 5,
  });
});

test("same eventId on two endpoints counts as two independent pairs", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 1);
  fail(outbox, B, EVT_1, 1);
  assert.deepEqual(outbox.stats(), {
    size: 2,
    pending: 2,
    deadLettered: 0,
    totalAttempts: 2,
  });
});

// ---- Shape pins (backlog #1804) ----

test("shape: exact field set, key order and integer types", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 2);
  const stats: PayoutWebhookOutboxStats = outbox.stats();
  assert.deepEqual(Object.keys(stats), [
    "size",
    "pending",
    "deadLettered",
    "totalAttempts",
  ]);
  for (const value of Object.values(stats)) {
    assert.equal(Number.isInteger(value), true);
  }
  // Each call returns a distinct object with the same counts.
  assert.notEqual(outbox.stats(), stats);
  assert.deepEqual(outbox.stats(), stats);
});

test("size identity and list agreement hold across a scripted sequence", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  const steps: Array<[string, string, number]> = [
    [A, EVT_1, 1],
    [A, EVT_2, 3],
    [B, EVT_1, 2],
    [B, EVT_3, 3],
    [A, EVT_1, 2], // crosses into dead-lettered (capped at 3)
  ];
  for (const [endpoint, eventId, times] of steps) {
    fail(outbox, endpoint, eventId, times);
    const stats = outbox.stats();
    assert.equal(stats.size, stats.pending + stats.deadLettered);
    assert.equal(stats.size, outbox.size);
    assert.equal(stats.pending, outbox.pending().length);
    assert.equal(stats.deadLettered, outbox.deadLetter().length);
    assert.equal(
      stats.totalAttempts,
      [...outbox.pending(), ...outbox.deadLetter()].reduce(
        (sum, entry) => sum + entry.attempts,
        0,
      ),
    );
  }
});

test("maxAttempts 1: the first failure is already dead-lettered", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 1 });
  fail(outbox, A, EVT_1, 1);
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 0,
    deadLettered: 1,
    totalAttempts: 1,
  });
});

test("a redriven 0-attempt pair is pending even under maxAttempts 1", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 1 });
  fail(outbox, A, EVT_1, 1);
  outbox.redrive(A, EVT_1, { now: 2_000_000 });
  // The boundary is attempts >= maxAttempts, so 0 stays pending and
  // the redriven pair contributes 0 to totalAttempts.
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 1,
    deadLettered: 0,
    totalAttempts: 0,
  });
  assert.equal(outbox.pending()[0]!.attempts, 0);
  // Its next failure counts from 1 again, straight back to dead.
  fail(outbox, A, EVT_1, 1, 3_000_000);
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 0,
    deadLettered: 1,
    totalAttempts: 1,
  });
});

test("failures past the cap refresh lastError/lastAt but not totalAttempts", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 2 });
  fail(outbox, A, EVT_1, 2, 1_000_000);
  outbox.recordAttempt({
    endpoint: A,
    eventId: EVT_1,
    ok: false,
    error: "connection reset",
    at: 2_000_000,
  });
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 0,
    deadLettered: 1,
    totalAttempts: 2,
  });
  assert.equal(outbox.deadLetter()[0]!.lastError, "connection reset");
  assert.equal(outbox.deadLetter()[0]!.lastAt, 2_000_000);
});

test("restore under a looser cap revives dead-lettered pairs to pending", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 3); // dead under 3
  fail(outbox, B, EVT_2, 2); // pending under 3
  const snapshot = JSON.parse(JSON.stringify(outbox.exportSnapshot()));
  const looser = PayoutWebhookOutbox.restore(snapshot, { maxAttempts: 5 });
  assert.deepEqual(looser.stats(), {
    size: 2,
    pending: 2,
    deadLettered: 0,
    totalAttempts: 5,
  });
});

test("an over-cap restored entry counts dead at its full recorded attempts", () => {
  // Record-time capping means attempts > maxAttempts can only arrive
  // via restore; the boundary still applies and totalAttempts keeps
  // the recorded value rather than clamping to the restoring cap.
  const restored = PayoutWebhookOutbox.restore(
    {
      v: 1,
      entries: [{ endpoint: A, eventId: EVT_1, attempts: 7, lastAt: 1_000 }],
    },
    { maxAttempts: 3 },
  );
  assert.deepEqual(restored.stats(), {
    size: 1,
    pending: 0,
    deadLettered: 1,
    totalAttempts: 7,
  });
  assert.equal(restored.deadLetter()[0]!.attempts, 7);
});

test("stats never reads the clock", () => {
  let calls = 0;
  const counting = new PayoutWebhookOutbox({
    maxAttempts: 3,
    now: () => {
      calls++;
      return 1_000_000;
    },
  });
  fail(counting, A, EVT_1, 2);
  calls = 0;
  counting.stats();
  counting.stats();
  assert.equal(calls, 0);
  // A broken clock does not break the read either.
  const broken = new PayoutWebhookOutbox({
    maxAttempts: 3,
    now: () => Number.NaN,
  });
  broken.recordAttempt({ endpoint: A, eventId: EVT_1, ok: false, at: 500 });
  assert.equal(broken.stats().totalAttempts, 1);
});

test("rejected attempts and untracked successes move no counter", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 2);
  const before = outbox.stats();
  assert.throws(() =>
    outbox.recordAttempt({ endpoint: A, eventId: "", ok: false }),
  );
  assert.throws(() =>
    outbox.recordAttempt({
      endpoint: A,
      eventId: EVT_2,
      ok: "no" as unknown as boolean,
    }),
  );
  assert.throws(() =>
    outbox.recordAttempt({
      endpoint: A,
      eventId: EVT_2,
      ok: false,
      at: Number.NaN,
    }),
  );
  outbox.recordAttempt({ endpoint: A, eventId: "evt-untracked", ok: true });
  outbox.acknowledge(B, "evt-untracked");
  assert.deepEqual(outbox.stats(), before);
});

test("counters stay out of the snapshot; smuggled counter fields are rejected by name", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 2);
  const snapshot = outbox.exportSnapshot();
  assert.deepEqual(Object.keys(snapshot), ["v", "entries"]);
  for (const entry of snapshot.entries) {
    for (const counter of ["size", "pending", "deadLettered", "totalAttempts"]) {
      assert.equal(counter in entry, false);
    }
  }
  assert.throws(
    () =>
      PayoutWebhookOutbox.restore({
        v: 1,
        entries: [],
        totalAttempts: 5,
      } as never),
    /unknown field "totalAttempts"/,
  );
  assert.throws(
    () =>
      PayoutWebhookOutbox.restore({
        v: 1,
        entries: [
          { endpoint: A, eventId: EVT_1, attempts: 1, lastAt: 1, pending: 1 },
        ],
      } as never),
    /entries\[0\]: unknown field "pending"/,
  );
  // After a clean restore the counters are recomputed from entries.
  const restored = PayoutWebhookOutbox.restore(
    JSON.parse(JSON.stringify(snapshot)),
    { maxAttempts: 3 },
  );
  assert.deepEqual(restored.stats(), outbox.stats());
});

test("dead-first capacity eviction is reflected in the counts immediately", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 2, maxEntries: 2 });
  fail(outbox, A, EVT_1, 2, 1_000); // dead-lettered
  fail(outbox, A, EVT_2, 1, 2_000); // pending
  assert.deepEqual(outbox.stats(), {
    size: 2,
    pending: 1,
    deadLettered: 1,
    totalAttempts: 3,
  });
  // A new pair at capacity evicts the dead-lettered one first.
  fail(outbox, B, EVT_3, 1, 3_000);
  assert.deepEqual(outbox.stats(), {
    size: 2,
    pending: 2,
    deadLettered: 0,
    totalAttempts: 2,
  });
  assert.deepEqual(
    outbox.pending().map((entry) => entry.eventId),
    [EVT_2, EVT_3],
  );
});

test("after clear, counting restarts from zero", () => {
  const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
  fail(outbox, A, EVT_1, 3);
  outbox.clear();
  fail(outbox, B, EVT_2, 1);
  assert.deepEqual(outbox.stats(), {
    size: 1,
    pending: 1,
    deadLettered: 0,
    totalAttempts: 1,
  });
});
