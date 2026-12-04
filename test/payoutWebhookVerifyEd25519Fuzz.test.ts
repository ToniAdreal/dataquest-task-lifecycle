/**
 * Ed25519 payout-webhook verification hostile-input fuzz (backlog
 * #1556): `verifyPayoutWebhook` / `verifyPayoutWebhookStrict`
 * (`src/settlementWebhook.ts`) are the receiver-side trust boundary
 * for the Ed25519 path (#1547) — their JSDoc promises a hostile
 * input can never turn verification into an unhandled exception —
 * but until now that promise was only pinned by hand-written hostile
 * samples (`test/payoutWebhookEd25519.test.ts`, 15 cases, no
 * randomization: `grep -rn "mulberry32|Math.random"
 * test/payoutWebhookEd25519.test.ts` = 0). The five fuzz files in
 * `test/` (`historyParserFuzz`, `minorUnitsFuzz`,
 * `parseMinorUnitsFuzz`, `quorumSnapshotFuzz`,
 * `taskSettlementsParserFuzz`) never touch webhook verification.
 * This file subjects both verifiers to deterministic seeded random
 * triples (fixed seed 20261203, mulberry32 — the same generator and
 * seed as the sibling fuzz corpora #1550/#1553): body x signature x
 * credential, plus `at`-offset mutations that exercise the
 * freshness / `eventId` gates.
 *
 * The contract under fuzz is either/or, with the same assertion
 * calibre as escrow-state-machine-ts #1552 (the direct twin — a
 * different repo and a different function, `verifySettlementWebhook`):
 * a triple is either accepted exactly when an independent test-side
 * oracle says it must be (the Ed25519 signature over the body bytes
 * verifies under the resolved key, or the HMAC over the body bytes
 * matches under some candidate secret, AND every configured
 * freshness / `eventId` gate passes), or rejected with `false`; a
 * malformed credential argument is either rejected with a plain
 * `Error` whose message starts with `cannot verify payout webhook`
 * (strict downgrade guard: `cannot verify payout webhook (strict):
 * ...`), never a bare `TypeError` / `ReferenceError` / `SyntaxError`
 * / `RangeError`. A `TypeError` escaping, or a `true` where the
 * oracle says `false` (a forgery, an expired / future / keyless
 * payload under strict), fails the run.
 *
 * Two real holes this fuzz found and pinned (both fixed in the same
 * round, `src/settlementWebhook.ts` — see the comments at the fix
 * sites):
 * (1) a non-string signature was fed straight to `RegExp.exec`, so
 * a `Symbol` signature threw `TypeError: Cannot convert a Symbol
 * value to a string` and a hostile object with a throwing `toString`
 * escaped as an unhandled exception instead of `false` — the same
 * hole escrow #1552 fixed in `verifySettlementWebhook`;
 * (2) a `null` body canonicalizes to the string `"null"` (by
 * design — `canonicalJson(null)` is `"null"`), so a legitimately
 * signed `"null"` body reached the gates, where `payloadHasEventId`
 * / `payloadFreshEnough` read `body.eventId` / `body.at` without a
 * null check and threw a bare `TypeError` instead of failing closed
 * as `false` — the same hole escrow #1552 fixed with `?.` reads.
 * Both are now guarded before any regex or gate work.
 *
 * Two deliberate behaviours this fuzz pins rather than "fixing":
 * (1) a `null` body with a valid signature over `"null"` verifies
 * `true` under plain signature-only verification — the canonical
 * form of `null` is the string `"null"`, so the signature genuinely
 * matches; only the gates refuse it (no `eventId`, no `at`).
 * (2) non-canonical base64 trailing bits still verify: a 64-byte
 * Ed25519 signature's last base64 character carries 4 padding bits,
 * and `Buffer.from(..., "base64")` decodes a flipped padding bit to
 * the identical 64 bytes, so the signature genuinely matches — the
 * oracle decodes the same way, and the deterministic test below
 * pins the acceptance. This is `Buffer.from` leniency, not a
 * forgery: the verified bytes are unchanged.
 *
 * Timing guard (backlog #246, same pre-emptive alignment as the
 * sibling fuzz files): the per-call 50ms wall-clock budget is
 * asserted on the corpus MEDIAN, plus a separate catastrophic
 * worst-case bound of 20x the budget, so a handful of scheduler
 * pauses cannot fail the run but one pathological input cannot hide
 * behind the median either.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  createHmac,
  generateKeyPairSync,
  KeyObject,
  sign as cryptoSign,
  verify as cryptoVerify,
} from "node:crypto";
import { performance } from "node:perf_hooks";
import {
  STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
  STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
  buildPayoutWebhook,
  TaskLifecycle,
  verifyPayoutWebhook,
  verifyPayoutWebhookStrict,
} from "../src/index.js";
import type {
  PayoutWebhookPayload,
  VerifyPayoutWebhookOptions,
} from "../src/index.js";

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 20261203;
const MAX_MS = 50;
/** Catastrophic single-case bound: 20x the median budget (see header). */
const CATASTROPHIC_MS = MAX_MS * 20;
const CORPUS_A_CASES = 1000;
const CORPUS_B_CASES = 600;

const SECRET = "whsec_test_payout_ed25519_fuzz";
const WRONG_SECRET = "whsec_test_payout_ed25519_fuzz_wrong";
const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const NOW_ISO = "2026-12-03T10:00:00.000Z";
const EVENT_ID = "evt-payout-ed25519-fuzz";
const KEY_ID = "key-1";

/** `at` offsets (ms from NOW) the mutator draws from, incl. both strict boundaries. */
const AT_OFFSETS = [
  0, -60_000, -299_999, -300_000, -300_001, -600_000, -3_600_000,
  30_000, 59_999, 60_000, 60_001, 120_000,
];

/** The signing key, the wrong key, and a non-Ed25519 key for resolver abuse. */
const KEY1 = generateKeyPairSync("ed25519");
const KEY2 = generateKeyPairSync("ed25519");
const RSA = generateKeyPairSync("rsa", { modulusLength: 2048 });

/** Drive a task from DRAFT all the way to PAID. */
function toPaid(
  id: string,
  opts: { payoutRef?: string; payoutAmount?: number } = {},
): TaskLifecycle {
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

/** The golden webhook, built once: fixed `at` and `eventId`, Ed25519-signed. */
const GOLDEN_TASK = toPaid("task-ed-fuzz", { payoutRef: "xfer-fuzz", payoutAmount: 100 });
const GOLDEN_ED = buildPayoutWebhook(GOLDEN_TASK, undefined, {
  signingKey: { keyId: KEY_ID, privateKey: KEY1.privateKey },
  now: new Date(NOW),
  eventId: EVENT_ID,
});
const GOLDEN_HMAC = buildPayoutWebhook(GOLDEN_TASK, SECRET, {
  now: new Date(NOW),
  eventId: EVENT_ID,
});
const GOLDEN_PAYLOAD = GOLDEN_ED.payload;
const GOLDEN_STRING = JSON.stringify(GOLDEN_PAYLOAD);
// The two builds sign the same canonical payload bytes.
assert.equal(JSON.stringify(GOLDEN_HMAC.payload), GOLDEN_STRING);

/**
 * Independent canonical JSON (the oracle's re-implementation of the
 * documented `canonicalJson` semantics in `src/settlementWebhook.ts`:
 * object keys sorted recursively, array order preserved, primitives
 * via `JSON.stringify`; `null` canonicalizes to `"null"`; a
 * non-JSON value — `undefined`, a function, a `Symbol`, a `BigInt`,
 * a non-finite number — or a circular reference cannot be
 * canonicalized and throws). A `toJSON` on the body is ignored —
 * only own enumerable keys are read — exactly like the library.
 * Circularity is tracked with a `seen` set instead of recursing
 * into a stack overflow: both shapes mean "can never have produced
 * a signature", and the oracle reports them identically as
 * uncanonicalizable.
 */
function oracleCanonicalJson(value: unknown, seen = new Set<unknown>()): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("oracle: non-finite number");
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new Error("oracle: circular");
    seen.add(value);
    try {
      return `[${value.map((entry) => oracleCanonicalJson(entry, seen)).join(",")}]`;
    } finally {
      seen.delete(value);
    }
  }
  if (typeof value === "object") {
    if (seen.has(value)) throw new Error("oracle: circular");
    seen.add(value);
    try {
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      return `{${keys
        .map((key) => `${JSON.stringify(key)}:${oracleCanonicalJson(record[key], seen)}`)
        .join(",")}}`;
    } finally {
      seen.delete(value);
    }
  }
  throw new Error("oracle: non-JSON value");
}

/**
 * The bytes `verifyPayoutWebhook` HMACs / Ed25519-verifies for a
 * body, or `undefined` when the body can never have produced a
 * signature (uncanonizable object, or a non-string non-object that
 * is not a JSON value).
 */
function bodyBytes(body: unknown): string | undefined {
  if (typeof body === "string") return body;
  try {
    return oracleCanonicalJson(body);
  } catch {
    return undefined;
  }
}

/** Deep-clone a JSON value so mutations don't fight Object.freeze. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

type Rand = () => number;

function makePicker(rand: Rand) {
  const int = (n: number): number => Math.floor(rand() * n);
  const pick = <T>(arr: readonly T[]): T => arr[int(arr.length)]!;
  return { int, pick };
}

/** Random printable/unicode soup, the raw-wire garbage body shape. */
function garbageString(rand: Rand): string {
  const { int, pick } = makePicker(rand);
  const alphabet =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789{}[]\":,._-+=/\\ \t\n\x00\x01\x7f\x80\xff\u00e9\u4e2d\ud83d\ude00";
  const len = int(300);
  let out = "";
  for (let i = 0; i < len; i++) out += alphabet[int(alphabet.length)]!;
  return pick(["", out, `{"event":${JSON.stringify(out)}}`, out + "ed25519="]);
}

function randomHex(rand: Rand, len: number): string {
  const { int } = makePicker(rand);
  const hex = "0123456789abcdef";
  let out = "";
  for (let i = 0; i < len; i++) out += hex[int(16)]!;
  return out;
}

function randomBase64Bytes(rand: Rand, byteLen: number): string {
  const { int } = makePicker(rand);
  const bytes = Buffer.alloc(byteLen);
  for (let i = 0; i < byteLen; i++) bytes[i] = int(256);
  return bytes.toString("base64");
}

/** One body mutation of the golden payload object. */
function mutatePayloadObject(
  payload: PayoutWebhookPayload,
  rand: Rand,
): PayoutWebhookPayload {
  const { int, pick } = makePicker(rand);
  const p = clone(payload) as unknown as Record<string, unknown>;
  const op = int(14);
  switch (op) {
    case 0:
      break; // unmutated golden
    case 1:
      p.payoutAmount = (p.payoutAmount as number) + pick([1, -1, 100]);
      break;
    case 2:
      p.at = new Date(NOW + pick(AT_OFFSETS)).toISOString();
      break;
    case 3:
      delete p.eventId;
      break;
    case 4:
      p.eventId = "";
      break;
    case 5:
      p.eventId = 42;
      break;
    case 6:
      p.bogus = pick(["x", 1, null]);
      break;
    case 7:
      p.event = "OTHER";
      break;
    case 8:
      p.taskId = "task-ed-fuzz-other";
      break;
    case 9:
      p.payoutRef = "xfer-fuzz-other";
      break;
    case 10:
      p.at = "not-a-date";
      break;
    case 11:
      p.at = NOW;
      break;
    case 12:
      p.payoutAmount = "100";
      break;
    default: {
      // Key order reversed: canonicalization must still verify.
      const reordered: Record<string, unknown> = {};
      for (const key of Object.keys(p).reverse()) reordered[key] = p[key];
      return reordered as unknown as PayoutWebhookPayload;
    }
  }
  return p as unknown as PayoutWebhookPayload;
}

/** One body mutation of the golden JSON string. */
function mutatePayloadString(bodyString: string, rand: Rand): string {
  const { int, pick } = makePicker(rand);
  const op = int(11);
  switch (op) {
    case 0:
      return bodyString; // unmutated golden
    case 1:
      return bodyString.slice(0, Math.max(0, bodyString.length - int(20) - 1));
    case 2: {
      const i = int(bodyString.length);
      const ch = bodyString[i]!;
      return (
        bodyString.slice(0, i) +
        (ch === "a" ? "b" : "a") +
        bodyString.slice(i + 1)
      );
    }
    case 3:
      return bodyString + pick(["garbage", " ", "\n", "}"]);
    case 4:
      return "{}";
    case 5:
      return "null";
    case 6:
      return "[1,2]";
    case 7:
      return "not json";
    case 8:
      return "";
    case 9:
      return ` ${bodyString} `;
    default:
      return bodyString.replace(
        `"eventId":"${EVENT_ID}"`,
        `"eventId":"${EVENT_ID}-other"`,
      );
  }
}

/** Non-string garbage bodies: everything `string | PayoutWebhookPayload` is not. */
function nonStringBody(rand: Rand): unknown {
  const { pick } = makePicker(rand);
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  // `null` is listed three times: it canonicalizes to `"null"`, so a
  // re-signed `"null"` body is the one shape that reaches the gates
  // with a non-object body — the second hole this fuzz pins.
  return pick([
    null,
    null,
    null,
    42,
    true,
    [],
    [1, 2],
    { a: 1n },
    circular,
    {
      toJSON() {
        throw new Error("hostile toJSON");
      },
    },
    {
      toJSON() {
        return undefined;
      },
    },
    undefined,
    Symbol("hostile"),
    () => 1,
    new String("{}"),
    { at: new Date(NOW) },
    { eventId: EVENT_ID },
    { eventId: undefined },
    { at: undefined },
  ]);
}

/** One random body, drawn from the four shapes the item names. */
function randomBody(rand: Rand): unknown {
  const { int } = makePicker(rand);
  const kind = int(20);
  if (kind < 5) return mutatePayloadObject(GOLDEN_PAYLOAD, rand);
  if (kind < 10) return mutatePayloadString(GOLDEN_STRING, rand);
  if (kind < 14) return garbageString(rand);
  if (kind < 17) return nonStringBody(rand);
  // Object body with a weird `at` (number / null / unparseable / missing).
  const p = clone(GOLDEN_PAYLOAD) as unknown as Record<string, unknown>;
  const { pick } = makePicker(rand);
  const at = pick([NOW, null, "not-a-date", undefined, "2026-12-03"]);
  if (at === undefined) delete p.at;
  else p.at = at;
  return p as unknown as PayoutWebhookPayload;
}

/* ------------------------------------------------------------------ */
/* Credentials: the Ed25519 / HMAC shapes a receiver may verify with */
/* ------------------------------------------------------------------ */

/** The test-side key directory: key-1 signs, key-2 is a real but wrong key. */
function goodResolver(keyId: string): KeyObject | undefined {
  if (keyId === "key-1") return KEY1.publicKey;
  if (keyId === "key-2") return KEY2.publicKey;
  return undefined;
}
function throwingResolver(_keyId: string): KeyObject | undefined {
  throw new Error("directory down");
}
function privateKeyResolver(_keyId: string): KeyObject | undefined {
  return KEY1.privateKey;
}
function rsaKeyResolver(_keyId: string): KeyObject | undefined {
  return RSA.publicKey;
}
function stringResolver(_keyId: string): KeyObject | undefined {
  return "not-a-key" as never;
}
function undefinedResolver(_keyId: string): KeyObject | undefined {
  return undefined;
}

/** The library's own Ed25519-public-key shape check, re-implemented for the oracle. */
function isEd25519PublicKey(value: unknown): value is KeyObject {
  return (
    value instanceof KeyObject &&
    value.type === "public" &&
    value.asymmetricKeyType === "ed25519"
  );
}

/** Resolve a resolver + keyId the way the library does: fail-closed, never throw. */
function oracleResolveEdKey(
  resolver: ((keyId: string) => KeyObject | undefined) | undefined,
  keyId: string | undefined,
): KeyObject | undefined {
  if (resolver === undefined || keyId === undefined) return undefined;
  let resolved: KeyObject | undefined;
  try {
    resolved = resolver(keyId);
  } catch {
    return undefined;
  }
  return isEd25519PublicKey(resolved) ? resolved : undefined;
}

interface CredMeta {
  /** The positional secret argument (undefined = Ed25519 path or secrets-in-opts). */
  secret: unknown;
  /** The options argument. */
  opts: unknown;
  /** True when the call must throw a `cannot verify payout webhook …` config error. */
  malformed: boolean;
  /** HMAC candidate secrets when the credential is HMAC-shaped. */
  secrets: (string | Buffer)[];
  /** The Ed25519 public key the oracle must verify against, or undefined when none. */
  edKey: KeyObject | undefined;
  /** The private key a re-sign may use (KEY1 when edKey is KEY1's public key, KEY2 likewise). */
  resignPrivateKey: KeyObject | undefined;
  /** Effective gates, mirrored for the oracle (undefined = unset). */
  maxAgeMs: number | undefined;
  maxFutureSkewMs: number | undefined;
  requireEventId: boolean;
  now: number;
}

type MalformedCred = { secret: unknown; opts: unknown };

/** Malformed credential arguments: every one must throw `cannot verify payout webhook …`. */
function malformedCred(rand: Rand): MalformedCred {
  const { pick } = makePicker(rand);
  return pick([
    { secret: SECRET, opts: { publicKey: KEY1.publicKey } },
    // `{ secrets, keyResolver, keyId }` is NOT malformed: since
    // backlog #1575 it is the dual-credential migration shape
    // (see test/verifyPayoutWebhookDualCredential.test.ts).
    {
      secret: undefined,
      opts: { publicKey: KEY1.publicKey, keyResolver: goodResolver, keyId: "key-1" },
    },
    { secret: undefined, opts: { keyId: "key-1" } },
    { secret: undefined, opts: { keyResolver: goodResolver, keyId: "" } },
    {
      secret: undefined,
      opts: { keyResolver: "not-a-function", keyId: "key-1" },
    },
    { secret: undefined, opts: { publicKey: RSA.publicKey } },
    { secret: undefined, opts: { publicKey: "not-a-key" } },
    { secret: undefined, opts: {} },
    { secret: "", opts: {} },
    { secret: undefined, opts: { secrets: [] } },
    { secret: undefined, opts: { secrets: [""] } },
    { secret: undefined, opts: { secrets: [123] } },
    { secret: undefined, opts: { secrets: "not-an-array" } },
    { secret: undefined, opts: { publicKey: KEY1.publicKey, bogusOpt: 1 } },
    { secret: undefined, opts: { publicKey: KEY1.publicKey, maxAgeMs: -1 } },
    { secret: undefined, opts: { publicKey: KEY1.publicKey, maxAgeMs: Number.NaN } },
    { secret: undefined, opts: { publicKey: KEY1.publicKey, maxAgeMs: "300000" } },
    {
      secret: undefined,
      opts: { publicKey: KEY1.publicKey, maxFutureSkewMs: Number.POSITIVE_INFINITY },
    },
    { secret: undefined, opts: { publicKey: KEY1.publicKey, requireEventId: "yes" } },
    { secret: undefined, opts: { publicKey: KEY1.publicKey, now: "not-a-date" } },
    { secret: undefined, opts: null },
  ]);
}

function edMeta(
  secret: unknown,
  opts: VerifyPayoutWebhookOptions,
  edKey: KeyObject | undefined,
  gates: { maxAgeMs?: number; maxFutureSkewMs?: number; requireEventId?: boolean },
): CredMeta {
  return {
    secret,
    opts,
    malformed: false,
    secrets: [],
    edKey,
    resignPrivateKey:
      edKey === KEY1.publicKey
        ? KEY1.privateKey
        : edKey === KEY2.publicKey
          ? KEY2.privateKey
          : undefined,
    maxAgeMs: gates.maxAgeMs,
    maxFutureSkewMs: gates.maxFutureSkewMs,
    requireEventId: gates.requireEventId ?? false,
    now: NOW,
  };
}

function hmacMeta(
  secret: unknown,
  opts: VerifyPayoutWebhookOptions,
  secrets: (string | Buffer)[],
  gates: { maxAgeMs?: number; maxFutureSkewMs?: number; requireEventId?: boolean },
): CredMeta {
  return {
    secret,
    opts,
    malformed: false,
    secrets,
    edKey: undefined,
    resignPrivateKey: undefined,
    maxAgeMs: gates.maxAgeMs,
    maxFutureSkewMs: gates.maxFutureSkewMs,
    requireEventId: gates.requireEventId ?? false,
    now: NOW,
  };
}

/** One random credential argument for `verifyPayoutWebhook`. */
function randomCred(rand: Rand, strict: boolean): CredMeta {
  const { int, pick } = makePicker(rand);
  const nowOpt = { now: new Date(NOW) };
  if (!strict) {
    const kind = int(24);
    if (kind < 3) return edMeta(undefined, { publicKey: KEY1.publicKey }, KEY1.publicKey, {});
    if (kind < 5) return edMeta(undefined, { publicKey: KEY2.publicKey }, KEY2.publicKey, {});
    if (kind < 8)
      return edMeta(
        undefined,
        { keyResolver: goodResolver, keyId: "key-1" },
        KEY1.publicKey,
        {},
      );
    if (kind === 8)
      return edMeta(
        undefined,
        { keyResolver: goodResolver, keyId: "key-2" },
        KEY2.publicKey,
        {},
      );
    if (kind === 9)
      return edMeta(undefined, { keyResolver: goodResolver, keyId: "key-99" }, undefined, {});
    if (kind === 10)
      return edMeta(undefined, { keyResolver: goodResolver }, undefined, {});
    if (kind === 11)
      return edMeta(undefined, { keyResolver: throwingResolver, keyId: "key-1" }, undefined, {});
    if (kind === 12)
      return edMeta(undefined, { keyResolver: privateKeyResolver, keyId: "key-1" }, undefined, {});
    if (kind === 13)
      return edMeta(undefined, { keyResolver: rsaKeyResolver, keyId: "key-1" }, undefined, {});
    if (kind === 14)
      return edMeta(undefined, { keyResolver: stringResolver, keyId: "key-1" }, undefined, {});
    if (kind === 15)
      return edMeta(undefined, { keyResolver: undefinedResolver, keyId: "key-1" }, undefined, {});
    if (kind < 18) return hmacMeta(SECRET, {}, [SECRET], {});
    if (kind === 18) return hmacMeta(WRONG_SECRET, {}, [WRONG_SECRET], {});
    if (kind === 19) return hmacMeta(undefined, { secrets: [SECRET] }, [SECRET], {});
    if (kind === 20)
      return hmacMeta(undefined, { secrets: [WRONG_SECRET, SECRET] }, [WRONG_SECRET, SECRET], {});
    if (kind === 21) return hmacMeta(undefined, { secrets: [WRONG_SECRET] }, [WRONG_SECRET], {});
    if (kind === 22)
      return edMeta(
        undefined,
        {
          publicKey: KEY1.publicKey,
          maxAgeMs: 300_000,
          maxFutureSkewMs: 60_000,
          requireEventId: true,
          ...nowOpt,
        },
        KEY1.publicKey,
        { maxAgeMs: 300_000, maxFutureSkewMs: 60_000, requireEventId: true },
      );
    const bad = malformedCred(rand);
    return {
      secret: bad.secret,
      opts: bad.opts,
      malformed: true,
      secrets: [],
      edKey: undefined,
      resignPrivateKey: undefined,
      maxAgeMs: undefined,
      maxFutureSkewMs: undefined,
      requireEventId: false,
      now: NOW,
    };
  }
  // Strict: the three gates default on; only per-field overrides vary.
  const kind = int(20);
  if (kind < 5)
    return edMeta(undefined, { publicKey: KEY1.publicKey, ...nowOpt }, KEY1.publicKey, {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind < 7)
    return edMeta(undefined, { keyResolver: goodResolver, keyId: "key-1", ...nowOpt }, KEY1.publicKey, {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind === 7)
    return edMeta(undefined, { keyResolver: goodResolver, keyId: "key-2", ...nowOpt }, KEY2.publicKey, {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind === 8)
    return edMeta(undefined, { publicKey: KEY2.publicKey, ...nowOpt }, KEY2.publicKey, {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind < 11)
    return hmacMeta(SECRET, { ...nowOpt }, [SECRET], {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind === 11)
    return hmacMeta(undefined, { secrets: [WRONG_SECRET, SECRET], ...nowOpt }, [WRONG_SECRET, SECRET], {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind === 12)
    return hmacMeta(undefined, { secrets: [WRONG_SECRET], ...nowOpt }, [WRONG_SECRET], {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind === 13)
    return edMeta(undefined, { publicKey: KEY1.publicKey, maxAgeMs: 3_600_000, ...nowOpt }, KEY1.publicKey, {
      maxAgeMs: 3_600_000,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind === 14)
    return edMeta(undefined, { publicKey: KEY1.publicKey, maxFutureSkewMs: 0, ...nowOpt }, KEY1.publicKey, {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: 0,
      requireEventId: true,
    });
  if (kind === 15)
    return edMeta(undefined, { publicKey: KEY1.publicKey, requireEventId: false, ...nowOpt }, KEY1.publicKey, {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: false,
    });
  if (kind === 16)
    return edMeta(undefined, { keyResolver: throwingResolver, keyId: "key-1", ...nowOpt }, undefined, {
      maxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
      maxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
      requireEventId: true,
    });
  if (kind === 17) {
    // Downgrade guard: explicitly disabling a freshness window while
    // also switching the eventId gate off must throw (strict prefix).
    const opts = pick([
      { publicKey: KEY1.publicKey, maxAgeMs: undefined, requireEventId: false, ...nowOpt },
      { publicKey: KEY1.publicKey, maxFutureSkewMs: undefined, requireEventId: false, ...nowOpt },
    ]) as unknown as VerifyPayoutWebhookOptions;
    return {
      secret: undefined,
      opts,
      malformed: true,
      secrets: [],
      edKey: undefined,
      resignPrivateKey: undefined,
      maxAgeMs: undefined,
      maxFutureSkewMs: undefined,
      requireEventId: false,
      now: NOW,
    };
  }
  const bad = malformedCred(rand);
  return {
    secret: bad.secret,
    opts: bad.opts,
    malformed: true,
    secrets: [],
    edKey: undefined,
    resignPrivateKey: undefined,
    maxAgeMs: undefined,
    maxFutureSkewMs: undefined,
    requireEventId: false,
    now: NOW,
  };
}

/* ------------------------------------------------------------------ */
/* Signatures                                                          */
/* ------------------------------------------------------------------ */

/** Test-side Ed25519 signer over raw bytes. */
function signEdBytes(bodyString: string, privateKey: KeyObject): string {
  return (
    "ed25519=" +
    cryptoSign(null, Buffer.from(bodyString, "utf8"), privateKey).toString("base64")
  );
}

/** Test-side HMAC signer over raw bytes. */
function signHmacBytes(bodyString: string, secret: string | Buffer): string {
  return (
    "sha256=" +
    createHmac("sha256", secret).update(bodyString, "utf8").digest("hex")
  );
}

/** One random signature, drawn from the shapes the item names. */
function randomSignature(rand: Rand, body: unknown, cred: CredMeta): unknown {
  const { int, pick } = makePicker(rand);
  const kind = int(24);
  const bytes = bodyBytes(body);
  if (kind < 3) return GOLDEN_ED.signature;
  if (kind < 6) return GOLDEN_HMAC.signature;
  if (kind < 11) {
    // Re-sign the current body bytes under a credential the case carries.
    if (bytes === undefined) return `ed25519=${randomBase64Bytes(rand, 64)}`;
    if (cred.resignPrivateKey !== undefined) return signEdBytes(bytes, cred.resignPrivateKey);
    if (cred.secrets.length > 0) return signHmacBytes(bytes, cred.secrets[0]!);
    return `ed25519=${randomBase64Bytes(rand, 64)}`;
  }
  if (kind < 14) {
    // Re-sign under the WRONG credential: the other Ed25519 key, or the wrong secret.
    if (bytes === undefined) return `sha256=${randomHex(rand, 64)}`;
    if (cred.resignPrivateKey !== undefined) {
      const wrongKey =
        cred.resignPrivateKey === KEY1.privateKey ? KEY2.privateKey : KEY1.privateKey;
      return signEdBytes(bytes, wrongKey);
    }
    if (cred.secrets.length > 0) return signHmacBytes(bytes, WRONG_SECRET);
    return `sha256=${randomHex(rand, 64)}`;
  }
  if (kind < 17) {
    // Malformed Ed25519 shapes: truncated / flipped / broken base64,
    // 63- and 65-byte decodes, non-canonical trailing bits.
    return pick([
      `ed25519=${GOLDEN_ED.signature.slice("ed25519=".length, -6)}`,
      `ed25519=${randomBase64Bytes(rand, 63)}`,
      `ed25519=${randomBase64Bytes(rand, 65)}`,
      `ed25519=${GOLDEN_ED.signature.slice("ed25519=".length).replace(/.$/, "!")}`,
      `ed25519=${GOLDEN_ED.signature.slice("ed25519=".length)} `,
      `ed25519=${GOLDEN_ED.signature.slice("ed25519=".length).replace("==", "=")}`,
      `ed25519=${nonCanonicalTrailingBits(GOLDEN_ED.signature)}`,
      "ed25519=",
      "ed25519",
      `ED25519=${GOLDEN_ED.signature.slice("ed25519=".length)}`,
    ]);
  }
  if (kind < 20) {
    // Malformed HMAC shapes.
    return pick([
      `sha256=${randomHex(rand, 63)}`,
      `sha256=${randomHex(rand, 32)}`,
      `sha256=${randomHex(rand, 64).toUpperCase()}`,
      `sha256=${"g".repeat(64)}`,
      randomHex(rand, 64),
      `sha256=${randomHex(rand, 64)}extra`,
      "sha256=",
      "",
      `SHA256=${randomHex(rand, 64)}`,
    ]);
  }
  // Non-string signatures: the Symbol and throwing-`toString` cases
  // are the first hole this fuzz pins (fixed in the same round).
  const values: unknown[] = [
    42,
    null,
    undefined,
    true,
    {},
    ["ed25519="],
    123n,
    Symbol("hostile"),
    {
      toString() {
        throw new Error("hostile toString");
      },
    },
    new String(GOLDEN_ED.signature),
  ];
  return pick(values);
}

/**
 * The golden Ed25519 signature with its last data character's low
 * padding bit flipped: a 64-byte signature's base64 ends with `==`,
 * so the character before the padding carries 4 zero padding bits —
 * flipping one still decodes to the identical 64 bytes, so the
 * signature genuinely matches (see the header note).
 */
function nonCanonicalTrailingBits(signature: string): string {
  const b64 = signature.slice("ed25519=".length);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const idx = b64.length - 3; // last data character, before "=="
  const v = alphabet.indexOf(b64[idx]!);
  return b64.slice(0, idx) + alphabet[v ^ 1]! + b64.slice(idx + 1);
}

/* ------------------------------------------------------------------ */
/* Oracle                                                              */
/* ------------------------------------------------------------------ */

/**
 * Independent oracle, signature half: the boolean the library's
 * signature check must return. Recomputes the HMAC / Ed25519 check
 * from the body bytes with node:crypto directly — never by calling
 * the library — and mirrors the documented dispatch: a non-string
 * signature matches nothing, an unknown prefix matches nothing, a
 * scheme/credential mismatch matches nothing, an Ed25519 decode
 * that is not exactly 64 bytes matches nothing.
 */
function oracleSignatureMatches(
  body: unknown,
  signature: unknown,
  meta: CredMeta,
): boolean {
  const bytes = bodyBytes(body);
  if (bytes === undefined) return false;
  if (typeof signature !== "string") return false;
  const hmacMatch = /^sha256=([0-9a-f]{64})$/.exec(signature);
  const edMatch = /^ed25519=([A-Za-z0-9+/]+={0,2})$/.exec(signature);
  if (hmacMatch === null && edMatch === null) return false;
  if (edMatch !== null) {
    if (meta.edKey === undefined) return false;
    const sigBytes = Buffer.from(edMatch[1]!, "base64");
    if (sigBytes.length !== 64) return false;
    try {
      return cryptoVerify(null, Buffer.from(bytes, "utf8"), meta.edKey, sigBytes);
    } catch {
      return false;
    }
  }
  if (meta.secrets.length === 0) return false;
  const hex = hmacMatch![1]!;
  return meta.secrets.some(
    (secret) =>
      createHmac("sha256", secret).update(bytes, "utf8").digest("hex") === hex,
  );
}

/**
 * Independent oracle, gates half: the freshness / `eventId` gates
 * run only after the signature matched, with the documented
 * inclusive boundaries. String bodies are JSON-parsed for the
 * fields; unparseable bodies fail the gates, never throw. A `null`
 * body has no `eventId` and no `at`, so every gate refuses it.
 */
function oracleGatesPass(body: unknown, meta: CredMeta): boolean {
  let parsed: unknown = body;
  if (typeof body === "string") {
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = undefined;
    }
  }
  const record =
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  if (meta.requireEventId) {
    const eventId = record?.eventId;
    if (typeof eventId !== "string" || eventId.length === 0) return false;
  }
  if (meta.maxAgeMs !== undefined || meta.maxFutureSkewMs !== undefined) {
    const at = record?.at;
    const atMs = typeof at === "string" ? Date.parse(at) : Number.NaN;
    if (Number.isNaN(atMs)) return false;
    if (meta.maxAgeMs !== undefined && meta.now - atMs > meta.maxAgeMs) return false;
    if (meta.maxFutureSkewMs !== undefined && atMs - meta.now > meta.maxFutureSkewMs) return false;
  }
  return true;
}

interface FuzzCase {
  body: unknown;
  signature: unknown;
  secret: unknown;
  opts: unknown;
  /** "throw" when the credential argument is malformed, else the oracle boolean. */
  expected: boolean | "throw";
  /** True when the signature genuinely matched (gates may still refuse). */
  sigMatched: boolean;
  strict: boolean;
}

function makeCase(rand: Rand, strict: boolean): FuzzCase {
  const body = randomBody(rand);
  const cred = randomCred(rand, strict);
  const signature = randomSignature(rand, body, cred);
  const sigMatched = cred.malformed
    ? false
    : oracleSignatureMatches(body, signature, cred);
  return {
    body,
    signature,
    secret: cred.secret,
    opts: cred.opts,
    expected: cred.malformed
      ? "throw"
      : sigMatched && oracleGatesPass(body, cred),
    sigMatched,
    strict,
  };
}

function buildCorpora(): { a: FuzzCase[]; b: FuzzCase[] } {
  const rand = mulberry32(SEED);
  const a: FuzzCase[] = [];
  for (let i = 0; i < CORPUS_A_CASES; i++) a.push(makeCase(rand, false));
  const b: FuzzCase[] = [];
  for (let i = 0; i < CORPUS_B_CASES; i++) b.push(makeCase(rand, true));
  return { a, b };
}

/** Config errors are plain Errors with the documented prefix — nothing else may escape. */
function assertConfigError(err: unknown): void {
  assert.ok(err instanceof Error, `expected an Error, got ${String(err)}`);
  assert.equal(
    (err as Error).constructor,
    Error,
    `expected a plain Error, got ${(err as Error).constructor.name}`,
  );
  assert.ok(
    (err as Error).message.startsWith("cannot verify payout webhook"),
    `unexpected config error message: ${(err as Error).message}`,
  );
}

/**
 * Call either verifier with runtime-unknown arguments. The
 * library's overloads only accept `string | Buffer` secrets and
 * typed options; a single call site through a widened function type
 * keeps the fuzz driver from fighting overload resolution on every
 * triple.
 */
function callVerifier(
  body: unknown,
  signature: unknown,
  secret: unknown,
  opts: unknown,
  strict: boolean,
): boolean {
  const fn = (strict
    ? verifyPayoutWebhookStrict
    : verifyPayoutWebhook) as (
    b: string | PayoutWebhookPayload,
    s: string,
    sec: string | Buffer | undefined,
    o: VerifyPayoutWebhookOptions,
  ) => boolean;
  return fn(
    body as string | PayoutWebhookPayload,
    signature as string,
    secret as string | Buffer | undefined,
    opts as VerifyPayoutWebhookOptions,
  );
}

/** A `String(...)` that can never throw: hostile `toString` / circular values stay inert. */
function safeRepr(value: unknown, max = 120): string {
  try {
    const s =
      typeof value === "string" ? value : JSON.stringify(value);
    return (s ?? `<${typeof value}>`).slice(0, max);
  } catch {
    return `<unrepresentable ${typeof value}>`;
  }
}

interface CorpusOutcome {
  accepted: number;
  rejected: number;
  threw: number;
  medianMs: number;
  worstMs: number;
  /** Triples where the signature genuinely matched but the gates refused. */
  gateRefusals: number;
}

function runCorpus(
  label: string,
  corpus: readonly FuzzCase[],
): CorpusOutcome {
  let accepted = 0;
  let rejected = 0;
  let threw = 0;
  let gateRefusals = 0;
  const dts: number[] = [];
  for (const c of corpus) {
    const t0 = performance.now();
    try {
      const actual = callVerifier(c.body, c.signature, c.secret, c.opts, c.strict);
      assert.equal(
        typeof actual,
        "boolean",
        `${label}: verifier returned non-boolean ${typeof actual}`,
      );
      if (c.expected === "throw") {
        assert.fail(
          `${label}: expected a config error but got ${actual} for body=${safeRepr(
            bodyBytes(c.body),
            80,
          )} signature=${safeRepr(c.signature, 40)}`,
        );
      }
      assert.equal(
        actual,
        c.expected,
        `${label}: oracle mismatch (expected ${c.expected}, got ${actual}) ` +
          `body=${safeRepr(bodyBytes(c.body))} ` +
          `signature=${safeRepr(c.signature, 40)}`,
      );
      if (actual) accepted++;
      else {
        rejected++;
        if (c.sigMatched) gateRefusals++;
      }
    } catch (err) {
      if (c.expected === "throw") {
        threw++;
        assertConfigError(err);
      } else {
        assert.fail(
          `${label}: verifier threw ${err instanceof Error ? err.constructor.name + ": " + err.message : safeRepr(err)} ` +
            `for body=${safeRepr(bodyBytes(c.body))} ` +
            `signature=${safeRepr(c.signature, 40)}`,
        );
      }
    }
    dts.push(performance.now() - t0);
  }
  const sorted = [...dts].sort((x, y) => x - y);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const worst = sorted[sorted.length - 1]!;
  assert.ok(
    median < MAX_MS,
    `${label} median took ${median.toFixed(1)}ms (budget ${MAX_MS}ms)`,
  );
  assert.ok(
    worst < CATASTROPHIC_MS,
    `${label} worst case took ${worst.toFixed(1)}ms (catastrophic budget ${CATASTROPHIC_MS}ms)`,
  );
  assert.ok(
    accepted > 0 && (rejected > 0 || threw > 0),
    `${label}: accepted=${accepted} rejected=${rejected} threw=${threw}`,
  );
  console.log(
    `fuzz ${label}: ${corpus.length} cases, ${accepted} accepted, ${rejected} rejected, ${threw} config errors, ${gateRefusals} gate refusals, median ${median.toFixed(2)}ms, worst ${worst.toFixed(1)}ms`,
  );
  return { accepted, rejected, threw, medianMs: median, worstMs: worst, gateRefusals };
}

test("corpus A: verifyPayoutWebhook hostile-input fuzz (1000 cases)", () => {
  const { a } = buildCorpora();
  runCorpus("A verifyPayoutWebhook", a);
});

test("corpus B: verifyPayoutWebhookStrict hostile-input fuzz (600 cases)", () => {
  const { b } = buildCorpora();
  runCorpus("B verifyPayoutWebhookStrict", b);
});

test("hostile signatures never throw: Symbol, throwing toString, String object, non-strings", () => {
  const body = GOLDEN_STRING;
  const hostile: unknown[] = [
    42,
    null,
    undefined,
    true,
    {},
    ["ed25519="],
    123n,
    Symbol("hostile"),
    {
      toString() {
        throw new Error("hostile toString");
      },
    },
    // A String object wrapping a genuinely valid signature: it is
    // still not a string, so it fails closed rather than coercing.
    new String(GOLDEN_ED.signature),
  ];
  for (const signature of hostile) {
    assert.equal(
      verifyPayoutWebhook(body, signature as string, undefined, {
        publicKey: KEY1.publicKey,
      }),
      false,
      `non-string signature ${safeRepr(signature, 40)} must fail closed, never throw`,
    );
    assert.equal(
      verifyPayoutWebhookStrict(body, signature as string, undefined, {
        publicKey: KEY1.publicKey,
        now: new Date(NOW),
      }),
      false,
    );
  }
});

test("a null body signed as \"null\" never throws in the gates", () => {
  const hmacNull =
    "sha256=" + createHmac("sha256", SECRET).update("null", "utf8").digest("hex");
  const edNull = signEdBytes("null", KEY1.privateKey);
  // Plain signature-only verification: the canonical form of `null`
  // is the string `"null"`, so the signature genuinely matches.
  assert.equal(verifyPayoutWebhook(null as never, hmacNull, SECRET), true);
  assert.equal(
    verifyPayoutWebhook(null as never, edNull, undefined, { publicKey: KEY1.publicKey }),
    true,
  );
  // The gates refuse it — a null body has no `eventId` and no `at` —
  // and must return `false`, never throw a bare TypeError.
  assert.equal(
    verifyPayoutWebhook(null as never, hmacNull, SECRET, { requireEventId: true }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(null as never, hmacNull, SECRET, {
      maxAgeMs: 300_000,
      now: new Date(NOW),
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(null as never, edNull, undefined, {
      publicKey: KEY1.publicKey,
      requireEventId: true,
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhookStrict(null as never, hmacNull, SECRET, { now: new Date(NOW) }),
    false,
  );
  assert.equal(
    verifyPayoutWebhookStrict(null as never, edNull, undefined, {
      publicKey: KEY1.publicKey,
      now: new Date(NOW),
    }),
    false,
  );
  // The same signed `"null"` as a raw string body behaves identically
  // (the string path already null-guarded its gate reads).
  assert.equal(verifyPayoutWebhook("null", hmacNull, SECRET), true);
  assert.equal(
    verifyPayoutWebhookStrict("null", hmacNull, SECRET, { now: new Date(NOW) }),
    false,
  );
});

test("non-canonical base64 trailing bits still verify (identical decoded bytes)", () => {
  const nonCanonical = `ed25519=${nonCanonicalTrailingBits(GOLDEN_ED.signature)}`;
  assert.equal(
    Buffer.from(
      nonCanonicalTrailingBits(GOLDEN_ED.signature),
      "base64",
    ).equals(Buffer.from(GOLDEN_ED.signature.slice("ed25519=".length), "base64")),
    true,
    "flipping a padding bit must not change the decoded bytes",
  );
  assert.equal(
    verifyPayoutWebhook(GOLDEN_STRING, nonCanonical, undefined, {
      publicKey: KEY1.publicKey,
    }),
    true,
  );
  // A 63- or 65-byte decode is not a 64-byte signature and fails closed.
  assert.equal(
    verifyPayoutWebhook(GOLDEN_STRING, `ed25519=${randomBase64Bytes(mulberry32(SEED + 1), 63)}`, undefined, {
      publicKey: KEY1.publicKey,
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(GOLDEN_STRING, `ed25519=${randomBase64Bytes(mulberry32(SEED + 2), 65)}`, undefined, {
      publicKey: KEY1.publicKey,
    }),
    false,
  );
});

test("malformed credential options throw the pinned configuration error", () => {
  const body = GOLDEN_STRING;
  const cases: Array<[unknown, unknown, RegExp, boolean?]> = [
    // [secret, opts, pattern, strictAlsoThrows]
    [SECRET, { publicKey: KEY1.publicKey }, /pass either a secret .* or a public key/, true],
    // `{ secrets, keyResolver, keyId }` is NOT in this list: since
    // backlog #1575 it is the dual-credential migration shape
    // (see test/verifyPayoutWebhookDualCredential.test.ts).
    [
      undefined,
      { publicKey: KEY1.publicKey, keyResolver: goodResolver, keyId: "key-1" },
      /pass either 'publicKey' or 'keyResolver', not both/,
      true,
    ],
    [undefined, { keyId: "key-1" }, /keyId requires keyResolver/, true],
    [undefined, { keyResolver: goodResolver, keyId: "" }, /keyId must be a non-empty string/, true],
    [
      undefined,
      { keyResolver: "not-a-function", keyId: "key-1" },
      /keyResolver must be a function/,
      true,
    ],
    [undefined, { publicKey: RSA.publicKey }, /publicKey must be an Ed25519 public key/, true],
    [undefined, { publicKey: "not-a-key" }, /publicKey must be an Ed25519 public key/, true],
    [undefined, {}, /a signing secret or public key is required/, true],
    [undefined, { secrets: [] }, /secrets must be a non-empty array/, true],
    [undefined, { publicKey: KEY1.publicKey, bogusOpt: 1 }, /unknown option "bogusOpt"/, true],
    [
      undefined,
      { publicKey: KEY1.publicKey, maxAgeMs: -1 },
      /maxAgeMs must be a finite non-negative number/,
      true,
    ],
    [
      undefined,
      { publicKey: KEY1.publicKey, now: "not-a-date" },
      /invalid 'now' timestamp/,
      true,
    ],
    [undefined, null, /opts must be an object/, true],
  ];
  for (const [secret, opts, pattern] of cases) {
    assert.throws(
      () =>
        verifyPayoutWebhook(
          body,
          GOLDEN_ED.signature,
          secret as never,
          opts as never,
        ),
      pattern,
    );
    assert.throws(
      () =>
        verifyPayoutWebhookStrict(
          body,
          GOLDEN_ED.signature,
          secret as never,
          // The case's own `now` wins over the injected default, so
          // the invalid-`now` case still throws instead of being
          // silently repaired by the spread.
          { now: new Date(NOW), ...(opts as object) } as never,
        ),
      /cannot verify payout webhook/,
    );
  }
  // Strict downgrade guard: disabling a freshness window while the
  // eventId gate is off throws with the strict prefix.
  const downgradeAge = {
    publicKey: KEY1.publicKey,
    maxAgeMs: undefined,
    requireEventId: false,
    now: new Date(NOW),
  } as unknown as VerifyPayoutWebhookOptions;
  assert.throws(
    () =>
      verifyPayoutWebhookStrict(body, GOLDEN_ED.signature, undefined, downgradeAge),
    /cannot verify payout webhook \(strict\): maxAgeMs must not be explicitly disabled/,
  );
  const downgradeSkew = {
    publicKey: KEY1.publicKey,
    maxFutureSkewMs: undefined,
    requireEventId: false,
    now: new Date(NOW),
  } as unknown as VerifyPayoutWebhookOptions;
  assert.throws(
    () =>
      verifyPayoutWebhookStrict(body, GOLDEN_ED.signature, undefined, downgradeSkew),
    /cannot verify payout webhook \(strict\): maxFutureSkewMs must not be explicitly disabled/,
  );
});

test("golden vectors verify under both verifiers; strict refuses stale, future, and keyless goldens", () => {
  // Both golden signatures verify under their own credential, plain and strict.
  assert.equal(
    verifyPayoutWebhook(GOLDEN_STRING, GOLDEN_ED.signature, undefined, {
      publicKey: KEY1.publicKey,
    }),
    true,
  );
  assert.equal(
    verifyPayoutWebhookStrict(GOLDEN_STRING, GOLDEN_ED.signature, undefined, {
      publicKey: KEY1.publicKey,
      now: new Date(NOW),
    }),
    true,
  );
  assert.equal(verifyPayoutWebhook(GOLDEN_STRING, GOLDEN_HMAC.signature, SECRET), true);
  assert.equal(
    verifyPayoutWebhookStrict(GOLDEN_STRING, GOLDEN_HMAC.signature, SECRET, {
      now: new Date(NOW),
    }),
    true,
  );
  // The keyResolver path verifies under strict too.
  assert.equal(
    verifyPayoutWebhookStrict(GOLDEN_STRING, GOLDEN_ED.signature, undefined, {
      keyResolver: goodResolver,
      keyId: "key-1",
      now: new Date(NOW),
    }),
    true,
  );
  // Stale (10 minutes old) and far-future (10 minutes ahead) goldens
  // fail strict even though the signature is valid; plain still passes.
  const staleNow = new Date(NOW + 10 * 60_000);
  assert.equal(
    verifyPayoutWebhookStrict(GOLDEN_STRING, GOLDEN_ED.signature, undefined, {
      publicKey: KEY1.publicKey,
      now: staleNow,
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(GOLDEN_STRING, GOLDEN_ED.signature, undefined, {
      publicKey: KEY1.publicKey,
    }),
    true,
  );
  const futurePayload = { ...GOLDEN_PAYLOAD, at: new Date(NOW + 10 * 60_000).toISOString() };
  const futureSig = signEdBytes(JSON.stringify(futurePayload), KEY1.privateKey);
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(futurePayload), futureSig, undefined, {
      publicKey: KEY1.publicKey,
      now: new Date(NOW),
    }),
    false,
  );
  // Keyless golden (no eventId, re-signed) fails strict, passes plain.
  const { eventId: _dropped, ...keylessPayload } = GOLDEN_PAYLOAD;
  const keylessSig = signEdBytes(JSON.stringify(keylessPayload), KEY1.privateKey);
  assert.equal(
    verifyPayoutWebhookStrict(JSON.stringify(keylessPayload), keylessSig, undefined, {
      publicKey: KEY1.publicKey,
      now: new Date(NOW),
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(JSON.stringify(keylessPayload), keylessSig, undefined, {
      publicKey: KEY1.publicKey,
    }),
    true,
  );
});
