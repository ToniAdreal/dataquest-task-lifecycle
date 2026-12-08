import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import {
  buildPayoutWebhook,
  TaskLifecycle,
  verifyPayoutWebhook,
  verifyPayoutWebhookStrict,
} from "../src/index.js";

/**
 * Ed25519 `expectedKeyId` binding on `verifyPayoutWebhook` (backlog
 * #1618): the receiver-side pin against key confusion — without it,
 * any key the resolver returns verifies, so a sender holding two
 * registered keys could have either one accepted and the receiver
 * could not tell which key actually signed.
 *
 * Rules under test:
 *  - after the signature matches on the Ed25519 path, the webhook's
 *    `keyId` (the `X-Key-Id` header value, passed as `opts.keyId`)
 *    must equal `opts.expectedKeyId`, or verification returns
 *    `false`; a missing `keyId` with the option set fails closed
 *    the same way
 *  - with the `publicKey` single-key shape the caller passes the
 *    observed header value as `keyId` alongside the expectation;
 *    with `keyResolver` the id is already there
 *  - the HMAC path is unaffected: a `sha256=` signature has no key
 *    id to bind and still verifies on its secret alone
 *  - `verifyPayoutWebhookStrict` passes the option through
 *    unchanged, with the same semantics
 *  - an empty or non-string `expectedKeyId` is a caller
 *    configuration error that throws, and a `keyId` with
 *    `publicKey` but no `expectedKeyId` still throws (there is
 *    nothing to check it against)
 */

const HMAC_SECRET = "dq-expected-keyid-hmac-secret";
const FIXED_NOW = new Date("2026-10-08T10:00:00.000Z");

/** Drive a task from DRAFT all the way to PAID. */
function toPaid(id: string): TaskLifecycle {
  const t = new TaskLifecycle(id);
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch("ACCEPT", { actor: "contributor" });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("APPROVE", { actor: "reviewer" });
  t.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
  t.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    payoutRef: "xfer-1",
    payoutAmount: 100,
  });
  assert.equal(t.state, "PAID");
  return t;
}

/** One Ed25519 key pair, generated fresh per test file run. */
function ed25519Pair() {
  return generateKeyPairSync("ed25519");
}

/** Build one Ed25519-signed webhook for `task` under `keyId`. */
function buildEd25519(
  task: TaskLifecycle,
  keyId: string,
  privateKey: ReturnType<typeof ed25519Pair>["privateKey"],
  eventId: string,
) {
  return buildPayoutWebhook(task, undefined, {
    signingKey: { keyId, privateKey },
    now: FIXED_NOW,
    eventId,
  });
}

test("keyResolver: matching expectedKeyId verifies", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const webhook = buildEd25519(toPaid("task-exp-1"), "key-1", privateKey, "evt-exp-1");
  assert.equal(webhook.keyId, "key-1");
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      keyResolver: (id: string) => (id === "key-1" ? publicKey : undefined),
      keyId: "key-1",
      expectedKeyId: "key-1",
    }),
    true,
  );
});

test("keyResolver: a valid signature under a different registered key is rejected", () => {
  const first = ed25519Pair();
  const second = ed25519Pair();
  // The sender signs with key-2; the resolver knows key-2, so the
  // signature itself verifies — only the binding rejects it.
  const webhook = buildEd25519(toPaid("task-exp-2"), "key-2", second.privateKey, "evt-exp-2");
  const resolver = (id: string) =>
    id === "key-1" ? first.publicKey : id === "key-2" ? second.publicKey : undefined;
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      keyResolver: resolver,
      keyId: "key-2",
      expectedKeyId: "key-1",
    }),
    false,
  );
  // Without the pin, the same webhook verifies: the binding is
  // opt-in, and the rejection above is the binding, not the crypto.
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      keyResolver: resolver,
      keyId: "key-2",
    }),
    true,
  );
});

test("publicKey + keyId + expectedKeyId: matching id verifies, other id rejects", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const webhook = buildEd25519(toPaid("task-exp-3"), "key-1", privateKey, "evt-exp-3");
  const body = JSON.stringify(webhook.payload);
  assert.equal(
    verifyPayoutWebhook(body, webhook.signature, undefined, {
      publicKey,
      keyId: "key-1",
      expectedKeyId: "key-1",
    }),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(body, webhook.signature, undefined, {
      publicKey,
      keyId: "key-2",
      expectedKeyId: "key-1",
    }),
    false,
  );
});

test("publicKey: missing keyId with expectedKeyId set fails closed", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const webhook = buildEd25519(toPaid("task-exp-4"), "key-1", privateKey, "evt-exp-4");
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      publicKey,
      expectedKeyId: "key-1",
    }),
    false,
  );
});

test("HMAC path is unaffected by expectedKeyId", () => {
  const task = toPaid("task-exp-5");
  const webhook = buildPayoutWebhook(task, HMAC_SECRET, {
    now: FIXED_NOW,
    eventId: "evt-exp-5",
  });
  assert.match(webhook.signature, /^sha256=[0-9a-f]{64}$/);
  const body = JSON.stringify(webhook.payload);
  // No key id exists on the HMAC path, yet the option does not
  // block the signature: it simply has nothing to bind.
  assert.equal(
    verifyPayoutWebhook(body, webhook.signature, HMAC_SECRET, {
      expectedKeyId: "key-1",
    }),
    true,
  );
  // A forged HMAC signature still fails, pin or no pin.
  const lastChar = webhook.signature.slice(-1);
  const flipped = webhook.signature.slice(0, -1) + (lastChar === "0" ? "1" : "0");
  assert.equal(
    verifyPayoutWebhook(body, flipped, HMAC_SECRET, {
      expectedKeyId: "key-1",
    }),
    false,
  );
});

test("Strict variant: same binding semantics on both shapes", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const other = ed25519Pair();
  const resolver = (id: string) =>
    id === "key-1" ? publicKey : id === "key-2" ? other.publicKey : undefined;
  const pinned = buildEd25519(toPaid("task-exp-6"), "key-1", privateKey, "evt-exp-6");
  const confused = buildEd25519(toPaid("task-exp-7"), "key-2", other.privateKey, "evt-exp-7");
  const opts = { now: FIXED_NOW };
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(pinned.payload), pinned.signature, undefined, {
      ...opts,
      keyResolver: resolver,
      keyId: "key-1",
      expectedKeyId: "key-1",
    }),
    true,
  );
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(confused.payload), confused.signature, undefined, {
      ...opts,
      keyResolver: resolver,
      keyId: "key-2",
      expectedKeyId: "key-1",
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(pinned.payload), pinned.signature, undefined, {
      ...opts,
      publicKey,
      keyId: "key-1",
      expectedKeyId: "key-1",
    }),
    true,
  );
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(pinned.payload), pinned.signature, undefined, {
      ...opts,
      publicKey,
      expectedKeyId: "key-1",
    }),
    false,
  );
});

test("dual credentials: Ed25519 leg is bound, HMAC leg is not", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const edWebhook = buildEd25519(toPaid("task-exp-8"), "key-1", privateKey, "evt-exp-8");
  const hmacWebhook = buildPayoutWebhook(toPaid("task-exp-9"), HMAC_SECRET, {
    now: FIXED_NOW,
    eventId: "evt-exp-9",
  });
  const edBody = JSON.stringify(edWebhook.payload);
  const hmacBody = JSON.stringify(hmacWebhook.payload);
  const dual = {
    secrets: [HMAC_SECRET],
    publicKey,
  };
  assert.equal(
    verifyPayoutWebhook(edBody, edWebhook.signature, undefined, {
      ...dual,
      keyId: "key-1",
      expectedKeyId: "key-1",
    }),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(edBody, edWebhook.signature, undefined, {
      ...dual,
      keyId: "key-2",
      expectedKeyId: "key-1",
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(hmacBody, hmacWebhook.signature, undefined, {
      ...dual,
      expectedKeyId: "key-1",
    }),
    true,
  );
});

test("configuration errors: bad expectedKeyId throws, keyId without a use throws", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const webhook = buildEd25519(toPaid("task-exp-10"), "key-1", privateKey, "evt-exp-10");
  const body = JSON.stringify(webhook.payload);
  assert.throws(
    () =>
      verifyPayoutWebhook(body, webhook.signature, undefined, {
        publicKey,
        keyId: "key-1",
        expectedKeyId: "",
      }),
    /expectedKeyId must be a non-empty string/,
  );
  assert.throws(
    () =>
      verifyPayoutWebhook(body, webhook.signature, undefined, {
        publicKey,
        keyId: "key-1",
        // @ts-expect-error deliberate wrong-type probe
        expectedKeyId: 42,
      }),
    /expectedKeyId must be a non-empty string/,
  );
  // A keyId passed with publicKey but no expectedKeyId has nothing
  // to check against: still a configuration error, never silently
  // ignored.
  assert.throws(
    () =>
      verifyPayoutWebhook(body, webhook.signature, undefined, {
        publicKey,
        keyId: "key-1",
      }),
    /keyId requires keyResolver/,
  );
  // A keyId with neither a resolver nor a publicKey binding still
  // throws exactly as before.
  assert.throws(
    () =>
      verifyPayoutWebhook(body, webhook.signature, undefined, {
        keyId: "key-1",
      }),
    /keyId requires keyResolver/,
  );
});
