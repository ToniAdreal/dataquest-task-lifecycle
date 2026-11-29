import test from "node:test";
import assert from "node:assert/strict";
import { parsePayoutRetryAfter } from "../src/index.js";

const FIXED_NOW = Date.parse("2026-11-21T12:00:00.000Z");
/** The longest delay Node's `setTimeout` can arm (`2^31 - 1` ms, ~24.8 days). */
const MAX_NODE_TIMER_MS = 2 ** 31 - 1;

test("parsePayoutRetryAfter: a huge delay-seconds hint clamps to the Node timer ceiling", () => {
  // "999999999999999999999" parses to 1e21 ms. Returned raw, a caller
  // arming it with setTimeout would see the timer misfire after ~1ms
  // and retry immediately — a retry storm instead of the wait the
  // server prescribed. The clamped value is the longest wait the
  // timer can actually express.
  assert.equal(
    parsePayoutRetryAfter("999999999999999999999", FIXED_NOW),
    MAX_NODE_TIMER_MS,
  );
});

test("parsePayoutRetryAfter: delay-seconds at the ceiling boundary", () => {
  // Exactly at the ceiling: 2147483.647 s * 1000 = 2^31 - 1 ms, passes
  // through unchanged. One millisecond of seconds over it clamps.
  assert.equal(
    parsePayoutRetryAfter("2147483.647", FIXED_NOW),
    MAX_NODE_TIMER_MS,
  );
  assert.equal(
    parsePayoutRetryAfter("2147483.648", FIXED_NOW),
    MAX_NODE_TIMER_MS,
  );
  assert.equal(parsePayoutRetryAfter("2147483", FIXED_NOW), 2_147_483_000);
  assert.equal(parsePayoutRetryAfter("2147484", FIXED_NOW), MAX_NODE_TIMER_MS);
});

test("parsePayoutRetryAfter: a far-future HTTP-date clamps by the same rule", () => {
  // An HTTP-date 30 days out is 2,592,000,000 ms away — past the same
  // ceiling — so it clamps instead of returning a delay no timer can arm.
  const farFuture = new Date(
    FIXED_NOW + 30 * 24 * 3_600_000,
  ).toUTCString();
  assert.equal(
    parsePayoutRetryAfter(farFuture, FIXED_NOW),
    MAX_NODE_TIMER_MS,
  );
});

test("parsePayoutRetryAfter: ordinary values are unchanged by the clamp", () => {
  assert.equal(parsePayoutRetryAfter("2", FIXED_NOW), 2000);
  assert.equal(parsePayoutRetryAfter("120", FIXED_NOW), 120_000);
  assert.equal(parsePayoutRetryAfter("2.5", FIXED_NOW), 2500);
  const future = new Date(FIXED_NOW + 5000).toUTCString();
  const delta = parsePayoutRetryAfter(future, FIXED_NOW);
  assert.ok(
    delta !== undefined && delta > 4000 && delta <= 5000,
    `HTTP-date delta ${delta}ms`,
  );
  const past = new Date(FIXED_NOW - 1000).toUTCString();
  assert.equal(parsePayoutRetryAfter(past, FIXED_NOW), 0);
  assert.equal(parsePayoutRetryAfter("-5", FIXED_NOW), undefined);
  assert.equal(parsePayoutRetryAfter("+5", FIXED_NOW), undefined);
  assert.equal(parsePayoutRetryAfter("banana", FIXED_NOW), undefined);
  assert.equal(parsePayoutRetryAfter(null, FIXED_NOW), undefined);
  assert.equal(parsePayoutRetryAfter(undefined, FIXED_NOW), undefined);
});
