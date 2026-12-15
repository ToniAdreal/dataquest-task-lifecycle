/**
 * `TaskEventListener` callback shape pins (backlog #1765).
 *
 * `test/subscribe.test.ts` covers the subscription seam's behaviour
 * (delivery, ordering, isolation); this file pins the callback's
 * *shape* — the exact argument list, the delivered entry's field set
 * and key order, the `onError` context's field set, and the
 * identity/snapshot semantics an integrator building fan-out on top
 * of `subscribe()` codes against. Every pin below was verified
 * against the built library before it was written down.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  GENESIS_PREV_HASH,
  type ListenerErrorContext,
  type SubscribeOptions,
  type TaskEventListener,
  type TaskHistoryEntry,
} from "../src/index.js";

// Compile-time pins: the exported type is a 4-tuple callback whose
// parameters are (event, from, to, entry), and the onError hook's
// context is exactly the ListenerErrorContext shape.
type ListenerParams = Parameters<TaskEventListener>;
const _paramsPin: ListenerParams = [
  "PUBLISH",
  "DRAFT",
  "OPEN",
  { seq: 1, event: "PUBLISH", from: "DRAFT", to: "OPEN", at: "2026-03-01T09:00:00.000Z" },
];
void _paramsPin;
const _ctxPin: ListenerErrorContext = { event: "PUBLISH", from: "DRAFT", to: "OPEN" };
void _ctxPin;
const _optsPin: SubscribeOptions = { onError: () => {} };
void _optsPin;

const PUBLISH_AT = "2026-03-01T09:00:00.000Z";
const ACCEPT_AT = "2026-03-01T10:00:00.000Z";

test("TaskEventListener: exactly four arguments, entry key order pinned", () => {
  const t = new TaskLifecycle("tel-args");
  let argc = -1;
  let entry: TaskHistoryEntry | undefined;
  const listener: TaskEventListener = function () {
    argc = arguments.length;
    entry = arguments[3] as TaskHistoryEntry;
  };
  t.subscribe(listener);
  t.dispatch("PUBLISH", { actor: "researcher", note: "hello", at: PUBLISH_AT });

  assert.equal(argc, 4);
  assert.ok(entry);
  assert.deepEqual(Object.keys(entry), [
    "seq",
    "event",
    "from",
    "to",
    "at",
    "prevHash",
    "actor",
    "note",
    "hash",
  ]);
  assert.equal(entry.seq, 1);
  assert.equal(entry.event, "PUBLISH");
  assert.equal(entry.from, "DRAFT");
  assert.equal(entry.to, "OPEN");
  assert.equal(entry.at, PUBLISH_AT);
  assert.equal(entry.actor, "researcher");
  assert.equal(entry.note, "hello");
});

test("TaskEventListener: entry carries the hash chain (genesis anchor, then links)", () => {
  const t = new TaskLifecycle("tel-chain");
  const entries: TaskHistoryEntry[] = [];
  t.subscribe((_e, _f, _to, entry) => entries.push(entry));
  t.dispatch("PUBLISH", { at: PUBLISH_AT });
  t.dispatch("ACCEPT", { quotedAmount: 100.5, at: ACCEPT_AT });

  assert.equal(entries[0]!.prevHash, GENESIS_PREV_HASH);
  assert.match(entries[0]!.hash!, /^[0-9a-f]{64}$/);
  assert.equal(entries[1]!.prevHash, entries[0]!.hash);
  assert.deepEqual(Object.keys(entries[1]!), [
    "seq",
    "event",
    "from",
    "to",
    "at",
    "prevHash",
    "quotedAmount",
    "hash",
  ]);
  assert.equal(entries[1]!.quotedAmount, 100.5);
});

test("TaskEventListener: notification runs after the append (state/history already updated)", () => {
  const t = new TaskLifecycle("tel-after-append");
  const inside: Array<{ state: string; hlen: number; lastSeq: number }> = [];
  t.subscribe(() => {
    inside.push({ state: t.state, hlen: t.history.length, lastSeq: t.history.at(-1)!.seq });
  });
  t.dispatch("PUBLISH");
  assert.deepEqual(inside, [{ state: "OPEN", hlen: 1, lastSeq: 1 }]);
});

test("TaskEventListener: one frozen detached object shared by every listener in a round", () => {
  const t = new TaskLifecycle("tel-shared");
  const seen: TaskHistoryEntry[] = [];
  t.subscribe((_e, _f, _to, entry) => seen.push(entry));
  t.subscribe((_e, _f, _to, entry) => seen.push(entry));
  t.dispatch("PUBLISH", { actor: "researcher" });

  assert.equal(seen.length, 2);
  assert.equal(seen[0], seen[1]); // same object, not per-listener copies
  assert.notEqual(seen[0], t.history[0]); // detached from the audit trail
  assert.equal(Object.isFrozen(seen[0]), true);
  assert.equal(JSON.stringify(seen[0]), JSON.stringify(t.history[0]));
});

test("TaskEventListener: onError context is exactly {event, from, to} — no entry", () => {
  const t = new TaskLifecycle("tel-ctx");
  const contexts: ListenerErrorContext[] = [];
  t.subscribe(
    () => {
      throw new Error("boom");
    },
    { onError: (_err, ctx) => contexts.push(ctx) },
  );
  t.dispatch("PUBLISH");

  assert.equal(contexts.length, 1);
  assert.deepEqual(Object.keys(contexts[0]!), ["event", "from", "to"]);
  assert.deepEqual(contexts[0], { event: "PUBLISH", from: "DRAFT", to: "OPEN" });
  assert.equal("entry" in contexts[0]!, false);
});

test("TaskEventListener: onError receives the exact thrown value, Error or not", () => {
  const t = new TaskLifecycle("tel-err-identity");
  const boom = new Error("boom");
  const errs: unknown[] = [];
  t.subscribe(
    () => {
      throw boom;
    },
    { onError: (err) => errs.push(err) },
  );
  t.subscribe(
    () => {
      throw "plain-string";
    },
    { onError: (err) => errs.push(err) },
  );
  t.subscribe(
    () => {
      throw 42;
    },
    { onError: (err) => errs.push(err) },
  );
  assert.equal(t.dispatch("PUBLISH"), "OPEN");
  assert.equal(errs[0], boom);
  assert.equal(errs[1], "plain-string");
  assert.equal(errs[2], 42);
});

test("TaskEventListener: a throwing onError is swallowed and peers still run", () => {
  const t = new TaskLifecycle("tel-onerror-throws");
  const seen: string[] = [];
  t.subscribe(
    () => {
      throw new Error("listener boom");
    },
    {
      onError: () => {
        throw new Error("hook boom");
      },
    },
  );
  t.subscribe(() => seen.push("peer"));
  assert.equal(t.dispatch("PUBLISH"), "OPEN");
  assert.deepEqual(seen, ["peer"]);
  assert.equal(t.history.length, 1);
});

test("TaskEventListener: subscribe validation errors are named exactly", () => {
  const t = new TaskLifecycle("tel-validation");
  assert.throws(
    () => t.subscribe("x" as never),
    /^Error: invalid subscribe: listener must be a function, got string$/,
  );
  assert.throws(
    () => t.subscribe(() => {}, null as never),
    /^Error: invalid subscribe: options must be an object, got object$/,
  );
  assert.throws(
    () => t.subscribe(() => {}, [] as never),
    /^Error: invalid subscribe: options must be an object, got array$/,
  );
  assert.throws(
    () => t.subscribe(() => {}, "x" as never),
    /^Error: invalid subscribe: options must be an object, got string$/,
  );
  assert.throws(
    () => t.subscribe(() => {}, { onError: "x" as never }),
    /^Error: invalid subscribe: onError must be a function, got string$/,
  );
  assert.equal(t.listenerCount, 0); // failed subscribes register nothing
});

test("TaskEventListener: {} and {onError: undefined} accepted; unknown option keys ignored", () => {
  const t = new TaskLifecycle("tel-opts");
  assert.equal(typeof t.subscribe(() => {}, {}), "function");
  // Runtime accepts an explicit undefined hook (the type rejects it
  // under exactOptionalPropertyTypes, so the pin casts).
  assert.equal(
    typeof t.subscribe(() => {}, { onError: undefined } as unknown as SubscribeOptions),
    "function",
  );

  // A misspelled hook name is silently ignored: the listener's error
  // is swallowed with no hook firing (no unknown-key gate on opts).
  const t2 = new TaskLifecycle("tel-opts-typo");
  let hook = 0;
  t2.subscribe(
    () => {
      throw new Error("x");
    },
    { onerror: () => hook++ } as never,
  );
  assert.equal(t2.dispatch("PUBLISH"), "OPEN");
  assert.equal(hook, 0);
});

test("TaskEventListener: same function twice is two registrations; unsubscribe removes by identity, one per call", () => {
  const t = new TaskLifecycle("tel-dupe");
  let count = 0;
  const fn: TaskEventListener = () => count++;
  const u1 = t.subscribe(fn);
  const u2 = t.subscribe(fn);
  assert.equal(t.listenerCount, 2);

  t.dispatch("PUBLISH");
  assert.equal(count, 2);

  u1();
  assert.equal(t.listenerCount, 1);
  t.dispatch("ACCEPT");
  assert.equal(count, 3);

  // Unsubscribe is identity-based (first match), not handle-based:
  // calling u1 again removes the remaining registration of fn.
  u1();
  assert.equal(t.listenerCount, 0);
  u2(); // nothing left to remove: a no-op, never a throw
  assert.equal(t.listenerCount, 0);
  t.dispatch("ABANDON");
  assert.equal(count, 3);
});

test("TaskEventListener: subscribing during notification takes effect next dispatch", () => {
  const t = new TaskLifecycle("tel-snap-add");
  const order: string[] = [];
  let added = false;
  t.subscribe(() => {
    order.push("a");
    if (!added) {
      added = true;
      t.subscribe(() => order.push("late"));
    }
  });
  t.dispatch("PUBLISH");
  assert.deepEqual(order, ["a"]);
  t.dispatch("ACCEPT");
  assert.deepEqual(order, ["a", "a", "late"]);
});

test("TaskEventListener: unsubscribing a peer during notification does not stop this round", () => {
  const t = new TaskLifecycle("tel-snap-remove");
  const order: string[] = [];
  let unsubB: () => void = () => {};
  t.subscribe(() => {
    order.push("a");
    unsubB();
  });
  unsubB = t.subscribe(() => order.push("b"));
  t.dispatch("PUBLISH");
  assert.deepEqual(order, ["a", "b"]); // snapshot round completes
  t.dispatch("ACCEPT");
  assert.deepEqual(order, ["a", "b", "a"]);
});

test("TaskEventListener: reentrant dispatch completes its round before the outer round continues", () => {
  const t = new TaskLifecycle("tel-reentrant");
  const order: string[] = [];
  let nested = false;
  t.subscribe((event) => {
    order.push(`L1:${event}`);
    if (event === "PUBLISH" && !nested) {
      nested = true;
      t.dispatch("ACCEPT");
    }
  });
  t.subscribe((event) => order.push(`L2:${event}`));
  t.dispatch("PUBLISH");
  assert.deepEqual(order, ["L1:PUBLISH", "L1:ACCEPT", "L2:ACCEPT", "L2:PUBLISH"]);
});

test("TaskEventListener: synchronous contract — an async listener is not awaited", async () => {
  const t = new TaskLifecycle("tel-async");
  const order: string[] = [];
  t.subscribe(async () => {
    await Promise.resolve();
    order.push("async-done");
  });
  t.dispatch("PUBLISH");
  order.push("after-dispatch");
  assert.deepEqual(order, ["after-dispatch"]); // dispatch returned first
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(order, ["after-dispatch", "async-done"]);
});

test("TaskEventListener: failed dispatches and idempotent replays notify nobody", () => {
  const t = new TaskLifecycle("tel-silent");
  let count = 0;
  t.subscribe(() => count++);
  assert.throws(() => t.dispatch("ACCEPT"), /invalid transition/);
  assert.equal(count, 0);

  t.dispatch("PUBLISH", { idempotencyKey: "k1" });
  assert.equal(count, 1);
  t.dispatch("PUBLISH", { idempotencyKey: "k1" }); // replay: no append, no notify
  assert.equal(count, 1);
  assert.equal(t.history.length, 1);
});

test("TaskEventListener: rehydrated tasks start with zero listeners", () => {
  const t = new TaskLifecycle("tel-rehydrate");
  t.subscribe(() => {});
  t.dispatch("PUBLISH");
  assert.equal(t.listenerCount, 1);
  const restored = TaskLifecycle.fromJSON(t.toJSON());
  assert.equal(restored.listenerCount, 0);
});

test("TaskEventListener: the freeze is shallow — splitCents is shared with the history entry", () => {
  const t = new TaskLifecycle("tel-shallow");
  t.dispatch("PUBLISH");
  t.dispatch("ACCEPT", { quotedAmount: 100 });
  t.dispatch("START_CAPTURE");
  t.dispatch("SUBMIT");
  t.dispatch("BEGIN_REVIEW");
  t.dispatch("REJECT");
  t.dispatch("DISPUTE");
  let entry: TaskHistoryEntry | undefined;
  t.subscribe((_e, _f, _to, en) => {
    entry = en;
  });
  t.dispatch("ARBITRATE_SPLIT", { splitCents: { workerCents: 6000, refundCents: 4000 } });

  assert.ok(entry);
  assert.equal(Object.isFrozen(entry), true);
  // Honest limit, pinned as-is: the delivered copy is a shallow
  // spread, so the nested splitCents object is the history entry's
  // own object and is not itself frozen.
  assert.equal(entry.splitCents, t.history.at(-1)!.splitCents);
  assert.equal(Object.isFrozen(entry.splitCents), false);
});
