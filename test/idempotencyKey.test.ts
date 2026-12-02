import test from "node:test";
import assert from "node:assert/strict";
import { TaskLifecycle } from "../src/index.js";

/**
 * `dispatch(event, { idempotencyKey })` — retry-safe dispatch, mirroring
 * escrow-state-machine-ts's idempotency keys for payment-flavored flows.
 *
 * Rules under test:
 *  - a repeated key with the same event and payload is a full no-op:
 *    returns the current state, appends nothing, notifies no
 *    listeners, does not validate the transition (retry-after-progress
 *    is safe)
 *  - a key is bound to the dispatch it first executed: reusing the key
 *    for a different event, actor, or payout amount/reference throws
 *    `dispatch conflict: idempotency key … was already used for …`
 *    instead of silently reporting success (backlog #1424)
 *  - a legacy bare key (seeded, or restored from a pre-fingerprint
 *    snapshot) still dedupes any event — the binding is recorded
 *    where the dispatch happened, never invented afterwards
 *  - distinct keys (or no key) append normally
 *  - empty / non-string keys throw `invalid dispatch options` up front
 *  - a failed dispatch consumes nothing: fixing the call and retrying
 *    with the same key still executes
 *  - listeners are not notified by duplicate-key no-ops
 *  - snapshot persistence of the key set is covered separately in
 *    test/idempotencyKeySnapshot.test.ts (backlog #130), and of the
 *    fingerprint binding in test/idempotencyKeyFingerprint.test.ts
 *    (backlog #1424)
 */

test("same idempotencyKey dispatched twice leaves a single history entry", () => {
  const t = new TaskLifecycle("idem-1");
  t.dispatch("PUBLISH", { idempotencyKey: "req-1" });
  t.dispatch("PUBLISH", { idempotencyKey: "req-1" });
  assert.equal(t.history.length, 1);
  assert.equal(t.state, "OPEN");
  assert.equal(t.history[0]!.seq, 1);
  assert.equal(t.history[0]!.event, "PUBLISH");
});

test("duplicate key returns the current state without validating the transition", () => {
  const t = new TaskLifecycle("idem-2");
  t.dispatch("PUBLISH", { idempotencyKey: "req-1" });
  t.dispatch("ACCEPT", { actor: "c" }); // move on: now ACCEPTED
  // Same key again, with a stale (now illegal) event: must NOT throw
  // `invalid transition`, must NOT append, returns the CURRENT state.
  const returned = t.dispatch("PUBLISH", { idempotencyKey: "req-1" });
  assert.equal(returned, "ACCEPTED");
  assert.equal(t.history.length, 2);
});

test("different keys append normally; omitting the key preserves old behavior", () => {
  const t = new TaskLifecycle("idem-3");
  t.dispatch("PUBLISH", { idempotencyKey: "a" });
  t.dispatch("ACCEPT", { idempotencyKey: "b" });
  t.dispatch("START_CAPTURE"); // no key at all
  assert.equal(t.history.length, 3);
  assert.equal(t.state, "CAPTURING");
});

test("same key on a different event throws a dispatch conflict (backlog #1424)", () => {
  const t = new TaskLifecycle("idem-4");
  t.dispatch("PUBLISH", { idempotencyKey: "shared" });
  // Same key on a different (now legal) event is a different dispatch:
  // it must fail loudly, not vanish into a no-op — a redelivered
  // payout webhook and a fresh payout that reused the key are not the
  // same call.
  assert.throws(
    () => t.dispatch("ACCEPT", { idempotencyKey: "shared" }),
    /dispatch conflict: idempotency key "shared" was already used for PUBLISH, got ACCEPT/,
  );
  assert.equal(t.history.length, 1);
  assert.equal(t.state, "OPEN");
});

test("empty and non-string idempotencyKey throw up front", () => {
  const t = new TaskLifecycle("idem-5");
  for (const bad of ["", 123, null, {}, []] as unknown[]) {
    assert.throws(
      () => t.dispatch("PUBLISH", { idempotencyKey: bad as string }),
      /invalid dispatch options: idempotencyKey must be a non-empty string/,
      `should reject ${JSON.stringify(bad)}`,
    );
  }
  assert.equal(t.history.length, 0);
});

test("a failed dispatch does not consume the key: corrected retry works", () => {
  const t = new TaskLifecycle("idem-6");
  // First attempt: bad actor option fails up front (before the key is seen).
  assert.throws(
    () => t.dispatch("PUBLISH", { actor: 123 as unknown as string, idempotencyKey: "k" }),
    /invalid dispatch options: actor must be a non-empty string/,
  );
  assert.equal(t.history.length, 0);
  // Same key with fixed options executes normally.
  t.dispatch("PUBLISH", { actor: "researcher", idempotencyKey: "k" });
  assert.equal(t.history.length, 1);
  assert.equal(t.state, "OPEN");
});

test("a failed transition does not consume the key either", () => {
  const t = new TaskLifecycle("idem-7");
  // "ACCEPT" from DRAFT is an invalid transition.
  assert.throws(
    () => t.dispatch("ACCEPT", { idempotencyKey: "k2" }),
    /invalid transition/,
  );
  assert.equal(t.history.length, 0);
  // Correct event with the same key works.
  t.dispatch("PUBLISH", { idempotencyKey: "k2" });
  assert.equal(t.history.length, 1);
  assert.equal(t.state, "OPEN");
});

test("duplicate-key no-ops do not notify listeners", () => {
  const t = new TaskLifecycle("idem-8");
  const seen: string[] = [];
  t.subscribe((event) => {
    seen.push(event);
  });
  t.dispatch("PUBLISH", { idempotencyKey: "n" });
  t.dispatch("PUBLISH", { idempotencyKey: "n" });
  assert.deepEqual(seen, ["PUBLISH"]);
  assert.equal(t.listenerCount, 1);
});

test("key set survives toJSON()/fromJSON(): a retried key stays a no-op", () => {
  const t = new TaskLifecycle("idem-9");
  t.dispatch("PUBLISH", { idempotencyKey: "once" });
  const restored = TaskLifecycle.fromJSON(t.toJSON());
  // Backlog #130: the snapshot now carries consumed keys, so a retry
  // with the same key after a restore dedupes instead of re-executing.
  const returned = restored.dispatch("PUBLISH", { idempotencyKey: "once" });
  assert.equal(returned, "OPEN");
  assert.equal(restored.history.length, 1);
  assert.equal(restored.state, "OPEN");
  // Backlog #1424: the binding survives the restore too — the same
  // key under a different event is a conflict, not a no-op.
  assert.throws(
    () => restored.dispatch("ACCEPT", { idempotencyKey: "once" }),
    /dispatch conflict: idempotency key "once" was already used for PUBLISH, got ACCEPT/,
  );
  assert.equal(restored.history.length, 1);
});

test("seq has no gaps after duplicates and failures", () => {
  const t = new TaskLifecycle("idem-10");
  t.dispatch("PUBLISH", { idempotencyKey: "g1" });
  t.dispatch("PUBLISH", { idempotencyKey: "g1" }); // no-op
  assert.throws(() =>
    t.dispatch("SUBMIT", { idempotencyKey: "g2" }),
  ); // invalid transition, key not consumed
  t.dispatch("ACCEPT", { idempotencyKey: "g2" }); // same key works after failure
  t.dispatch("START_CAPTURE", { idempotencyKey: "g3" });
  assert.deepEqual(
    t.history.map((e) => e.seq),
    [1, 2, 3],
  );
  assert.equal(t.state, "CAPTURING");
});
