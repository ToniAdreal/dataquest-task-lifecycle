import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  type TaskLifecycleOptions,
} from "../src/index.js";

/**
 * `TaskLifecycleOptions.maxPayoutAmount` — opt-in cap on the settled
 * amount a `PAYOUT_COMPLETE` dispatch may carry (backlog #1512).
 *
 * Without a cap, the only payout-amount checks are shape ("finite,
 * non-negative, at most 2 decimal places") and, when enabled, the
 * `requireExactPayout` equality gate: a task quoted $200 could
 * settle $2,000,000 and still land in `PAID`, and only the
 * post-hoc `payoutMismatch()` helper flagged it. This switch makes
 * an over-cap settlement a dispatch-time error instead of a
 * reconciliation-time finding, for payout flows where a settled
 * amount above a known ceiling is never legitimate. It mirrors the
 * sibling escrow-state-machine-ts `EscrowOptions.maxDeposit` cap
 * (over-funded deposits throw `deposit cap exceeded: …`).
 *
 * Rules under test:
 *  - enabled: a PAYOUT_COMPLETE above the cap throws
 *    `payout amount exceeds maxPayoutAmount: …` and leaves no
 *    history residue and consumes no idempotency key
 *  - enabled: exactly at the cap passes; below the cap passes
 *  - disabled (default): a huge payout still lands in PAID,
 *    exactly as before
 *  - the cap is compared in integer minor units, so 200.10 and
 *    200.1 are the same cap boundary
 *  - invalid caps throw `invalid option: maxPayoutAmount …` at
 *    construction: 0, negative, NaN, Infinity, non-number,
 *    sub-cent (more than 2 decimal places)
 *  - the cap is task configuration, not audit data, but it IS
 *    written into the toJSON() snapshot when set: a cap-free
 *    task's snapshot keeps its legacy shape; fromJSON() restores
 *    it; a legacy snapshot without the field restores uncapped;
 *    fromHistory(id, history, { maxPayoutAmount }) re-attaches
 *    it on a history-only rebuild; a snapshot carrying an
 *    invalid cap is rejected
 *  - with requireExactPayout also on, both gates must pass: the
 *    amount must equal the quote AND stay under the cap
 *  - the cap never constrains the quotedAmount on ACCEPT — only
 *    the settled amount on PAYOUT_COMPLETE
 */

/** Drive a task from DRAFT to APPROVED, with optional ctor options and quote. */
function toApproved(
  id: string,
  opts?: TaskLifecycleOptions,
  quote?: number,
): TaskLifecycle {
  const t = new TaskLifecycle(id, opts);
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch("ACCEPT", {
    actor: "contributor",
    ...(quote !== undefined ? { quotedAmount: quote } : {}),
  });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  return t;
}

/** DRAFT → … → PAYOUT_PENDING, with optional ctor options and quote. */
function toPayoutPending(
  id: string,
  opts?: TaskLifecycleOptions,
  quote?: number,
): TaskLifecycle {
  const t = toApproved(id, opts, quote);
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  assert.equal(t.state, "PAYOUT_PENDING");
  return t;
}

test("enabled: over-cap payout throws and leaves no trace", () => {
  const t = toPayoutPending("cap-over", { maxPayoutAmount: 200 }, 200);
  const before = t.history.length;
  assert.throws(
    () =>
      t.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        payoutRef: "xfer-1",
        payoutAmount: 2000000,
      }),
    /payout amount exceeds maxPayoutAmount: PAYOUT_COMPLETE payoutAmount 2000000 exceeds maxPayoutAmount 200/,
  );
  assert.equal(t.history.length, before);
  assert.equal(t.state, "PAYOUT_PENDING");
});

test("enabled: exactly at the cap passes", () => {
  const t = toPayoutPending("cap-exact", { maxPayoutAmount: 200 }, 200);
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 200,
  });
  assert.equal(t.state, "PAID");
  assert.equal(t.history.length, 8);
});

test("enabled: below the cap passes", () => {
  const t = toPayoutPending("cap-below", { maxPayoutAmount: 200 }, 150);
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 150,
  });
  assert.equal(t.state, "PAID");
});

test("disabled (default): a huge payout still lands in PAID", () => {
  const t = toPayoutPending("cap-off", undefined, 200);
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 2000000,
  });
  assert.equal(t.state, "PAID");
});

test("invalid caps throw at construction", () => {
  const bad: unknown[] = [0, -100, Number.NaN, Infinity, "200", 200.005, null];
  for (const value of bad) {
    assert.throws(
      () => new TaskLifecycle("cap-bad", { maxPayoutAmount: value as number }),
      /invalid option: maxPayoutAmount/,
      `cap ${String(value)} must be rejected`,
    );
  }
  // The two failure families stay distinct: a non-positive/non-finite
  // value reports the positivity bar, a sub-cent value the minor-unit bar.
  assert.throws(
    () => new TaskLifecycle("cap-bad-zero", { maxPayoutAmount: 0 }),
    /maxPayoutAmount must be a positive finite number, got 0/,
  );
  assert.throws(
    () => new TaskLifecycle("cap-bad-subcent", { maxPayoutAmount: 200.005 }),
    /maxPayoutAmount must be a minor-unit amount \(at most 2 decimal places\), got 200.005/,
  );
});

test("snapshot round-trip keeps the cap enforced; cap-free snapshots keep legacy shape", () => {
  const t = toPayoutPending("cap-snap", { maxPayoutAmount: 200 }, 200);
  const snapshot = t.toJSON();
  assert.equal(snapshot.maxPayoutAmount, 200);
  const restored = TaskLifecycle.fromJSON(snapshot);
  assert.throws(
    () =>
      restored.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        payoutRef: "xfer-1",
        payoutAmount: 201,
      }),
    /payout amount exceeds maxPayoutAmount/,
  );
  assert.equal(restored.state, "PAYOUT_PENDING");
  restored.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 200,
  });
  assert.equal(restored.state, "PAID");

  const uncapped = new TaskLifecycle("cap-snap-free");
  assert.equal("maxPayoutAmount" in uncapped.toJSON(), false);
});

test("composes with requireExactPayout: both gates must pass", () => {
  // Exact quote but over the cap: the exact gate passes, the cap throws.
  const overCap = toPayoutPending(
    "cap-exact-over",
    { maxPayoutAmount: 200, requireExactPayout: true },
    300,
  );
  assert.throws(
    () =>
      overCap.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        payoutRef: "xfer-1",
        payoutAmount: 300,
      }),
    /payout amount exceeds maxPayoutAmount/,
  );
  // Under the cap but mismatched: the exact gate throws first.
  const mismatched = toPayoutPending(
    "cap-exact-mismatch",
    { maxPayoutAmount: 200, requireExactPayout: true },
    300,
  );
  assert.throws(
    () =>
      mismatched.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        payoutRef: "xfer-1",
        payoutAmount: 150,
      }),
    /payout amount mismatch/,
  );
  // Both pass: exact quote at the cap.
  const both = toPayoutPending(
    "cap-exact-both",
    { maxPayoutAmount: 200, requireExactPayout: true },
    200,
  );
  both.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 200,
  });
  assert.equal(both.state, "PAID");
});

test("legacy snapshot without the field restores uncapped", () => {
  const t = toPayoutPending("cap-legacy", { maxPayoutAmount: 200 }, 200);
  const snapshot = t.toJSON();
  delete snapshot.maxPayoutAmount;
  const restored = TaskLifecycle.fromJSON(snapshot);
  restored.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 2000000,
  });
  assert.equal(restored.state, "PAID");
});

test("rejected dispatch does not consume the idempotency key", () => {
  const t = toPayoutPending("cap-key", { maxPayoutAmount: 200 }, 200);
  assert.throws(
    () =>
      t.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        payoutRef: "xfer-1",
        payoutAmount: 250,
        idempotencyKey: "cap-key-1",
      }),
    /payout amount exceeds maxPayoutAmount/,
  );
  assert.equal(t.state, "PAYOUT_PENDING");
  // Same key retries with an at-cap amount and succeeds.
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 200,
    idempotencyKey: "cap-key-1",
  });
  assert.equal(t.state, "PAID");
  assert.equal(
    t.history.filter((e) => e.event === "PAYOUT_COMPLETE").length,
    1,
  );
  // The consumed key still dedupes a redelivery.
  assert.equal(
    t.dispatch("PAYOUT_COMPLETE", {
      actor: "system",
      payoutRef: "xfer-1",
      payoutAmount: 200,
      idempotencyKey: "cap-key-1",
    }),
    "PAID",
  );
  assert.equal(t.history.length, 8);
});

test("fromHistory re-attaches the cap on a history-only rebuild", () => {
  const t = toPayoutPending("cap-history", undefined, 200);
  const rebuilt = TaskLifecycle.fromHistory(t.id, t.history, {
    maxPayoutAmount: 200,
  });
  assert.equal(rebuilt.state, "PAYOUT_PENDING");
  assert.throws(
    () =>
      rebuilt.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        payoutRef: "xfer-1",
        payoutAmount: 201,
      }),
    /payout amount exceeds maxPayoutAmount/,
  );
  rebuilt.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 200,
  });
  assert.equal(rebuilt.state, "PAID");
});

test("snapshot with an invalid cap is rejected", () => {
  const t = toPayoutPending("cap-snap-bad", { maxPayoutAmount: 200 }, 200);
  const snapshot = t.toJSON();
  assert.throws(
    () =>
      TaskLifecycle.fromJSON({ ...snapshot, maxPayoutAmount: -5 }),
    /invalid snapshot: maxPayoutAmount must be a positive finite number, got -5/,
  );
  assert.throws(
    () =>
      TaskLifecycle.fromJSON({ ...snapshot, maxPayoutAmount: "200" }),
    /invalid snapshot: maxPayoutAmount must be a positive finite number, got 200/,
  );
  assert.throws(
    () =>
      TaskLifecycle.fromJSON({ ...snapshot, maxPayoutAmount: 200.005 }),
    /invalid snapshot: maxPayoutAmount must be a minor-unit amount/,
  );
});

test("cap is compared in integer minor units", () => {
  const t = toPayoutPending("cap-cents", { maxPayoutAmount: 200.1 }, 200.1);
  // 200.10 and 200.1 are the same cent: exactly at the cap, passes.
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 200.1,
  });
  assert.equal(t.state, "PAID");

  const over = toPayoutPending(
    "cap-cents-over",
    { maxPayoutAmount: 200.1 },
    200.11,
  );
  assert.throws(
    () =>
      over.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        payoutRef: "xfer-1",
        payoutAmount: 200.11,
      }),
    /payout amount exceeds maxPayoutAmount: PAYOUT_COMPLETE payoutAmount 200.11 exceeds maxPayoutAmount 200.1/,
  );
});

test("cap never constrains the ACCEPT quote, only the settled amount", () => {
  const t = toApproved("cap-quote", { maxPayoutAmount: 200 }, 2000000);
  assert.equal(t.state, "APPROVED");
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  assert.throws(
    () =>
      t.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        payoutRef: "xfer-1",
        payoutAmount: 2000000,
      }),
    /payout amount exceeds maxPayoutAmount/,
  );
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 200,
  });
  assert.equal(t.state, "PAID");
});
