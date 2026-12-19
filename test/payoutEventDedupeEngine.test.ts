import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_EVENT_ID_LENGTH,
  PayoutEventDedupe,
} from "../src/index.js";

/**
 * Payout event idempotency engine — capability pins (backlog #1813).
 *
 * The receiver-side dedupe contract is pinned in pieces elsewhere:
 * `payoutEventDedupe.test.ts` (first sighting vs duplicate, the
 * exactly-`ttlMs` boundary, basic LRU eviction, configuration
 * gates), the Clock suite (non-finite readings fail closed), the
 * Has suite (the probe never mutates), the Stats suite (counter
 * arithmetic), the ClockSkew suite (backwards clocks), and the
 * Snapshot suites (export/restore shaping). This suite pins the
 * engine-level guarantees those suites do not:
 *  - the defaults are exact: `ttlMs` is one hour (3_600_000) and
 *    `maxEntries` is 10_000, both at their boundaries
 *  - capacity reclamation is position-independent: an expired
 *    entry sitting at the LRU *tail* (refreshed there by a hit
 *    before it expired) is reclaimed before a live head entry is
 *    evicted, and reclamation stops as soon as room exists —
 *    further expired entries are left for the next recording call
 *  - a duplicate hit at capacity never triggers reclamation: the
 *    hit path returns before `prune`, so expired entries survive
 *    a hit untouched and are reclaimed by the next miss instead
 *  - capacity 1 is the honest degenerate case: alternating ids
 *    evict each other and never deduplicate
 *  - every clock-reading call reads the clock exactly once, and
 *    `has(id, explicitNow)` reads it zero times — no verdict is
 *    ever assembled from two different readings
 *  - repeated hits just before expiry never extend the window:
 *    the first-seen timestamp, not the last hit, ends it
 *  - exactly-once ingestion end to end: a payout ledger credited
 *    only on first sightings stays exact across duplicate
 *    deliveries and across a snapshot restart, and the window
 *    honestly reopens once the TTL lapses (the reason `ttlMs`
 *    must cover the sender's longest re-delivery horizon)
 *  - LRU order survives a snapshot restart as eviction order:
 *    the first post-restore eviction drops the snapshot's head
 *  - an id re-recorded after eviction starts a fresh TTL window
 *    from its re-recording, not from its evicted first sighting
 *  - `checkAndRecord` accepts an id at exactly
 *    `MAX_EVENT_ID_LENGTH` and rejects one character more without
 *    recording or counting anything
 *  - a fractional `ttlMs` is accepted (finite > 0, no integer
 *    requirement) and compared in fractional milliseconds
 */

const TTL = 60_000;

function fakeClock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
    set: (next: number) => {
      t = next;
    },
  };
}

test("the default ttlMs is exactly one hour, boundary included", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ now: clock.now });
  assert.equal(dedupe.checkAndRecord("evt-1"), false);
  clock.advance(3_600_000 - 1);
  assert.equal(dedupe.checkAndRecord("evt-1"), true);
  clock.advance(1); // age is exactly the default ttlMs: expired
  assert.equal(dedupe.checkAndRecord("evt-1"), false);
});

test("the default maxEntries is exactly 10_000", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ now: clock.now });
  for (let i = 0; i < 10_000; i++) {
    assert.equal(dedupe.checkAndRecord(`evt-${i}`), false);
  }
  assert.equal(dedupe.size, 10_000);
  assert.equal(dedupe.stats().evictions, 0);
  // One more distinct id evicts exactly the least recently seen.
  assert.equal(dedupe.checkAndRecord("evt-10000"), false);
  assert.equal(dedupe.stats().evictions, 1);
  assert.equal(dedupe.has("evt-0"), false);
  assert.equal(dedupe.has("evt-1"), true);
  assert.equal(dedupe.has("evt-10000"), true);
  assert.equal(dedupe.size, 10_000);
});

test("an expired entry at the LRU tail is reclaimed before a live head is evicted", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({
    ttlMs: TTL,
    maxEntries: 2,
    now: clock.now,
  });
  dedupe.checkAndRecord("stale"); // seen at t0
  clock.advance(TTL - 5);
  dedupe.checkAndRecord("fresh"); // seen at t0 + TTL - 5
  // A hit refreshes "stale" to the LRU tail while keeping its
  // original first-seen timestamp: order is now fresh, stale.
  assert.equal(dedupe.checkAndRecord("stale"), true);
  clock.advance(10); // "stale" is expired (age TTL + 5), "fresh" is 15 ms old
  // Recording a third id must reclaim the expired tail entry, not
  // LRU-evict the live head entry "fresh".
  assert.equal(dedupe.checkAndRecord("new"), false);
  assert.equal(dedupe.has("fresh"), true);
  assert.equal(dedupe.has("new"), true);
  assert.equal(dedupe.has("stale"), false);
  assert.equal(dedupe.stats().evictions, 1);
});

test("reclamation stops as soon as room exists; the next miss reclaims the next expired entry", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({
    ttlMs: TTL,
    maxEntries: 3,
    now: clock.now,
  });
  dedupe.checkAndRecord("e1");
  dedupe.checkAndRecord("e2");
  clock.advance(TTL - 10);
  dedupe.checkAndRecord("live");
  clock.advance(20); // e1 and e2 expired, "live" is 20 ms old; store is full
  // One new id needs one slot: exactly one expired entry is
  // reclaimed, the other expired entry is left in place.
  assert.equal(dedupe.checkAndRecord("n1"), false);
  assert.equal(dedupe.stats().evictions, 1);
  assert.equal(dedupe.size, 2); // live + n1; the leftover expired entry is not live
  // The next new id reclaims the leftover expired entry instead of
  // evicting a live one.
  assert.equal(dedupe.checkAndRecord("n2"), false);
  assert.equal(dedupe.stats().evictions, 2);
  assert.equal(dedupe.has("live"), true);
  assert.equal(dedupe.has("n1"), true);
  assert.equal(dedupe.has("n2"), true);
  assert.equal(dedupe.size, 3);
});

test("a duplicate hit at capacity does not reclaim expired entries", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({
    ttlMs: TTL,
    maxEntries: 2,
    now: clock.now,
  });
  dedupe.checkAndRecord("old");
  clock.advance(TTL - 10);
  dedupe.checkAndRecord("live");
  clock.advance(20); // "old" expired but still occupies its slot
  // The hit path returns before any reclamation: counters and the
  // expired entry are untouched by the hit.
  assert.equal(dedupe.checkAndRecord("live"), true);
  assert.equal(dedupe.stats().evictions, 0);
  assert.equal(dedupe.size, 1);
  // The next miss does the reclaiming, and the live entry survives.
  assert.equal(dedupe.checkAndRecord("new"), false);
  assert.equal(dedupe.stats().evictions, 1);
  assert.equal(dedupe.has("live"), true);
  assert.equal(dedupe.has("new"), true);
});

test("capacity 1: alternating ids evict each other and never deduplicate", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({
    ttlMs: TTL,
    maxEntries: 1,
    now: clock.now,
  });
  assert.equal(dedupe.checkAndRecord("a"), false);
  assert.equal(dedupe.checkAndRecord("a"), true); // the one tracked id dedupes
  assert.equal(dedupe.checkAndRecord("b"), false); // evicts "a"
  assert.equal(dedupe.checkAndRecord("a"), false); // evicted: unseen, evicts "b"
  assert.equal(dedupe.checkAndRecord("b"), false); // evicted again
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 1,
    misses: 4,
    evictions: 3,
  });
});

test("every clock-reading call reads the clock exactly once; an explicit now reads it zero times", () => {
  let reads = 0;
  const t = 1_000_000;
  const dedupe = new PayoutEventDedupe({
    ttlMs: TTL,
    now: () => {
      reads++;
      return t;
    },
  });
  assert.equal(dedupe.checkAndRecord("evt-1"), false);
  assert.equal(reads, 1);
  assert.equal(dedupe.checkAndRecord("evt-1"), true);
  assert.equal(reads, 2);
  assert.equal(dedupe.has("evt-1"), true);
  assert.equal(reads, 3);
  // An explicit now is resolved without touching the injected clock.
  assert.equal(dedupe.has("evt-1", t + TTL - 1), true);
  assert.equal(reads, 3);
  assert.equal(dedupe.size, 1);
  assert.equal(reads, 4);
  assert.equal(dedupe.stats().size, 1);
  assert.equal(reads, 5);
  assert.equal(dedupe.exportSnapshot().entries.length, 1);
  assert.equal(reads, 6);
  // clear() never reads the clock.
  dedupe.clear();
  assert.equal(reads, 6);
});

test("repeated hits just before expiry never extend the window", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ ttlMs: TTL, now: clock.now });
  assert.equal(dedupe.checkAndRecord("evt-1"), false);
  clock.advance(TTL - 100);
  assert.equal(dedupe.checkAndRecord("evt-1"), true);
  clock.advance(50);
  assert.equal(dedupe.checkAndRecord("evt-1"), true);
  clock.advance(49); // 1 ms before the ORIGINAL first-seen + ttlMs
  assert.equal(dedupe.checkAndRecord("evt-1"), true);
  clock.advance(1); // the original window ends despite three hits
  assert.equal(dedupe.checkAndRecord("evt-1"), false);
  // The re-record starts a fresh full window.
  clock.advance(TTL - 1);
  assert.equal(dedupe.checkAndRecord("evt-1"), true);
});

test("exactly-once ingestion: duplicates and a snapshot restart never double-credit a ledger", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ ttlMs: TTL, now: clock.now });
  // A receiver-side payout ledger: credit only on first sightings.
  const credits = new Map<string, number>();
  const receive = (
    store: PayoutEventDedupe,
    eventId: string,
    amountCents: number,
  ): "credited" | "duplicate" => {
    if (store.checkAndRecord(eventId)) return "duplicate";
    credits.set(eventId, (credits.get(eventId) ?? 0) + amountCents);
    return "credited";
  };
  assert.equal(receive(dedupe, "evt-1", 5_000), "credited");
  assert.equal(receive(dedupe, "evt-1", 5_000), "duplicate");
  assert.equal(receive(dedupe, "evt-2", 7_000), "credited");
  assert.equal(receive(dedupe, "evt-1", 5_000), "duplicate");
  assert.equal(receive(dedupe, "evt-2", 7_000), "duplicate");
  assert.deepEqual(
    [...credits.entries()].sort(),
    [
      ["evt-1", 5_000],
      ["evt-2", 7_000],
    ],
  );
  // Restart: persist and restore into a fresh store. The restart
  // does not reopen the window for ids inside their TTL.
  const revived = PayoutEventDedupe.restore(dedupe.exportSnapshot(), {
    ttlMs: TTL,
    now: clock.now,
  });
  assert.equal(receive(revived, "evt-1", 5_000), "duplicate");
  assert.equal(credits.get("evt-1"), 5_000);
  assert.equal(revived.stats().hits, 1);
  assert.equal(revived.stats().misses, 0);
  // Honest boundary: once the TTL lapses the same eventId is a
  // first sighting again and would credit twice — which is why
  // ttlMs must cover the sender's longest re-delivery horizon.
  clock.advance(TTL);
  assert.equal(receive(revived, "evt-1", 5_000), "credited");
  assert.equal(credits.get("evt-1"), 10_000);
});

test("LRU order survives a snapshot restart as the post-restore eviction order", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({
    ttlMs: TTL,
    maxEntries: 3,
    now: clock.now,
  });
  dedupe.checkAndRecord("a");
  dedupe.checkAndRecord("b");
  dedupe.checkAndRecord("c");
  assert.equal(dedupe.checkAndRecord("a"), true); // "a" moves to the tail
  const snapshot = dedupe.exportSnapshot();
  assert.deepEqual(
    snapshot.entries.map(([eventId]) => eventId),
    ["b", "c", "a"],
  );
  const revived = PayoutEventDedupe.restore(snapshot, {
    ttlMs: TTL,
    maxEntries: 3,
    now: clock.now,
  });
  // The first post-restore eviction drops the snapshot's head.
  assert.equal(revived.checkAndRecord("d"), false);
  assert.equal(revived.has("b"), false);
  assert.equal(revived.has("c"), true);
  assert.equal(revived.has("a"), true);
  assert.equal(revived.has("d"), true);
});

test("an id re-recorded after eviction starts a fresh TTL window", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({
    ttlMs: TTL,
    maxEntries: 2,
    now: clock.now,
  });
  dedupe.checkAndRecord("a"); // first seen at t0
  dedupe.checkAndRecord("b");
  dedupe.checkAndRecord("c"); // evicts "a"
  clock.advance(TTL - 10);
  // "a" was evicted, so this is a first sighting again — recorded
  // at t0 + TTL - 10, evicting "b".
  assert.equal(dedupe.checkAndRecord("a"), false);
  clock.advance(20); // past t0 + TTL: the ORIGINAL sighting would be expired
  // The re-recorded window (20 ms old) still deduplicates.
  assert.equal(dedupe.checkAndRecord("a"), true);
  clock.advance(TTL - 20); // exactly TTL after the re-recording
  assert.equal(dedupe.checkAndRecord("a"), false);
});

test("checkAndRecord accepts an id at exactly MAX_EVENT_ID_LENGTH and rejects one more, recording nothing", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ ttlMs: TTL, now: clock.now });
  const atCap = "e".repeat(MAX_EVENT_ID_LENGTH);
  assert.equal(dedupe.checkAndRecord(atCap), false);
  assert.equal(dedupe.checkAndRecord(atCap), true);
  assert.throws(
    () => dedupe.checkAndRecord("e".repeat(MAX_EVENT_ID_LENGTH + 1)),
    new RegExp(
      `PayoutEventDedupe: eventId must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${MAX_EVENT_ID_LENGTH + 1}`,
    ),
  );
  // The rejected call recorded nothing and counted nothing.
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 1,
    misses: 1,
    evictions: 0,
  });
  assert.equal(dedupe.checkAndRecord(atCap), true);
});

test("a fractional ttlMs is accepted and compared in fractional milliseconds", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ ttlMs: 1_500.5, now: clock.now });
  assert.equal(dedupe.checkAndRecord("evt-1"), false);
  clock.advance(1_500); // age 1500 < 1500.5: still a duplicate
  assert.equal(dedupe.checkAndRecord("evt-1"), true);
  clock.advance(1); // age 1501 >= 1500.5: expired
  assert.equal(dedupe.checkAndRecord("evt-1"), false);
});
