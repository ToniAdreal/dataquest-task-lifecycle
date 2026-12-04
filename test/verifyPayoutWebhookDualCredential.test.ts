import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import {
  TaskLifecycle,
  buildPayoutWebhook,
  verifyPayoutWebhook,
  verifyPayoutWebhookStrict,
} from "../src/index.js";

/**
 * Dual-credential payout webhook verification (backlog #1575): the
 * opt-in HMAC → Ed25519 migration shape — `{ secrets, publicKey }`
 * or `{ secrets, keyResolver, keyId }` — accepts either scheme in a
 * single call.
 *
 * Rules under test:
 *  - both dual shapes verify an HMAC-signed notification (either
 *    rotation-list secret) and an Ed25519-signed notification (single
 *    key or resolver lookup) in one call
 *  - the signature's scheme prefix selects the single path attempted:
 *    a wrong-scheme credential can never rescue a signature — an
 *    `ed25519=` signature with the wrong public key fails even when
 *    the HMAC secrets are correct, and a `sha256=` signature with
 *    wrong secrets fails even when the Ed25519 key is correct; an
 *    unknown `keyId` only matters on the Ed25519 path
 *  - dual composes with secret rotation (old-secret HMAC signature
 *    still verifies) and with the freshness / `eventId` gates, which
 *    run once after whichever path matched — on both schemes
 *  - `verifyPayoutWebhookStrict` passes dual credentials through
 *    unchanged, with its three gates on by default
 *  - the positional `secret` still does not compose with an Ed25519
 *    shape, and every per-shape validation still throws inside a
 *    dual call (empty `secrets`, non-Ed25519 `publicKey`,
 *    non-function `keyResolver`, `keyId` without a resolver,
 *    `publicKey` + `keyResolver` together)
 *  - single-shape verification is unchanged: a public-key-only call
 *    rejects a `sha256=` signature and a secrets-only call rejects
 *    an `ed25519=` signature
 */

const HMAC_SECRET = "dual-hmac-secret";
const OLD_SECRET = "dual-old-secret";
const NOW = new Date("2026-12-04T07:00:00.000Z");
const STALE_NOW = new Date("2026-12-04T06:50:00.000Z");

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
  t.dispatch("PAYOUT_COMPLETE", { actor: "system" });
  assert.equal(t.state, "PAID");
  return t;
}

/** One Ed25519 key pair, generated fresh per test file run. */
function ed25519Pair() {
  return generateKeyPairSync("ed25519");
}

function hmacWebhook(taskId: string, secret: string, now: Date = NOW) {
  return buildPayoutWebhook(toPaid(taskId), secret, {
    eventId: `evt-dual-${taskId}`,
    now,
  });
}

function edWebhook(
  taskId: string,
  privateKey: ReturnType<typeof ed25519Pair>["privateKey"],
  now: Date = NOW,
) {
  return buildPayoutWebhook(toPaid(taskId), undefined, {
    signingKey: { keyId: "key-1", privateKey },
    eventId: `evt-dual-${taskId}`,
    now,
  });
}

/** Test-side HMAC signer over raw body bytes (mirrors the library). */
function signHmac(bodyString: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(bodyString, "utf8").digest("hex")}`;
}

/** Test-side Ed25519 signer over raw body bytes (mirrors the library). */
function signEd(
  bodyString: string,
  privateKey: ReturnType<typeof ed25519Pair>["privateKey"],
): string {
  return `ed25519=${cryptoSign(null, Buffer.from(bodyString, "utf8"), privateKey).toString("base64")}`;
}

test("dual { secrets, publicKey }: HMAC-signed notification verifies", () => {
  const { publicKey } = ed25519Pair();
  const { payload, signature } = hmacWebhook("task-dual-hmac", HMAC_SECRET);
  const raw = JSON.stringify(payload);
  assert.equal(
    verifyPayoutWebhook(raw, signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
    }),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(payload, signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
    }),
    true,
    "object body shape also verifies",
  );
});

test("dual { secrets, publicKey }: Ed25519-signed notification verifies", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const { payload, signature } = edWebhook("task-dual-ed", privateKey);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(payload), signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
    }),
    true,
  );
});

test("dual { secrets, keyResolver, keyId }: HMAC-signed notification verifies", () => {
  const { publicKey } = ed25519Pair();
  const { payload, signature } = hmacWebhook("task-dual-res-hmac", HMAC_SECRET);
  const resolver = (keyId: string) => (keyId === "key-1" ? publicKey : undefined);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(payload), signature, undefined, {
      secrets: [HMAC_SECRET],
      keyResolver: resolver,
      keyId: "key-1",
    }),
    true,
  );
});

test("dual { secrets, keyResolver, keyId }: Ed25519-signed notification verifies", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const { payload, signature } = edWebhook("task-dual-res-ed", privateKey);
  const resolver = (keyId: string) => (keyId === "key-1" ? publicKey : undefined);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(payload), signature, undefined, {
      secrets: [HMAC_SECRET],
      keyResolver: resolver,
      keyId: "key-1",
    }),
    true,
  );
});

test("dual: wrong Ed25519 key fails even when the HMAC secrets are correct", () => {
  const { privateKey } = ed25519Pair();
  const wrong = ed25519Pair();
  const { payload, signature } = edWebhook("task-dual-wrongkey", privateKey);
  // The signature is ed25519=: only the Ed25519 path is attempted, so
  // the correct HMAC secrets in the same call cannot rescue it.
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(payload), signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey: wrong.publicKey,
    }),
    false,
  );
});

test("dual: wrong HMAC secrets fail even when the Ed25519 key is correct", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const { payload, signature } = hmacWebhook("task-dual-wrongsec", HMAC_SECRET);
  // The signature is sha256=: only the HMAC path is attempted, so the
  // correct Ed25519 key in the same call cannot rescue it.
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(payload), signature, undefined, {
      secrets: ["not-the-secret"],
      publicKey,
    }),
    false,
  );
  void privateKey;
});

test("dual composes with secret rotation: old-secret HMAC signature verifies", () => {
  const { publicKey } = ed25519Pair();
  const { payload, signature } = hmacWebhook("task-dual-rot", OLD_SECRET);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(payload), signature, undefined, {
      secrets: [HMAC_SECRET, OLD_SECRET],
      publicKey,
    }),
    true,
  );
});

test("dual: unknown keyId only matters on the Ed25519 path", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const resolver = (keyId: string) => (keyId === "key-1" ? publicKey : undefined);
  const dual = {
    secrets: [HMAC_SECRET],
    keyResolver: resolver,
    keyId: "key-99",
  };
  // HMAC-signed: the sha256= prefix selects the HMAC path, the
  // resolver is never consulted, so the unknown keyId is irrelevant.
  const hmac = hmacWebhook("task-dual-unknown-hmac", HMAC_SECRET);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(hmac.payload), hmac.signature, undefined, dual),
    true,
  );
  // Ed25519-signed: the resolver is consulted, returns undefined for
  // the unknown id, and the call fails closed.
  const ed = edWebhook("task-dual-unknown-ed", privateKey);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(ed.payload), ed.signature, undefined, dual),
    false,
  );
});

test("dual: freshness gate applies once, on both schemes", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const gates = { maxAgeMs: 300_000, now: NOW };
  // Fresh on either path.
  const freshEd = edWebhook("task-dual-fresh-ed", privateKey);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(freshEd.payload), freshEd.signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      ...gates,
    }),
    true,
  );
  const freshHmac = hmacWebhook("task-dual-fresh-hmac", HMAC_SECRET);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(freshHmac.payload), freshHmac.signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      ...gates,
    }),
    true,
  );
  // Stale on either path: the gate refuses after the match, exactly once.
  const staleEd = edWebhook("task-dual-stale-ed", privateKey, STALE_NOW);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(staleEd.payload), staleEd.signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      ...gates,
    }),
    false,
  );
  const staleHmac = hmacWebhook("task-dual-stale-hmac", HMAC_SECRET, STALE_NOW);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(staleHmac.payload), staleHmac.signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      ...gates,
    }),
    false,
  );
});

test("dual: requireEventId gate applies once, on both schemes", () => {
  const { publicKey, privateKey } = ed25519Pair();
  // A hand-signed body with no eventId at all: the signature is valid
  // under either scheme, so only the gate can refuse it.
  const body = JSON.stringify({
    taskId: "task-dual-noid",
    payoutAmount: 100,
    at: "2026-12-04T07:00:00.000Z",
  });
  const opts = { requireEventId: true } as const;
  assert.equal(
    verifyPayoutWebhook(body, signHmac(body, HMAC_SECRET), undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      ...opts,
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(body, signEd(body, privateKey), undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      ...opts,
    }),
    false,
  );
  // Without the gate, the same signatures verify on their own.
  assert.equal(
    verifyPayoutWebhook(body, signHmac(body, HMAC_SECRET), undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
    }),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(body, signEd(body, privateKey), undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
    }),
    true,
  );
});

test("strict + dual: fresh notifications verify on either scheme", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const ed = edWebhook("task-dual-strict-ed", privateKey);
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(ed.payload), ed.signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      now: NOW,
    }),
    true,
  );
  const hmac = hmacWebhook("task-dual-strict-hmac", HMAC_SECRET);
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(hmac.payload), hmac.signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      now: NOW,
    }),
    true,
  );
});

test("strict + dual: stale Ed25519 notification fails the freshness gate", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const staleEd = edWebhook("task-dual-strict-stale", privateKey, STALE_NOW);
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(staleEd.payload), staleEd.signature, undefined, {
      secrets: [HMAC_SECRET],
      publicKey,
      now: NOW,
    }),
    false,
  );
});

test("dual: illegal combinations still throw the pinned configuration error", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const resolver = () => publicKey;
  const { payload, signature } = hmacWebhook("task-dual-throws", HMAC_SECRET);
  const body = JSON.stringify(payload);
  const cases: Array<[unknown, unknown, RegExp]> = [
    // [secret, opts, pattern] — the positional secret still does not
    // compose with an Ed25519 shape; only the rotation list does.
    [
      HMAC_SECRET,
      { keyResolver: resolver, keyId: "key-1" },
      /pass either a secret .* or a public key/,
    ],
    [
      undefined,
      { secrets: [HMAC_SECRET], publicKey, keyResolver: resolver, keyId: "key-1" },
      /pass either 'publicKey' or 'keyResolver', not both/,
    ],
    [undefined, { secrets: [HMAC_SECRET], keyId: "key-1" }, /keyId requires keyResolver/],
    [undefined, { secrets: [], publicKey }, /secrets must be a non-empty array/],
    [
      undefined,
      { secrets: [HMAC_SECRET], publicKey: rsa.publicKey },
      /publicKey must be an Ed25519 public key/,
    ],
    [
      undefined,
      { secrets: [HMAC_SECRET], keyResolver: "not-a-function", keyId: "key-1" },
      /keyResolver must be a function/,
    ],
  ];
  for (const [secret, opts, pattern] of cases) {
    assert.throws(
      () =>
        verifyPayoutWebhook(body, signature, secret as never, opts as never),
      pattern,
    );
    assert.throws(
      () =>
        verifyPayoutWebhookStrict(body, signature, secret as never, opts as never),
      pattern,
      "strict throws the same configuration error",
    );
  }
  void privateKey;
});

test("single-shape verification is unchanged", () => {
  const { publicKey, privateKey } = ed25519Pair();
  // Public-key-only call rejects a sha256= signature.
  const hmac = hmacWebhook("task-dual-single-hmac", HMAC_SECRET);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(hmac.payload), hmac.signature, undefined, {
      publicKey,
    }),
    false,
  );
  // Secrets-only call rejects an ed25519= signature.
  const ed = edWebhook("task-dual-single-ed", privateKey);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(ed.payload), ed.signature, undefined, {
      secrets: [HMAC_SECRET],
    }),
    false,
  );
});
