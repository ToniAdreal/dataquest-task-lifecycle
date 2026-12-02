import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  TaskLifecycle,
  buildPayoutWebhook,
  deliverPayoutWebhook,
  verifyPayoutWebhook,
} from "../src/index.js";
import type { PayoutWebhookPayload } from "../src/index.js";

// Backlog #1465: the payout webhook signer used to serialize with bare
// `JSON.stringify` — insertion order, not a canonical order. A receiver
// that rebuilt the payload object in a different key order (for example
// `JSON.parse` followed by a respread, or a field-by-field rebuild)
// produced different bytes and failed verification despite identical
// semantics — a false rejection. `canonicalJson` now sorts object keys
// recursively (arrays keep their order), and the built payload literal
// is constructed in that same sorted order, so `JSON.stringify` of a
// built payload is still exactly the signed bytes.
//
// Rules under test:
//  - an object body verifies regardless of its key order, including
//    nested objects rebuilt in a different order
//  - the canonical raw bytes verify; the old insertion-order raw bytes
//    (the pre-#1465 wire format) no longer do — the wire format
//    changed, and that change is pinned here, not hidden
//  - tampering still fails on both body shapes; the build→verify
//    round-trip is unchanged; array order still matters
//  - non-JSON object values (non-finite numbers, `undefined`) fail
//    closed as `false`, never throw

const SECRET = "whsec_test_canonical_key_order_20261129";
const FIXED = {
  eventId: "evt-canonical-1",
  now: new Date("2026-10-12T10:58:00.000Z"),
};

/** Drive a task from DRAFT all the way to PAID. */
function toPaid(id: string): TaskLifecycle {
  const t = new TaskLifecycle(id);
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch("ACCEPT", { actor: "contributor", quotedAmount: 120 });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-canonical",
    payoutAmount: 100,
  });
  assert.equal(t.state, "PAID");
  return t;
}

/** Sign arbitrary canonical bytes by hand, as an independent signer would. */
function signBytes(canonical: string): string {
  return (
    "sha256=" +
    createHmac("sha256", SECRET).update(canonical, "utf8").digest("hex")
  );
}

/** Cast a non-payload-shaped body past the payload type: the runtime accepts any object. */
function anyBody(value: unknown): PayoutWebhookPayload {
  return value as PayoutWebhookPayload;
}

test("a receiver-rebuilt payload object in a different key order verifies", () => {
  const { payload, signature } = buildPayoutWebhook(toPaid("task-reorder"), SECRET, FIXED);
  // The exact bug #1465 fixes: same fields, rebuilt in reverse order.
  const reordered = {
    taskId: payload.taskId,
    quotedAmount: payload.quotedAmount,
    payoutRef: payload.payoutRef,
    payoutAmount: payload.payoutAmount,
    eventId: payload.eventId,
    at: payload.at,
    event: payload.event,
  } as PayoutWebhookPayload;
  assert.notDeepEqual(Object.keys(reordered), Object.keys(payload));
  assert.equal(verifyPayoutWebhook(reordered, signature, SECRET), true);
});

test("JSON round-trip plus respread in a different order verifies", () => {
  const { payload, signature } = buildPayoutWebhook(toPaid("task-respread"), SECRET, FIXED);
  const parsed = JSON.parse(JSON.stringify(payload)) as PayoutWebhookPayload;
  // A receiver that destructures the parsed body into a fresh object
  // (the natural shape after `JSON.parse` + field picking) must verify.
  const rebuilt = {
    eventId: parsed.eventId,
    taskId: parsed.taskId,
    at: parsed.at,
    event: parsed.event,
    payoutAmount: parsed.payoutAmount,
    quotedAmount: parsed.quotedAmount,
    payoutRef: parsed.payoutRef,
  } as PayoutWebhookPayload;
  assert.equal(verifyPayoutWebhook(rebuilt, signature, SECRET), true);
  assert.equal(verifyPayoutWebhook(parsed, signature, SECRET), true);
});

test("nested key order is irrelevant to the object form", () => {
  const canonical =
    '{"at":"2026-10-12T10:58:00.000Z","event":"PAYOUT_COMPLETE","eventId":"evt-nested-1","meta":{"a":1,"b":2},"taskId":"task-nested"}';
  const signature = signBytes(canonical);
  // Same content, nested keys written in the opposite order.
  const reordered = anyBody({
    taskId: "task-nested",
    meta: { b: 2, a: 1 },
    eventId: "evt-nested-1",
    event: "PAYOUT_COMPLETE",
    at: "2026-10-12T10:58:00.000Z",
  });
  assert.equal(verifyPayoutWebhook(reordered, signature, SECRET), true);
  // The canonical raw bytes verify too.
  assert.equal(verifyPayoutWebhook(canonical, signature, SECRET), true);
});

test("canonical raw bytes verify; the old insertion-order raw bytes do not", () => {
  const { payload, signature } = buildPayoutWebhook(toPaid("task-wire"), SECRET, FIXED);
  const canonical = JSON.stringify(payload);
  assert.equal(
    canonical,
    '{"at":"2026-10-12T10:58:00.000Z","event":"PAYOUT_COMPLETE","eventId":"evt-canonical-1","payoutAmount":100,"payoutRef":"xfer-canonical","quotedAmount":120,"taskId":"task-wire"}',
  );
  assert.equal(verifyPayoutWebhook(canonical, signature, SECRET), true);
  // The pre-#1465 wire format: same fields, literal construction
  // order. It is no longer the signed bytes, so it must fail — a
  // receiver holding bytes captured before the change cannot replay
  // them against a signature minted after it.
  const legacy =
    '{"event":"PAYOUT_COMPLETE","taskId":"task-wire","payoutRef":"xfer-canonical","payoutAmount":100,"quotedAmount":120,"at":"2026-10-12T10:58:00.000Z","eventId":"evt-canonical-1"}';
  assert.equal(verifyPayoutWebhook(legacy, signature, SECRET), false);
});

test("tampering still fails on both body shapes, even reordered", () => {
  const { payload, signature } = buildPayoutWebhook(toPaid("task-tamper"), SECRET, FIXED);
  const reordered = {
    taskId: payload.taskId,
    quotedAmount: payload.quotedAmount,
    payoutRef: payload.payoutRef,
    payoutAmount: 101,
    eventId: payload.eventId,
    at: payload.at,
    event: payload.event,
  } as PayoutWebhookPayload;
  assert.equal(verifyPayoutWebhook(reordered, signature, SECRET), false);
  const canonical = JSON.stringify(payload);
  assert.equal(
    verifyPayoutWebhook(
      canonical.replace('"payoutAmount":100', '"payoutAmount":101'),
      signature,
      SECRET,
    ),
    false,
  );
});

test("build→verify round-trip is unchanged on both body shapes", () => {
  const { payload, signature } = buildPayoutWebhook(toPaid("task-roundtrip"), SECRET, FIXED);
  assert.equal(verifyPayoutWebhook(payload, signature, SECRET), true);
  assert.equal(verifyPayoutWebhook(JSON.stringify(payload), signature, SECRET), true);
});

test("array order is preserved by the canonical form", () => {
  const canonical =
    '{"at":"2026-10-12T10:58:00.000Z","event":"PAYOUT_COMPLETE","eventId":"evt-arr-1","items":["a","b"],"taskId":"task-arr"}';
  const signature = signBytes(canonical);
  assert.equal(
    verifyPayoutWebhook(
      anyBody({
        event: "PAYOUT_COMPLETE",
        taskId: "task-arr",
        at: "2026-10-12T10:58:00.000Z",
        eventId: "evt-arr-1",
        items: ["a", "b"],
      }),
      signature,
      SECRET,
    ),
    true,
  );
  // Reordering the array changes the signed document, so it must fail.
  assert.equal(
    verifyPayoutWebhook(
      anyBody({
        event: "PAYOUT_COMPLETE",
        taskId: "task-arr",
        at: "2026-10-12T10:58:00.000Z",
        eventId: "evt-arr-1",
        items: ["b", "a"],
      }),
      signature,
      SECRET,
    ),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(
      '{"at":"2026-10-12T10:58:00.000Z","event":"PAYOUT_COMPLETE","eventId":"evt-arr-1","items":["b","a"],"taskId":"task-arr"}',
      signature,
      SECRET,
    ),
    false,
  );
});

test("non-finite numbers in an object body fail closed, never throw", () => {
  const { payload, signature } = buildPayoutWebhook(toPaid("task-nonfinite"), SECRET, FIXED);
  assert.equal(
    verifyPayoutWebhook({ ...payload, payoutAmount: Number.NaN }, signature, SECRET),
    false,
  );
  assert.equal(
    verifyPayoutWebhook({ ...payload, payoutAmount: Number.POSITIVE_INFINITY }, signature, SECRET),
    false,
  );
});

test("an undefined-valued key in an object body fails closed, never throws", () => {
  const { payload, signature } = buildPayoutWebhook(toPaid("task-undef"), SECRET, FIXED);
  assert.equal(
    verifyPayoutWebhook({ ...payload, payoutRef: undefined }, signature, SECRET),
    false,
  );
});

test("the delivered body is exactly the canonical signed bytes", async () => {
  const { payload, signature } = buildPayoutWebhook(toPaid("task-deliver"), SECRET, FIXED);
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const result = await deliverPayoutWebhook(
    "https://gateway.example.test/hook",
    { payload, signature },
    { fetchImpl },
  );
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.init.body, JSON.stringify(payload));
  assert.equal(
    calls[0]!.init.body,
    '{"at":"2026-10-12T10:58:00.000Z","event":"PAYOUT_COMPLETE","eventId":"evt-canonical-1","payoutAmount":100,"payoutRef":"xfer-canonical","quotedAmount":120,"taskId":"task-deliver"}',
  );
  // The bytes on the wire verify as received.
  assert.equal(
    verifyPayoutWebhook(String(calls[0]!.init.body), signature, SECRET),
    true,
  );
});
