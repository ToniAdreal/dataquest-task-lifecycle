import test from "node:test";
import assert from "node:assert/strict";
import { PayoutEventDedupe } from "../src/index.js";

/**
 * `PayoutEventDedupeStats` observability shape (backlog #1780).
 *
 * `stats()` is the operations reading for webhook dedupe: `size`
 * counts only live (unexpired) entries against the injected clock,
 * `hits`/`misses` count duplicate vs first-sighting
 * `checkAndRecord` calls, and `evictions` counts entries dropped
 * while making room (expired reclamation at capacity and LRU
 * eviction alike). The expired-id re-record inside
 * `checkAndRecord` is a miss, not an eviction. The returned object
 * is a fresh copy, `clear()` resets every counter, and snapshots
 * carry no counters, so a restored store starts at zero while its
 * entries survive.
 */

function fakeClock(start = 1_000) {
  let t = start;
  return {
    now: () => t,
    set: (ms: number) => {
      t = ms;
    },
  };
}

test("fresh store reports all-zero stats with the exact key order", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ now: clock.now });
  assert.deepEqual(dedupe.stats(), {
    size: 0,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.deepEqual(Object.keys(dedupe.stats()), [
    "size",
    "hits",
    "misses",
    "evictions",
  ]);
});

test("first sighting is a miss, repeat within TTL is a hit", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ ttlMs: 1_000, now: clock.now });
  assert.equal(dedupe.checkAndRecord("a"), false);
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
  assert.equal(dedupe.checkAndRecord("a"), true);
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 1,
    misses: 1,
    evictions: 0,
  });
  assert.equal(dedupe.checkAndRecord("b"), false);
  assert.deepEqual(dedupe.stats(), {
    size: 2,
    hits: 1,
    misses: 2,
    evictions: 0,
  });
});

test("has() and stats() are pure reads: no counter moves", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ ttlMs: 1_000, now: clock.now });
  dedupe.checkAndRecord("a");
  const before = dedupe.stats();
  assert.equal(dedupe.has("a"), true);
  assert.equal(dedupe.has("unseen"), false);
  assert.deepEqual(dedupe.stats(), before);
  assert.deepEqual(dedupe.stats(), before);
  // exportSnapshot is likewise counter-neutral.
  dedupe.exportSnapshot();
  assert.deepEqual(dedupe.stats(), before);
});

test("size counts live entries only; exactly ttlMs old is expired", () => {
  const clock = fakeClock(0);
  const dedupe = new PayoutEventDedupe({ ttlMs: 100, now: clock.now });
  dedupe.checkAndRecord("a");
  clock.set(99);
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
  assert.equal(dedupe.size, 1);
  clock.set(100);
  assert.deepEqual(dedupe.stats(), {
    size: 0,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
  assert.equal(dedupe.size, 0);
});

test("expired re-record of the same id is a miss, not an eviction", () => {
  const clock = fakeClock(0);
  const dedupe = new PayoutEventDedupe({ ttlMs: 100, now: clock.now });
  dedupe.checkAndRecord("a");
  clock.set(100);
  assert.equal(dedupe.checkAndRecord("a"), false);
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 0,
    misses: 2,
    evictions: 0,
  });
});

test("expired entries are not reclaimed while the store is below capacity", () => {
  const clock = fakeClock(0);
  const dedupe = new PayoutEventDedupe({
    ttlMs: 100,
    maxEntries: 3,
    now: clock.now,
  });
  dedupe.checkAndRecord("a");
  clock.set(50);
  dedupe.checkAndRecord("b");
  clock.set(150);
  // Both a (age 150) and b (age 100) are expired, but prune only
  // runs at capacity, so recording c counts no eviction.
  assert.equal(dedupe.stats().size, 0);
  dedupe.checkAndRecord("c");
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 0,
    misses: 3,
    evictions: 0,
  });
});

test("at capacity, expired reclamation counts as evictions", () => {
  const clock = fakeClock(1_000);
  const dedupe = new PayoutEventDedupe({
    ttlMs: 1_000,
    maxEntries: 3,
    now: clock.now,
  });
  dedupe.checkAndRecord("a");
  clock.set(1_500);
  dedupe.checkAndRecord("b");
  clock.set(1_600);
  dedupe.checkAndRecord("c");
  clock.set(2_100);
  // a expired; size reads 2 live but the map is full, so recording
  // d reclaims a and counts one eviction.
  assert.equal(dedupe.stats().size, 2);
  dedupe.checkAndRecord("d");
  assert.deepEqual(dedupe.stats(), {
    size: 3,
    hits: 0,
    misses: 4,
    evictions: 1,
  });
  assert.equal(dedupe.has("a"), false);
});

test("at capacity, LRU eviction drops the least recently seen entry", () => {
  const clock = fakeClock(1_000);
  const dedupe = new PayoutEventDedupe({
    ttlMs: 10_000,
    maxEntries: 3,
    now: clock.now,
  });
  dedupe.checkAndRecord("a");
  dedupe.checkAndRecord("b");
  dedupe.checkAndRecord("c");
  // A duplicate hit refreshes b's recency without extending its
  // first-seen timestamp, so a is now least recently seen.
  assert.equal(dedupe.checkAndRecord("b"), true);
  dedupe.checkAndRecord("d");
  assert.deepEqual(dedupe.stats(), {
    size: 3,
    hits: 1,
    misses: 4,
    evictions: 1,
  });
  assert.equal(dedupe.has("a"), false);
  assert.equal(dedupe.has("b"), true);
  assert.equal(dedupe.has("c"), true);
  assert.equal(dedupe.has("d"), true);
});

test("mixed sequence: counters track each step exactly", () => {
  const clock = fakeClock(1_000);
  const dedupe = new PayoutEventDedupe({
    ttlMs: 1_000,
    maxEntries: 3,
    now: clock.now,
  });
  dedupe.checkAndRecord("a"); // miss
  dedupe.checkAndRecord("a"); // hit
  clock.set(1_500);
  dedupe.checkAndRecord("b"); // miss
  clock.set(1_600);
  dedupe.checkAndRecord("c"); // miss, full
  clock.set(2_100);
  dedupe.checkAndRecord("d"); // miss, reclaims expired a
  clock.set(2_200);
  dedupe.checkAndRecord("b"); // hit, refreshes b
  dedupe.checkAndRecord("e"); // miss, evicts c (LRU)
  assert.deepEqual(dedupe.stats(), {
    size: 3,
    hits: 2,
    misses: 5,
    evictions: 2,
  });
  clock.set(3_200);
  // b, d, e all expired; size falls to 0 with counters unmoved.
  assert.deepEqual(dedupe.stats(), {
    size: 0,
    hits: 2,
    misses: 5,
    evictions: 2,
  });
  dedupe.checkAndRecord("d"); // expired re-record: miss, no eviction
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 2,
    misses: 6,
    evictions: 2,
  });
});

test("returned stats object is a fresh copy: mutating it changes nothing", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ ttlMs: 1_000, now: clock.now });
  dedupe.checkAndRecord("a");
  dedupe.checkAndRecord("a");
  const snapshot = dedupe.stats();
  snapshot.size = 999;
  snapshot.hits = 999;
  snapshot.misses = 999;
  snapshot.evictions = 999;
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 1,
    misses: 1,
    evictions: 0,
  });
  assert.notEqual(dedupe.stats(), dedupe.stats());
});

test("clear() drops entries and resets every counter", () => {
  const clock = fakeClock(1_000);
  const dedupe = new PayoutEventDedupe({
    ttlMs: 1_000,
    maxEntries: 2,
    now: clock.now,
  });
  dedupe.checkAndRecord("a");
  dedupe.checkAndRecord("a");
  dedupe.checkAndRecord("b");
  dedupe.checkAndRecord("c"); // evicts a
  assert.deepEqual(dedupe.stats(), {
    size: 2,
    hits: 1,
    misses: 3,
    evictions: 1,
  });
  dedupe.clear();
  assert.deepEqual(dedupe.stats(), {
    size: 0,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  // Cleared ids are unseen again.
  assert.equal(dedupe.checkAndRecord("b"), false);
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
});

test("failed checkAndRecord counts nothing", () => {
  const clock = fakeClock();
  const dedupe = new PayoutEventDedupe({ ttlMs: 1_000, now: clock.now });
  dedupe.checkAndRecord("a");
  assert.throws(() => dedupe.checkAndRecord(""), /non-empty string/);
  assert.deepEqual(dedupe.stats(), {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
});

test("snapshot restore keeps entries but restarts counters at zero", () => {
  const clock = fakeClock(5_000);
  const dedupe = new PayoutEventDedupe({
    ttlMs: 1_000,
    maxEntries: 10,
    now: clock.now,
  });
  dedupe.checkAndRecord("x");
  dedupe.checkAndRecord("x");
  dedupe.checkAndRecord("y");
  assert.deepEqual(dedupe.stats(), {
    size: 2,
    hits: 1,
    misses: 2,
    evictions: 0,
  });
  const restored = PayoutEventDedupe.restore(
    JSON.parse(JSON.stringify(dedupe.exportSnapshot())),
    { ttlMs: 1_000, maxEntries: 10, now: clock.now },
  );
  assert.deepEqual(restored.stats(), {
    size: 2,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.equal(restored.has("x"), true);
  assert.equal(restored.checkAndRecord("x"), true);
  assert.deepEqual(restored.stats(), {
    size: 2,
    hits: 1,
    misses: 0,
    evictions: 0,
  });
  // The source store is untouched by the restore.
  assert.deepEqual(dedupe.stats(), {
    size: 2,
    hits: 1,
    misses: 2,
    evictions: 0,
  });
});

test("restore load-time drops are not counted as evictions", () => {
  // Over-capacity snapshot: oldest dropped at load, evictions 0.
  const over = PayoutEventDedupe.restore(
    {
      v: 1,
      entries: [
        ["a", 0],
        ["b", 10],
        ["c", 20],
      ],
    },
    { ttlMs: 10_000, maxEntries: 2, now: () => 100 },
  );
  assert.deepEqual(over.stats(), {
    size: 2,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.deepEqual(over.exportSnapshot().entries, [
    ["b", 10],
    ["c", 20],
  ]);
  // Expired-at-load entries (age exactly ttlMs included) drop
  // silently the same way.
  const expired = PayoutEventDedupe.restore(
    {
      v: 1,
      entries: [
        ["a", 0],
        ["b", 900],
      ],
    },
    { ttlMs: 1_000, maxEntries: 10, now: () => 1_000 },
  );
  assert.deepEqual(expired.stats(), {
    size: 1,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
});

test("signed snapshot restore also restarts counters at zero", () => {
  const clock = fakeClock(5_000);
  const dedupe = new PayoutEventDedupe({
    ttlMs: 1_000,
    maxEntries: 10,
    now: clock.now,
  });
  dedupe.checkAndRecord("x");
  dedupe.checkAndRecord("x");
  const restored = PayoutEventDedupe.restoreSignedSnapshot(
    dedupe.exportSignedSnapshot("stats-pin-secret"),
    "stats-pin-secret",
    { ttlMs: 1_000, maxEntries: 10, now: clock.now },
  );
  assert.deepEqual(restored.stats(), {
    size: 1,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.equal(restored.has("x"), true);
});

test("stats size agrees with the size getter at every step", () => {
  const clock = fakeClock(0);
  const dedupe = new PayoutEventDedupe({
    ttlMs: 100,
    maxEntries: 2,
    now: clock.now,
  });
  const agree = () => assert.equal(dedupe.stats().size, dedupe.size);
  agree();
  dedupe.checkAndRecord("a");
  agree();
  clock.set(50);
  dedupe.checkAndRecord("b");
  agree();
  clock.set(120);
  agree();
  dedupe.checkAndRecord("c");
  agree();
  dedupe.clear();
  agree();
});
