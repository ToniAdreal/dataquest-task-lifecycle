import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import {
  buildPayoutWebhook,
  buildPayoutWebhooks,
  deliverPayoutWebhook,
  TaskLifecycle,
  verifyPayoutWebhook,
  verifyPayoutWebhookStrict,
} from "../src/index.js";

/**
 * Ed25519 public-key payout webhook signing/verification (backlog
 * #1547): the opt-in alternative to the shared HMAC secret.
 *
 * Rules under test:
 *  - buildPayoutWebhook with `options.signingKey` signs with
 *    `crypto.sign(null, body, privateKey)` and returns
 *    `ed25519=<base64>` (raw 64-byte signature) plus the key's
 *    `keyId`; the positional secret must then be `undefined`
 *  - verifyPayoutWebhook dispatches on the signature prefix: an
 *    `ed25519=` signature verifies against `opts.publicKey` or the
 *    key `opts.keyResolver` returns for `opts.keyId`; an unknown or
 *    mismatched `keyId` fails closed (false, no throw)
 *  - a scheme/credential mismatch (Ed25519 signature with only an
 *    HMAC secret, HMAC signature with only a public key) fails
 *    closed, and the HMAC path is byte-for-byte unchanged when no
 *    signing key is involved
 *  - bad key shapes are caller configuration errors that throw up
 *    front on the build side and on the `publicKey` option, while a
 *    resolver's bad return is untrusted input and fails closed
 *  - delivery sends the `X-Key-Id` header for Ed25519 webhooks and
 *    omits it for HMAC webhooks
 */

/** Drive a task from DRAFT all the way to PAID. */
function toPaid(id: string, opts: { payoutRef?: string; payoutAmount?: number } = {}): TaskLifecycle {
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
    ...(opts.payoutRef !== undefined ? { payoutRef: opts.payoutRef } : {}),
    ...(opts.payoutAmount !== undefined ? { payoutAmount: opts.payoutAmount } : {}),
  });
  assert.equal(t.state, "PAID");
  return t;
}

/** One Ed25519 key pair, generated fresh per test file run. */
function ed25519Pair() {
  return generateKeyPairSync("ed25519");
}

test("Ed25519 round-trip: build with signingKey, verify with publicKey", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const task = toPaid("task-ed-1", { payoutRef: "xfer-1", payoutAmount: 100 });
  const webhook = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
    now: new Date("2026-10-08T10:00:00.000Z"),
    eventId: "evt-ed-1",
  });
  assert.match(webhook.signature, /^ed25519=[A-Za-z0-9+/]+={0,2}$/);
  assert.equal(
    Buffer.from(webhook.signature.slice("ed25519=".length), "base64").length,
    64,
    "Ed25519 signatures are 64 bytes",
  );
  assert.equal(webhook.keyId, "key-1");
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      publicKey,
    }),
    true,
  );
  // The parsed-object path verifies too (canonical re-stringify).
  assert.equal(
    verifyPayoutWebhook(webhook.payload, webhook.signature, undefined, { publicKey }),
    true,
  );
});

test("Ed25519 signatures are deterministic: same body, same signature bytes", () => {
  const { privateKey } = ed25519Pair();
  const task = toPaid("task-ed-det", { payoutRef: "xfer-1" });
  const opts = {
    signingKey: { keyId: "key-1", privateKey },
    now: new Date("2026-10-08T10:00:00.000Z"),
    eventId: "evt-ed-det",
  } as const;
  const a = buildPayoutWebhook(task, undefined, opts);
  const b = buildPayoutWebhook(task, undefined, opts);
  assert.equal(a.signature, b.signature);
});

test("keyResolver + keyId round-trip verifies", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const other = ed25519Pair();
  const task = toPaid("task-ed-res", { payoutRef: "xfer-2" });
  const webhook = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  const resolver = (keyId: string) =>
    keyId === "key-1" ? publicKey : keyId === "key-2" ? other.publicKey : undefined;
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      keyResolver: resolver,
      keyId: "key-1",
    }),
    true,
  );
});

test("tampering with the body or the signature fails closed", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const task = toPaid("task-ed-tamper", { payoutRef: "xfer-3", payoutAmount: 50 });
  const webhook = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  const body = JSON.stringify(webhook.payload);
  // Body tamper: one field changed, same signature.
  assert.equal(
    verifyPayoutWebhook(
      JSON.stringify({ ...webhook.payload, payoutAmount: 51 }),
      webhook.signature,
      undefined,
      { publicKey },
    ),
    false,
  );
  // Raw-string tamper: one byte of the body changed.
  assert.equal(
    verifyPayoutWebhook(body.replace("xfer-3", "xfer-4"), webhook.signature, undefined, {
      publicKey,
    }),
    false,
  );
  // Signature tamper: flip the last base64 character.
  const tampered =
    webhook.signature.slice(0, -1) +
    (webhook.signature.endsWith("A") ? "B" : "A");
  assert.equal(
    verifyPayoutWebhook(body, tampered, undefined, { publicKey }),
    false,
  );
  // A malformed ed25519 signature (not base64, wrong length) fails closed.
  assert.equal(
    verifyPayoutWebhook(body, "ed25519=!!!not-base64!!!", undefined, { publicKey }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(body, "ed25519=AAAA", undefined, { publicKey }),
    false,
    "a 3-byte decode is not a 64-byte signature",
  );
});

test("wrong key fails closed", () => {
  const { privateKey } = ed25519Pair();
  const other = ed25519Pair();
  const task = toPaid("task-ed-wrong", { payoutRef: "xfer-4" });
  const webhook = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      publicKey: other.publicKey,
    }),
    false,
  );
});

test("unknown keyId fails closed, and a mismatched keyId resolves the wrong key", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const other = ed25519Pair();
  const task = toPaid("task-ed-kid", { payoutRef: "xfer-5" });
  const webhook = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  const resolver = (keyId: string) =>
    keyId === "key-1" ? publicKey : keyId === "key-2" ? other.publicKey : undefined;
  // Unknown id: the resolver returns undefined.
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      keyResolver: resolver,
      keyId: "key-99",
    }),
    false,
  );
  // Mismatched id: the resolver returns a real key, but the wrong one.
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      keyResolver: resolver,
      keyId: "key-2",
    }),
    false,
  );
  // No keyId at all with a resolver: nothing to look up.
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, undefined, {
      keyResolver: resolver,
    }),
    false,
  );
});

test("a resolver that throws or returns a bad key fails closed, never throws", () => {
  const { privateKey } = ed25519Pair();
  const task = toPaid("task-ed-resolver", { payoutRef: "xfer-6" });
  const webhook = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  const body = JSON.stringify(webhook.payload);
  assert.equal(
    verifyPayoutWebhook(body, webhook.signature, undefined, {
      keyResolver: () => {
        throw new Error("directory down");
      },
      keyId: "key-1",
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(body, webhook.signature, undefined, {
      // A resolver returning a non-KeyObject is untrusted input, not
      // caller configuration: verification fails, nothing throws.
      keyResolver: () => "not-a-key" as never,
      keyId: "key-1",
    }),
    false,
  );
});

test("scheme/credential mismatch fails closed on both sides", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const task = toPaid("task-ed-mismatch", { payoutRef: "xfer-7" });
  const ed = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  const hmac = buildPayoutWebhook(task, "s3cr3t");
  const edBody = JSON.stringify(ed.payload);
  const hmacBody = JSON.stringify(hmac.payload);
  // Ed25519 signature verified with only an HMAC secret: no key to check.
  assert.equal(verifyPayoutWebhook(edBody, ed.signature, "s3cr3t"), false);
  // HMAC signature verified with only a public key: no secret to check.
  assert.equal(
    verifyPayoutWebhook(hmacBody, hmac.signature, undefined, { publicKey }),
    false,
  );
  // Each signature still verifies under its own credential.
  assert.equal(
    verifyPayoutWebhook(edBody, ed.signature, undefined, { publicKey }),
    true,
  );
  assert.equal(verifyPayoutWebhook(hmacBody, hmac.signature, "s3cr3t"), true);
});

test("HMAC path is unchanged when no signing key is involved", () => {
  const task = toPaid("task-ed-hmac", { payoutRef: "xfer-8", payoutAmount: 10098.5 });
  const webhook = buildPayoutWebhook(task, "s3cr3t");
  assert.match(webhook.signature, /^sha256=[0-9a-f]{64}$/);
  assert.equal(webhook.keyId, undefined);
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(webhook.payload), webhook.signature, "s3cr3t"),
    true,
  );
});

test("build rejects a secret together with a signing key, and neither", () => {
  const { privateKey } = ed25519Pair();
  const task = toPaid("task-ed-both", { payoutRef: "xfer-9" });
  assert.throws(
    () =>
      buildPayoutWebhook(task, "s3cr3t", {
        signingKey: { keyId: "key-1", privateKey },
      }),
    /pass either 'secret' or 'signingKey', not both/,
  );
  assert.throws(
    () => buildPayoutWebhook(task, undefined),
    /a signing secret is required \(pass 'secret' or 'signingKey'\)/,
  );
});

test("build rejects bad signing keys as configuration errors", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const task = toPaid("task-ed-badkey", { payoutRef: "xfer-10" });
  const cases: Array<[unknown, RegExp]> = [
    [{ keyId: "", privateKey }, /signingKey\.keyId must be a non-empty string/],
    [{ keyId: 7, privateKey }, /signingKey\.keyId must be a non-empty string/],
    [{ keyId: "key-1", privateKey: publicKey }, /must be an Ed25519 private key/],
    [{ keyId: "key-1", privateKey: rsa.privateKey }, /must be an Ed25519 private key/],
    [{ keyId: "key-1", privateKey: "not-a-key" }, /must be a KeyObject/],
    [{ keyId: "key-1" }, /must be a KeyObject/],
    [null, /signingKey must be an object/],
    ["key-1", /signingKey must be an object/],
  ];
  for (const [signingKey, pattern] of cases) {
    assert.throws(
      () =>
        buildPayoutWebhook(task, undefined, {
          signingKey: signingKey as never,
        }),
      pattern,
    );
  }
});

test("verify rejects conflicting or malformed credential options", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const task = toPaid("task-ed-vopts", { payoutRef: "xfer-11" });
  const webhook = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  const body = JSON.stringify(webhook.payload);
  const resolver = () => publicKey;
  const cases: Array<[unknown, unknown, RegExp]> = [
    // [secret, opts, pattern]
    ["s3cr3t", { publicKey }, /pass either a secret .* or a public key/],
    // `{ secrets, keyResolver, keyId }` is NOT in this list: since
    // backlog #1575 it is the dual-credential migration shape and
    // verifies (see test/verifyPayoutWebhookDualCredential.test.ts).
    [
      undefined,
      { publicKey, keyResolver: resolver, keyId: "key-1" },
      /pass either 'publicKey' or 'keyResolver', not both/,
    ],
    [undefined, { keyId: "key-1" }, /keyId requires keyResolver/],
    [undefined, { keyResolver: resolver, keyId: "" }, /keyId must be a non-empty string/],
    [
      undefined,
      { keyResolver: "not-a-function", keyId: "key-1" },
      /keyResolver must be a function/,
    ],
    [undefined, { publicKey: rsa.publicKey }, /publicKey must be an Ed25519 public key/],
    [undefined, { publicKey: "not-a-key" }, /publicKey must be an Ed25519 public key/],
    [undefined, {}, /a signing secret or public key is required/],
  ];
  for (const [secret, opts, pattern] of cases) {
    assert.throws(
      () =>
        verifyPayoutWebhook(
          body,
          webhook.signature,
          secret as never,
          opts as never,
        ),
      pattern,
    );
  }
});

test("delivery sends X-Key-Id for Ed25519 webhooks and omits it for HMAC", async () => {
  const { publicKey, privateKey } = ed25519Pair();
  const seen: Array<Record<string, string>> = [];
  const fetchImpl = async (_url: string, init: { headers: Record<string, string> }) => {
    seen.push({ ...init.headers });
    return new Response("ok", { status: 200 });
  };
  const task = toPaid("task-ed-deliver", { payoutRef: "xfer-12" });
  const ed = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  const hmac = buildPayoutWebhook(task, "s3cr3t");
  const base = {
    fetchImpl: fetchImpl as never,
    allowInsecureHttp: true,
    maxAttempts: 1,
  };
  assert.deepEqual(
    await deliverPayoutWebhook("http://127.0.0.1:9/hook", ed, base),
    { ok: true, attempts: 1, status: 200 },
  );
  assert.equal(seen[0]!["X-Key-Id"], "key-1");
  assert.equal(seen[0]!["X-Hub-Signature-256"], ed.signature);
  assert.deepEqual(
    await deliverPayoutWebhook("http://127.0.0.1:9/hook", hmac, base),
    { ok: true, attempts: 1, status: 200 },
  );
  assert.equal(seen[1]!["X-Key-Id"], undefined);
  assert.equal(seen[1]!["X-Hub-Signature-256"], hmac.signature);
  // The receiver end of the same round-trip: the delivered Ed25519
  // webhook verifies under the public key.
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(ed.payload), ed.signature, undefined, {
      publicKey,
    }),
    true,
  );
});

test("verifyPayoutWebhookStrict composes with the Ed25519 path", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const task = toPaid("task-ed-strict", { payoutRef: "xfer-13" });
  const now = new Date("2026-10-08T10:00:00.000Z");
  const webhook = buildPayoutWebhook(task, undefined, {
    signingKey: { keyId: "key-1", privateKey },
    now,
  });
  const body = JSON.stringify(webhook.payload);
  // Fresh payload verifies under strict (5-minute window, key required).
  assert.equal(
    verifyPayoutWebhookStrict(body, webhook.signature, undefined, {
      publicKey,
      now,
    }),
    true,
  );
  // The freshness gate still runs after the Ed25519 match: a payload
  // 10 minutes old fails strict even though the signature is valid.
  assert.equal(
    verifyPayoutWebhookStrict(body, webhook.signature, undefined, {
      publicKey,
      now: new Date(now.getTime() + 10 * 60_000),
    }),
    false,
  );
});

test("batch build signs every webhook with the shared signing key", () => {
  const { publicKey, privateKey } = ed25519Pair();
  const a = toPaid("task-ed-batch-a", { payoutRef: "xfer-a" });
  const b = toPaid("task-ed-batch-b", { payoutRef: "xfer-b" });
  const results = buildPayoutWebhooks([a, b], undefined, {
    signingKey: { keyId: "key-1", privateKey },
  });
  assert.equal(results.length, 2);
  for (const result of results) {
    assert.equal(result.error, undefined);
    assert.match(result.webhook!.signature, /^ed25519=/);
    assert.equal(result.webhook!.keyId, "key-1");
    assert.equal(
      verifyPayoutWebhook(
        JSON.stringify(result.webhook!.payload),
        result.webhook!.signature,
        undefined,
        { publicKey },
      ),
      true,
    );
  }
  // The batch inherits the single build's mutual exclusion.
  assert.throws(
    () =>
      buildPayoutWebhooks([a], "s3cr3t", {
        signingKey: { keyId: "key-1", privateKey },
      }),
    /pass either 'secret' or 'signingKey', not both/,
  );
});
