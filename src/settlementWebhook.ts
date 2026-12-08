/**
 * Payout webhook: signed PAYOUT_COMPLETE settlement notifications.
 *
 * This repo previously had no out-of-process settlement notification:
 * `TaskLifecycle.subscribe()` is an in-process hook (see its docs and the
 * README Limitations section — "no durable notification fan-out"). This
 * module is the dataquest-side peer of the sibling
 * escrow-state-machine-ts `src/webhooks.ts` (backlog #40): it derives a
 * compact notification payload from a PAID task's audit history and signs
 * it with HMAC-SHA256, using the same `sha256=<hex>` header convention
 * GitHub webhooks use — or, opt-in (backlog #1547), with an Ed25519
 * private key (`ed25519=<base64>`, with the key's `keyId` sent as the
 * `X-Key-Id` header), for receivers that verify against a published
 * public key instead of a shared secret.
 *
 * Scope honesty (what this is NOT):
 * - Delivery IS included via {@link deliverPayoutWebhook}: a single-endpoint
 *   HTTP POST of the signed payload with the `X-Hub-Signature-256` header
 *   plus an `Idempotency-Key` header and an `X-Event-Id` header, both
 *   carrying the payload `eventId`, a
 *   per-attempt timeout, and exponential-backoff retries on 429, 5xx, and
 *   network errors (a 429 `Retry-After` hint is honored, clamped to
 *   `maxRetryDelayMs`). Both delivery entry points also accept an
 *   external `AbortSignal`: aborting it stops an in-flight request or a
 *   pending backoff sleep, and the abort is reported in the delivery
 *   result object (never thrown), matching this module's convention
 *   that delivery outcomes are reported, not raised. Multi-endpoint
 *   fan-out is included too via
 *   {@link deliverPayoutWebhookToMany}: one settlement event delivered
 *   concurrently to many endpoints, each with its own secret/signature.
 *   There is still no durable queue or cross-process retry: if the
 *   process dies mid-fan-out, the caller reconciles by `eventId`.
 * - Secret distribution is the caller's responsibility. Whoever holds the
 *   secret can forge signatures; store it like any other API credential.
 *   The same holds for the opt-in Ed25519 path (backlog #1547): the
 *   sender keeps the private key and publishes the public key (or its
 *   `keyId` → public-key mapping) to its receivers out of band. A
 *   public key is not a secret — it can be shared freely — but a
 *   receiver that resolves keys from an untrusted directory can be
 *   pointed at an attacker's key, so the mapping itself must come
 *   from a source the receiver trusts.
 * - `verifyPayoutWebhook` should run over the raw request body bytes. A
 *   parsed object is re-stringified in canonical form (keys sorted
 *   recursively, so a receiver that rebuilds the payload object in a
 *   different key order still verifies), but raw bytes are the
 *   transport-safe path. Verification is signature-only by default;
 *   an opt-in `maxAgeMs` freshness window additionally bounds replays of
 *   legitimately-signed old payloads, and an opt-in `maxFutureSkewMs`
 *   bounds how far in the future a payload `at` may lie, but receivers
 *   must still deduplicate on `eventId`. Receivers that want safe
 *   defaults instead of assembling the three opt-in gates themselves
 *   should use {@link verifyPayoutWebhookStrict}: it enforces a
 *   5-minute `maxAgeMs`, a 60-second `maxFutureSkewMs`, and
 *   `requireEventId: true` unless the caller explicitly overrides a
 *   field, and it refuses an explicit downgrade back to
 *   signature-only verification. During a secret rotation window the
 *   receiver can pass `secrets: [newSecret, oldSecret]` instead of a
 *   single secret (the two shapes are mutually exclusive) so in-flight
 *   notifications signed with either secret verify; signing always uses
 *   the single current secret.
 * - Receiver-side `eventId` deduplication is included via
 *   {@link PayoutEventDedupe}: a single-process in-memory TTL + LRU
 *   store receivers run after a successful verify. It is not shared
 *   between processes — a multi-process receiver must deduplicate over
 *   shared storage instead (see the class docs).
 * - Only PAID tasks build a webhook. A PAID task whose PAYOUT_COMPLETE
 *   entry carries no `payoutRef`/`payoutAmount` still builds (the payload
 *   just omits those fields) — consistent with the advisory semantics of
 *   both fields: the library cannot observe the external payment, so a
 *   missing reference is unevidenced, not a build-time failure. Callers
 *   that want "no reference, no notification" instead can opt into the
 *   {@link BuildPayoutWebhookOptions.requirePayoutRef} gate, which turns
 *   a missing `payoutRef` into a build-time error (per task in the
 *   batch path, never blocking the rest of the batch).
 */

import {
  createHash,
  createHmac,
  KeyObject,
  randomUUID,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
} from "node:crypto";
import type { TaskHistoryEntry, TaskLifecycle } from "./taskLifecycle.js";

/**
 * Maximum length of a payout webhook `eventId`, in characters
 * (backlog #1060, mirrors escrow #1059 `MAX_EVENT_ID_LENGTH`).
 *
 * An `eventId` is a short deduplication key: the default is a
 * deterministic derivation from the settlement evidence
 * (`payout-<taskId>-<completionSeq>-<hash-prefix>`, backlog #1426),
 * and the demo's fixed ids are shorter still, so
 * 256 leaves orders of magnitude of headroom. An id longer than the
 * cap is rejected wherever it can enter the system — the build, the
 * receiver-side dedupe, and the outbox (record + snapshot restore) —
 * never truncated: truncating would change the deduplication key, so
 * a retry and its original could no longer be recognised as the same
 * event. A caller that needs a longer reference should store it
 * out-of-band and deduplicate on a short id.
 */
export const MAX_EVENT_ID_LENGTH = 256;

/**
 * Compact machine-readable payout notification. Every figure is derived
 * from the task's audit history: the settled side from the
 * PAYOUT_COMPLETE entry that moved it to PAID, and `quotedAmount` from
 * the last ACCEPT entry. Nothing is invented here.
 *
 * Field-set audit (backlog #211, see the README "Payout webhooks"
 * table): this set is complete for what the same history can
 * deterministically supply — `taskId` is the task identifier
 * (escrow's `escrowId` counterpart). History fields deliberately not
 * carried: `actor` (a caller-asserted role label, not a unique payee
 * identity), `note` (free text), and the `seq`/`from`/`to`/hash-chain
 * internals. The exact field set and canonical key order are pinned
 * by `test/payoutWebhookFieldSet.test.ts`.
 */
export interface PayoutWebhookPayload {
  event: "PAYOUT_COMPLETE";
  taskId: string;
  /** External payment reference from the PAYOUT_COMPLETE entry; omitted when absent. */
  payoutRef?: string | undefined;
  /** Settled payout amount from the PAYOUT_COMPLETE entry; omitted when absent. */
  payoutAmount?: number | undefined;
  /**
   * Quoted (owed) amount from the LAST `ACCEPT` entry — the same
   * derivation `payoutMismatch` uses in-repo — so a receiver can
   * locally recompute the quoted-vs-settled comparison without querying
   * the sender's store. Omitted when the last `ACCEPT` entry carries no
   * quote (the advisory omission rule `payoutRef`/`payoutAmount` use).
   * The field only carries the data: whether a difference between
   * `quotedAmount` and `payoutAmount` is a problem, and what to do
   * about it, remains the receiver's adjudication. The `| undefined`
   * is deliberate: a receiver-side caller may strip the field
   * explicitly (`{ ...payload, quotedAmount: undefined }`, which the
   * canonicalizer refuses as a non-JSON value), and that tampered
   * body must verify as `false`, never throw — the same rule
   * `payoutRef`/`payoutAmount` follow.
   */
  quotedAmount?: number | undefined;
  /** ISO-8601 timestamp of when the payload was built. */
  at: string;
  /**
   * Unique delivery ID for this notification. Receivers MUST deduplicate on
   * `eventId`: {@link deliverPayoutWebhook} retries re-POST the same logical
   * event with the same `eventId`, and {@link deliverPayoutWebhookToMany}
   * fans one logical event out to many endpoints under one shared
   * `eventId`, so a receiver can see the same `eventId` more than once
   * without it being a second payout. Two independent payouts always get
   * different `eventId`s. {@link PayoutEventDedupe} is the included
   * receiver-side store for this deduplication step.
   *
   * The default is deterministic (backlog #1426): it is derived from the
   * settlement evidence — `payout-<taskId>-<completionSeq>-<hash-prefix>`
   * from the `PAYOUT_COMPLETE` entry's `seq` and audit-chain `hash` — so
   * rebuilding the same settlement produces the same `eventId` and a
   * receiver deduplicating on it correctly drops the rebuild, while a
   * different task, or the same task settled by a different completion
   * entry, gets a different one. `at` stays the build time: two rebuilds
   * share the `eventId` but carry different `at` values (and therefore
   * different signatures). Only a task with no `PAYOUT_COMPLETE` entry
   * at all falls back to `crypto.randomUUID()` (defensive: unreachable
   * through dispatch/fromJSON/fromHistory, which always carry one).
   */
  eventId: string;
}

/**
 * A signed payout webhook: payload + signature.
 *
 * The signature carries its scheme as a prefix: `sha256=<hex>` for
 * the default HMAC-SHA256 path, `ed25519=<base64>` for the opt-in
 * Ed25519 public-key path (backlog #1547). `keyId` is present only on
 * the Ed25519 path: it names the signing key (the same value
 * `deliverPayoutWebhook` sends as the `X-Key-Id` header), so the
 * receiver can resolve the right public key before verifying.
 */
export interface PayoutWebhook {
  payload: PayoutWebhookPayload;
  /**
   * `sha256=<hex>` (HMAC) or `ed25519=<base64>` (Ed25519) — the same
   * shape as the `X-Hub-Signature-256` header on the HMAC path.
   */
  signature: string;
  /**
   * Signing-key identifier, Ed25519 path only. Omitted on the HMAC
   * path (a shared secret has no key to name). A receiver that
   * verifies through a `keyId` → key resolver reads this value from
   * the `X-Key-Id` header instead — the header and this field always
   * carry the same value for one webhook.
   */
  keyId?: string;
}

/**
 * Opt-in Ed25519 signing key for {@link buildPayoutWebhook}
 * (backlog #1547): the public-key alternative to the shared HMAC
 * secret. The sender signs with the private key and publishes the
 * public key (or its `keyId` → public-key mapping) to its receivers
 * out of band — key distribution is the caller's responsibility,
 * exactly as HMAC secret distribution is (see the module docs).
 * A receiver verifies with `VerifyPayoutWebhookOptions.publicKey`
 * (single key) or `keyResolver` (per-`keyId` lookup).
 */
export interface PayoutWebhookSigningKey {
  /**
   * Key identifier, sent as the `X-Key-Id` header on delivery and
   * returned on the built webhook. Must be a non-empty string.
   */
  keyId: string;
  /** Ed25519 private key (`KeyObject`, `type: "private"`). */
  privateKey: KeyObject;
}

/**
 * Options for {@link buildPayoutWebhook}. All fields optional. An
 * unknown option key throws a configuration error before any field is
 * read (`cannot build payout webhook: unknown option "<key>"`, #1273),
 * so a typo'd gate can never silently fall back to its default.
 */
export interface BuildPayoutWebhookOptions {
  /**
   * Payload `at` timestamp. Defaults to the real clock; inject a fixed
   * value in tests to make signatures deterministic.
   */
  now?: Date | string;
  /**
   * Payload `eventId`. Defaults to the deterministic settlement-evidence
   * derivation (backlog #1426 — `payout-<taskId>-<completionSeq>-<hash-prefix>`,
   * falling back to `crypto.randomUUID()` only for a task with no
   * `PAYOUT_COMPLETE` entry); inject a fixed value in tests to make
   * signatures deterministic. Must be a non-empty string when provided,
   * and at most {@link MAX_EVENT_ID_LENGTH} characters — a longer value
   * throws instead of being truncated.
   */
  eventId?: string;
  /**
   * Opt-in "no reference, no notification" gate. Defaults to `false`
   * (the advisory omission rule above): a PAID task whose
   * PAYOUT_COMPLETE entry carries no `payoutRef` still builds, with
   * the field omitted. When `true`, such a task fails to build with a
   * clear error instead of producing a reference-less notification —
   * for callers whose receivers cannot act on a payout they cannot
   * trace to an external transfer. The gate checks the reference only:
   * a missing `payoutAmount` never blocks a build, and a task with no
   * PAYOUT_COMPLETE entry at all fails the gate the same way (there
   * is no reference to carry).
   */
  requirePayoutRef?: boolean;
  /**
   * Opt-in Ed25519 signing key (backlog #1547). When present, the
   * webhook is signed with `crypto.sign(null, body, privateKey)` and
   * the signature is `ed25519=<base64>` (raw 64-byte signature,
   * base64-encoded), the built webhook carries the key's `keyId`,
   * and the positional `secret` must be `undefined` — the two
   * signing paths are mutually exclusive, so passing both throws a
   * configuration error. When absent, the HMAC-SHA256 path is used
   * exactly as before (the positional secret is then required).
   * The private key is never copied into the payload or the webhook:
   * only the `keyId` travels, and the public key reaches receivers
   * out of band.
   */
  signingKey?: PayoutWebhookSigningKey;
}

/** Allowlist of `BuildPayoutWebhookOptions` keys (#1273). */
const BUILD_PAYOUT_WEBHOOK_OPTION_FIELDS = new Set([
  "now",
  "eventId",
  "requirePayoutRef",
  "signingKey",
]);

/** Allowlist of `VerifyPayoutWebhookOptions` keys (#1273). */
const VERIFY_PAYOUT_WEBHOOK_OPTION_FIELDS = new Set([
  "secrets",
  "maxAgeMs",
  "maxFutureSkewMs",
  "requireEventId",
  "now",
  "publicKey",
  "keyResolver",
  "keyId",
  "expectedKeyId",
]);

/**
 * Shared unknown-option scan for the two payout-webhook entry points
 * (#1273): a typo'd key is a caller bug and must be reported as itself,
 * never silently dropped — a typo'd `requirePayoutAmout` would
 * otherwise silently leave the "no reference, no notification" gate
 * off while the caller believes it is on, and a typo'd `maxAge`
 * would silently leave the replay window unset. A non-object options
 * value has no keys to scan: it never reaches this scan, because the
 * entry point's `assertOptionsObject` guard (#1330) throws first.
 */
function assertNoUnknownPayoutWebhookOptions(
  options: unknown,
  fields: ReadonlySet<string>,
  caller: string,
): void {
  if (options === null || typeof options !== "object") return;
  for (const key of Object.keys(options)) {
    if (!fields.has(key)) {
      throw new Error(`${caller}: unknown option "${key}"`);
    }
  }
}

/**
 * Signing-secret shape guard (#1327, mirroring escrow #1272): the
 * secret must be a non-empty string or Buffer. A number, `null`, or
 * any other shape is a caller bug and must be reported as itself —
 * without this guard a numeric secret slides past the length check
 * and dies inside `createHmac` as a bare `TypeError`, and `null`
 * dies reading `.length`. The guard runs before any signing work in
 * both the single build and the batch build, and the fan-out inherits
 * it per endpoint through the single build.
 */
function assertSecret(secret: unknown): void {
  if (typeof secret !== "string" && !Buffer.isBuffer(secret)) {
    throw new Error(
      "cannot build payout webhook: signing secret must be a string or Buffer",
    );
  }
  if (secret.length === 0) {
    throw new Error(
      "cannot build payout webhook: signing secret must not be empty",
    );
  }
}

/**
 * Shared Ed25519 public-key shape predicate (backlog #1547): a
 * `KeyObject` holding an Ed25519 *public* key. Used by the verify
 * path for both the caller-supplied `publicKey` (which throws on a
 * bad shape — caller configuration) and the resolver's return value
 * (which fails closed as `false` — untrusted input).
 */
function isEd25519PublicKey(key: unknown): key is KeyObject {
  return (
    key instanceof KeyObject &&
    key.type === "public" &&
    key.asymmetricKeyType === "ed25519"
  );
}

/**
 * Shape guard for the caller-supplied `publicKey` option
 * (backlog #1547): a non-KeyObject value, a private key, or an
 * RSA/EC key is a caller bug and throws a configuration error
 * naming the option, before any verification work — the mirror of
 * `assertSigningKey` on the build side.
 */
function assertEd25519PublicKey(key: unknown, caller: string): void {
  if (!isEd25519PublicKey(key)) {
    throw new Error(
      `${caller}: publicKey must be an Ed25519 public key (KeyObject)`,
    );
  }
}

/**
 * Resolve the Ed25519 public key for one verification (backlog
 * #1547): the caller-supplied `publicKey` directly, or the
 * `keyResolver` called with the `keyId` from the `X-Key-Id` header.
 * Returns `undefined` — fail-closed, never throws — when there is
 * nothing to look up (no `keyId` for a resolver), the id is unknown
 * (the resolver returns `undefined`), or the resolver returns a
 * value that is not an Ed25519 public key: the resolver is untrusted
 * input, so its bad return is a verification failure, not a caller
 * configuration error. A resolver that itself throws is treated the
 * same way — verification fails, the exception never escapes, so a
 * hostile or buggy resolver cannot turn verification into an
 * unhandled exception (the same fail-closed rule as a malformed
 * signature).
 */
function resolveEd25519PublicKey(
  publicKey: KeyObject | undefined,
  keyResolver: ((keyId: string) => KeyObject | undefined) | undefined,
  keyId: string | undefined,
): KeyObject | undefined {
  if (publicKey !== undefined) return publicKey;
  if (keyResolver === undefined || keyId === undefined) return undefined;
  let resolved: KeyObject | undefined;
  try {
    resolved = keyResolver(keyId);
  } catch {
    return undefined;
  }
  return isEd25519PublicKey(resolved) ? resolved : undefined;
}

/**
 * Shape guard for the opt-in Ed25519 signing key (backlog #1547,
 * mirroring the `quorum.ts` `signerPublicKeys` validation caliber):
 * the key must be an object with a non-empty string `keyId` and a
 * `KeyObject` holding an Ed25519 *private* key — anything else (a
 * public key, an RSA/EC key, a non-KeyObject value) is a caller bug
 * and throws a configuration error naming the field, before any
 * signing work. Without this guard a public key dies inside
 * `crypto.sign` as a bare `TypeError`, and an RSA key would sign
 * with the wrong algorithm while the `ed25519=` prefix claims
 * otherwise.
 */
function assertSigningKey(signingKey: unknown): asserts signingKey is PayoutWebhookSigningKey {
  if (
    signingKey === null ||
    typeof signingKey !== "object" ||
    Array.isArray(signingKey)
  ) {
    throw new Error(
      "cannot build payout webhook: signingKey must be an object",
    );
  }
  const key = signingKey as Partial<PayoutWebhookSigningKey>;
  if (typeof key.keyId !== "string" || key.keyId.length === 0) {
    throw new Error(
      "cannot build payout webhook: signingKey.keyId must be a non-empty string",
    );
  }
  if (!(key.privateKey instanceof KeyObject)) {
    throw new Error(
      "cannot build payout webhook: signingKey.privateKey must be a KeyObject",
    );
  }
  if (
    key.privateKey.type !== "private" ||
    key.privateKey.asymmetricKeyType !== "ed25519"
  ) {
    throw new Error(
      "cannot build payout webhook: signingKey.privateKey must be an Ed25519 private key",
    );
  }
}

/**
 * Shared shape guard for the settlement-webhook entry points (backlog
 * #1330): an options argument must be an object — `null`, an array, a
 * number, a string, … is a caller bug and must be reported as itself,
 * never as the bare `TypeError` the first field read would otherwise
 * throw (`Cannot read properties of null (reading 'now')`, …). The
 * guard runs before any field is read; an omitted options argument
 * never reaches it (the default parameter turns it into `{}`), and
 * `undefined` passed explicitly takes the same default path. The
 * same caliber covers the other non-object inputs (`task`,
 * `webhook`, `attempt`) via `assertObjectInput` below.
 */
function assertOptionsObject(options: unknown, caller: string): void {
  if (
    options === null ||
    typeof options !== "object" ||
    Array.isArray(options)
  ) {
    throw new Error(`${caller}: opts must be an object`);
  }
}

/**
 * Same caliber as {@link assertOptionsObject}, for a named non-object
 * input: a `null` task, webhook, or attempt is a caller bug and must
 * be reported as a configuration error naming the value, never as the
 * bare `TypeError` its first field read would throw.
 */
function assertObjectInput(
  value: unknown,
  name: string,
  caller: string,
): void {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${caller}: ${name} must be an object`);
  }
}

/**
 * Canonical JSON for payout webhook signing: object keys sorted
 * recursively (so a receiver that rebuilds the payload object in a
 * different key order still verifies — the old bare `JSON.stringify`
 * was insertion order, so a reordered rebuild failed verification
 * despite identical semantics), array order preserved (reordering
 * entries would change the signed document, so it must change the
 * signature), and primitives via `JSON.stringify`. A non-JSON value
 * (notably `undefined`, which `JSON.stringify` would silently drop,
 * and non-finite numbers, which it would silently coerce to `null`)
 * throws instead of being silently normalized — a signature computed
 * over a silently altered document would be worse than no signature.
 * Same shape as the sibling `canonicalJsonForSnapshot` used for
 * dedupe snapshot MACing; the two stay separate functions because
 * their error context differs (webhook signing vs snapshot MACing).
 * `buildPayoutWebhook` constructs the payload literal in this same
 * sorted order, so `JSON.stringify(payload)` of a built payload is
 * exactly the signed bytes.
 */
function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error(
        "cannot verify payout webhook: cannot canonicalize a non-finite number for signing",
      );
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  throw new Error(
    `cannot verify payout webhook: cannot canonicalize a non-JSON value of type ${typeof value} for signing`,
  );
}

function sign(body: string, secret: string | Buffer): string {
  return "sha256=" + createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

/**
 * Find the PAYOUT_COMPLETE entry that moved the task to PAID (same
 * "the entry that evidences the settlement" rule as `unreconciledPayouts`
 * and `totalPaidOut`). Defensive: unreachable through dispatch/fromJSON/
 * fromHistory without one, but a missing entry is not a build failure —
 * the ref/amount fields are advisory and simply omitted.
 */
function completionEntry(task: TaskLifecycle): TaskHistoryEntry | undefined {
  let complete: TaskHistoryEntry | undefined;
  for (const entry of task.history) {
    if (entry.event === "PAYOUT_COMPLETE") complete = entry;
  }
  return complete;
}

/**
 * Default `eventId` for a build (backlog #1426): a deterministic
 * derivation from the settlement evidence, so rebuilding the same
 * settlement produces the same deduplication key instead of a second
 * "different" payout. The readable form is
 * `payout-<taskId>-<completionSeq>-<hash-prefix>` — the `PAYOUT_COMPLETE`
 * entry's `seq` plus the first 12 hex characters of its audit-chain
 * `hash`, both already in the history and stable across rebuilds.
 * An entry without a hash (a restored history that never carried one)
 * still derives deterministically from `taskId` + `seq` alone.
 *
 * Returns `undefined` when the task has no `PAYOUT_COMPLETE` entry at
 * all: the caller falls back to `crypto.randomUUID()` for that
 * advisory, defensive-only case. A task id long enough to push the
 * readable form past {@link MAX_EVENT_ID_LENGTH} is never truncated
 * (truncation could collide two tasks that differ only past the cut):
 * the whole triple is hashed down to a fixed-length digest form
 * instead, which is still deterministic per settlement.
 */
function deterministicEventId(
  task: TaskLifecycle,
  complete: TaskHistoryEntry | undefined,
): string | undefined {
  if (complete === undefined) return undefined;
  const hashPart =
    typeof complete.hash === "string" && complete.hash.length > 0
      ? complete.hash.slice(0, 12)
      : undefined;
  const readable =
    hashPart !== undefined
      ? `payout-${task.id}-${complete.seq}-${hashPart}`
      : `payout-${task.id}-${complete.seq}`;
  if (readable.length <= MAX_EVENT_ID_LENGTH) return readable;
  const digest = createHash("sha256")
    .update(`${task.id}|${complete.seq}|${complete.hash ?? ""}`, "utf8")
    .digest("hex");
  return `payout-${digest.slice(0, 32)}`;
}

/**
 * Quoted (owed) amount for the payload: the `quotedAmount` on the LAST
 * `ACCEPT` entry — the exact derivation `payoutMismatch` uses, so the
 * webhook and the in-repo screening can never disagree about which
 * quote counts. A last `ACCEPT` entry without a quote yields
 * `undefined` (an earlier quote does not survive a later, quoteless
 * acceptance), and the payload then omits the field entirely.
 */
function quotedAmountFromHistory(task: TaskLifecycle): number | undefined {
  let quoted: number | undefined;
  for (const entry of task.history) {
    if (entry.event === "ACCEPT") quoted = entry.quotedAmount;
  }
  return quoted;
}

/**
 * Build the signed payout webhook for a PAID task.
 *
 * Two signing paths, mutually exclusive (backlog #1547): the default
 * HMAC-SHA256 path signs with the positional `secret` and produces
 * `sha256=<hex>`; the opt-in Ed25519 path signs with
 * `options.signingKey` and produces `ed25519=<base64>` plus the key's
 * `keyId` on the returned webhook. Passing both a secret and a
 * `signingKey` throws a configuration error, and passing neither
 * throws too (there is nothing to sign with).
 *
 * Throws when the task is not PAID, the secret is not a string or
 * Buffer or is empty (#1327), `now` is not a
 * valid timestamp, an injected `eventId` is not a non-empty string (or
 * is longer than {@link MAX_EVENT_ID_LENGTH} characters), or — with
 * `options.requirePayoutRef` set — the task's PAYOUT_COMPLETE
 * entry carries no `payoutRef`. A null/non-object `task` or `options`
 * (#1330) throws a configuration error (`cannot build payout webhook:
 * task must be an object` / `…: opts must be an object`) before any
 * field is read, never a bare `TypeError`. An unknown option key throws
 * `cannot build payout webhook: unknown option "<key>"` before any
 * field is read (#1273), so a typo'd gate can never silently fall back
 * to its default.
 */
export function buildPayoutWebhook(
  task: TaskLifecycle,
  secret: string | Buffer | undefined,
  options: BuildPayoutWebhookOptions = {},
): PayoutWebhook {
  // A null/non-object task or options is a caller bug (#1330): fail
  // closed with a configuration error before any field is read, so a
  // `null` task never dies as `Cannot read properties of null
  // (reading 'state')` and a `null` options value never dies reading
  // 'now'.
  assertObjectInput(task, "task", "cannot build payout webhook");
  assertOptionsObject(options, "cannot build payout webhook");
  // Unknown option keys fail closed (#1273, see
  // BUILD_PAYOUT_WEBHOOK_OPTION_FIELDS), checked before any field is
  // read so a typo is reported as itself: a typo'd `requirePayoutAmout`
  // would otherwise silently leave the payout-ref gate off while the
  // caller believes it is on, and the notification would go out
  // reference-less.
  assertNoUnknownPayoutWebhookOptions(
    options,
    BUILD_PAYOUT_WEBHOOK_OPTION_FIELDS,
    "cannot build payout webhook",
  );
  if (task.state !== "PAID") {
    throw new Error(
      `cannot build payout webhook: task ${task.id} is in state ${task.state}, only PAID tasks have a completed settlement to announce`,
    );
  }
  // Signing-path selection (backlog #1547): exactly one of the HMAC
  // secret and the Ed25519 signing key must be present. A caller
  // that passes both has not chosen a path, and a caller that passes
  // neither has nothing to sign with — both are configuration errors
  // reported before any signing work, mirroring the verify side's
  // secret/secrets mutual-exclusion rule.
  const signingKey = options.signingKey;
  if (signingKey !== undefined) {
    if (secret !== undefined) {
      throw new Error(
        "cannot build payout webhook: pass either 'secret' or 'signingKey', not both",
      );
    }
    assertSigningKey(signingKey);
  } else {
    if (secret === undefined) {
      throw new Error(
        "cannot build payout webhook: a signing secret is required (pass 'secret' or 'signingKey')",
      );
    }
    assertSecret(secret);
  }

  const when = options.now === undefined ? new Date() : new Date(options.now);
  if (Number.isNaN(when.getTime())) {
    throw new Error(
      `cannot build payout webhook: invalid 'now' timestamp for task ${task.id}`,
    );
  }
  const at = when.toISOString();

  if (
    options.eventId !== undefined &&
    (typeof options.eventId !== "string" || options.eventId.length === 0)
  ) {
    throw new Error(
      `cannot build payout webhook: 'eventId' must be a non-empty string for task ${task.id}`,
    );
  }
  if (
    options.eventId !== undefined &&
    options.eventId.length > MAX_EVENT_ID_LENGTH
  ) {
    throw new Error(
      `cannot build payout webhook: 'eventId' must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${options.eventId.length} for task ${task.id}`,
    );
  }
  const complete = completionEntry(task);
  // Default eventId is deterministic per settlement (backlog #1426):
  // rebuilding the same payout reuses its deduplication key, so a
  // receiver drops the rebuild instead of processing the payout twice.
  // An explicit eventId still overrides; a task with no
  // PAYOUT_COMPLETE entry at all keeps the old random fallback.
  const eventId =
    options.eventId ?? deterministicEventId(task, complete) ?? randomUUID();
  if (options.requirePayoutRef === true && complete?.payoutRef === undefined) {
    throw new Error(
      `cannot build payout webhook: task ${task.id} has no payoutRef on its PAYOUT_COMPLETE entry, and requirePayoutRef is set`,
    );
  }
  const quotedAmount = quotedAmountFromHistory(task);
  // Canonical (sorted) key order — this order IS the signed
  // serialization, so JSON.stringify(payload) is exactly the signed
  // bytes. Conditional keys slot into their sorted positions, so the
  // order holds whichever optional fields are present.
  const payload: PayoutWebhookPayload = {
    at,
    event: "PAYOUT_COMPLETE",
    eventId,
    ...(complete?.payoutAmount !== undefined
      ? { payoutAmount: complete.payoutAmount }
      : {}),
    ...(complete?.payoutRef !== undefined ? { payoutRef: complete.payoutRef } : {}),
    ...(quotedAmount !== undefined ? { quotedAmount } : {}),
    taskId: task.id,
  };
  const body = canonicalJson(payload);
  if (signingKey !== undefined) {
    // Ed25519 path (backlog #1547): the signature is the raw 64-byte
    // Ed25519 signature, base64-encoded, over exactly the same
    // canonical bytes the HMAC path signs — so a receiver can verify
    // either scheme over the same body, and the payload itself is
    // scheme-independent. `crypto.sign` with a validated Ed25519
    // private key cannot throw on these inputs.
    const signature =
      "ed25519=" +
      cryptoSign(null, Buffer.from(body, "utf8"), signingKey.privateKey).toString("base64");
    return { payload, signature, keyId: signingKey.keyId };
  }
  const signature = sign(body, secret as string | Buffer);
  return { payload, signature };
}

/** Options for {@link buildPayoutWebhooks}. All fields optional. */
export interface BuildPayoutWebhooksOptions {
  /**
   * Payload `at` timestamp shared by every webhook in the batch.
   * Resolved once per call (defaults to the real clock at call time,
   * passed through to each single build) so a batch is a coherent
   * snapshot point, not N builds with drifting timestamps. An invalid
   * value is a call-level configuration error and throws for the whole
   * batch, exactly as an empty secret does.
   */
  now?: Date | string;
  /**
   * Generation strategy for per-task `eventId`s: called once per task,
   * in input order, and its return value becomes that task's
   * `eventId`. Defaults to the single build's deterministic derivation
   * (backlog #1426): each task's own settlement evidence mints its id,
   * so rebuilding the same batch reissues the same `eventId`s and a
   * receiver deduplicating on them drops the rebuilds. This is
   * deliberately a factory, not a fixed string: every task in the
   * batch is a DISTINCT payout event, so — unlike the fan-out in
   * {@link deliverPayoutWebhookToMany}, which shares one `eventId`
   * for one logical event — a batch must never reuse one `eventId`
   * across tasks, or receivers deduplicating on `eventId` would drop
   * all but the first payout as apparent duplicates. A factory that
   * returns a non-string or empty value fails only that task (the
   * single-build validation runs per task); a factory value longer
   * than {@link MAX_EVENT_ID_LENGTH} characters fails the same way —
   * the cap is enforced by the single build, so no code here needs to
   * know it. A non-function value is a call-level configuration error
   * and throws.
   */
  eventIdFactory?: () => string;
  /**
   * Per-task pass-through of
   * {@link BuildPayoutWebhookOptions.requirePayoutRef}: when `true`,
   * a task whose PAYOUT_COMPLETE entry carries no `payoutRef` records
   * its gate error as that task's `{ taskId, error }` result and never
   * blocks the rest of the batch — the same per-task isolation every
   * other single-build failure gets. Defaults to `false` (all PAID
   * tasks build, ref or not).
   */
  requirePayoutRef?: boolean;
  /**
   * Per-task pass-through of
   * {@link BuildPayoutWebhookOptions.signingKey} (backlog #1547):
   * when present, every webhook in the batch is Ed25519-signed under
   * this one key (the positional `secret` must then be `undefined`),
   * and each built webhook carries the same `keyId`. When absent,
   * the batch uses the HMAC path exactly as before.
   */
  signingKey?: PayoutWebhookSigningKey;
}

/**
 * Per-task outcome of {@link buildPayoutWebhooks}: exactly one of
 * `webhook` / `error` is set (the escrow `SettlementReportResult`
 * shape).
 */
export type BuildPayoutWebhooksResult =
  | { taskId: string; webhook: PayoutWebhook; error?: undefined }
  | { taskId: string; webhook?: undefined; error: string };

/**
 * Batch payout webhook building: build one signed webhook per task
 * from a list of tasks — the dataquest-side peer of escrow's
 * `buildSettlementReports` (#209).
 *
 * This exists because a hand-written loop over
 * {@link buildPayoutWebhook} has the same trap that batch wrapper
 * fixed: the single-task function throws on the first non-PAID task,
 * aborting the whole batch and leaving the caller to re-implement
 * per-item isolation. Here each task is attempted independently: a
 * failure is recorded as `{ taskId, error }` (the caught error's
 * message) and never blocks later tasks. The result has one entry
 * per input, in input order, each carrying that task's `id`.
 *
 * Call-level configuration errors DO throw before any task is
 * attempted — those are caller bugs, not per-task outcomes: a
 * non-array `tasks`, a non-string/Buffer or empty secret (validated
 * with the single build's rules, never swallowed per task), an
 * invalid shared `now`, or a non-function `eventIdFactory`.
 *
 * One exception to per-item isolation: a repeated `taskId` aborts
 * the whole batch. Two entries for the same task would produce two
 * signed payout webhooks with different `eventId`s, and a receiver
 * deduplicating on `eventId` could not tell they are the same payout
 * — the duplicate would look like a second payout. So the batch
 * fails closed before building anything: it throws an error naming
 * the duplicate id(s) and produces no webhooks at all. This is a
 * caller bug (a mistyped batch list), not a per-task failure, so it
 * is a throw, not a per-entry error. The single-task
 * {@link buildPayoutWebhook} is unaffected: calling it twice for the
 * same task is legitimate.
 *
 * Duplicate detection: the batch keeps the set of `eventId`s it has
 * already issued (successfully signed) in this call. When the
 * factory returns an `eventId` already in that set, that task is NOT
 * signed and instead fails as `{ taskId, error }` with
 * `duplicate eventId "<id>" in batch: eventIds must be unique within
 * a batch`, and later tasks are still attempted — the per-item
 * isolation above applies to duplicates too. Only issued ids are
 * recorded: a task whose build fails (a non-PAID task, a non-string
 * or empty factory value) never claims its `eventId`, so a later
 * task may legitimately reuse that value. This is the
 * dataquest-side peer of escrow's `buildSettlementWebhooks`
 * issuedEventIds guard (the escrow side guards the same factory
 * failure — a reset counter or fixed value — for settlement
 * webhooks).
 *
 * `eventId` semantics: one DISTINCT `eventId` per task (see
 * {@link BuildPayoutWebhooksOptions.eventIdFactory}); the shared
 * element is the generation strategy and the `now` timestamp, never
 * the value. Rebuilding the same batch reissues the same `eventId`s
 * (the single build's deterministic default, backlog #1426), so a
 * receiver deduplicating on them drops the rebuilds. Each built
 * webhook verifies under the batch secret exactly as a single build
 * does.
 *
 * Pure: building never mutates any task, and this wrapper adds no
 * mutation of its own — the input list and its tasks are only read.
 *
 * Honest limit: this builds signed payloads only. It is a signing
 * primitive, not delivery — nothing is POSTed, queued, or retried
 * here; use {@link deliverPayoutWebhook} /
 * {@link deliverPayoutWebhookToMany} per built webhook for that.
 */
export function buildPayoutWebhooks(
  tasks: readonly TaskLifecycle[],
  secret: string | Buffer | undefined,
  options: BuildPayoutWebhooksOptions = {},
): BuildPayoutWebhooksResult[] {
  if (!Array.isArray(tasks)) {
    throw new Error(
      "cannot build payout webhooks: tasks must be an array",
    );
  }
  // Call-level options are validated once up front like the secret:
  // a null options value is a caller bug (#1330) and throws for the
  // whole batch before any task is attempted. A null task inside the
  // list is different — it is a per-task failure, recorded as
  // `{ taskId: "unknown", error: "cannot build payout webhook: task
  // must be an object" }` by the single build's guard below, and the
  // rest of the batch still builds.
  assertOptionsObject(options, "cannot build payout webhooks");
  // Call-level configuration, validated once up front: an empty
  // secret would fail every task identically, so it throws for the
  // whole batch instead of being recorded per task. The Ed25519 path
  // (backlog #1547) follows the single build's mutual-exclusion rule:
  // a signing key and a secret together throw for the whole batch,
  // and a signing key is validated once here rather than per task.
  if (options.signingKey !== undefined) {
    if (secret !== undefined) {
      throw new Error(
        "cannot build payout webhooks: pass either 'secret' or 'signingKey', not both",
      );
    }
    assertSigningKey(options.signingKey);
  } else {
    assertSecret(secret);
  }
  if (
    options.eventIdFactory !== undefined &&
    typeof options.eventIdFactory !== "function"
  ) {
    throw new Error(
      "cannot build payout webhooks: 'eventIdFactory' must be a function",
    );
  }
  if (
    options.now !== undefined &&
    Number.isNaN(new Date(options.now).getTime())
  ) {
    throw new Error(
      "cannot build payout webhooks: invalid 'now' timestamp",
    );
  }
  // Duplicate taskIds fail the whole batch before anything is built
  // (the escrow buildSettlementReports guard, backlog #993): two
  // entries for one task would sign two webhooks for the same payout —
  // the same derived eventId twice, or two different ids under a
  // factory that a receiver deduplicating on eventId could not tell
  // apart. Only string ids are scanned — a
  // malformed entry with no string id keeps its per-task failure
  // below, exactly as before.
  const seenIds = new Set<string>();
  const duplicateIds: string[] = [];
  for (const task of tasks) {
    const id =
      task !== null &&
      typeof task === "object" &&
      typeof (task as TaskLifecycle).id === "string"
        ? (task as TaskLifecycle).id
        : undefined;
    if (id === undefined) continue;
    if (seenIds.has(id)) {
      if (!duplicateIds.includes(id)) {
        duplicateIds.push(id);
      }
    } else {
      seenIds.add(id);
    }
  }
  if (duplicateIds.length > 0) {
    const quoted = duplicateIds.map((id) => `"${id}"`).join(", ");
    throw new Error(
      `buildPayoutWebhooks: duplicate taskId ${quoted} in batch: taskIds must be unique within a batch (a repeated task would produce two signed payout webhooks for the same payout — the same derived eventId twice, or two different ids under a factory that a receiver deduplicating on eventId could not tell apart)`,
    );
  }
  // Without a factory the single build derives each task's eventId
  // from its own settlement evidence (backlog #1426), so a batch
  // rebuild reissues the same ids; with a factory the factory value
  // is used exactly as before.
  const eventIdFactory = options.eventIdFactory;
  // eventIds already issued (successfully signed) in this batch only:
  // a failed build never claims its id, so a later task may reuse it.
  const issuedEventIds = new Set<string>();
  return tasks.map((task) => {
    const taskId =
      task !== null &&
      typeof task === "object" &&
      typeof (task as TaskLifecycle).id === "string"
        ? (task as TaskLifecycle).id
        : "unknown";
    try {
      // A factory bug (counter reset, fixed value) must not ship two
      // signed webhooks under one eventId: the receiver's dedupe would
      // drop the second payout as an apparent duplicate while the
      // sender believes it delivered. The duplicate is never signed,
      // and later entries are still attempted. Without a factory the
      // duplicate check runs on the derived id after the build
      // instead — it cannot fire (duplicate taskIds are rejected up
      // front and the derivation is per-task), so the check is a
      // defensive guard and a colliding webhook is discarded, never
      // returned.
      const eventId =
        eventIdFactory !== undefined ? eventIdFactory() : undefined;
      if (eventId !== undefined && issuedEventIds.has(eventId)) {
        return {
          taskId,
          error: `duplicate eventId "${eventId}" in batch: eventIds must be unique within a batch`,
        };
      }
      const webhook = buildPayoutWebhook(task, secret, {
        ...(options.now !== undefined ? { now: options.now } : {}),
        ...(eventId !== undefined ? { eventId } : {}),
        ...(options.requirePayoutRef !== undefined
          ? { requirePayoutRef: options.requirePayoutRef }
          : {}),
        ...(options.signingKey !== undefined
          ? { signingKey: options.signingKey }
          : {}),
      });
      const issuedId = webhook.payload.eventId;
      if (issuedEventIds.has(issuedId)) {
        return {
          taskId,
          error: `duplicate eventId "${issuedId}" in batch: eventIds must be unique within a batch`,
        };
      }
      issuedEventIds.add(issuedId);
      return { taskId, webhook };
    } catch (err) {
      return {
        taskId,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

/**
 * Options for {@link verifyPayoutWebhook}. All fields optional. An
 * unknown option key throws a configuration error before any secret is
 * read (`cannot verify payout webhook: unknown option "<key>"`, #1273),
 * so a typo'd freshness window can never silently fall back to
 * signature-only verification.
 */
export interface VerifyPayoutWebhookOptions {
  /**
   * Candidate HMAC secrets for a secret-rotation window: pass
   * `[newSecret, oldSecret]` so notifications signed with either secret
   * verify while senders migrate to the new one (the dataquest-side peer
   * of escrow's `VerifyWebhookOptions.secrets`). Any one matching secret
   * authenticates; the array order is only a performance preference (put
   * the newest first), never a security one — all-mismatch fails closed
   * as `false`. Must be a non-empty array of non-empty secrets; an empty
   * array, a non-array value, or an empty/non-string entry is a caller
   * configuration error and throws. Mutually exclusive with the
   * positional `secret` argument: pass one shape or the other, never
   * both (passing both throws, mirroring the rfc9421-signing-demo
   * `key`/`keyResolver` rule). Rotation never relaxes freshness: a
   * `maxAgeMs` window, when also set, is still enforced after the
   * signature matches. How long the old secret stays in the list — the
   * rotation window length — is the caller's policy, not this library's.
   *
   * Dual credentials (backlog #1575): `secrets` composes with one
   * Ed25519 shape — `{ secrets, publicKey }` or
   * `{ secrets, keyResolver, keyId }` — for an HMAC → Ed25519
   * migration window, so a receiver can accept either scheme in a
   * single call. The positional `secret` does not compose: pairing
   * it with an Ed25519 shape is still a configuration error (see
   * {@link verifyPayoutWebhook}).
   */
  secrets?: (string | Buffer)[];
  /**
   * Maximum age of the payload in milliseconds, measured from the
   * payload `at` timestamp to `now`. When set, a payload whose
   * signature verifies but whose `at` is older than this window returns
   * `false` (fail-closed): this bounds replays of legitimately-signed
   * old notifications (a signed payload would otherwise verify forever —
   * a signature has no expiry on its own). Leave unset (the default)
   * for signature-only verification (the pre-freshness-check behavior).
   * Must be a finite non-negative number; illegal values throw a caller
   * configuration error. The boundary is inclusive: an age exactly
   * equal to `maxAgeMs` still passes (`now - at > maxAgeMs` fails).
   * Future timestamps are not bounded by this field (a negative age
   * always passes); bound them separately with `maxFutureSkewMs`.
   */
  maxAgeMs?: number;
  /**
   * Maximum clock skew into the future tolerated for the payload, in
   * milliseconds, measured from `now` to the payload `at` timestamp.
   * When set, a payload whose signature verifies but whose `at` lies
   * further in the future than this window returns `false`
   * (fail-closed): a legitimately-signed payload issued far into the
   * future would otherwise gain a near-unbounded replay window under a
   * `maxAgeMs`-only check, and a sender clock set wrong (or fast) would
   * leave the receiver with no defense. Leave unset (the default) for
   * the legacy behavior, in which future timestamps pass however far
   * ahead they lie. Must be a finite non-negative number; illegal
   * values throw a caller configuration error, with the same style as
   * `maxAgeMs`. The boundary is inclusive: a future skew exactly equal
   * to `maxFutureSkewMs` still passes (`at - now > maxFutureSkewMs`
   * fails). Together, `maxAgeMs` and `maxFutureSkewMs` form a two-sided
   * freshness window; neither replaces deduplication on `eventId`.
   */
  maxFutureSkewMs?: number;
  /**
   * Require the payload to carry a non-empty `eventId` (opt-in). When
   * `true`, a payload whose signature verifies but whose `eventId` is
   * missing, not a string, or an empty string returns `false`
   * (fail-closed): a receiver that deduplicates on `eventId`
   * (`PayoutEventDedupe`) has no key to deduplicate on otherwise,
   * and a signed-but-keyless notification would silently defeat replay
   * detection. A string body that does not parse as JSON fails the
   * same way, never throws. The check runs only after the signature
   * matches, so a forged signature still fails on the signature
   * comparison and never reaches this gate. Defaults to `false`
   * (legacy behavior: a keyless payload verifies on its signature
   * alone).
   */
  requireEventId?: boolean;
  /**
   * "Now" for the freshness check. Defaults to the real clock; inject a
   * fixed value in tests for determinism. An invalid timestamp throws a
   * caller configuration error.
   */
  now?: Date | string;
  /**
   * Opt-in Ed25519 public key for the public-key verification path
   * (backlog #1547): a single `KeyObject` holding an Ed25519 *public*
   * key, used when the signature is `ed25519=<base64>`. Mutually
   * exclusive with the positional `secret` (pass one or the other,
   * never both — see {@link verifyPayoutWebhook}) and with
   * `keyResolver` (a single key needs no lookup), but composable
   * with `secrets` as the dual-credential migration shape
   * `{ secrets, publicKey }` (backlog #1575). A non-KeyObject value,
   * or a key that is not an Ed25519 public key, is a caller
   * configuration error and throws. The key is never logged or
   * serialized anywhere.
   */
  publicKey?: KeyObject;
  /**
   * Opt-in per-`keyId` public-key resolver for the Ed25519 path
   * (backlog #1547): called with the `keyId` from the `X-Key-Id`
   * header (passed as `opts.keyId`) and must return the Ed25519
   * public key for that id, or `undefined` when the id is unknown —
   * an unknown id fails closed as `false`, never throws. The
   * resolver's return value is validated the same way as
   * `publicKey` (a non-KeyObject or non-Ed25519-public return fails
   * closed as `false`, because the resolver is untrusted input, not
   * caller configuration — unlike `publicKey` itself, which throws).
   * Mutually exclusive with `publicKey` and with the positional
   * `secret` (pass one or the other, never both), but composable
   * with `secrets` as the dual-credential migration shape
   * `{ secrets, keyResolver, keyId }` (backlog #1575). A non-function
   * value is a caller configuration error and throws.
   */
  keyResolver?: (keyId: string) => KeyObject | undefined;
  /**
   * The `keyId` the sender published for this webhook (the value of
   * its `X-Key-Id` header, or the built webhook's `keyId` field).
   * Only meaningful with `keyResolver`: the resolver is called with
   * this id. Present without a resolver it is a caller configuration
   * error and throws (there is nothing to look it up in) — except
   * when combined with `publicKey` and `expectedKeyId` (backlog
   * #1618): then it is the observed header value the binding below
   * is checked against, and the single key needs no lookup.
   * Present but not a non-empty string it throws the same way.
   * Absent with a resolver, verification fails closed as `false` —
   * a webhook that arrived without a key id has nothing to look up.
   * With `publicKey` there is exactly one key, so no id is needed
   * unless the caller also pins `expectedKeyId`.
   */
  keyId?: string;
  /**
   * Opt-in expected signing-key id for the Ed25519 path (backlog
   * #1618): pin the one `keyId` this receiver accepts. After the
   * signature matches, the webhook's `keyId` (the `X-Key-Id`
   * header value, passed as `opts.keyId`) must equal this value,
   * or verification returns `false` — a signature that verifies
   * under a different registered key (key confusion: the resolver
   * happily returns another key the sender also holds) is still
   * rejected. A missing `keyId` with this option set fails closed
   * the same way: a webhook that arrived without an id cannot be
   * shown to be the pinned key. Only the Ed25519 path is bound —
   * an HMAC signature has no key id to bind, so `expectedKeyId`
   * leaves the HMAC path untouched (a `sha256=` signature still
   * verifies on its secret alone). With the `publicKey` single-key
   * shape the caller passes the observed header value as `keyId`
   * alongside this option; with `keyResolver` the id is already
   * there, since the resolver is called with it. Must be a
   * non-empty string when present, else a caller configuration
   * error throws. `verifyPayoutWebhookStrict` passes it through
   * unchanged.
   */
  expectedKeyId?: string;
}

/**
 * Verify a payout webhook signature. Returns `true` only when the
 * signature matches the body under the credential the caller
 * supplied: HMAC-SHA256 (`sha256=<hex>`) under the secret, or
 * Ed25519 (`ed25519=<base64>`, backlog #1547) under `opts.publicKey`
 * or the key `opts.keyResolver` returns for `opts.keyId`. The
 * signature's prefix selects the path — a scheme/credential mismatch
 * (an `ed25519=` signature with only an HMAC secret, or a `sha256=`
 * signature with only a public key) fails closed as `false` — and
 * an unknown `keyId` fails closed the same way, never throwing. In a
 * dual-credential call (below) the prefix still selects the single
 * path attempted: a `sha256=` signature is tried only against the
 * HMAC candidates and an `ed25519=` signature only against the
 * Ed25519 key, so the other credential can never rescue a
 * wrong-scheme signature.
 * The freshness and `eventId` gates below run only after the
 * signature matches, on either path.
 *
 * This entry point is signature-only by default: the freshness and
 * `eventId` gates below are opt-in, so a legitimately-signed old or
 * keyless payload verifies. New receivers should prefer
 * {@link verifyPayoutWebhookStrict}, which switches all three gates on
 * with safe defaults (5-minute age window, 60-second future-skew
 * window, `eventId` required) unless the caller explicitly overrides
 * a field.
 *
 * Prefer passing the raw body `string`; a parsed object is re-stringified
 * in canonical form (keys sorted recursively, so a receiver that
 * rebuilds the payload object in a different key order still
 * verifies — fine in-process, but raw bytes are the safe transport
 * path).
 * Malformed signatures return `false` rather than throwing, so a hostile
 * input can never turn verification into an unhandled exception. The same
 * holds for an object body that cannot be canonicalized (a `BigInt` value,
 * a non-finite number, an `undefined` value, a circular reference): it
 * returns `false` instead of throwing — such a body could never have
 * produced a matching signature. The comparison runs in constant time
 * (`timingSafeEqual`).
 *
 * Note: `eventId` is not validated separately by default — it is part
 * of the signed body, so any tampering with it breaks the signature
 * check above. Pass `{ requireEventId: true }` to close the remaining
 * gap: a payload signed without an `eventId` at all (a keyless body
 * still verifies on its signature alone) would leave a receiver that
 * deduplicates on `eventId` with no key, so a signed-but-keyless
 * notification silently defeats replay detection.
 *
 * Event-id presence (opt-in): pass `{ requireEventId: true }` (with
 * either the positional secret or `{ secrets }`). The signature is
 * checked FIRST; only when it matches is the payload's `eventId` read
 * (a string body is JSON-parsed for it) — a missing, non-string, or
 * empty `eventId` then returns `false`, and an unparseable string body
 * fails the same way, never throws. A forged signature still fails on
 * the signature comparison, and never reaches this gate. Without the
 * option, a signed-but-keyless payload verifies on its signature alone
 * (legacy behavior).
 *
 * Freshness (opt-in replay bound): pass `{ maxAgeMs, now? }` as the
 * fourth argument. The signature is checked FIRST; only when it matches
 * does the payload `at` timestamp get checked against `now` — a forged
 * signature still fails on the signature comparison, and unauthenticated
 * input is never parsed for its timestamp. A legitimately-signed payload
 * older than the window returns `false` (a signature has no expiry on
 * its own, so without this check a captured webhook could be replayed
 * forever). An unparseable `at` — or an unparseable string body — fails
 * closed as `false`, not an exception. Future timestamps are not bounded
 * by `maxAgeMs` (a negative age always passes), tolerating sender clock
 * skew; the boundary is inclusive (`now - at > maxAgeMs` fails, exactly
 * `maxAgeMs` passes). Pass `maxFutureSkewMs` alongside (or instead) to
 * bound that future direction too: after the signature matches, a
 * payload with `at - now > maxFutureSkewMs` returns `false`, with the
 * same inclusive boundary, so the two fields together form a two-sided
 * window. When `maxFutureSkewMs` is unset, far-future timestamps still
 * pass exactly as before. Freshness is defense-in-depth only: receivers
 * MUST still deduplicate on `eventId`.
 *
 * Secret rotation: pass `undefined` as the positional secret and
 * `{ secrets: [newSecret, oldSecret] }` in the options to accept either
 * secret during a rotation window. The positional secret and `secrets`
 * are mutually exclusive — passing both throws a configuration error —
 * and passing neither also throws (there is nothing to verify against).
 * Any candidate that matches authenticates; the freshness gate, when
 * configured, runs after a match exactly as in the single-secret shape,
 * so rotation does not widen the replay window. An unknown option key
 * throws a configuration error (`cannot verify payout webhook: unknown
 * option "<key>"`) before any secret is read (#1273). A null/non-object
 * `opts` (#1330) throws `cannot verify payout webhook: opts must be
 * an object` before any secret is read, never a bare `TypeError`.
 *
 * Dual credentials for an HMAC → Ed25519 migration (backlog #1575):
 * pass `{ secrets, publicKey }` or `{ secrets, keyResolver, keyId }`
 * to accept either scheme in a single call while senders migrate
 * from the shared secret to Ed25519 signing. The signature's scheme
 * prefix selects the path (above), so exactly one credential is
 * attempted per call and the freshness / `eventId` gates still run
 * once, after whichever path matched — a dual call is two
 * alternative credentials for one signature, not two signatures
 * that must both pass, and never a double signature. The positional
 * `secret` does not compose with an Ed25519 shape: pairing it with
 * `publicKey` / `keyResolver` still throws the configuration error
 * above, so the migration shape is always the rotation list. All
 * per-shape validation still applies inside a dual call (empty
 * `secrets`, a non-Ed25519 `publicKey`, a non-function
 * `keyResolver`, a `keyId` without a resolver, and
 * `publicKey` + `keyResolver` together all throw exactly as in a
 * single-shape call). `verifyPayoutWebhookStrict` passes dual
 * credentials through unchanged, with its three gates on by default.
 *
 * Key-id binding (backlog #1618): pass
 * `{ expectedKeyId: "key-1" }` to pin the one signing key this
 * receiver accepts on the Ed25519 path. After the signature
 * matches, the webhook's `keyId` (the `X-Key-Id` header value,
 * passed as `opts.keyId`) must equal it, or verification returns
 * `false` — a signature that verifies under a different registered
 * key is still rejected, so a sender holding two registered keys
 * cannot have either one accepted. A missing `keyId` with the
 * option set fails closed the same way. With the `publicKey`
 * single-key shape, pass the observed header value as `keyId`
 * alongside the expectation; with `keyResolver` the id is already
 * there. The HMAC path is unaffected: a `sha256=` signature has
 * no key id to bind and still verifies on its secret alone.
 * `verifyPayoutWebhookStrict` passes the option through unchanged.
 */
export function verifyPayoutWebhook(
  body: string | PayoutWebhookPayload,
  signature: string,
  secret: string | Buffer | undefined,
  opts: VerifyPayoutWebhookOptions = {},
): boolean {
  // A null/non-object options value is a caller bug (#1330): fail
  // closed before the unknown-key scan (which has nothing to scan on
  // a non-object) and before any secret is read.
  assertOptionsObject(opts, "cannot verify payout webhook");
  // Unknown option keys fail closed (#1273, see
  // VERIFY_PAYOUT_WEBHOOK_OPTION_FIELDS), checked before any secret is
  // read so a typo is reported as itself: a typo'd `maxAge` would
  // otherwise silently leave the freshness window unset while the
  // caller believes replays are bounded.
  assertNoUnknownPayoutWebhookOptions(
    opts,
    VERIFY_PAYOUT_WEBHOOK_OPTION_FIELDS,
    "cannot verify payout webhook",
  );
  const hasPositional = secret !== undefined;
  const hasSecrets = opts.secrets !== undefined;
  const hasPublicKey = opts.publicKey !== undefined;
  const hasKeyResolver = opts.keyResolver !== undefined;
  const hasKeyId = opts.keyId !== undefined;
  if (hasPositional && hasSecrets) {
    throw new Error(
      "cannot verify payout webhook: pass either 'secret' or 'secrets', not both",
    );
  }
  // Credential-shape exclusivity (backlog #1547, dual-credential
  // migration shape added by #1575): one verification path per call,
  // except the two dual shapes — a rotation list (`secrets`) composed
  // with one Ed25519 shape (`publicKey`, or `keyResolver` + `keyId`)
  // — which let a receiver migrating HMAC → Ed25519 accept either
  // scheme in a single call. The positional `secret` is the
  // single-secret legacy shape and does not compose: pairing it with
  // an Ed25519 shape is still a configuration error, mirroring the
  // secret/secrets rule above — a caller that passes both has not
  // chosen a path. `publicKey` and `keyResolver` are the same choice
  // made twice, so they exclude each other too, and a `keyId` with
  // no resolver to look it up in is meaningless.
  if (hasPositional && (hasPublicKey || hasKeyResolver)) {
    throw new Error(
      "cannot verify payout webhook: pass either a secret ('secret' or 'secrets') or a public key ('publicKey' or 'keyResolver'), not both",
    );
  }
  if (hasPublicKey && hasKeyResolver) {
    throw new Error(
      "cannot verify payout webhook: pass either 'publicKey' or 'keyResolver', not both",
    );
  }
  // Key-id binding (backlog #1618): a pinned expectation must name
  // a real id, exactly like `keyId` itself — an empty or non-string
  // value is a caller bug, reported up front before any verification.
  const hasExpectedKeyId = opts.expectedKeyId !== undefined;
  if (
    hasExpectedKeyId &&
    (typeof opts.expectedKeyId !== "string" || opts.expectedKeyId.length === 0)
  ) {
    throw new Error(
      "cannot verify payout webhook: expectedKeyId must be a non-empty string",
    );
  }
  // A `keyId` with no resolver to look it up in is meaningless —
  // except when combined with `publicKey` and `expectedKeyId`
  // (backlog #1618): then it is the observed header value the
  // binding is checked against, and the single key needs no lookup.
  // Without either a resolver or that binding there is nothing to
  // do with it, so it still throws rather than being silently
  // ignored.
  if (hasKeyId && !hasKeyResolver && !(hasPublicKey && hasExpectedKeyId)) {
    throw new Error(
      "cannot verify payout webhook: keyId requires keyResolver (or publicKey with expectedKeyId)",
    );
  }
  if (hasKeyId && (typeof opts.keyId !== "string" || opts.keyId.length === 0)) {
    throw new Error(
      "cannot verify payout webhook: keyId must be a non-empty string",
    );
  }
  if (hasPublicKey) {
    assertEd25519PublicKey(opts.publicKey, "cannot verify payout webhook");
  }
  if (hasKeyResolver && typeof opts.keyResolver !== "function") {
    throw new Error(
      "cannot verify payout webhook: keyResolver must be a function",
    );
  }
  let secrets: (string | Buffer)[] | undefined;
  if (hasSecrets) {
    if (!Array.isArray(opts.secrets)) {
      throw new Error(
        "cannot verify payout webhook: secrets must be a non-empty array",
      );
    }
    if (opts.secrets.length === 0) {
      throw new Error(
        "cannot verify payout webhook: secrets must be a non-empty array",
      );
    }
    opts.secrets.forEach((candidate, i) => {
      if (
        (typeof candidate !== "string" && !Buffer.isBuffer(candidate)) ||
        candidate.length === 0
      ) {
        throw new Error(
          `cannot verify payout webhook: secrets[${i}] must not be empty`,
        );
      }
    });
    secrets = opts.secrets;
  } else if (hasPositional) {
    if (
      (typeof secret !== "string" && !Buffer.isBuffer(secret)) ||
      secret.length === 0
    ) {
      throw new Error(
        "cannot verify payout webhook: signing secret must not be empty",
      );
    }
    secrets = [secret];
  } else if (!hasPublicKey && !hasKeyResolver) {
    throw new Error(
      "cannot verify payout webhook: a signing secret or public key is required (pass 'secret', 'secrets', 'publicKey', or 'keyResolver')",
    );
  }
  const maxAgeMs = opts.maxAgeMs;
  if (
    maxAgeMs !== undefined &&
    (typeof maxAgeMs !== "number" || !Number.isFinite(maxAgeMs) || maxAgeMs < 0)
  ) {
    throw new Error(
      `cannot verify payout webhook: maxAgeMs must be a finite non-negative number, got ${String(
        maxAgeMs,
      )}`,
    );
  }
  const maxFutureSkewMs = opts.maxFutureSkewMs;
  if (
    maxFutureSkewMs !== undefined &&
    (typeof maxFutureSkewMs !== "number" ||
      !Number.isFinite(maxFutureSkewMs) ||
      maxFutureSkewMs < 0)
  ) {
    throw new Error(
      `cannot verify payout webhook: maxFutureSkewMs must be a finite non-negative number, got ${String(
        maxFutureSkewMs,
      )}`,
    );
  }
  const requireEventId = opts.requireEventId;
  if (
    requireEventId !== undefined &&
    typeof requireEventId !== "boolean"
  ) {
    throw new Error(
      `cannot verify payout webhook: requireEventId must be a boolean, got ${String(
        requireEventId,
      )}`,
    );
  }
  let nowMs = Date.now();
  if (opts.now !== undefined) {
    nowMs = new Date(opts.now).getTime();
    if (Number.isNaN(nowMs)) {
      throw new Error(
        "cannot verify payout webhook: invalid 'now' timestamp",
      );
    }
  }
  // The signature carries its scheme as a prefix (backlog #1547):
  // `sha256=<hex>` is the HMAC path, `ed25519=<base64>` the
  // Ed25519 path. Anything else is malformed and fails closed as
  // `false` before the body is even canonicalized — a hostile input
  // can never turn verification into an unhandled exception. A
  // non-string signature is hostile input, not a signature: a
  // `Symbol` throws inside `RegExp.exec` (its ToString coercion)
  // and an object with a throwing `toString` escapes the same way,
  // so reject before any regex work (backlog #1556 — the same hole
  // escrow #1552 fixed in `verifySettlementWebhook`).
  if (typeof signature !== "string") return false;
  const hmacMatch = /^sha256=([0-9a-f]{64})$/.exec(signature);
  const edMatch = /^ed25519=([A-Za-z0-9+/]+={0,2})$/.exec(signature);
  if (hmacMatch === null && edMatch === null) return false;
  // An object body that cannot be canonicalized (BigInt values,
  // non-finite numbers, `undefined` values, circular references)
  // can never have produced a matching signature: fail closed as
  // `false`, never throw. `canonicalJson` throws on those shapes
  // (a circular reference exhausts the stack as a `RangeError`),
  // so the catch must be untyped. A `toJSON` on the body is ignored
  // by the recursive walk — only own enumerable keys are read — so
  // a hostile one cannot smuggle bytes in or throw out. String
  // bodies bypass serialization entirely and are unaffected.
  let bodyString: string;
  if (typeof body === "string") {
    bodyString = body;
  } else {
    try {
      bodyString = canonicalJson(body);
    } catch {
      return false;
    }
  }
  // Each candidate is compared in constant time; the first match wins.
  // timingSafeEqual throws on length mismatch; a forged 64-hex string that
  // decodes short (never, given the regex) or long is simply a failure.
  // In a dual-credential call (backlog #1575) both an HMAC list and an
  // Ed25519 key are present, but the prefix above already selected the
  // one path to attempt — no second attempt is made, so the gates
  // below still run exactly once, after whichever path matched.
  let signatureMatches = false;
  if (edMatch !== null) {
    // Ed25519 path (backlog #1547): resolve the public key — the
    // caller-supplied key, or the resolver looked up by the `keyId`
    // from the `X-Key-Id` header. An unresolvable key (unknown id,
    // missing id, bad resolver return) fails closed as `false`,
    // exactly like a malformed signature. The base64 must decode to
    // a 64-byte Ed25519 signature: a shorter/longer decode fails
    // closed instead of throwing inside `crypto.verify`.
    const publicKey = resolveEd25519PublicKey(
      opts.publicKey,
      opts.keyResolver,
      opts.keyId,
    );
    if (publicKey !== undefined) {
      const signatureBytes = Buffer.from(edMatch[1]!, "base64");
      if (signatureBytes.length === 64) {
        try {
          signatureMatches = cryptoVerify(
            null,
            Buffer.from(bodyString, "utf8"),
            publicKey,
            signatureBytes,
          );
        } catch {
          signatureMatches = false;
        }
      }
    }
  } else if (hmacMatch !== null && secrets !== undefined) {
    // HMAC path: unchanged. When the caller verified with a public
    // key only, there is no HMAC secret to compare against, so an
    // `sha256=` signature fails closed here (a scheme/credential
    // mismatch is a verification failure, never an exception).
    const actual = Buffer.from(hmacMatch[1]!, "hex");
    for (const candidate of secrets) {
      const expected = Buffer.from(
        createHmac("sha256", candidate).update(bodyString, "utf8").digest(),
      );
      if (
        expected.length === actual.length &&
        timingSafeEqual(expected, actual)
      ) {
        signatureMatches = true;
        break;
      }
    }
  }
  if (!signatureMatches) return false;
  // Key-id binding (backlog #1618): only after the signature
  // matched, and only on the Ed25519 path — an HMAC signature has
  // no key id to bind, so `expectedKeyId` leaves the HMAC path
  // untouched. A webhook whose `keyId` differs from the pinned
  // expectation (or that arrived without one) is rejected even
  // though its signature verifies under another registered key:
  // without this pin, a sender holding two registered keys could
  // have either one accepted, and the receiver could not tell
  // which key actually signed. The check compares the observed
  // header value (`opts.keyId`), not the key the resolver
  // returned — the resolver already ran on that same id.
  if (
    opts.expectedKeyId !== undefined &&
    edMatch !== null &&
    opts.keyId !== opts.expectedKeyId
  ) {
    return false;
  }
  // The eventId gate is orthogonal to secret rotation and freshness and
  // runs only after the signature matched: forgeries fail above, never here.
  if (requireEventId && !payloadHasEventId(body)) return false;
  // Freshness runs only after the signature matched: forgeries fail above,
  // never here, and unauthenticated bodies are never timestamp-parsed.
  if (maxAgeMs === undefined && maxFutureSkewMs === undefined) return true;
  return payloadFreshEnough(body, maxAgeMs, maxFutureSkewMs, nowMs);
}

/**
 * Default `maxAgeMs` (5 minutes) for {@link verifyPayoutWebhookStrict}.
 * A legitimately-signed payload older than this is rejected unless the
 * caller explicitly overrides the window.
 */
export const STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS = 300_000;

/**
 * Default `maxFutureSkewMs` (60 seconds) for
 * {@link verifyPayoutWebhookStrict}. A legitimately-signed payload whose
 * `at` lies further in the future than this is rejected unless the
 * caller explicitly overrides the window.
 */
export const STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS = 60_000;

/**
 * Strict payout webhook verification (backlog #1427): the recommended
 * receiver path. It is {@link verifyPayoutWebhook} with all three
 * opt-in gates switched on by default, in one call:
 *
 * - `maxAgeMs` defaults to {@link STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS}
 *   (5 minutes): a legitimately-signed payload older than that returns
 *   `false`, so a captured webhook cannot be replayed indefinitely.
 * - `maxFutureSkewMs` defaults to
 *   {@link STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS} (60 seconds): a
 *   legitimately-signed payload issued further in the future returns
 *   `false`, so a fast sender clock cannot open a near-unbounded
 *   replay window.
 * - `requireEventId` defaults to `true`: a signed payload without a
 *   usable `eventId` returns `false`, so the receiver always has a key
 *   to deduplicate on (`PayoutEventDedupe`).
 *
 * Every default is overridable per field: pass an explicit `maxAgeMs`
 * (e.g. one hour accepts a 10-minute-old payload), `maxFutureSkewMs`,
 * or `requireEventId: false` and that value is used instead. An
 * explicit `undefined` for a window field means "use the strict
 * default", exactly like omitting it — except for one combination,
 * which is a caller configuration error that throws: explicitly
 * passing `maxAgeMs: undefined` (or `maxFutureSkewMs: undefined`)
 * together with `requireEventId: false` would strip two of the
 * three gates at once, so strict refuses to be quietly downgraded
 * back toward signature-only verification (`cannot verify payout
 * webhook (strict): maxAgeMs must not be explicitly disabled while
 * requireEventId is false …`, mirrored for `maxFutureSkewMs`). The
 * same applies when both windows are explicitly disabled that way.
 *
 * Nothing else changes: the signature is still checked first (a
 * forgery never reaches the gates), unknown option keys and illegal
 * values still throw the same `verifyPayoutWebhook` configuration
 * errors, secret rotation via `{ secrets }` still composes, dual
 * credentials (`{ secrets, publicKey }` / `{ secrets, keyResolver,
 * keyId }`, backlog #1575) compose unchanged with the same three
 * gates applied once after whichever path matched, and the
 * legacy `verifyPayoutWebhook()` defaults are untouched — receivers
 * that already rely on signature-only verification keep verifying
 * exactly as before. Strict is defense-in-depth only: receivers MUST
 * still deduplicate on `eventId` after a successful verify.
 */
export function verifyPayoutWebhookStrict(
  body: string | PayoutWebhookPayload,
  signature: string,
  secret: string | Buffer | undefined,
  opts: VerifyPayoutWebhookOptions = {},
): boolean {
  // A null/non-object options value is a caller bug: fail closed with
  // the same configuration error `verifyPayoutWebhook` raises, never a
  // bare `TypeError` from the `"maxAgeMs" in opts` check below.
  assertOptionsObject(opts, "cannot verify payout webhook (strict)");
  // Downgrade guard: explicitly disabling either freshness window
  // while also switching the eventId gate off strips two of the
  // three strict gates at once. Refuse it as a configuration error
  // rather than silently verifying a payload strict was asked to
  // bound. The `maxAgeMs` leg is checked first, so disabling both
  // windows at once still reports the `maxAgeMs` error.
  if (
    "maxAgeMs" in opts &&
    opts.maxAgeMs === undefined &&
    opts.requireEventId === false
  ) {
    throw new Error(
      "cannot verify payout webhook (strict): maxAgeMs must not be explicitly disabled while requireEventId is false; strict verification cannot be downgraded to signature-only",
    );
  }
  if (
    "maxFutureSkewMs" in opts &&
    opts.maxFutureSkewMs === undefined &&
    opts.requireEventId === false
  ) {
    throw new Error(
      "cannot verify payout webhook (strict): maxFutureSkewMs must not be explicitly disabled while requireEventId is false; strict verification cannot be downgraded to signature-only",
    );
  }
  return verifyPayoutWebhook(body, signature, secret, {
    ...opts,
    maxAgeMs: opts.maxAgeMs ?? STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
    maxFutureSkewMs:
      opts.maxFutureSkewMs ?? STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
    requireEventId: opts.requireEventId ?? true,
  });
}

/**
 * Fail-closed `eventId` presence gate for the opt-in `requireEventId`
 * check.
 *
 * String bodies are JSON-parsed to read `eventId`; unparseable bodies,
 * a missing key, a non-string value, or an empty string all return
 * `false` (never throw). The signature is already verified by the
 * caller, so this only answers "is there a usable dedupe key".
 */
function payloadHasEventId(body: string | PayoutWebhookPayload): boolean {
  let eventId: unknown;
  if (typeof body === "string") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return false;
    }
    // A JSON string's `.eventId` is undefined; `typeof` below rejects
    // it before anything else. Same for null/numbers.
    eventId = (parsed as { eventId?: unknown } | null)?.eventId;
  } else {
    // A `null` body canonicalizes to the string `"null"` (by design),
    // so a legitimately signed `"null"` body reaches this gate: read
    // through `?.` exactly like the string path, or the read throws a
    // bare `TypeError` instead of failing closed (backlog #1556 — the
    // same hole escrow #1552 fixed with `?.` reads).
    eventId = (body as { eventId?: unknown } | null)?.eventId;
  }
  return typeof eventId === "string" && eventId.length > 0;
}

/**
 * Fail-closed freshness gate over `payload.at`.
 *
 * String bodies are JSON-parsed to read `at`; unparseable bodies, missing
 * `at`, or non-parseable timestamps all return `false` (never throw)
 * whenever either window bound is configured.
 * Each boundary is inclusive: `now - at <= maxAgeMs` passes when
 * `maxAgeMs` is set, and `at - now <= maxFutureSkewMs` passes when
 * `maxFutureSkewMs` is set. An unset bound never rejects: with no
 * `maxFutureSkewMs`, a future `at` (negative age) always passes, and
 * with no `maxAgeMs`, an old `at` always passes.
 */
function payloadFreshEnough(
  body: string | PayoutWebhookPayload,
  maxAgeMs: number | undefined,
  maxFutureSkewMs: number | undefined,
  nowMs: number,
): boolean {
  let at: unknown;
  if (typeof body === "string") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return false;
    }
    // A JSON string's `.at` is String#at (a function); the `typeof` check
    // below rejects it before Date.parse ever sees it. Same for null.
    at = (parsed as { at?: unknown } | null)?.at;
  } else {
    // A `null` body canonicalizes to `"null"` and can reach this gate
    // with a valid signature: read through `?.` exactly like the
    // string path, or the read throws a bare `TypeError` instead of
    // failing closed (backlog #1556).
    at = (body as { at?: unknown } | null)?.at;
  }
  const atMs = typeof at === "string" ? Date.parse(at) : Number.NaN;
  if (Number.isNaN(atMs)) return false;
  if (maxAgeMs !== undefined && nowMs - atMs > maxAgeMs) return false;
  if (maxFutureSkewMs !== undefined && atMs - nowMs > maxFutureSkewMs) {
    return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Receiver-side eventId deduplication                                 */
/* ------------------------------------------------------------------ */

/** Options for {@link PayoutEventDedupe}. All fields optional. */
export interface PayoutEventDedupeOptions {
  /**
   * Milliseconds a recorded `eventId` stays deduplicated. An id seen
   * again while `now - firstSeenAt < ttlMs` is a duplicate; at exactly
   * `ttlMs` the record has expired and the id counts as unseen again
   * (the same boundary rule as the sibling rfc9421 `ReplayCache`).
   * Defaults to 3_600_000 (1 hour). Must be a finite number > 0.
   * Pick a TTL at least as long as the longest window in which the
   * sender (or a fan-out retry) can re-deliver the same event — the
   * delivery layer's retry horizon, not the freshness window.
   */
  ttlMs?: number;
  /**
   * Maximum number of `eventId`s tracked. When a new id needs room,
   * expired entries are reclaimed first, then the least recently seen
   * entry is evicted (LRU). Defaults to 10_000 (aligned with the
   * sibling `ReplayCache`). Must be a positive integer.
   */
  maxEntries?: number;
  /**
   * Clock source (milliseconds since the epoch). Defaults to
   * `Date.now`. Inject a fake clock for deterministic tests. It
   * must return a finite number of milliseconds since the epoch:
   * a non-finite reading throws a configuration `Error` from any
   * method that reads the clock, instead of silently reopening
   * the deduplication window (backlog #1290).
   */
  now?: () => number;
}

/**
 * Observability snapshot of a {@link PayoutEventDedupe}.
 *
 * - `size`: live (unexpired) entries tracked, computed against the
 *   dedupe's injected clock — same reading as the `size` getter.
 * - `hits`: `checkAndRecord` calls where the id was already seen
 *   within the TTL (i.e. duplicates).
 * - `misses`: `checkAndRecord` calls where the id was unseen and got
 *   recorded (including an id whose previous record had expired —
 *   expiry means "unseen").
 * - `evictions`: entries dropped while making room for a new entry —
 *   both expired-entry reclamation and LRU eviction count. The
 *   delete+re-record of an expired id inside `checkAndRecord` is part
 *   of the miss path and is *not* an eviction.
 *
 * Counters reset to zero on `clear()`.
 */
export interface PayoutEventDedupeStats {
  size: number;
  hits: number;
  misses: number;
  evictions: number;
}

/**
 * Serializable snapshot of a {@link PayoutEventDedupe}, produced by
 * `exportSnapshot()` and consumed by `PayoutEventDedupe.restore()`.
 *
 * - `v`: snapshot format version. Only `1` exists; `restore` rejects
 *   any other value (including a missing `v`) instead of guessing.
 * - `entries`: `[eventId, seenAtMs]` pairs in LRU order (least
 *   recently seen first). `seenAtMs` is a millisecond timestamp in the
 *   same unit as `PayoutEventDedupeOptions.now` — the original
 *   first-seen time, *not* the export time, so a restored id keeps
 *   counting down its original TTL instead of getting a fresh window.
 *   Only entries still live at export time are included.
 *
 * The observability counters (`hits`/`misses`/`evictions`) are *not*
 * part of the snapshot: a restored dedupe starts them at zero.
 *
 * The snapshot is plain JSON data (`JSON.stringify` it to persist
 * it), but it is not a shared store: two processes restoring the same
 * snapshot afterwards diverge, and ids recorded by one are invisible
 * to the other. Multi-instance deployments still need shared storage.
 */
export interface PayoutEventDedupeSnapshot {
  v: 1;
  entries: Array<[eventId: string, seenAtMs: number]>;
}

/**
 * Integrity-protected form of a {@link PayoutEventDedupeSnapshot},
 * produced by `PayoutEventDedupe.exportSignedSnapshot(secret)` and
 * consumed by `PayoutEventDedupe.restoreSignedSnapshot(envelope,
 * secret, opts?)` (see those methods for the exact contract). Same
 * envelope shape as the sibling escrow-state-machine-ts
 * `SettlementEventDedupe` signed snapshot
 * (`SettlementEventDedupeSignedSnapshotEnvelope`) and the rfc9421
 * `ReplayCache` signed snapshot
 * (`ReplayCacheSignedSnapshotEnvelope`).
 *
 * - `v`: envelope format version. Only `1` exists; restore rejects
 *   any other value (including a missing `v`) instead of guessing.
 * - `snapshot`: the wrapped {@link PayoutEventDedupeSnapshot},
 *   exactly as `exportSnapshot()` produces it (live ids only, with
 *   their original first-seen timestamps).
 * - `mac`: lowercase hex HMAC-SHA256 over the canonical JSON of
 *   `snapshot` (object keys sorted recursively, array order
 *   preserved) under the caller's secret — or, when `expiresAt`
 *   is present, over the canonical JSON of
 *   `{ expiresAt, snapshot }`, so the expiry timestamp is inside
 *   the MAC coverage and cannot be extended without the secret.
 * - `expiresAt`: optional canonical ISO-8601 UTC timestamp. When
 *   present the envelope restores only while `now <= expiresAt`
 *   (`now > expiresAt` is expired, checked after the MAC so a
 *   tampered `expiresAt` fails as a MAC mismatch first); absent
 *   means the envelope never expires, exactly as before this
 *   field existed — envelopes exported without it verify
 *   unchanged.
 *
 * The envelope carries no secret: the secret is caller configuration,
 * never persisted in the envelope, and the same secret must be
 * supplied at restore time. An envelope with any other field is
 * rejected, so a caller cannot smuggle extra data (including a
 * secret) past restore. The MAC is integrity protection only — it
 * proves the snapshot was not rewritten by anyone without the
 * secret — not confidentiality: the eventIds inside are not secrets
 * (they are wire-visible values from signed webhooks), and the
 * envelope itself is plain JSON. A caller that needs the snapshot
 * kept private must encrypt it separately; this envelope does not.
 */
export interface PayoutEventDedupeSignedSnapshotEnvelope {
  v: 1;
  snapshot: PayoutEventDedupeSnapshot;
  expiresAt?: string;
  mac: string;
}

/**
 * Canonical JSON for snapshot MACing: object keys sorted
 * recursively (so a JSON round-trip that reorders keys still
 * verifies), array order preserved (reordering entries would change
 * which id wins a duplicate, so it must change the MAC), and
 * primitives via `JSON.stringify`. A non-JSON value (notably
 * `undefined`, which `JSON.stringify` would silently drop) throws
 * instead of being silently normalized — a MAC computed over a
 * silently altered document would be worse than no MAC.
 * Same semantics as the sibling escrow `SettlementEventDedupe`
 * signed snapshot's canonical form, and as the payload-signing
 * `canonicalJson` above (same shape, different error context:
 * snapshot MACing here, webhook signing there).
 */
function canonicalJsonForSnapshot(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error(
        "PayoutEventDedupe: cannot canonicalize a non-finite number for snapshot signing",
      );
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJsonForSnapshot(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJsonForSnapshot(record[key])}`)
      .join(",")}}`;
  }
  throw new Error(
    `PayoutEventDedupe: cannot canonicalize a non-JSON value of type ${typeof value} for snapshot signing`,
  );
}

/**
 * Canonical ISO-8601 UTC timestamp check: a string that
 * `Date.parse` accepts and that round-trips through
 * `new Date(ms).toISOString()` unchanged. Same rule as the
 * `TaskLifecycle` module's `isCanonicalIso` — a loose date string
 * must never become an envelope expiry, because an ambiguous
 * expiry is a silently wrong one.
 */
function isCanonicalIsoTimestamp(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const ms = Date.parse(s);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === s;
}

/**
 * Options for `exportSignedSnapshot(secret, opts?)` on
 * `PayoutEventDedupe` and `PayoutWebhookOutbox` (backlog #1076):
 * an optional expiry for the envelope. Exactly one of
 * `expiresAt` / `maxAgeMs` may be set; `now` is only used with
 * `maxAgeMs`. The resolved timestamp is written into the envelope
 * and covered by its MAC, so it cannot be extended without the
 * secret. An envelope exported with neither option never expires.
 */
export interface SignedSnapshotExportOptions {
  /**
   * Absolute expiry for the envelope, a canonical ISO-8601 UTC
   * timestamp string (`new Date(ms).toISOString()` form — exactly
   * what `Date.parse` round-trips). Mutually exclusive with
   * `maxAgeMs`.
   */
  expiresAt?: string;
  /**
   * Relative expiry in milliseconds from `now` (below): the
   * envelope's `expiresAt` is set to
   * `new Date(now + maxAgeMs).toISOString()`. Mutually exclusive
   * with `expiresAt`. Must be a positive finite number.
   */
  maxAgeMs?: number;
  /**
   * Clock override (milliseconds since the epoch) used only with
   * `maxAgeMs` to compute `expiresAt`; defaults to `Date.now()`.
   * Inject a fixed time for deterministic tests. Supplying it
   * without `maxAgeMs` is a configuration error — there is nothing
   * for it to compute.
   */
  now?: number;
}

/**
 * Resolve the `expiresAt` for a signed snapshot export from
 * `SignedSnapshotExportOptions`: `expiresAt` must already be a
 * canonical ISO-8601 UTC string, `maxAgeMs` must be a positive
 * finite number and is resolved against `now` (default
 * `Date.now()`), the two are mutually exclusive, and `now`
 * without `maxAgeMs` is a configuration error. Returns
 * `undefined` when the caller set neither (no expiry). `label`
 * is the owning class name, used to prefix the error messages.
 */
function resolveSignedSnapshotExpiresAt(
  opts: SignedSnapshotExportOptions | undefined,
  label: string,
): string | undefined {
  if (opts === undefined) return undefined;
  if (typeof opts !== "object" || opts === null || Array.isArray(opts))
    throw new Error(
      `${label}: exportSignedSnapshot options must be an object`,
    );
  const { expiresAt, maxAgeMs, now } = opts;
  if (expiresAt !== undefined && maxAgeMs !== undefined)
    throw new Error(
      `${label}: exportSignedSnapshot options must not combine expiresAt and maxAgeMs`,
    );
  if (now !== undefined && maxAgeMs === undefined)
    throw new Error(
      `${label}: exportSignedSnapshot option now is only used with maxAgeMs`,
    );
  if (
    now !== undefined &&
    (typeof now !== "number" || !Number.isFinite(now))
  )
    throw new Error(
      `${label}: exportSignedSnapshot option now must be a finite number of milliseconds since the epoch`,
    );
  if (expiresAt !== undefined) {
    if (!isCanonicalIsoTimestamp(expiresAt))
      throw new Error(
        `${label}: exportSignedSnapshot option expiresAt must be a canonical ISO-8601 UTC timestamp string`,
      );
    return expiresAt;
  }
  if (maxAgeMs !== undefined) {
    if (
      typeof maxAgeMs !== "number" ||
      !Number.isFinite(maxAgeMs) ||
      maxAgeMs <= 0
    )
      throw new Error(
        `${label}: exportSignedSnapshot option maxAgeMs must be a positive finite number`,
      );
    return new Date((now ?? Date.now()) + maxAgeMs).toISOString();
  }
  return undefined;
}

/**
 * Read and validate an envelope's `expiresAt` field (backlog
 * #1076): absent means no expiry; present must be a canonical
 * ISO-8601 UTC timestamp string, anything else fails the envelope
 * before the MAC is even computed. `label` is only used by the
 * callers' own error text — this helper reports through `fail`.
 */
function signedSnapshotExpiresAt(
  record: Record<string, unknown>,
  fail: (detail: string) => never,
): string | undefined {
  const raw: unknown = record.expiresAt;
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || !isCanonicalIsoTimestamp(raw))
    fail("expiresAt must be a canonical ISO-8601 UTC timestamp string");
  return raw;
}

/**
 * Resolve the clock (milliseconds since the epoch) for a signed
 * snapshot expiry check from a restore options object's `now`
 * clock function (default `Date.now`). Mirrors the constructor's
 * `now must be a function` validation so a bad clock fails with a
 * configuration error, not a `TypeError`, before any snapshot
 * parsing.
 */
function signedSnapshotRestoreNow(
  nowOpt: (() => number) | undefined,
  label: string,
): number {
  if (nowOpt === undefined) return Date.now();
  if (typeof nowOpt !== "function")
    throw new Error(
      `${label}: invalid signed snapshot envelope: restore option now must be a function`,
    );
  const now = nowOpt();
  if (typeof now !== "number" || !Number.isFinite(now))
    throw new Error(
      `${label}: invalid signed snapshot envelope: restore option now must return a finite number of milliseconds since the epoch`,
    );
  return now;
}

/**
 * Fail-closed expiry check for a signed snapshot envelope
 * (backlog #1076), run after the MAC verifies and before any
 * snapshot parsing: an envelope is expired only when
 * `now > Date.parse(expiresAt)` — restoring at exactly
 * `expiresAt` still succeeds, the same inclusive boundary the
 * payout webhook freshness window uses
 * (`now - at > maxAgeMs` fails).
 */
function assertSignedSnapshotNotExpired(
  expiresAt: string | undefined,
  now: number,
  label: string,
): void {
  if (expiresAt !== undefined && now > Date.parse(expiresAt))
    throw new Error(
      `${label}: signed snapshot envelope expired at ${expiresAt}`,
    );
}

/**
 * Validate a signed-snapshot secret and return its bytes. A secret
 * is a non-empty string (UTF-8) or a non-empty `Buffer` — the same
 * input shapes as the sibling escrow `SettlementEventDedupe` helper,
 * and deliberately without a length floor: this MAC is integrity
 * protection for a list of already wire-visible eventIds, and the
 * backlog contract for this helper rejects only an empty secret, so
 * a shorter caller secret is the caller's risk to take (use a long
 * random secret; the envelope never records how long it was). An
 * empty or wrongly typed secret is a caller-configuration error,
 * thrown before any store state is touched.
 */
function signedSnapshotSecretBytes(secret: unknown): Buffer {
  if (typeof secret === "string") {
    if (secret.length === 0)
      throw new Error(
        "PayoutEventDedupe: signed snapshot secret must not be empty",
      );
    return Buffer.from(secret, "utf8");
  }
  if (Buffer.isBuffer(secret)) {
    if (secret.length === 0)
      throw new Error(
        "PayoutEventDedupe: signed snapshot secret must not be empty",
      );
    return secret;
  }
  throw new Error(
    `PayoutEventDedupe: signed snapshot secret must be a non-empty string or Buffer, got ${typeof secret}`,
  );
}

/**
 * HMAC-SHA256 (hex) over the canonical JSON of a snapshot — or,
 * when `expiresAt` is present, over the canonical JSON of
 * `{ expiresAt, snapshot }`, so the expiry timestamp is inside the
 * MAC coverage and cannot be extended without the secret. Envelopes
 * without `expiresAt` MAC exactly as before, so envelopes exported
 * before this field existed still verify.
 */
function computeSnapshotMac(
  snapshot: PayoutEventDedupeSnapshot,
  secretBytes: Buffer,
  expiresAt?: string,
): string {
  const macInput =
    expiresAt === undefined ? snapshot : { expiresAt, snapshot };
  return createHmac("sha256", secretBytes)
    .update(canonicalJsonForSnapshot(macInput), "utf8")
    .digest("hex");
}

/**
 * Receiver-side deduplication store for payout webhook `eventId`s.
 *
 * `verifyPayoutWebhook`'s freshness window is only defense-in-depth:
 * its docs require receivers to deduplicate on `eventId`, because a
 * retried (or fanned-out) delivery re-POSTs the same logical event
 * with the same `eventId`. This class is that deduplication step, so
 * receivers no longer hand-roll a `Map` with ad-hoc TTL/capacity/clock
 * choices. It follows the same paradigm as the sibling
 * rfc9421-signing-demo `ReplayCache` (TTL + LRU, injectable clock,
 * `hits`/`misses`/`evictions` observability).
 *
 * Usage — after the signature (and any freshness window) verifies:
 *
 * ```ts
 * const dedupe = new PayoutEventDedupe();
 * if (dedupe.checkAndRecord(payload.eventId)) {
 *   // duplicate delivery: acknowledge it, do not pay out twice
 * }
 * ```
 *
 * Honest scope: this is a single-process, in-memory store. Two
 * receiver processes each keep their own store and cannot see each
 * other's records. A single process *can* carry its recorded ids
 * across its own restart: `exportSnapshot()` before shutdown and
 * `PayoutEventDedupe.restore()` at startup (see
 * {@link PayoutEventDedupeSnapshot}) — but that covers only the
 * process that saved the snapshot, never a fleet. The unsigned
 * snapshot is trusted configuration: anyone who can rewrite the
 * persisted file can delete a consumed id or inject a forged one.
 * When the persisted file is not fully trusted, use the signed
 * envelope instead — `exportSignedSnapshot(secret)` /
 * `restoreSignedSnapshot(envelope, secret)` (see
 * {@link PayoutEventDedupeSignedSnapshotEnvelope}). A deployment with
 * multiple receiver processes must deduplicate over shared storage
 * (a database unique constraint, Redis, …) instead. Within one
 * process the store is exact: an id is a duplicate if and only if
 * it was recorded within the TTL and has not since been evicted.
 */
export class PayoutEventDedupe {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly clock: () => number;
  /** eventId -> first-seen-at (ms). Insertion order = LRU order. */
  private readonly seenAt = new Map<string, number>();
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(opts: PayoutEventDedupeOptions = {}) {
    // A null/non-object options value is a caller bug (#1330): fail
    // closed before any field is read, never as `Cannot read
    // properties of null (reading 'ttlMs')`. `restore()` /
    // `fromSnapshot()` inherit this guard through this constructor.
    assertOptionsObject(opts, "PayoutEventDedupe");
    const ttlMs = opts.ttlMs ?? 3_600_000;
    const maxEntries = opts.maxEntries ?? 10_000;
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new Error(
        "PayoutEventDedupe: ttlMs must be a positive finite number",
      );
    }
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error(
        "PayoutEventDedupe: maxEntries must be a positive integer",
      );
    }
    if (opts.now !== undefined && typeof opts.now !== "function") {
      throw new Error("PayoutEventDedupe: now must be a function");
    }
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.clock = opts.now ?? Date.now;
  }

  /**
   * Resolve the "now" for one clock read, fail-closed (backlog
   * #1290, same contract as the sibling escrow `SettlementEventDedupe`
   * `resolveNow` #1289 and the rfc9421 `ReplayCache` `resolveNow`
   * #1288): an explicit `now` wins over the injected clock, and
   * either value must be a finite number of milliseconds since the
   * epoch. A non-finite reading throws a configuration `Error`
   * before any store state is read or written, so a bad clock can
   * never silently reopen the deduplication window — `NaN` would
   * make `t - prev < ttlMs` false for every recorded id, and an
   * `Infinity` reading would make every id look live forever.
   * `prune(t)` only ever receives a value resolved here.
   */
  private resolveNow(now?: number): number {
    if (now !== undefined) {
      if (typeof now !== "number" || !Number.isFinite(now)) {
        throw new Error(
          `PayoutEventDedupe: now must be a finite number of milliseconds since the epoch, got ${String(now)}`,
        );
      }
      return now;
    }
    const t = this.clock();
    if (typeof t !== "number" || !Number.isFinite(t)) {
      throw new Error(
        `PayoutEventDedupe: clock must return a finite number of milliseconds since the epoch, got ${String(t)}`,
      );
    }
    return t;
  }

  /**
   * Atomically check-and-record an `eventId`: returns `true` when the
   * id was already recorded within the TTL — i.e. this delivery is a
   * duplicate/replay, the same "true = is a replay" contract as the
   * rfc9421 `NonceStore.check` — otherwise records the id and returns
   * `false` (first sighting; process the event).
   *
   * Expired entries are treated as unseen and re-recorded with a fresh
   * timestamp. On a duplicate hit the entry's LRU recency is refreshed
   * but its original first-seen timestamp is kept, so repeated
   * duplicates cannot extend the deduplication window.
   *
   * An empty or non-string `eventId` is a caller bug and throws —
   * silently accepting it would disable deduplication for exactly the
   * malformed deliveries that need it most. An `eventId` longer than
   * {@link MAX_EVENT_ID_LENGTH} characters throws the same way: a
   * caller-injected id that long would be written verbatim into the
   * dedupe's memory keys and any persisted snapshot, and this
   * library never mints one (the default derivation is bounded by
   * the same cap, backlog #1426).
   */
  checkAndRecord(eventId: string): boolean {
    if (typeof eventId !== "string" || eventId.length === 0) {
      throw new Error(
        "PayoutEventDedupe: eventId must be a non-empty string",
      );
    }
    if (eventId.length > MAX_EVENT_ID_LENGTH) {
      throw new Error(
        `PayoutEventDedupe: eventId must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${eventId.length}`,
      );
    }
    const t = this.resolveNow();
    const prev = this.seenAt.get(eventId);
    if (prev !== undefined) {
      if (t - prev < this.ttlMs) {
        // Refresh LRU recency (delete + re-insert moves it to the
        // tail) while keeping the original first-seen timestamp.
        this.seenAt.delete(eventId);
        this.seenAt.set(eventId, prev);
        this.hits++;
        return true; // duplicate
      }
      // Expired: drop and fall through to re-record with a fresh
      // timestamp. This is the miss path (an expired record means
      // "unseen"), not an eviction.
      this.seenAt.delete(eventId);
    }
    this.prune(t);
    this.seenAt.set(eventId, t);
    this.misses++;
    return false;
  }

  /**
   * Read-only probe: returns `true` when the `eventId` was already
   * recorded within the TTL, `false` otherwise — without recording
   * anything.
   *
   * Unlike `checkAndRecord`, this never mutates the store: an unseen
   * id is not recorded (a later `checkAndRecord` still sees it as
   * first-seen), a seen id's LRU recency is not refreshed, expired
   * entries are treated as unseen without triggering reclamation (an
   * expired entry is left in place for the next recording call to
   * reclaim, exactly as the sibling rfc9421 `ReplayCache.has()`
   * leaves it), and the observability counters (`hits`/`misses`/
   * `evictions`) are untouched. Use it for the check-before-verify
   * flow — e.g. logging or metrics on whether an `eventId` was seen
   * before spending the signature verification — where the probe
   * itself must not turn an unverified delivery into a recorded id
   * (a forged delivery probed through `checkAndRecord` would make
   * the later genuine delivery look like a duplicate).
   *
   * Accepts an explicit `now` (milliseconds since the epoch) like
   * the injected clock; defaults to the dedupe's clock. The TTL
   * boundary matches `checkAndRecord`: an id seen exactly `ttlMs`
   * ago counts as expired. An empty, non-string, or overlong
   * (longer than {@link MAX_EVENT_ID_LENGTH}) `eventId` throws a
   * configuration `Error`, the same caliber as `checkAndRecord`.
   * A non-finite explicit `now` — or a non-finite injected-clock
   * reading — throws the same way instead of reporting the id as
   * unseen: with `NaN`, `t - prev < ttlMs` is false for every
   * recorded id, so the probe would silently lie.
   *
   * Mirrors escrow's `SettlementEventDedupe.has` (backlog #1176).
   */
  has(eventId: string, now?: number): boolean {
    if (typeof eventId !== "string" || eventId.length === 0) {
      throw new Error(
        "PayoutEventDedupe: eventId must be a non-empty string",
      );
    }
    if (eventId.length > MAX_EVENT_ID_LENGTH) {
      throw new Error(
        `PayoutEventDedupe: eventId must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${eventId.length}`,
      );
    }
    const t = this.resolveNow(now);
    const prev = this.seenAt.get(eventId);
    if (prev === undefined) return false;
    return t - prev < this.ttlMs;
  }

  /**
   * Number of live (unexpired) entries tracked, computed against the
   * dedupe's injected clock.
   */
  get size(): number {
    const t = this.resolveNow();
    let n = 0;
    for (const at of this.seenAt.values()) if (t - at < this.ttlMs) n++;
    return n;
  }

  /** Drop all tracked ids and reset the observability counters. */
  clear(): void {
    this.seenAt.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  /**
   * Point-in-time observability snapshot (see
   * {@link PayoutEventDedupeStats}). The returned object is a fresh
   * copy — mutating it does not affect the store.
   */
  stats(): PayoutEventDedupeStats {
    return {
      size: this.size,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }

  /**
   * Export the live recorded ids as a detached, JSON-serializable
   * {@link PayoutEventDedupeSnapshot}: persist it before a restart
   * and pass it to `PayoutEventDedupe.restore()` at startup so the
   * restart does not reopen the deduplication window for ids seen
   * inside their TTL — exactly when a deploy or scale-out would
   * otherwise let a payout event be recorded twice.
   *
   * Entries already expired against this dedupe's clock are excluded.
   * The returned object (including every entry pair) is a fresh copy —
   * mutating it does not affect this store.
   */
  exportSnapshot(): PayoutEventDedupeSnapshot {
    const t = this.resolveNow();
    const entries: Array<[string, number]> = [];
    for (const [eventId, at] of this.seenAt) {
      if (t - at < this.ttlMs) entries.push([eventId, at]);
    }
    return { v: 1, entries };
  }

  /**
   * Export the current snapshot wrapped in an HMAC-signed envelope
   * (see {@link PayoutEventDedupeSignedSnapshotEnvelope}):
   * `{ v: 1, snapshot, mac }` where `mac` is HMAC-SHA256 over the
   * canonical JSON of the snapshot under `secret`. Persist the
   * envelope (plain JSON) before a restart and restore it with
   * {@link PayoutEventDedupe.restoreSignedSnapshot} — a process
   * that restarts keeps rejecting eventIds seen inside their TTL,
   * and anyone who rewrites the persisted entries without the
   * secret is caught at restore instead of silently reopening the
   * double-payout window (deleting a consumed id) or silently
   * discarding a legitimate payout (injecting a forged id).
   *
   * The secret is never written into the envelope, and the envelope
   * is integrity protection only, not encryption: the eventIds
   * inside are wire-visible values, so the envelope itself needs no
   * secrecy, but the secret must be kept where the snapshot writer
   * keeps its other signing-side secrets. An empty secret is a
   * caller-configuration error. The unsigned `exportSnapshot()`
   * path is unchanged: this envelope is opt-in, and a caller that
   * never signs keeps the old trusted-configuration semantics.
   *
   * `opts` optionally bounds the envelope's life
   * (see {@link SignedSnapshotExportOptions}): `expiresAt` (an
   * absolute canonical ISO-8601 UTC timestamp) or `maxAgeMs`
   * (relative to `opts.now`, default `Date.now()`). The timestamp
   * is written into the envelope and covered by the MAC, so it
   * cannot be extended without the secret; an envelope exported
   * with neither option never expires, exactly as before.
   */
  exportSignedSnapshot(
    secret: string | Buffer,
    opts?: SignedSnapshotExportOptions,
  ): PayoutEventDedupeSignedSnapshotEnvelope {
    const secretBytes = signedSnapshotSecretBytes(secret);
    const snapshot = this.exportSnapshot();
    const expiresAt = resolveSignedSnapshotExpiresAt(
      opts,
      "PayoutEventDedupe",
    );
    const mac = computeSnapshotMac(snapshot, secretBytes, expiresAt);
    return expiresAt === undefined
      ? { v: 1, snapshot, mac }
      : { v: 1, snapshot, expiresAt, mac };
  }

  /**
   * Rebuild a dedupe from a snapshot produced by `exportSnapshot()`
   * (typically after a `JSON.parse` of the persisted form). `opts`
   * configures the *new* dedupe (`ttlMs`/`maxEntries`/`now`) and is
   * validated exactly like the constructor's.
   *
   * The input is untrusted data and is validated strictly: a
   * non-object snapshot, an unknown top-level field, a `v` other than
   * `1`, a non-array `entries`, or a malformed entry (not an
   * `[eventId, seenAtMs]` pair, an empty/non-string `eventId`, an
   * `eventId` longer than {@link MAX_EVENT_ID_LENGTH} characters, a
   * non-finite or negative `seenAtMs`) throws — a corrupt snapshot
   * fails loudly at startup rather than silently disabling
   * deduplication.
   *
   * Entries already expired against the new dedupe's clock are
   * dropped. If the surviving entries exceed `maxEntries`, the oldest
   * by `seenAtMs` are evicted first until the store fits (ties break
   * by snapshot order, least recently seen first). Duplicate ids
   * collapse to their last occurrence. TTLs keep counting from each
   * entry's original `seenAtMs` — restoring never extends an id's
   * deduplication window. Observability counters start at zero: the
   * load-time drops above are not counted as `evictions`.
   *
   * This covers a single process across its own restart only; see
   * {@link PayoutEventDedupeSnapshot} for the multi-instance limit.
   */
  static restore(
    snapshot: unknown,
    opts: PayoutEventDedupeOptions = {},
  ): PayoutEventDedupe {
    const fail = (detail: string): never => {
      throw new Error(`PayoutEventDedupe: invalid snapshot: ${detail}`);
    };
    if (
      typeof snapshot !== "object" ||
      snapshot === null ||
      Array.isArray(snapshot)
    )
      fail("expected an object of the form { v: 1, entries: [...] }");
    const record = snapshot as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "v" && key !== "entries") fail(`unknown field "${key}"`);
    }
    if (record.v !== 1)
      fail(
        `unsupported snapshot version ${JSON.stringify(record.v) ?? String(record.v)} (expected 1)`,
      );
    const rawEntries: unknown = record.entries;
    if (!Array.isArray(rawEntries)) fail("entries must be an array");
    const entriesList = rawEntries as unknown[];
    const parsed: Array<[string, number]> = [];
    for (let i = 0; i < entriesList.length; i++) {
      const entry: unknown = entriesList[i];
      if (!Array.isArray(entry) || entry.length !== 2)
        fail(`entries[${i}] must be a [eventId, seenAtMs] pair`);
      const pair = entry as unknown[];
      const eventId: unknown = pair[0];
      const seenAtMs: unknown = pair[1];
      if (typeof eventId !== "string" || eventId === "")
        fail(`entries[${i}]: eventId must be a non-empty string`);
      if (
        typeof eventId === "string" &&
        eventId.length > MAX_EVENT_ID_LENGTH
      )
        fail(
          `entries[${i}]: eventId must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${eventId.length}`,
        );
      if (
        typeof seenAtMs !== "number" ||
        !Number.isFinite(seenAtMs) ||
        seenAtMs < 0
      )
        fail(
          `entries[${i}]: seenAtMs must be a finite non-negative number (milliseconds)`,
        );
      parsed.push([eventId as string, seenAtMs as number]);
    }

    const dedupe = new PayoutEventDedupe(opts);
    const t = dedupe.resolveNow();
    // Drop entries whose TTL already ran out against the new clock, and
    // collapse duplicate ids to their last occurrence (position and
    // timestamp), mirroring the recency refresh in `checkAndRecord`.
    const live = new Map<string, number>();
    for (const [eventId, at] of parsed) {
      if (t - at >= dedupe.ttlMs) continue;
      live.delete(eventId);
      live.set(eventId, at);
    }
    let kept = [...live.entries()];
    if (kept.length > dedupe.maxEntries) {
      const excess = kept.length - dedupe.maxEntries;
      const drop = new Set(
        kept
          .map((_, i) => i)
          .sort((a, b) => kept[a]![1] - kept[b]![1] || a - b)
          .slice(0, excess),
      );
      kept = kept.filter((_, i) => !drop.has(i));
    }
    for (const [eventId, at] of kept) dedupe.seenAt.set(eventId, at);
    return dedupe;
  }

  /** Alias of {@link PayoutEventDedupe.restore} (snapshot naming). */
  static fromSnapshot(
    snapshot: unknown,
    opts: PayoutEventDedupeOptions = {},
  ): PayoutEventDedupe {
    return PayoutEventDedupe.restore(snapshot, opts);
  }

  /**
   * Rebuild a dedupe from a signed envelope produced by
   * {@link PayoutEventDedupe.exportSignedSnapshot} (typically
   * after a `JSON.parse` of the persisted form). `opts` configures
   * the *new* dedupe (`ttlMs`/`maxEntries`/`now`) and is validated
   * exactly like the constructor's. The returned dedupe is a fresh
   * object — nothing is installed into any existing dedupe, so a
   * failed restore leaves the caller's dedupes untouched (and their
   * `stats()` counters unmoved: a failed restore counts nothing).
   *
   * Restore is fail-closed in the same order as the unsigned path,
   * with authenticity checked first: an envelope with an unknown
   * field (including a smuggled `secret`), a version other than
   * `1`, a malformed `mac`, or a MAC that does not match the
   * snapshot under `secret` throws a descriptive configuration
   * `Error` and no dedupe is produced — a tampered entry, a tampered
   * `seenAtMs`, or a wrong secret all fail here, before any snapshot
   * parsing, so a tampered envelope can never partially install. A
   * MAC-valid envelope whose snapshot is itself malformed then
   * fails through the same strict snapshot validation as
   * {@link PayoutEventDedupe.restore}, again with no dedupe
   * produced. The MAC comparison is constant-time over equal-length
   * hex digests; a wrong-length `mac` is rejected as malformed
   * before comparison.
   *
   * When the envelope carries `expiresAt`, restore additionally
   * checks it after the MAC — so a tampered timestamp fails as a
   * MAC mismatch first, never as an expiry — and before any
   * snapshot parsing: the envelope is expired only when
   * `now > Date.parse(expiresAt)`, so restoring at exactly
   * `expiresAt` still succeeds, and an expired envelope throws a
   * descriptive `Error` with no dedupe produced. The clock is the
   * restore options' `now` (`opts.now`, default `Date.now`), the
   * same clock the restored dedupe's entries expire against. An
   * envelope without `expiresAt` never expires.
   *
   * On success the semantics are exactly
   * {@link PayoutEventDedupe.restore}'s: expired entries are
   * dropped, over-capacity snapshots keep the newest entries, TTLs
   * keep counting from each entry's original `seenAtMs`, and the
   * observability counters start at zero.
   *
   * The unsigned `restore()` and this signed restore do not accept
   * each other's input: an unsigned snapshot has no `mac` (and an
   * `entries` field where the envelope expects `snapshot`), and a
   * signed envelope has fields the unsigned path rejects — so a
   * caller cannot silently downgrade a signed restore to the
   * trusted-configuration path.
   */
  static restoreSignedSnapshot(
    envelope: unknown,
    secret: string | Buffer,
    opts: PayoutEventDedupeOptions = {},
  ): PayoutEventDedupe {
    // A null/non-object options value is a caller bug (#1330): fail
    // closed before the envelope is touched — `opts.now` is read
    // below for the expiry check, and the unsigned `restore()` at
    // the end would otherwise be the first place to reject it.
    assertOptionsObject(opts, "PayoutEventDedupe");
    const secretBytes = signedSnapshotSecretBytes(secret);
    const fail = (detail: string): never => {
      throw new Error(
        `PayoutEventDedupe: invalid signed snapshot envelope: ${detail}`,
      );
    };
    if (
      typeof envelope !== "object" ||
      envelope === null ||
      Array.isArray(envelope)
    )
      fail("expected an object of the form { v: 1, snapshot, mac }");
    const record = envelope as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (
        key !== "v" &&
        key !== "snapshot" &&
        key !== "mac" &&
        key !== "expiresAt"
      )
        fail(`unknown field "${key}"`);
    }
    if (record.v !== 1)
      fail(
        `unsupported envelope version ${JSON.stringify(record.v) ?? String(record.v)} (expected 1)`,
      );
    const expiresAt = signedSnapshotExpiresAt(record, fail);
    const mac = record.mac;
    if (typeof mac !== "string" || !/^[0-9a-f]{64}$/.test(mac))
      throw new Error(
        "PayoutEventDedupe: invalid signed snapshot envelope: mac must be a 64-character lowercase hex HMAC-SHA256 digest",
      );
    const snapshot = record.snapshot;
    if (
      typeof snapshot !== "object" ||
      snapshot === null ||
      Array.isArray(snapshot)
    )
      fail('"snapshot" must be an object');
    const expectedMac = computeSnapshotMac(
      snapshot as PayoutEventDedupeSnapshot,
      secretBytes,
      expiresAt,
    );
    const macBytes = Buffer.from(mac, "hex");
    const expectedBytes = Buffer.from(expectedMac, "hex");
    if (
      macBytes.length !== expectedBytes.length ||
      !timingSafeEqual(macBytes, expectedBytes)
    )
      throw new Error(
        "PayoutEventDedupe: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong",
      );
    // MAC verified — now the expiry check, then the same strict
    // structural validation as restore().
    assertSignedSnapshotNotExpired(
      expiresAt,
      signedSnapshotRestoreNow(opts.now, "PayoutEventDedupe"),
      "PayoutEventDedupe",
    );
    return PayoutEventDedupe.restore(snapshot, opts);
  }

  /** Alias of {@link PayoutEventDedupe.restoreSignedSnapshot} (snapshot naming). */
  static fromSignedSnapshot(
    envelope: unknown,
    secret: string | Buffer,
    opts: PayoutEventDedupeOptions = {},
  ): PayoutEventDedupe {
    return PayoutEventDedupe.restoreSignedSnapshot(envelope, secret, opts);
  }

  /**
   * Make room for one new entry: reclaim expired entries first, then
   * evict the least recently seen ones. Map iteration order is
   * insertion order, so the head is always the oldest entry. Every
   * entry dropped here counts as an eviction for observability.
   */
  private prune(t: number): void {
    if (this.seenAt.size < this.maxEntries) return;
    for (const [eventId, at] of this.seenAt) {
      if (t - at >= this.ttlMs) {
        this.seenAt.delete(eventId);
        this.evictions++;
      }
      if (this.seenAt.size < this.maxEntries) return;
    }
    while (this.seenAt.size >= this.maxEntries) {
      const oldest = this.seenAt.keys().next();
      if (oldest.done) break;
      this.seenAt.delete(oldest.value);
      this.evictions++;
    }
  }
}

/** Options for {@link PayoutWebhookOutbox}. All fields optional. */
export interface PayoutWebhookOutboxOptions {
  /**
   * Consecutive failures after which a `(endpoint, eventId)` pair is
   * considered exhausted and moves from `pending()` to `deadLetter()`.
   * Defaults to 3. Must be a positive integer (>= 1).
   */
  maxAttempts?: number;
  /**
   * Maximum number of `(endpoint, eventId)` pairs the outbox tracks.
   * Defaults to 10_000, mirroring {@link PayoutEventDedupe}'s
   * `maxEntries`. Must be a positive integer (>= 1). When a new pair
   * would push the ledger past the cap, `recordAttempt()` evicts
   * dead-lettered pairs first (oldest `lastAt` first) and only then
   * the oldest pending pair, so a burst of fresh failures never
   * silently discards a pair that still has retries left while a
   * dead letter is available to drop; `restore()` instead trims an
   * over-capacity snapshot to the newest `maxEntries` pairs by
   * `lastAt`, mirroring `PayoutEventDedupe.restore`.
   */
  maxEntries?: number;
  /**
   * Clock source (milliseconds since the epoch). Defaults to
   * `Date.now`. Inject a fake clock for deterministic tests; it is
   * also the default timestamp for attempts recorded without an
   * explicit `at`.
   */
  now?: () => number;
}

/**
 * Maximum length, in characters, of the `lastError` text a
 * {@link PayoutWebhookOutbox} keeps per `(endpoint, eventId)`
 * pair. `recordAttempt()` truncates a longer `error` to exactly this
 * many characters (see {@link truncateOutboxError}) before storing
 * it, so one oversized failure — a full HTML error page, a long
 * stack trace — cannot bloat the failure ledger or the snapshot
 * (signed or unsigned) exported from it.
 *
 * Why 1024: `lastError` is a diagnostic hint for the human who reads
 * the dead letter, not the failure itself — the first kilobyte of an
 * error message carries the cause in practice, and a 1024-character
 * ceiling keeps a 1,000-pair ledger under ~1 MB of error text even
 * if every pair failed with a maximal message. Callers that need the
 * full error body should log it where the delivery happened, before
 * handing the short form to the outbox. This mirrors the audit
 * log's {@link MAX_NOTE_LENGTH} precedent (a hard cap on
 * caller-supplied text at the point it enters the record), at a
 * smaller value because an error hint needs less room than a note.
 */
export const MAX_OUTBOX_ERROR_LENGTH = 1024;

/** Marker appended to a truncated outbox error (12 characters). */
const OUTBOX_ERROR_TRUNCATION_MARKER = "…[truncated]";

/**
 * Truncate an outbox error to {@link MAX_OUTBOX_ERROR_LENGTH}
 * characters. Errors at or under the cap pass through byte-for-byte
 * (the returned string is the input string); longer ones keep their
 * first `MAX_OUTBOX_ERROR_LENGTH - marker.length` characters and end
 * with `…[truncated]`, so a truncated value is always recognizable
 * as truncated and its total length is exactly the cap.
 *
 * A non-string input throws a named error instead of a bare
 * `TypeError` — the outbox records delivery failures reported by
 * untrusted callers, so a `null` or numeric error must fail loudly
 * at this boundary rather than crash inside `.length`/`.slice`.
 */
export function truncateOutboxError(error: string): string {
  if (typeof error !== "string") {
    throw new Error(
      `truncateOutboxError: error must be a string, got ${error === null ? "null" : typeof error}`,
    );
  }
  if (error.length <= MAX_OUTBOX_ERROR_LENGTH) return error;
  return (
    error.slice(
      0,
      MAX_OUTBOX_ERROR_LENGTH - OUTBOX_ERROR_TRUNCATION_MARKER.length,
    ) + OUTBOX_ERROR_TRUNCATION_MARKER
  );
}

/**
 * One delivery attempt recorded in a {@link PayoutWebhookOutbox}.
 * This is the input shape for `recordAttempt()` — it describes a
 * single outcome, not the accumulated record (see
 * {@link PayoutWebhookOutboxEntry}).
 */
export interface PayoutWebhookOutboxAttempt {
  /** Destination URL the attempt was made against. */
  endpoint: string;
  /** `eventId` of the payout event the attempt carried. */
  eventId: string;
  /** Whether the attempt succeeded (2xx). */
  ok: boolean;
  /**
   * HTTP status of the attempt, when known. A network failure has no
   * status — pass `error` instead. Informational only; the outbox
   * never retries on its own.
   */
  status?: number;
  /**
   * Human-readable failure reason (error message, status text).
   * `recordAttempt()` stores at most
   * {@link MAX_OUTBOX_ERROR_LENGTH} characters of it (see
   * {@link truncateOutboxError}); pass the full text here and let
   * the outbox cap it, or log the full body where the delivery
   * happened and pass the short form.
   */
  error?: string;
  /**
   * Attempt time in milliseconds since the epoch. Defaults to the
   * outbox clock (`now`). Inject it for deterministic tests or to
   * record an attempt that happened earlier. The `| undefined` mirrors
   * the sibling escrow `SettlementWebhookOutboxAttempt.at`: a caller
   * may pass the field explicitly as `undefined` to take the clock
   * default, and the attempt is recorded exactly the same way.
   */
  at?: number | undefined;
}

/**
 * One accumulated failure record in a {@link PayoutWebhookOutbox},
 * as returned by `pending()` and `deadLetter()`.
 *
 * - `attempts`: consecutive failures recorded for this
 *   `(endpoint, eventId)` pair since the last success. A pair is
 *   pending while `attempts < maxAttempts` and dead-lettered once
 *   `attempts >= maxAttempts`.
 * - `lastError`: the `error` of the most recent failed attempt, when
 *   the caller supplied one, truncated to
 *   {@link MAX_OUTBOX_ERROR_LENGTH} characters at record time (see
 *   {@link truncateOutboxError}) — a truncated value ends with
 *   `…[truncated]` and is exactly the cap long.
 * - `lastAt`: timestamp (ms since the epoch) of the most recent
 *   failed attempt.
 */
export interface PayoutWebhookOutboxEntry {
  endpoint: string;
  eventId: string;
  attempts: number;
  lastError?: string;
  lastAt: number;
}

/**
 * Serializable snapshot of a {@link PayoutWebhookOutbox}, produced
 * by `exportSnapshot()` and consumed by
 * `PayoutWebhookOutbox.restore()`.
 *
 * - `v`: snapshot format version. Only `1` exists; `restore` rejects
 *   any other value (including a missing `v`) instead of guessing.
 * - `entries`: one object per tracked `(endpoint, eventId)` pair, in
 *   first-recorded order. `attempts` is the consecutive-failure count;
 *   `0` is a pair redriven from the dead letter that has not failed
 *   again yet (see `redrive()`), not a missing record — restore
 *   accepts it and reads it as pending. Whether an entry reads as
 *   pending or dead-lettered after restore
 *   is derived from `attempts` against the *restoring* outbox's
 *   `maxAttempts`, so a snapshot restored under a different
 *   `maxAttempts` re-derives the boundary honestly. `lastError` is
 *   omitted when the last recorded failure carried none.
 *
 * The snapshot is plain JSON data (`JSON.stringify` it to persist
 * it). It is an unsigned, trusted-configuration snapshot in the same
 * posture as `PayoutEventDedupe.exportSnapshot()`: a process that
 * restarts from its own snapshot keeps the failure counts it had, but
 * anyone able to rewrite the persisted file can silently clear a
 * dead letter (or invent failures) without detection. Persist it
 * where the webhook configuration itself is trusted, and do not treat
 * the snapshot as evidence about a third party.
 */
export interface PayoutWebhookOutboxSnapshot {
  v: 1;
  entries: PayoutWebhookOutboxEntry[];
}

/**
 * Point-in-time observability snapshot of a
 * {@link PayoutWebhookOutbox}, produced by `stats()`.
 *
 * - `size`: tracked `(endpoint, eventId)` pairs — the same number as
 *   the `size` getter (pending + dead-lettered).
 * - `pending`: pairs that have failed but not yet exhausted their
 *   retries (`attempts < maxAttempts`) — the same population as
 *   `pending()`, counted without materializing the list.
 * - `deadLettered`: pairs that have exhausted their retries
 *   (`attempts >= maxAttempts`) — the same population as
 *   `deadLetter()`.
 * - `totalAttempts`: the sum of `attempts` over every tracked pair,
 *   dead-lettered pairs included — a pair that failed three times
 *   contributes 3, not 1. It is a cumulative failure count, not a
 *   delivery count: successes clear pairs (see `acknowledge()`), so
 *   a pair's attempts stop counting once it is delivered.
 *
 * The returned object is a fresh copy — mutating it does not affect
 * the ledger — and `stats()` itself is a pure read: it neither
 * records nor drops anything.
 */
export interface PayoutWebhookOutboxStats {
  size: number;
  pending: number;
  deadLettered: number;
  totalAttempts: number;
}

/**
 * Integrity-protected form of a {@link PayoutWebhookOutboxSnapshot},
 * produced by `PayoutWebhookOutbox.exportSignedSnapshot(secret)` and
 * consumed by `PayoutWebhookOutbox.restoreSignedSnapshot(envelope,
 * secret, opts?)` (see those methods for the exact contract). Same
 * envelope shape as this repo's `PayoutEventDedupe` signed snapshot
 * (`PayoutEventDedupeSignedSnapshotEnvelope`, backlog #1011) and the
 * sibling escrow `SettlementWebhookOutbox` signed snapshot
 * (`SettlementWebhookOutboxSignedSnapshotEnvelope`, backlog #1030).
 *
 * - `v`: envelope format version. Only `1` exists; restore rejects
 *   any other value (including a missing `v`) instead of guessing.
 * - `snapshot`: the wrapped {@link PayoutWebhookOutboxSnapshot},
 *   exactly as `exportSnapshot()` produces it.
 * - `mac`: lowercase hex HMAC-SHA256 over the canonical JSON of
 *   `snapshot` (object keys sorted recursively, array order
 *   preserved) under the caller's secret — or, when `expiresAt`
 *   is present, over the canonical JSON of
 *   `{ expiresAt, snapshot }`, so the expiry timestamp is inside
 *   the MAC coverage and cannot be extended without the secret.
 * - `expiresAt`: optional canonical ISO-8601 UTC timestamp. When
 *   present the envelope restores only while `now <= expiresAt`
 *   (`now > expiresAt` is expired, checked after the MAC so a
 *   tampered `expiresAt` fails as a MAC mismatch first); absent
 *   means the envelope never expires, exactly as before this
 *   field existed — envelopes exported without it verify
 *   unchanged.
 *
 * Why this exists: the unsigned snapshot is trusted configuration —
 * anyone able to rewrite the persisted file can silently clear a
 * dead letter (a failed delivery is then retried forever, or a
 * dead-lettered pair is resurrected as pending) or inflate an
 * `attempts` count (a pair that still deserves retries is pushed
 * into the dead letter and never retried). The envelope MAC covers
 * the whole snapshot, so any such rewrite fails closed at restore.
 *
 * The envelope carries no secret: the secret is caller configuration,
 * never persisted in the envelope, and the same secret must be
 * supplied at restore time. An envelope with any other field is
 * rejected, so a caller cannot smuggle extra data (including a
 * secret) past restore. The MAC is integrity protection only — it
 * proves the snapshot was not rewritten by anyone without the
 * secret — not confidentiality: the endpoints and eventIds inside
 * are wire-visible values, and the envelope itself is plain JSON. A
 * caller that needs the snapshot kept private must encrypt it
 * separately; this envelope does not.
 */
export interface PayoutWebhookOutboxSignedSnapshotEnvelope {
  v: 1;
  snapshot: PayoutWebhookOutboxSnapshot;
  expiresAt?: string;
  mac: string;
}

/**
 * Validate a signed-snapshot secret for the outbox and return its
 * bytes. A secret is a non-empty string (UTF-8) or a non-empty
 * `Buffer` — the same input shapes as the sibling
 * `PayoutEventDedupe` helper, and deliberately without a length
 * floor: this MAC is integrity protection for a persisted failure
 * ledger, and the backlog contract for this helper rejects only an
 * empty secret, so a shorter caller secret is the caller's risk to
 * take (use a long random secret; the envelope never records how
 * long it was). An empty or wrongly typed secret is a
 * caller-configuration error, thrown before any outbox state is
 * touched.
 */
function outboxSignedSnapshotSecretBytes(secret: unknown): Buffer {
  if (typeof secret === "string") {
    if (secret.length === 0)
      throw new Error(
        "PayoutWebhookOutbox: signed snapshot secret must not be empty",
      );
    return Buffer.from(secret, "utf8");
  }
  if (Buffer.isBuffer(secret)) {
    if (secret.length === 0)
      throw new Error(
        "PayoutWebhookOutbox: signed snapshot secret must not be empty",
      );
    return secret;
  }
  throw new Error(
    `PayoutWebhookOutbox: signed snapshot secret must be a non-empty string or Buffer, got ${typeof secret}`,
  );
}

/**
 * HMAC-SHA256 (hex) over the canonical JSON of an outbox snapshot,
 * using the shared {@link canonicalJsonForSnapshot} form (object keys
 * sorted recursively, array order preserved) — the same canonical
 * form as the sibling `PayoutEventDedupe` envelope, so the two
 * envelopes are verified by the same rule. When `expiresAt` is
 * present the MAC covers the canonical JSON of
 * `{ expiresAt, snapshot }`, so the expiry timestamp cannot be
 * extended without the secret; envelopes without `expiresAt` MAC
 * exactly as before.
 */
function computeOutboxSnapshotMac(
  snapshot: PayoutWebhookOutboxSnapshot,
  secretBytes: Buffer,
  expiresAt?: string,
): string {
  const macInput =
    expiresAt === undefined ? snapshot : { expiresAt, snapshot };
  return createHmac("sha256", secretBytes)
    .update(canonicalJsonForSnapshot(macInput), "utf8")
    .digest("hex");
}

/**
 * In-memory ledger of failed payout-webhook deliveries, keyed by
 * `(endpoint, eventId)`. `deliverPayoutWebhook` /
 * `deliverPayoutWebhookToMany` only return the outcome of one call
 * — they keep no memory — so a caller whose endpoint fails repeatedly
 * had no ready answer to "which (endpoint, eventId) pairs are still
 * undelivered, and which have exhausted their retries". This class is
 * that answer: record each attempt, ask `pending()` what still needs a
 * retry and `deadLetter()` what needs a human.
 *
 * The outbox records; it never retries on its own. The opt-in
 * {@link retryPayoutWebhookOutbox} runner re-delivers the pending
 * pairs in-process (bounded rounds, exponential backoff, dead letters
 * never retried) for callers that want the loop without hand-writing
 * it; a hand-written loop stays possible too (the caller then owns
 * the backoff policy, the abort signal, and the decision to stop).
 * Either way there is no durable queue and no cross-process retry
 * here, exactly as the README Limitations section says. It is
 * also process-local: a process that dies loses the ledger unless it
 * exported a snapshot first (see
 * {@link PayoutWebhookOutboxSnapshot} for the trusted-configuration
 * caveat), and two processes never see each other's records. The
 * unsigned snapshot is trusted configuration: prefer
 * `exportSignedSnapshot(secret)` /
 * `restoreSignedSnapshot(envelope, secret)` (see
 * {@link PayoutWebhookOutboxSignedSnapshotEnvelope}) whenever the
 * persisted file can be rewritten by anyone without the secret —
 * a rewritten unsigned snapshot silently clears a dead letter or
 * invents failures. A deployment with
 * multiple processes must keep its failure ledger in shared storage
 * (a database outbox table, a queue, …) instead. Within one
 * process the ledger is exact: a pair is pending or dead-lettered
 * exactly as its consecutive-failure count says.
 *
 * Counting rules, mirroring the sibling `PayoutEventDedupe`
 * posture (fail fast on caller bugs, deterministic under an injected
 * clock):
 * - a failed attempt increments the pair's consecutive-failure count
 *   (capped at `maxAttempts` — a dead-lettered pair stays at the cap
 *   while later failures still refresh `lastError`/`lastAt`, so the
 *   record keeps describing the latest failure instead of growing
 *   without bound); the refreshed `lastError` is truncated to
 *   {@link MAX_OUTBOX_ERROR_LENGTH} characters at record time, so
 *   the ledger itself stays bounded too;
 * - the ledger holds at most `maxEntries` pairs (default 10_000):
 *   recording a failure for a new pair evicts dead-lettered pairs
 *   first (oldest `lastAt` first) and only then the oldest pending
 *   pair, so a burst of fresh failures never pushes the ledger past
 *   the cap; restoring an over-capacity snapshot keeps the newest
 *   pairs by `lastAt` instead;
 * - a successful attempt (`ok: true`, or `acknowledge()`) removes the
 *   pair entirely, so a later failure starts counting from 1 again;
 * - a dead-lettered pair can be redriven (`redrive()`) back to pending
 *   with `attempts` reset to 0 and `lastError` dropped — a new delivery
 *   round, not a restore of the old count — so a redriven pair exports
 *   with `attempts: 0`, which `restore()` accepts as pending;
 * - `pending()` lists pairs with `attempts < maxAttempts`,
 *   `deadLetter()` lists pairs with `attempts >= maxAttempts`; a pair
 *   is in exactly one of the two lists.
 */
export class PayoutWebhookOutbox {
  private readonly maxAttempts: number;
  private readonly maxEntries: number;
  private readonly clock: () => number;
  /**
   * endpoint -> eventId -> accumulated record. Nested maps (not a
   * joined string key) so no endpoint or eventId text can collide
   * with a separator.
   */
  private readonly records = new Map<
    string,
    Map<string, PayoutWebhookOutboxEntry>
  >();

  constructor(opts: PayoutWebhookOutboxOptions = {}) {
    // A null/non-object options value is a caller bug (#1330): fail
    // closed before any field is read, never as `Cannot read
    // properties of null (reading 'maxAttempts')`. `restore()` /
    // `fromSnapshot()` inherit this guard through this constructor.
    assertOptionsObject(opts, "PayoutWebhookOutbox");
    const maxAttempts = opts.maxAttempts ?? 3;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
      throw new Error(
        "PayoutWebhookOutbox: maxAttempts must be a positive integer",
      );
    }
    const maxEntries = opts.maxEntries ?? 10_000;
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error(
        "PayoutWebhookOutbox: maxEntries must be a positive integer",
      );
    }
    if (opts.now !== undefined && typeof opts.now !== "function") {
      throw new Error("PayoutWebhookOutbox: now must be a function");
    }
    this.maxAttempts = maxAttempts;
    this.maxEntries = maxEntries;
    this.clock = opts.now ?? Date.now;
  }

  /**
   * Record one delivery attempt. A failed attempt increments the
   * pair's consecutive-failure count (capped at `maxAttempts`) and
   * refreshes `lastError`/`lastAt`; a successful attempt removes the
   * pair, exactly like `acknowledge()`. Recording a failure for a
   * pair the ledger does not track yet makes room first when the
   * ledger is at `maxEntries` (see `evictForInsert`): dead-lettered
   * pairs go first, oldest `lastAt` first, and only then the oldest
   * pending pair — re-failing a pair already tracked never evicts
   * anything, because the ledger does not grow.
   *
   * Caller bugs fail fast: an empty/non-string `endpoint` or
   * `eventId`, an `eventId` longer than {@link MAX_EVENT_ID_LENGTH}
   * characters, a non-boolean `ok`, a non-finite `status`/`at`, or a
   * non-string `error` throws before anything is recorded — silently
   * accepting a malformed attempt would corrupt the ledger for
   * exactly the deliveries that need it most.
   */
  recordAttempt(attempt: PayoutWebhookOutboxAttempt): void {
    // A null/non-object attempt is a caller bug (#1330): fail closed
    // before destructuring, never as `Cannot destructure property
    // 'endpoint' of 'attempt' as it is null`.
    assertObjectInput(attempt, "attempt", "PayoutWebhookOutbox");
    const { endpoint, eventId, ok } = attempt;
    if (typeof endpoint !== "string" || endpoint.length === 0) {
      throw new Error(
        "PayoutWebhookOutbox: endpoint must be a non-empty string",
      );
    }
    if (typeof eventId !== "string" || eventId.length === 0) {
      throw new Error(
        "PayoutWebhookOutbox: eventId must be a non-empty string",
      );
    }
    if (eventId.length > MAX_EVENT_ID_LENGTH) {
      throw new Error(
        `PayoutWebhookOutbox: eventId must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${eventId.length}`,
      );
    }
    if (typeof ok !== "boolean") {
      throw new Error("PayoutWebhookOutbox: ok must be a boolean");
    }
    if (
      attempt.status !== undefined &&
      (!Number.isFinite(attempt.status) ||
        !Number.isInteger(attempt.status))
    ) {
      throw new Error(
        "PayoutWebhookOutbox: status must be a finite integer",
      );
    }
    if (attempt.error !== undefined && typeof attempt.error !== "string") {
      throw new Error("PayoutWebhookOutbox: error must be a string");
    }
    const at = attempt.at ?? this.clock();
    if (!Number.isFinite(at)) {
      throw new Error(
        "PayoutWebhookOutbox: at must be a finite number (milliseconds)",
      );
    }
    if (ok) {
      this.records.get(endpoint)?.delete(eventId);
      if (this.records.get(endpoint)?.size === 0) {
        this.records.delete(endpoint);
      }
      return;
    }
    // Look the pair up before fetching the bucket: eviction below
    // may drop the endpoint's last pair and with it the bucket
    // itself, so the bucket reference must be taken after eviction,
    // not before.
    const prev = this.records.get(endpoint)?.get(eventId);
    // A re-recorded pair only refreshes its own record, so the ledger
    // cannot grow past the cap by re-failing a pair it already tracks.
    // A genuinely new pair makes room first (see `evictForInsert`).
    if (prev === undefined) this.evictForInsert();
    let byEvent = this.records.get(endpoint);
    if (byEvent === undefined) {
      byEvent = new Map<string, PayoutWebhookOutboxEntry>();
      this.records.set(endpoint, byEvent);
    }
    const entry: PayoutWebhookOutboxEntry = {
      endpoint,
      eventId,
      attempts: Math.min((prev?.attempts ?? 0) + 1, this.maxAttempts),
      lastAt: at,
    };
    if (attempt.error !== undefined)
      entry.lastError = truncateOutboxError(attempt.error);
    byEvent.set(eventId, entry);
  }

  /**
   * Drop one tracked `(endpoint, eventId)` pair (and its endpoint
   * bucket when it empties). Shared by eviction and the public
   * removal paths so the nested-map shape stays consistent.
   */
  private removePair(endpoint: string, eventId: string): void {
    const byEvent = this.records.get(endpoint);
    if (byEvent === undefined) return;
    byEvent.delete(eventId);
    if (byEvent.size === 0) this.records.delete(endpoint);
  }

  /**
   * Make room for one new pair before `recordAttempt()` inserts it.
   * Eviction prefers dead-lettered pairs — they have exhausted their
   * retries, so dropping one loses the least actionable record —
   * oldest `lastAt` first within that class; only when no
   * dead-lettered pair remains is the oldest pending pair evicted.
   * Ties in `lastAt` keep insertion order (the first-recorded of the
   * tied pairs goes first), because `Map` iteration is insertion
   * order and a candidate only replaces the current victim when it
   * is strictly better. The loop runs until the ledger is under the
   * cap, so a single insert can never leave `size` above
   * `maxEntries`; it is a no-op while the ledger still fits.
   */
  private evictForInsert(): void {
    while (this.size >= this.maxEntries) {
      let victim: PayoutWebhookOutboxEntry | undefined;
      for (const byEvent of this.records.values()) {
        for (const entry of byEvent.values()) {
          if (victim === undefined) {
            victim = entry;
            continue;
          }
          const entryDead = entry.attempts >= this.maxAttempts;
          const victimDead = victim.attempts >= this.maxAttempts;
          if (entryDead && !victimDead) victim = entry;
          else if (
            entryDead === victimDead &&
            entry.lastAt < victim.lastAt
          )
            victim = entry;
        }
      }
      if (victim === undefined) break;
      this.removePair(victim.endpoint, victim.eventId);
    }
  }

  /**
   * Mark a `(endpoint, eventId)` pair delivered: drop its failure
   * record, so a later failure starts counting from 1 again.
   * Acknowledging an untracked pair is a no-op (there is nothing to
   * clear), never an error — a success for a pair the outbox never
   * saw fail is not a caller bug.
   */
  acknowledge(endpoint: string, eventId: string): void {
    if (typeof endpoint !== "string" || endpoint.length === 0) {
      throw new Error(
        "PayoutWebhookOutbox: endpoint must be a non-empty string",
      );
    }
    if (typeof eventId !== "string" || eventId.length === 0) {
      throw new Error(
        "PayoutWebhookOutbox: eventId must be a non-empty string",
      );
    }
    const byEvent = this.records.get(endpoint);
    if (byEvent === undefined) return;
    byEvent.delete(eventId);
    if (byEvent.size === 0) this.records.delete(endpoint);
  }

  /**
   * Pairs that have failed but not yet exhausted their retries
   * (`attempts < maxAttempts`), in first-recorded order. Each entry
   * is a fresh copy — mutating it does not affect the ledger.
   */
  pending(): PayoutWebhookOutboxEntry[] {
    const out: PayoutWebhookOutboxEntry[] = [];
    for (const byEvent of this.records.values()) {
      for (const entry of byEvent.values()) {
        if (entry.attempts < this.maxAttempts) out.push({ ...entry });
      }
    }
    return out;
  }

  /**
   * Pairs that have exhausted their retries
   * (`attempts >= maxAttempts`), in first-recorded order — the ones
   * that need a human (fix the endpoint, re-issue the event, or
   * accept the loss). Each entry is a fresh copy — mutating it does
   * not affect the ledger.
   */
  deadLetter(): PayoutWebhookOutboxEntry[] {
    const out: PayoutWebhookOutboxEntry[] = [];
    for (const byEvent of this.records.values()) {
      for (const entry of byEvent.values()) {
        if (entry.attempts >= this.maxAttempts) out.push({ ...entry });
      }
    }
    return out;
  }

  /**
   * Move a dead-lettered `(endpoint, eventId)` pair back to pending
   * for a fresh delivery round — the recovery path after the
   * downstream endpoint is fixed. Only a dead-lettered pair can be
   * redriven: redriving a pending pair throws (it still has retries
   * left — wait for them, or let the retry runner spend them) and
   * redriving an untracked pair throws (there is nothing to
   * redrive). The redriven pair keeps its first-recorded position,
   * its `attempts` reset to 0 and its `lastAt` stamped with
   * `opts.now` (default the outbox clock), and it carries no
   * `lastError` — the old error belonged to the exhausted round, and
   * a fresh round has not failed yet. A later failure counts from 1
   * again, exactly like a pair cleared by `acknowledge()`; a success
   * clears it the same way.
   *
   * This is deliberately a manual, per-pair operation, not an
   * automatic retry: the outbox never retries on its own, and a
   * redriven pair re-enters `pending()` (and the
   * `retryPayoutWebhookOutbox` runner's next pass) only because a
   * human decided the endpoint is healthy again. Redrive is
   * distinct from `restore()`: restore replays a persisted ledger
   * with its failure counts intact, redrive starts a new round and
   * discards the old count — so a redriven pair exports with
   * `attempts: 0`, which `restore()` accepts (see
   * {@link PayoutWebhookOutboxSnapshot}).
   *
   * Caller bugs fail fast before anything changes: an empty or
   * non-string `endpoint`/`eventId`, or a non-finite `opts.now`.
   */
  redrive(
    endpoint: string,
    eventId: string,
    opts?: { now?: number },
  ): void {
    if (typeof endpoint !== "string" || endpoint.length === 0) {
      throw new Error(
        "PayoutWebhookOutbox: endpoint must be a non-empty string",
      );
    }
    if (typeof eventId !== "string" || eventId.length === 0) {
      throw new Error(
        "PayoutWebhookOutbox: eventId must be a non-empty string",
      );
    }
    const now = opts?.now ?? this.clock();
    if (typeof now !== "number" || !Number.isFinite(now)) {
      throw new Error(
        "PayoutWebhookOutbox: redrive now must be a finite number (milliseconds)",
      );
    }
    const byEvent = this.records.get(endpoint);
    if (byEvent === undefined) {
      throw new Error(
        "PayoutWebhookOutbox: cannot redrive an untracked pair",
      );
    }
    const entry = byEvent.get(eventId);
    if (entry === undefined) {
      throw new Error(
        "PayoutWebhookOutbox: cannot redrive an untracked pair",
      );
    }
    if (entry.attempts < this.maxAttempts) {
      throw new Error(
        "PayoutWebhookOutbox: cannot redrive a pending pair (only dead-lettered pairs can be redriven)",
      );
    }
    // Map.set on an existing key keeps its first-recorded position,
    // so the redriven pair does not jump the queue.
    byEvent.set(eventId, { endpoint, eventId, attempts: 0, lastAt: now });
  }

  /** Number of tracked `(endpoint, eventId)` pairs (pending + dead-lettered). */
  get size(): number {
    let n = 0;
    for (const byEvent of this.records.values()) n += byEvent.size;
    return n;
  }

  /**
   * Point-in-time counts of the ledger (see
   * {@link PayoutWebhookOutboxStats}): how many pairs are
   * tracked, how many are still pending vs dead-lettered, and how
   * many failed attempts they carry in total. Pure read — it
   * materializes no lists and changes nothing in the ledger, so a
   * caller that only needs the counts never pays for `pending()` /
   * `deadLetter()` copies. `size` is the same number as the `size`
   * getter.
   */
  stats(): PayoutWebhookOutboxStats {
    let pending = 0;
    let deadLettered = 0;
    let totalAttempts = 0;
    for (const byEvent of this.records.values()) {
      for (const entry of byEvent.values()) {
        if (entry.attempts >= this.maxAttempts) deadLettered++;
        else pending++;
        totalAttempts += entry.attempts;
      }
    }
    return {
      size: pending + deadLettered,
      pending,
      deadLettered,
      totalAttempts,
    };
  }

  /** Drop every tracked pair. */
  clear(): void {
    this.records.clear();
  }

  /**
   * Export the tracked pairs as a detached, JSON-serializable
   * {@link PayoutWebhookOutboxSnapshot}: persist it before a
   * restart and pass it to `PayoutWebhookOutbox.restore()` at
   * startup so the restart does not forget which deliveries were
   * already failing. The returned object (including every entry) is
   * a fresh copy — mutating it does not affect the ledger.
   */
  exportSnapshot(): PayoutWebhookOutboxSnapshot {
    const entries: PayoutWebhookOutboxEntry[] = [];
    for (const byEvent of this.records.values()) {
      for (const entry of byEvent.values()) entries.push({ ...entry });
    }
    return { v: 1, entries };
  }

  /**
   * Export the current snapshot wrapped in an HMAC-signed envelope
   * (see {@link PayoutWebhookOutboxSignedSnapshotEnvelope}):
   * `{ v: 1, snapshot, mac }` where `mac` is HMAC-SHA256 over the
   * canonical JSON of the snapshot under `secret`. Persist the
   * envelope (plain JSON) before a restart and restore it with
   * {@link PayoutWebhookOutbox.restoreSignedSnapshot} — a process
   * that restarts keeps its pending counts and dead letters, and
   * anyone who rewrites the persisted entries without the secret
   * is caught at restore instead of silently clearing a dead letter
   * (or inventing failures).
   *
   * The secret is never written into the envelope, and the envelope
   * is integrity protection only, not encryption: the endpoints and
   * eventIds inside are wire-visible values, so the envelope itself
   * needs no secrecy, but the secret must be kept where the snapshot
   * writer keeps its other signing-side secrets. An empty secret is a
   * caller-configuration error. The unsigned `exportSnapshot()`
   * path is unchanged: this envelope is opt-in, and a caller that
   * never signs keeps the old trusted-configuration semantics.
   *
   * `opts` optionally bounds the envelope's life
   * (see {@link SignedSnapshotExportOptions}): `expiresAt` (an
   * absolute canonical ISO-8601 UTC timestamp) or `maxAgeMs`
   * (relative to `opts.now`, default `Date.now()`). The timestamp
   * is written into the envelope and covered by the MAC, so it
   * cannot be extended without the secret; an envelope exported
   * with neither option never expires, exactly as before.
   */
  exportSignedSnapshot(
    secret: string | Buffer,
    opts?: SignedSnapshotExportOptions,
  ): PayoutWebhookOutboxSignedSnapshotEnvelope {
    const secretBytes = outboxSignedSnapshotSecretBytes(secret);
    const snapshot = this.exportSnapshot();
    const expiresAt = resolveSignedSnapshotExpiresAt(
      opts,
      "PayoutWebhookOutbox",
    );
    const mac = computeOutboxSnapshotMac(snapshot, secretBytes, expiresAt);
    return expiresAt === undefined
      ? { v: 1, snapshot, mac }
      : { v: 1, snapshot, expiresAt, mac };
  }

  /**
   * Rebuild an outbox from a snapshot produced by `exportSnapshot()`
   * (typically after a `JSON.parse` of the persisted form). `opts`
   * configures the *new* outbox (`maxAttempts`/`now`) and is
   * validated exactly like the constructor's.
   *
   * The input is untrusted data and is validated strictly: a
   * non-object snapshot, an unknown top-level field, a `v` other than
   * `1`, a non-array `entries`, or a malformed entry (not an object
   * with exactly `endpoint`/`eventId`/`attempts`/`lastAt` plus an
   * optional `lastError`, an empty/non-string `endpoint`/`eventId`,
   * an `eventId` longer than {@link MAX_EVENT_ID_LENGTH} characters,
   * a negative or non-integer `attempts`, a non-string `lastError`, a
   * non-finite `lastAt`) throws — a corrupt snapshot fails loudly at
   * startup rather than silently clearing a dead letter. Duplicate
   * `(endpoint, eventId)` pairs collapse to their last occurrence.
   *
   * Whether a restored entry reads as pending or dead-lettered is
   * derived from its `attempts` against the new outbox's
   * `maxAttempts` (see {@link PayoutWebhookOutboxSnapshot}).
   *
   * If the snapshot holds more pairs than the restoring outbox's
   * `maxEntries`, the oldest pairs by `lastAt` are dropped until it
   * fits (ties break by snapshot order, earliest first), mirroring
   * `PayoutEventDedupe.restore` — a persisted snapshot can predate
   * a tighter cap, and a restart must not silently grow the ledger
   * past it. The load-time drops are not observable: there is no
   * eviction counter on this class.
   * This covers a single process across its own restart only; see
   * {@link PayoutWebhookOutboxSnapshot} for the multi-instance
   * and trust limits.
   */
  static restore(
    snapshot: unknown,
    opts: PayoutWebhookOutboxOptions = {},
  ): PayoutWebhookOutbox {
    const fail = (detail: string): never => {
      throw new Error(`PayoutWebhookOutbox: invalid snapshot: ${detail}`);
    };
    if (
      typeof snapshot !== "object" ||
      snapshot === null ||
      Array.isArray(snapshot)
    )
      fail("expected an object of the form { v: 1, entries: [...] }");
    const record = snapshot as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key !== "v" && key !== "entries") fail(`unknown field "${key}"`);
    }
    if (record.v !== 1)
      fail(
        `unsupported snapshot version ${JSON.stringify(record.v) ?? String(record.v)} (expected 1)`,
      );
    const rawEntries: unknown = record.entries;
    if (!Array.isArray(rawEntries)) fail("entries must be an array");
    const entriesList = rawEntries as unknown[];
    const parsed: PayoutWebhookOutboxEntry[] = [];
    for (let i = 0; i < entriesList.length; i++) {
      const entry: unknown = entriesList[i];
      if (typeof entry !== "object" || entry === null || Array.isArray(entry))
        fail(`entries[${i}] must be an object`);
      const rec = entry as Record<string, unknown>;
      for (const key of Object.keys(rec)) {
        if (
          key !== "endpoint" &&
          key !== "eventId" &&
          key !== "attempts" &&
          key !== "lastError" &&
          key !== "lastAt"
        )
          fail(`entries[${i}]: unknown field "${key}"`);
      }
      const endpoint: unknown = rec.endpoint;
      const eventId: unknown = rec.eventId;
      const attempts: unknown = rec.attempts;
      const lastError: unknown = rec.lastError;
      const lastAt: unknown = rec.lastAt;
      if (typeof endpoint !== "string" || endpoint === "")
        fail(`entries[${i}]: endpoint must be a non-empty string`);
      if (typeof eventId !== "string" || eventId === "")
        fail(`entries[${i}]: eventId must be a non-empty string`);
      if (
        typeof eventId === "string" &&
        eventId.length > MAX_EVENT_ID_LENGTH
      )
        fail(
          `entries[${i}]: eventId must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${eventId.length}`,
        );
      if (
        typeof attempts !== "number" ||
        !Number.isInteger(attempts) ||
        attempts < 0
      )
        fail(
          `entries[${i}]: attempts must be a non-negative integer`,
        );
      if (lastError !== undefined && typeof lastError !== "string")
        fail(`entries[${i}]: lastError must be a string`);
      if (typeof lastAt !== "number" || !Number.isFinite(lastAt))
        fail(`entries[${i}]: lastAt must be a finite number (milliseconds)`);
      const parsedEntry: PayoutWebhookOutboxEntry = {
        endpoint: endpoint as string,
        eventId: eventId as string,
        attempts: attempts as number,
        lastAt: lastAt as number,
      };
      if (typeof lastError === "string") parsedEntry.lastError = lastError;
      parsed.push(parsedEntry);
    }

    const outbox = new PayoutWebhookOutbox(opts);
    for (const entry of parsed) {
      let byEvent = outbox.records.get(entry.endpoint);
      if (byEvent === undefined) {
        byEvent = new Map<string, PayoutWebhookOutboxEntry>();
        outbox.records.set(entry.endpoint, byEvent);
      }
      // Duplicate pairs collapse to their last occurrence (position
      // and record), mirroring the recency rule in
      // `PayoutEventDedupe.restore`.
      byEvent.delete(entry.eventId);
      byEvent.set(entry.eventId, { ...entry });
    }
    // Trim an over-capacity snapshot to the newest pairs by `lastAt`
    // (ties break by snapshot order, earliest first), mirroring
    // `PayoutEventDedupe.restore`. `restoreSignedSnapshot` funnels
    // through here, so signed restores trim the same way.
    if (outbox.size > outbox.maxEntries) {
      const excess = outbox.size - outbox.maxEntries;
      const all: PayoutWebhookOutboxEntry[] = [];
      for (const byEvent of outbox.records.values()) {
        for (const entry of byEvent.values()) all.push(entry);
      }
      const drop = new Set(
        all
          .map((_, i) => i)
          .sort((a, b) => all[a]!.lastAt - all[b]!.lastAt || a - b)
          .slice(0, excess),
      );
      for (let i = 0; i < all.length; i++) {
        if (drop.has(i)) outbox.removePair(all[i]!.endpoint, all[i]!.eventId);
      }
    }
    return outbox;
  }

  /** Alias of {@link PayoutWebhookOutbox.restore} (snapshot naming). */
  static fromSnapshot(
    snapshot: unknown,
    opts: PayoutWebhookOutboxOptions = {},
  ): PayoutWebhookOutbox {
    return PayoutWebhookOutbox.restore(snapshot, opts);
  }

  /**
   * Rebuild an outbox from a signed envelope produced by
   * {@link PayoutWebhookOutbox.exportSignedSnapshot} (typically
   * after a `JSON.parse` of the persisted form). `opts` configures
   * the *new* outbox (`maxAttempts`/`now`) and is validated exactly
   * like the constructor's. The returned outbox is a fresh object —
   * nothing is installed into any existing outbox, so a failed
   * restore leaves the caller's outboxes untouched.
   *
   * Restore is fail-closed in the same order as the unsigned path,
   * with authenticity checked first: an envelope with an unknown
   * field (including a smuggled `secret`), a version other than
   * `1`, a malformed `mac`, or a MAC that does not match the
   * snapshot under `secret` throws a descriptive configuration
   * `Error` and no outbox is produced — a tampered `attempts`
   * count, a tampered `lastError`/`lastAt`, a tampered
   * `(endpoint, eventId)` key, or a wrong secret all fail here,
   * before any snapshot parsing, so a tampered envelope can never
   * partially install. A MAC-valid envelope whose snapshot is
   * itself malformed then fails through the same strict snapshot
   * validation as {@link PayoutWebhookOutbox.restore}, again
   * with no outbox produced. The MAC comparison is constant-time
   * over equal-length hex digests; a wrong-length `mac` is rejected
   * as malformed before comparison.
   *
   * When the envelope carries `expiresAt`, restore additionally
   * checks it after the MAC — so a tampered timestamp fails as a
   * MAC mismatch first, never as an expiry — and before any
   * snapshot parsing: the envelope is expired only when
   * `now > Date.parse(expiresAt)`, so restoring at exactly
   * `expiresAt` still succeeds, and an expired envelope throws a
   * descriptive `Error` with no outbox produced. The clock is the
   * restore options' `now` (`opts.now`, default `Date.now`), the
   * same clock the restored outbox records new attempts against.
   * An envelope without `expiresAt` never expires.
   *
   * On success the semantics are exactly
   * {@link PayoutWebhookOutbox.restore}'s: duplicate pairs
   * collapse to their last occurrence, and whether a restored entry
   * reads as pending or dead-lettered is derived from its
   * `attempts` against the new outbox's `maxAttempts`.
   *
   * The unsigned `restore()` and this signed restore do not accept
   * each other's input: an unsigned snapshot has no `mac` (and an
   * `entries` field where the envelope expects `snapshot`), and a
   * signed envelope has fields the unsigned path rejects — so a
   * caller cannot silently downgrade a signed restore to the
   * trusted-configuration path.
   */
  static restoreSignedSnapshot(
    envelope: unknown,
    secret: string | Buffer,
    opts: PayoutWebhookOutboxOptions = {},
  ): PayoutWebhookOutbox {
    // A null/non-object options value is a caller bug (#1330): fail
    // closed before the envelope is touched — `opts.now` is read
    // below for the expiry check, and the unsigned `restore()` at
    // the end would otherwise be the first place to reject it.
    assertOptionsObject(opts, "PayoutWebhookOutbox");
    const secretBytes = outboxSignedSnapshotSecretBytes(secret);
    const fail = (detail: string): never => {
      throw new Error(
        `PayoutWebhookOutbox: invalid signed snapshot envelope: ${detail}`,
      );
    };
    if (
      typeof envelope !== "object" ||
      envelope === null ||
      Array.isArray(envelope)
    )
      fail("expected an object of the form { v: 1, snapshot, mac }");
    const record = envelope as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (
        key !== "v" &&
        key !== "snapshot" &&
        key !== "mac" &&
        key !== "expiresAt"
      )
        fail(`unknown field "${key}"`);
    }
    if (record.v !== 1)
      fail(
        `unsupported envelope version ${JSON.stringify(record.v) ?? String(record.v)} (expected 1)`,
      );
    const expiresAt = signedSnapshotExpiresAt(record, fail);
    const mac = record.mac;
    if (typeof mac !== "string" || !/^[0-9a-f]{64}$/.test(mac))
      throw new Error(
        "PayoutWebhookOutbox: invalid signed snapshot envelope: mac must be a 64-character lowercase hex HMAC-SHA256 digest",
      );
    const snapshot = record.snapshot;
    if (
      typeof snapshot !== "object" ||
      snapshot === null ||
      Array.isArray(snapshot)
    )
      fail('"snapshot" must be an object');
    const expectedMac = computeOutboxSnapshotMac(
      snapshot as PayoutWebhookOutboxSnapshot,
      secretBytes,
      expiresAt,
    );
    const macBytes = Buffer.from(mac, "hex");
    const expectedBytes = Buffer.from(expectedMac, "hex");
    if (
      macBytes.length !== expectedBytes.length ||
      !timingSafeEqual(macBytes, expectedBytes)
    )
      throw new Error(
        "PayoutWebhookOutbox: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong",
      );
    // MAC verified — now the expiry check, then the same strict
    // structural validation as restore().
    assertSignedSnapshotNotExpired(
      expiresAt,
      signedSnapshotRestoreNow(opts.now, "PayoutWebhookOutbox"),
      "PayoutWebhookOutbox",
    );
    return PayoutWebhookOutbox.restore(snapshot, opts);
  }

  /** Alias of {@link PayoutWebhookOutbox.restoreSignedSnapshot} (snapshot naming). */
  static fromSignedSnapshot(
    envelope: unknown,
    secret: string | Buffer,
    opts: PayoutWebhookOutboxOptions = {},
  ): PayoutWebhookOutbox {
    return PayoutWebhookOutbox.restoreSignedSnapshot(envelope, secret, opts);
  }
}

/* ------------------------------------------------------------------ */
/* Outbox retry runner                                                 */
/* ------------------------------------------------------------------ */

/**
 * Abortable sleep for the retry runner's between-rounds backoff: the
 * default `sleepImpl` when the caller injects none. Built on
 * {@link sleepWithSignal} over the module's {@link defaultSleep}, so
 * an abort rejects — the runner converts a rejection while the
 * signal is aborted into `aborted: true` in the summary, and a
 * rejection while the signal is live propagates as a bug in the
 * sleep implementation.
 */
async function sleepAbortable(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  const aborted = await sleepWithSignal(ms, defaultSleep, signal);
  if (aborted) throw new Error("payout webhook outbox retry aborted");
}

/**
 * One re-delivery attempt by {@link retryPayoutWebhookOutbox}:
 * re-send the payout event for `(endpoint, eventId)` and report
 * whether the receiver accepted it (`true` = 2xx). The runner does
 * not build or sign the payload — wrap {@link deliverPayoutWebhook}
 * (or any transport that returns a boolean) so the runner stays
 * transport-agnostic and testable with a stub. Per this module's
 * report-don't-throw convention, wrap the delivery's result object
 * (`result.ok`) rather than a try/catch: `deliverPayoutWebhook`
 * reports a failure as `{ ok: false, ... }`, it never throws one.
 * A resolution to a non-boolean is recorded as a failed attempt
 * for that pair (with a named error) and the run continues with
 * the remaining pairs — it never throws out of the runner
 * (backlog #1407).
 */
export type PayoutWebhookOutboxDeliverOne = (
  endpoint: string,
  eventId: string,
) => Promise<boolean>;

/** Options for {@link retryPayoutWebhookOutbox}. All fields optional. */
export interface PayoutWebhookOutboxRetryOptions {
  /**
   * How many rounds over the pending list to run. Default 1: one pass
   * over whatever is pending when the call starts. Each round
   * re-reads `outbox.pending()`, so pairs acknowledged or
   * dead-lettered in an earlier round are not revisited. Must be a
   * positive integer.
   */
  maxRounds?: number;
  /**
   * Base backoff between rounds in milliseconds. The wait before
   * round `r` (1-based, i.e. the second round waits `backoffMs`, the
   * third `backoffMs * 2`) is `backoffMs * 2^(r-1)` — the same
   * exponential schedule as {@link deliverPayoutWebhook}'s
   * per-attempt backoff. Default 1000. May be 0 in tests.
   */
  backoffMs?: number;
  /**
   * Opt-in jitter, in milliseconds, added on top of each between-rounds
   * backoff (`backoffMs * 2^(r-1) + Math.random() * jitterMs`).
   * Default `0` — the delay schedule is exactly the deterministic
   * backoff sequence. `Math.random` is only de-synchronizing retry
   * schedules, never generating secret material.
   */
  jitterMs?: number;
  /**
   * Maximum number of re-deliveries in flight at once within a round.
   * Default 1 (serial): one pair at a time, in `pending()` order.
   * Set it higher for a bounded pool — a new pair starts only when
   * one settles — the same pool semantics as
   * `DeliverPayoutWebhookToManyOptions.maxConcurrency`, so a
   * 50-pair backlog never opens 50 simultaneous connections. Must be
   * a positive integer when present. Results are reported per pair
   * through the outbox either way; the summary counts do not depend
   * on the concurrency.
   */
  maxConcurrency?: number;
  /**
   * Optional external abort signal. Checked at round boundaries: an
   * abort stops the run before the next round starts (and aborts the
   * between-rounds sleep), and the summary reports `aborted: true`
   * with whatever the earlier rounds already did — acknowledged
   * pairs stay acknowledged, recorded failures stay recorded. A
   * round already in flight runs to its end; the signal does not
   * cancel an in-flight `deliverOne` call itself — a `deliverOne`
   * that wraps `deliverPayoutWebhook` should be passed the same
   * signal so the delivery aborts too.
   */
  signal?: AbortSignal;
  /**
   * Sleep implementation for the between-rounds backoff. Defaults to
   * an abortable `setTimeout` sleep (the same helper
   * {@link deliverPayoutWebhook} uses, via {@link sleepWithSignal}).
   * Inject a stub in tests to record the delay sequence without
   * waiting, or a custom clock in production. The implementation
   * receives the runner's `signal` and must honor it: a sleep that
   * rejects while the signal is aborted ends the run as
   * `aborted: true`; a sleep that rejects while the signal is NOT
   * aborted is a bug in the sleep implementation and propagates.
   */
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * Clock source (milliseconds since the epoch) for the `at` stamped
   * on the attempts the runner records. Defaults to `Date.now`.
   * Inject a fake clock for deterministic tests. This is the
   * runner's clock only — the outbox keeps the clock it was built
   * with for attempts recorded without an explicit `at`. The
   * runner resolves it once per round, before any pair in that
   * round is delivered, and a non-finite reading throws a
   * configuration error there (backlog #1333) instead of
   * surfacing mid-round from `recordAttempt`.
   */
  now?: () => number;
  /**
   * Dry-run rehearsal: when `true`, the runner takes one pass over
   * `outbox.pending()` and reports what it would retry — one
   * `{ endpoint, eventId, wouldRetry: true }` entry per pending
   * pair, in `pending()` order, on the summary's `wouldRetry`
   * field — without calling `deliverOne`, recording anything,
   * acknowledging anything, or sleeping. `maxRounds`/`backoffMs`
   * are still validated but unused: with no state change every
   * round would see the same pending list, so a dry run is always
   * a single pass. An already-aborted `signal` reports
   * `aborted: true` with an empty `wouldRetry` list: the abort
   * stops the run before any pair is selected, so nothing would
   * have been retried. Default `false`. Must be a boolean when
   * present.
   */
  dryRun?: boolean;
}

/**
 * One pair a dry run of {@link retryPayoutWebhookOutbox} would
 * have retried. `wouldRetry` answers only "in the pending
 * selection", never "would succeed": the runner never calls
 * `deliverOne` in a dry run, so a pair whose delivery would fail is
 * still listed — exactly like the `wouldAct` results of
 * `actOnStaleTasks`' dry run.
 */
export interface PayoutWebhookOutboxRetryDryRunEntry {
  /** The endpoint the pair would have been re-delivered to. */
  endpoint: string;
  /** The event the pair would have been re-delivered for. */
  eventId: string;
  /** Always `true`: this pair is in the set the dry run selected. */
  wouldRetry: true;
}

/**
 * Aggregate outcome of {@link retryPayoutWebhookOutbox}. Counts
 * are exact: `attempted` is the number of `deliverOne` calls made,
 * `acknowledged` the number of pairs cleared by a successful
 * re-delivery, and `stillPending`/`deadLettered` are the outbox's
 * own `pending()`/`deadLetter()` lengths when the run ended — so
 * `attempted` always equals the number of re-delivery attempts, and
 * `acknowledged + stillPending + deadLettered` is the number of
 * pairs the run started with, minus any pair that was already
 * dead-lettered (those were never attempted). On a dry run
 * (`opts.dryRun: true`) `attempted` and `acknowledged` are 0 and
 * `wouldRetry` lists the pairs that would have been retried.
 */
export interface PayoutWebhookOutboxRetrySummary {
  /** Number of `deliverOne` calls made. */
  attempted: number;
  /** Number of pairs cleared by a successful re-delivery. */
  acknowledged: number;
  /** Pairs still pending when the run ended (`outbox.pending().length`). */
  stillPending: number;
  /** Pairs dead-lettered when the run ended (`outbox.deadLetter().length`). */
  deadLettered: number;
  /** `true` only when the run stopped early because `signal` aborted. */
  aborted: boolean;
  /**
   * Dry-run only: the pairs a dry run would have retried, in
   * `pending()` order — one `{ endpoint, eventId, wouldRetry: true }`
   * entry per pair pending when the call started. Absent on live
   * runs (a live summary never carries it, so `attempted` stays the
   * exact count of `deliverOne` calls made). An aborted dry run
   * reports an empty list: the abort stops the run before any pair
   * is selected. Each entry is a fresh object — mutating it does
   * not affect the ledger.
   */
  wouldRetry?: PayoutWebhookOutboxRetryDryRunEntry[];
}

/**
 * Resolve one reading of the retry runner's clock, fail-closed
 * (backlog #1333, same contract as {@link PayoutEventDedupe}'s
 * `resolveNow` #1290 and the sibling escrow
 * `retrySettlementWebhookOutbox` #1332): the reading must be a
 * finite number of milliseconds since the epoch. A bad clock
 * throws a configuration `Error` here — at the round boundary,
 * before any pair in that round is delivered — instead of
 * surfacing mid-round as `recordAttempt`'s "at must be a finite
 * number", which escapes the per-pair worker, rejects the
 * runner's `Promise.all`, and kills the whole multi-pair run
 * with no summary. The resolved value is the `at` stamped on
 * every attempt the round records, so a clock that goes bad
 * mid-round cannot corrupt this round's ledger: the failure
 * surfaces at the next round's boundary, with earlier rounds'
 * results kept.
 */
function resolveRunnerNow(clock: () => number): number {
  const t = clock();
  if (typeof t !== "number" || !Number.isFinite(t)) {
    throw new Error(
      `retryPayoutWebhookOutbox: now must return a finite number of milliseconds since the epoch, got ${String(t)}`,
    );
  }
  return t;
}

/**
 * Re-deliver a {@link PayoutWebhookOutbox}'s pending pairs — the
 * opt-in retry loop for the failure ledger, so callers do not have to
 * hand-write the same loop (and hand-write its two easiest mistakes:
 * retrying a dead letter, and forgetting to clear a pair after a
 * success).
 *
 * Semantics, mirroring the outbox's own counting rules:
 * - Each round works on a fresh `outbox.pending()` snapshot: pairs
 *   already dead-lettered are never re-delivered, and a pair that
 *   dead-letters mid-run (its `recordAttempt` hits `maxAttempts`)
 *   is not revisited by a later round.
 * - A successful re-delivery (`deliverOne` resolves `true`) calls
 *   `outbox.acknowledge(endpoint, eventId)`, clearing the pair so a
 *   later failure counts from 1 again.
 * - A failed re-delivery (`false`, a `deliverOne` that throws, or
 *   a `deliverOne` that resolves to a non-boolean) calls
 *   `outbox.recordAttempt({ endpoint, eventId, ok: false,
 *   error?, at })`, pushing the pair one step toward the dead
 *   letter; a thrown error is recorded with its message, and a
 *   non-boolean resolution with a named `deliverOne must resolve
 *   to a boolean, got …` error — neither crashes the run
 *   (backlog #1407). A misshapen return from one transport must
 *   not abort the whole round and starve the remaining pairs.
 * - The runner clock is resolved once per round, before any pair
 *   in that round is delivered: a non-finite reading throws a
 *   configuration error and the run fails there, with earlier
 *   rounds' attempts kept in the ledger (backlog #1333). A dry
 *   run never reads the clock.
 * - Between rounds the runner sleeps the exponential backoff
 *   (`backoffMs * 2^(r-1)`, plus opt-in `jitterMs`); with the
 *   default `maxRounds: 1` there is no sleep at all.
 * - `signal` aborts at round boundaries (see
 *   {@link PayoutWebhookOutboxRetryOptions.signal}): already-made
 *   attempts keep their results, and the summary reports
 *   `aborted: true`.
 * - Dry run (`opts.dryRun: true`): the safe rehearsal port — one
 *   pass over `outbox.pending()` is reported as `wouldRetry`
 *   entries on the summary, and nothing is delivered, recorded,
 *   acknowledged, or slept. A dry run never changes the ledger,
 *   so rehearsing and then running the live retry still delivers
 *   every pair.
 * - A null/non-object `opts` (#1330) throws
 *   `retryPayoutWebhookOutbox: opts must be an object` before any
 *   pair is touched, never a bare `TypeError`.
 *
 * Honest limits: the runner is in-process only — it retries the
 * pairs this process's outbox holds, and a process that dies loses
 * the ledger unless it exported a snapshot first (see the outbox's
 * snapshot methods). It introduces no durable queue: the runner
 * never persists anything, and `maxRounds` bounds the loop so a
 * run cannot spin forever on a permanently-down endpoint. A
 * deployment that needs retries across restarts or processes must
 * build them over shared storage (a database outbox table, a
 * queue, …) instead.
 */
export async function retryPayoutWebhookOutbox(
  outbox: PayoutWebhookOutbox,
  deliverOne: PayoutWebhookOutboxDeliverOne,
  opts: PayoutWebhookOutboxRetryOptions = {},
): Promise<PayoutWebhookOutboxRetrySummary> {
  if (!(outbox instanceof PayoutWebhookOutbox)) {
    throw new Error(
      "retryPayoutWebhookOutbox: outbox must be a PayoutWebhookOutbox",
    );
  }
  if (typeof deliverOne !== "function") {
    throw new Error(
      "retryPayoutWebhookOutbox: deliverOne must be a function",
    );
  }
  // A null/non-object options value is a caller bug (#1330): fail
  // closed before `maxRounds` is read, never as `Cannot read
  // properties of null (reading 'maxRounds')`.
  assertOptionsObject(opts, "retryPayoutWebhookOutbox");
  const maxRounds = opts.maxRounds ?? 1;
  if (!Number.isInteger(maxRounds) || maxRounds < 1) {
    throw new Error(
      `retryPayoutWebhookOutbox: maxRounds must be a positive integer, got ${String(
        opts.maxRounds,
      )}`,
    );
  }
  const backoffMs = opts.backoffMs ?? 1000;
  if (!Number.isFinite(backoffMs) || backoffMs < 0) {
    throw new Error(
      `retryPayoutWebhookOutbox: backoffMs must be a non-negative number, got ${String(
        opts.backoffMs,
      )}`,
    );
  }
  const jitterMs = opts.jitterMs ?? 0;
  if (!Number.isFinite(jitterMs) || jitterMs < 0) {
    throw new Error(
      `retryPayoutWebhookOutbox: jitterMs must be a non-negative number, got ${String(
        opts.jitterMs,
      )}`,
    );
  }
  const maxConcurrency = opts.maxConcurrency ?? 1;
  if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
    throw new Error(
      `retryPayoutWebhookOutbox: maxConcurrency must be a positive integer, got ${String(
        opts.maxConcurrency,
      )}`,
    );
  }
  if (opts.signal !== undefined && !(opts.signal instanceof AbortSignal)) {
    throw new Error(
      `retryPayoutWebhookOutbox: signal must be an AbortSignal, got ${String(
        opts.signal,
      )}`,
    );
  }
  if (opts.sleepImpl !== undefined && typeof opts.sleepImpl !== "function") {
    throw new Error(
      "retryPayoutWebhookOutbox: sleepImpl must be a function",
    );
  }
  if (opts.now !== undefined && typeof opts.now !== "function") {
    throw new Error("retryPayoutWebhookOutbox: now must be a function");
  }
  if (opts.dryRun !== undefined && typeof opts.dryRun !== "boolean") {
    throw new Error(
      `retryPayoutWebhookOutbox: dryRun must be a boolean, got ${String(
        opts.dryRun,
      )}`,
    );
  }
  const signal = opts.signal;
  const clock = opts.now ?? Date.now;
  const sleep = opts.sleepImpl ?? sleepAbortable;

  if (opts.dryRun === true) {
    // Rehearsal only: report what one pass over the current pending
    // list would retry. No deliverOne call, no ledger write, no
    // sleep — and no rounds, since with no state change every round
    // would see the same list. An already-aborted signal stops the
    // run before any pair is selected, so nothing would be retried.
    if (signal?.aborted) {
      return {
        attempted: 0,
        acknowledged: 0,
        stillPending: outbox.pending().length,
        deadLettered: outbox.deadLetter().length,
        aborted: true,
        wouldRetry: [],
      };
    }
    return {
      attempted: 0,
      acknowledged: 0,
      stillPending: outbox.pending().length,
      deadLettered: outbox.deadLetter().length,
      aborted: false,
      wouldRetry: outbox.pending().map((entry) => ({
        endpoint: entry.endpoint,
        eventId: entry.eventId,
        wouldRetry: true as const,
      })),
    };
  }

  let attempted = 0;
  let acknowledged = 0;
  let aborted = false;

  for (let round = 0; round < maxRounds; round++) {
    // Round boundary: an abort stops the run before the next round
    // starts; whatever earlier rounds did stays recorded.
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    const entries = outbox.pending();
    if (entries.length === 0) break;
    // Resolve the runner clock once for this round, before any
    // pair is delivered (backlog #1333): a non-finite reading
    // throws a configuration error here, and the resolved value
    // stamps every attempt this round records, so a clock that
    // goes bad mid-round cannot corrupt this round's ledger.
    const roundNow = resolveRunnerNow(clock);
    // Bounded pool over this round's snapshot (default serial): a
    // worker takes the next entry only when one settles, and the
    // single-worker loop assigns indices without awaiting between
    // read and increment, so no two workers take one entry. The
    // snapshot is per round — a pair acknowledged or dead-lettered
    // here is not revisited by a later round.
    let next = 0;
    const runWorker = async (): Promise<void> => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= entries.length) return;
        const entry = entries[index]!;
        let ok: boolean;
        try {
          ok = await deliverOne(entry.endpoint, entry.eventId);
        } catch (err) {
          // A throwing deliverOne is a failed attempt, not a runner
          // crash: record it with the error message and keep going.
          attempted += 1;
          outbox.recordAttempt({
            endpoint: entry.endpoint,
            eventId: entry.eventId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
            at: roundNow,
          });
          continue;
        }
        // A `deliverOne` that resolves to a non-boolean is a failed
        // attempt for this pair only, not a runner crash (backlog
        // #1407): record it with a named error and keep going, so
        // one misshapen transport return cannot abort the whole
        // round and starve the remaining pairs.
        attempted += 1;
        if (typeof ok !== "boolean") {
          outbox.recordAttempt({
            endpoint: entry.endpoint,
            eventId: entry.eventId,
            ok: false,
            error: `retryPayoutWebhookOutbox: deliverOne must resolve to a boolean, got ${typeof ok}`,
            at: roundNow,
          });
          continue;
        }
        if (ok) {
          outbox.acknowledge(entry.endpoint, entry.eventId);
          acknowledged += 1;
        } else {
          outbox.recordAttempt({
            endpoint: entry.endpoint,
            eventId: entry.eventId,
            ok: false,
            at: roundNow,
          });
        }
      }
    };
    const workerCount = Math.min(maxConcurrency, entries.length);
    await Promise.all(
      Array.from({ length: workerCount }, () => runWorker()),
    );
    if (round + 1 < maxRounds) {
      // Between-rounds backoff. A sleep that rejects while the
      // signal is aborted ends the run at this boundary; any other
      // sleep failure is a bug in the sleep implementation and
      // propagates instead of being masked as an abort.
      try {
        // The wait is clamped to the Node `setTimeout` ceiling here,
        // not inside `sleepAbortable`: an injected `sleepImpl` is
        // called directly (it bypasses `sleepWithSignal`, the
        // delivery loop's choke point), so the cap must be applied
        // at this call site for the recorded schedule to stay
        // capped. The default sleep is capped twice over
        // (idempotent) — once here, once in `sleepWithSignal` /
        // `defaultSleep`.
        await sleep(
          clampTimerMs(jitteredBackoffMs(round, backoffMs, jitterMs)),
          signal,
        );
      } catch (err) {
        if (signal?.aborted) {
          aborted = true;
          break;
        }
        throw err;
      }
    }
  }

  return {
    attempted,
    acknowledged,
    stillPending: outbox.pending().length,
    deadLettered: outbox.deadLetter().length,
    aborted,
  };
}

/* ------------------------------------------------------------------ */
/* Delivery                                                            */
/* ------------------------------------------------------------------ */

/**
 * Minimal `fetch` shape {@link deliverPayoutWebhook} depends on. The
 * global `fetch` satisfies it; inject a stub in tests so delivery can be
 * exercised with no network at all (the same testability seam the sibling
 * escrow delivery tests use).
 */
export type PayoutWebhookFetchImpl = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

/** Options for {@link deliverPayoutWebhook}. All fields optional. */
export interface DeliverPayoutWebhookOptions {
  /**
   * Per-attempt request timeout in milliseconds, enforced with an
   * `AbortController` whose signal is passed to the fetch
   * implementation. Default 5000. Must be a finite positive number.
   * The armed timer is clamped to the Node `setTimeout` ceiling
   * (`2^31 - 1` ms, ~24.8 days): a larger configured timeout waits
   * the ceiling instead of misfiring after 1ms, and the timeout
   * error text still reports the configured value.
   */
  timeoutMs?: number;
  /**
   * Total attempts including the initial one. Default 3. Must be a
   * positive integer; `1` disables retries entirely.
   */
  maxAttempts?: number;
  /**
   * Base backoff between retries in milliseconds. The wait before retry
   * n (1-based) is `backoffMs * 2^(n-1)`. Default 1000. May be 0.
   * The armed wait is clamped to the Node `setTimeout` ceiling
   * (`2^31 - 1` ms, ~24.8 days): an exponential schedule that grows
   * past it (e.g. `backoffMs: 60_000` with many attempts) waits the
   * ceiling instead of misfiring after 1ms.
   */
  backoffMs?: number;
  /**
   * Cap, in milliseconds, on the `Retry-After` wait honored on a 429. A
   * faulty or malicious server can answer `Retry-After: 31536000`;
   * without a cap the delivery promise would sleep for a year. The hint
   * is clamped with `Math.min(hinted, maxRetryDelayMs)` before sleeping;
   * default 60000. Only the 429 hint is clamped — the exponential
   * backoff used when the hint is absent or unparsable is unaffected.
   * Must be a finite non-negative number (`0` retries a hinted 429
   * immediately). Either way, the wait actually armed is further
   * capped at the Node `setTimeout` ceiling (`2^31 - 1` ms): a
   * `maxRetryDelayMs` above the ceiling cannot produce a 1ms
   * misfire.
   */
  maxRetryDelayMs?: number;
  /**
   * Opt-in jitter, in milliseconds, added on top of the exponential
   * backoff between retries. Default `0` — the delay schedule is
   * exactly the deterministic backoff sequence and behavior is
   * unchanged. When greater than `0`, each backoff wait becomes
   * `backoffMs * 2^(n-1) + Math.random() * jitterMs`, spreading
   * retries that failed together (a thundering herd after the receiver
   * restarts) across the `[backoff, backoff + jitterMs]` window.
   * `Math.random` is used only for de-synchronization — never for
   * secrets or signatures — so a non-cryptographic RNG is fine. A 429
   * `Retry-After` hint is the receiver's own prescribed time and is
   * always waited exactly, with no jitter added. Must be a finite
   * non-negative number.
   */
  jitterMs?: number;
  /**
   * Opt-out of the default HTTPS enforcement for this delivery.
   * Default `false`: an `http:` URL is a caller configuration error
   * and throws `cannot deliver payout webhook: …` before any request
   * is made (zero fetch calls), because the payload carries a
   * settlement amount and the `X-Hub-Signature-256` HMAC header, and
   * over plaintext that signature header can be captured and replayed
   * in full. Set `true` only for a loopback/test receiver (or another
   * endpoint whose transport is secured some other way). Must be a
   * boolean when present. Honest limit: this only rejects plaintext —
   * it performs no certificate validation or TLS pinning, so an
   * `https:` URL to an untrusted endpoint is still accepted.
   */
  allowInsecureHttp?: boolean;
  /** Fetch implementation. Defaults to the global `fetch`. */
  fetchImpl?: PayoutWebhookFetchImpl;
  /**
   * Sleep implementation used between retries. Defaults to a real
   * `setTimeout` sleep. Inject a recorder in tests to assert the exact
   * delay schedule instead of really sleeping.
   */
  sleepImpl?: (ms: number) => Promise<void>;
  /**
   * Optional external abort signal (the dataquest-side peer of escrow's
   * `DeliverWebhookOptions.signal`). Wired into both the in-flight
   * request and the backoff sleep between retries: aborting the signal
   * ends the whole delivery — no further attempts are made — and the
   * abort is reported as
   * `{ ok: false, attempts: <attempts actually made>, error: "payout webhook delivery aborted" }`
   * (a pre-aborted signal reports `attempts: 0` and makes zero fetch
   * calls). Unlike escrow, whose delivery throws, this module reports
   * delivery outcomes, so an abort is a reported outcome too; only a
   * non-`AbortSignal` value is a caller configuration error and throws
   * before any request is made. The per-attempt `timeoutMs` still
   * applies independently.
   */
  signal?: AbortSignal;
  /**
   * Overall wall-clock budget for the whole delivery, in
   * milliseconds — the single-endpoint peer of the fan-out's
   * `overallDeadlineMs` (`DeliverPayoutWebhookToManyOptions`). When
   * set, a timer aborts the in-flight request (and any pending
   * backoff sleep) once the budget expires, composed with the
   * caller's own `signal`, so an external signal cannot bypass the
   * deadline; a delivery stopped this way reports
   * `{ ok: false, error: "payout webhook delivery timed out: overall deadline of <ms>ms exceeded", deadlineExceeded: true }`
   * instead of the plain abort text, and the attempts actually made
   * are kept. Must be a positive integer when present. The armed
   * timer is clamped to the Node `setTimeout` ceiling (`2^31 - 1`
   * ms, ~24.8 days): a larger configured deadline still stops a
   * hanging endpoint after the ceiling instead of misfiring after
   * 1ms, and the deadline error text still reports the configured
   * value. Honest limit: the deadline aborts via the fetch signal,
   * exactly like an external abort — a fetch implementation that
   * ignores its signal cannot be force-stopped by the deadline
   * either. When unset, behavior is exactly the historical one: no
   * deadline timer is armed and no result carries `deadlineExceeded`.
   */
  overallDeadlineMs?: number;
}

/**
 * Outcome of a {@link deliverPayoutWebhook} call. Delivery outcomes are
 * reported, never thrown: `ok` is `true` only on a 2xx response.
 * Caller configuration errors (invalid URL, invalid options) still
 * throw before any request is made — those are bugs, not outcomes.
 */
export interface DeliverWebhookResult {
  ok: boolean;
  /** Total HTTP attempts made, including the initial one. */
  attempts: number;
  /**
   * HTTP status of the last attempt, when a response was received.
   * The `| undefined` is honest: a network failure (or an abort
   * before any response) has no status, so a failed result genuinely
   * carries `status: undefined` at runtime.
   */
  status?: number | undefined;
  /** Human-readable last failure cause, present when `ok` is `false`. */
  error?: string;
  /**
   * `true` only when an `overallDeadlineMs` budget was set and its
   * timer fired before the delivery settled. Absent (`undefined`) in
   * every other case, including a call with no deadline at all and a
   * delivery that completed before its deadline — the flag marks
   * "the deadline stopped this delivery", never "a deadline was
   * configured". The fan-out's per-endpoint results carry the same
   * flag under the same rule (its aggregate result has its own
   * `deadlineExceeded: boolean`).
   */
  deadlineExceeded?: boolean;
}

/**
 * Parse a `Retry-After` header value into a wait in milliseconds.
 * Accepts delay-seconds (a non-negative number) or an HTTP-date.
 * Returns `undefined` when the value is absent or unparsable, in which
 * case the caller falls back to exponential backoff. A past HTTP-date
 * yields 0 (retry immediately) rather than a negative sleep.
 * The returned delay is clamped to `MAX_NODE_TIMER_MS` (see
 * {@link clampTimerMs}): a server hint above ~24.8 days would otherwise
 * come back as a delay Node's `setTimeout` cannot arm — anything over
 * `2^31 - 1` ms fires after ~1ms instead of waiting — so a direct
 * caller arming the returned value would retry immediately into a
 * retry storm instead of waiting out the hint. The clamped value is
 * still the longest wait the timer can express, matching this module's
 * own timer discipline for backoffs, timeouts, and deadlines.
 * `nowMs` must be a finite epoch-millisecond number: a non-finite clock
 * (NaN, Infinity, or a non-number) throws instead of letting the HTTP-date
 * branch return NaN, which `retryDelayMs` would pass through to
 * `setTimeout(NaN)` — silently collapsing a server-prescribed 429 backoff
 * into an immediate retry. The check runs before any parsing, so the
 * delay-seconds path and an absent value fail closed on a broken clock too.
 * A non-string `value` (a number, boolean, object, array, bigint, …) is a
 * caller type error, not an absent hint, so it throws
 * `parsePayoutRetryAfter: value must be a string, got …` instead of
 * returning `undefined`: silently returning would disguise the mistake as
 * "no hint" and reroute the retry onto exponential backoff, rewriting the
 * retry schedule. Only `null` / `undefined` mean "absent" — a real
 * `Retry-After` header value is always a string.
 */
export function parsePayoutRetryAfter(
  value: string | null | undefined,
  nowMs: number = Date.now(),
): number | undefined {
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
    throw new Error(
      `parsePayoutRetryAfter: nowMs must be a finite epoch-millisecond number, got ${String(nowMs)}`,
    );
  }
  if (value === null || value === undefined) return undefined;
  if (typeof value !== "string") {
    // `JSON.stringify` renders objects and arrays without expanding
    // them; it throws on bigint (and on circular structures), so those
    // fall back to `typeof` — the guard itself must never throw a
    // TypeError, which is the failure it exists to prevent.
    let got: string;
    try {
      got = JSON.stringify(value) ?? String(value);
    } catch {
      got = typeof value;
    }
    throw new Error(
      `parsePayoutRetryAfter: value must be a string, got ${got}`,
    );
  }
  const trimmed = value.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      // Clamp, don't pass through: an unbounded hint such as
      // "999999999999999999999" parses to 1e21 ms, which no Node timer
      // can arm (see the `MAX_NODE_TIMER_MS` note below).
      return clampTimerMs(seconds * 1000);
    }
    return undefined;
  }
  // "-5" is neither a legal delay-seconds value nor a date; Date.parse
  // would happily read it as a year, so reject signed numbers explicitly.
  if (/^[+-]/.test(trimmed)) return undefined;
  const when = Date.parse(trimmed);
  if (Number.isNaN(when)) return undefined;
  // A far-future HTTP-date has the same over-ceiling hazard as a huge
  // delay-seconds value, so it is clamped by the same rule.
  return clampTimerMs(Math.max(0, when - nowMs));
}

/**
 * Exponential backoff with opt-in jitter for retry `attemptIndex`
 * (0-based): `backoffMs * 2^attemptIndex`, plus a uniform
 * `Math.random() * jitterMs` spread when `jitterMs > 0`. The default
 * `jitterMs` of `0` keeps the deterministic pure-exponential schedule;
 * the jitter is never applied to a 429 `Retry-After` hint, which is
 * computed by {@link retryDelayMs} separately.
 */
function jitteredBackoffMs(
  attemptIndex: number,
  backoffMs: number,
  jitterMs: number,
): number {
  const backoff = backoffMs * 2 ** attemptIndex;
  if (jitterMs <= 0) return backoff;
  // Math.random is only de-synchronizing retry schedules (spreading a
  // thundering herd), never generating secret material — a
  // non-cryptographic RNG is fine here.
  return backoff + Math.random() * jitterMs;
}

/**
 * Wait before the next retry: a 429 `Retry-After` hint wins over
 * backoff, clamped to `maxRetryDelayMs` so a runaway hint can never
 * stall delivery longer than the caller allows. The hint is the
 * receiver's own prescribed time and is waited exactly — no jitter is
 * added on top.
 */
function retryDelayMs(
  response: Response,
  attemptIndex: number,
  backoffMs: number,
  maxRetryDelayMs: number,
  jitterMs: number,
): number {
  if (response.status === 429) {
    const hinted = parsePayoutRetryAfter(response.headers.get("retry-after"));
    if (hinted !== undefined) return Math.min(hinted, maxRetryDelayMs);
  }
  return jitteredBackoffMs(attemptIndex, backoffMs, jitterMs);
}

/**
 * The longest delay Node's `setTimeout` can arm: it stores the delay
 * in a 32-bit signed integer, so anything above `2^31 - 1` ms
 * (~24.8 days) triggers a `TimeoutOverflowWarning` and fires after
 * 1ms instead of the requested wait (verified: `setTimeout(3e9)`
 * warns and fires after ~1ms). A caller-controlled duration that
 * grows past it — an exponential backoff (`backoffMs * 2^n`), a
 * server-prescribed 429 `Retry-After` hint, a per-attempt timeout,
 * or a fan-out overall deadline — must be clamped to this ceiling,
 * never armed raw: the delivery then waits the ceiling instead of
 * misfiring immediately into a retry storm.
 */
const MAX_NODE_TIMER_MS = 2 ** 31 - 1;

/**
 * Clamp a caller-supplied wait to the longest delay `setTimeout` can
 * arm. Values at or below the ceiling pass through unchanged, so small
 * backoffs and timeouts keep their exact schedule.
 */
function clampTimerMs(ms: number): number {
  return Math.min(ms, MAX_NODE_TIMER_MS);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    // The timer deliberately stays ref'd: an awaited delivery must keep
    // the process alive until the backoff settles. With an unref'd timer
    // the event loop can drain mid-backoff (stubbed fetch, no live
    // sockets) and the delivery promise then never settles.
    setTimeout(resolve, clampTimerMs(ms));
  });
}

/**
 * POST a signed payout webhook to `url` as JSON with the
 * `X-Hub-Signature-256: <signature>` header. An Ed25519-signed
 * webhook (backlog #1547) additionally carries an `X-Key-Id:
 * <keyId>` header, so the receiver can resolve the signing key
 * before verifying; HMAC webhooks omit it. Every attempt also carries
 * an `Idempotency-Key: <payload eventId>` header and an
 * `X-Event-Id: <payload eventId>` header (the same value as the
 * body's `eventId`, retries included, with no opt-out), so a receiver
 * that deduplicates on either header can do so without parsing the
 * body first — and a gateway that keys only on `X-Event-Id` still has
 * its dedup key when body parsing fails. Both headers are
 * transport-layer hints only: neither is covered by the signature, so
 * a receiver must still verify the signature over the raw body and
 * then deduplicate on the verified body's `eventId` — a header value
 * that disagrees with the verified body is untrusted. The request body is
 * byte-identical to what {@link buildPayoutWebhook} signed, so the
 * receiver can verify it over the raw bytes.
 *
 * Retry policy:
 * - 2xx → `{ ok: true, attempts, status }`.
 * - 429 and 5xx / network errors (including per-attempt timeouts) →
 *   retried with exponential backoff, up to `maxAttempts` total
 *   attempts. A 429 `Retry-After` header (delay-seconds or HTTP-date)
 *   takes precedence over the computed backoff and is clamped to
 *   `maxRetryDelayMs` (default 60s).
 * - Other 3xx/4xx (400, 404, …) → the request itself is at fault; the
 *   result is `{ ok: false, attempts: 1, status, error }` with no
 *   retry. Redirects are never followed (`redirect: "manual"`), so the
 *   signed payload is never re-posted to a redirect target.
 * - When every attempt fails, the result is
 *   `{ ok: false, attempts: maxAttempts, status?, error }` — delivery
 *   failure is reported, not thrown. A per-attempt timeout surfaces in
 *   `error` as `webhook delivery timed out after <timeoutMs>ms`.
 * - An external `opts.signal` aborts the in-flight request and any
 *   pending backoff sleep alike: no further attempts are made and the
 *   result is `{ ok: false, attempts: <attempts actually made>, error:
 *   "payout webhook delivery aborted" }` (a pre-aborted signal makes
 *   zero fetch calls and reports `attempts: 0`). An abort is a caller
 *   request to stop, never a retryable failure — and, per this module's
 *   convention, it is reported in the result, not thrown.
 * - An opt-in `opts.overallDeadlineMs` caps the whole call's
 *   wall-clock time: when the budget expires the in-flight request
 *   (or pending backoff sleep) is aborted and no further attempt is
 *   started, and the result is `{ ok: false, attempts: <attempts
 *   actually made>, error: "payout webhook delivery timed out:
 *   overall deadline of <ms>ms exceeded", deadlineExceeded: true }`
 *   (the attempts already made are kept). It composes with the
 *   external `signal` — whichever fires first wins — and a
 *   `signal` abort keeps the plain abort text. A deadline that never
 *   fires leaves the result untouched (no `deadlineExceeded` flag).
 *
 * Invalid URLs (including the empty string), non-http(s) protocols,
 * `http:` URLs without an explicit `allowInsecureHttp: true` opt-in,
 * and invalid options throw a `cannot deliver payout webhook: …`
 * configuration error before any request is made (zero fetch calls).
 */
/** The one error text every abort path reports (pinned by tests). */
const PAYOUT_DELIVERY_ABORTED = "payout webhook delivery aborted";

/** Delivery options with defaults applied and configuration validated. */
interface ResolvedDeliverOptions {
  timeoutMs: number;
  maxAttempts: number;
  backoffMs: number;
  maxRetryDelayMs: number;
  jitterMs: number;
  allowInsecureHttp: boolean;
  fetchImpl: PayoutWebhookFetchImpl;
  sleepImpl: (ms: number) => Promise<void>;
  // Present as `undefined` when the caller gave no signal: a resolved
  // shape genuinely carries "no signal", so `| undefined` is honest
  // here (unlike the config options, which take omission only).
  signal?: AbortSignal | undefined;
  // Present as `undefined` when the caller set no overall deadline:
  // the same "no deadline" honesty as the signal above.
  overallDeadlineMs?: number | undefined;
}

/**
 * Apply delivery-option defaults and validate them. Invalid values are
 * caller configuration errors and throw `cannot deliver payout webhook:
 * …` before any request is made. Shared by {@link deliverPayoutWebhook}
 * and {@link deliverPayoutWebhookToMany} (which validates the caller's
 * global options once, up front, with the exact same rules).
 */
function resolveDeliverOptions(
  opts: DeliverPayoutWebhookOptions,
): ResolvedDeliverOptions {
  // A null/non-object options value is a caller bug (#1330): fail
  // closed before `timeoutMs` is read, never as `Cannot read
  // properties of null (reading 'timeoutMs')`. This is the shared
  // gate for both the single delivery and the fan-out's call-level
  // options.
  assertOptionsObject(opts, "cannot deliver payout webhook");
  const timeoutMs = opts.timeoutMs ?? 5000;
  const maxAttempts = opts.maxAttempts ?? 3;
  const backoffMs = opts.backoffMs ?? 1000;
  const maxRetryDelayMs = opts.maxRetryDelayMs ?? 60_000;
  const jitterMs = opts.jitterMs ?? 0;
  const allowInsecureHttp = opts.allowInsecureHttp ?? false;
  const fetchImpl: PayoutWebhookFetchImpl =
    opts.fetchImpl ?? ((u, init) => fetch(u, init));
  const sleepImpl = opts.sleepImpl ?? defaultSleep;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error(
      `cannot deliver payout webhook: timeoutMs must be a positive number, got ${String(
        opts.timeoutMs,
      )}`,
    );
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error(
      `cannot deliver payout webhook: maxAttempts must be a positive integer, got ${String(
        opts.maxAttempts,
      )}`,
    );
  }
  if (!Number.isFinite(backoffMs) || backoffMs < 0) {
    throw new Error(
      `cannot deliver payout webhook: backoffMs must be a non-negative number, got ${String(
        opts.backoffMs,
      )}`,
    );
  }
  if (!Number.isFinite(maxRetryDelayMs) || maxRetryDelayMs < 0) {
    throw new Error(
      `cannot deliver payout webhook: maxRetryDelayMs must be a non-negative number, got ${String(
        opts.maxRetryDelayMs,
      )}`,
    );
  }
  if (!Number.isFinite(jitterMs) || jitterMs < 0) {
    throw new Error(
      `cannot deliver payout webhook: jitterMs must be a non-negative number, got ${String(
        opts.jitterMs,
      )}`,
    );
  }
  if (
    opts.allowInsecureHttp !== undefined &&
    typeof opts.allowInsecureHttp !== "boolean"
  ) {
    throw new Error(
      `cannot deliver payout webhook: allowInsecureHttp must be a boolean, got ${String(
        opts.allowInsecureHttp,
      )}`,
    );
  }
  if (opts.fetchImpl !== undefined && typeof opts.fetchImpl !== "function") {
    throw new Error(
      "cannot deliver payout webhook: fetchImpl must be a function",
    );
  }
  if (opts.sleepImpl !== undefined && typeof opts.sleepImpl !== "function") {
    throw new Error(
      "cannot deliver payout webhook: sleepImpl must be a function",
    );
  }
  if (opts.signal !== undefined && !(opts.signal instanceof AbortSignal)) {
    throw new Error(
      `cannot deliver payout webhook: signal must be an AbortSignal, got ${String(
        opts.signal,
      )}`,
    );
  }
  if (
    opts.overallDeadlineMs !== undefined &&
    (!Number.isInteger(opts.overallDeadlineMs) ||
      opts.overallDeadlineMs <= 0)
  ) {
    throw new Error(
      `cannot deliver payout webhook: overallDeadlineMs must be a positive number, got ${String(
        opts.overallDeadlineMs,
      )}`,
    );
  }
  return {
    timeoutMs,
    maxAttempts,
    backoffMs,
    maxRetryDelayMs,
    jitterMs,
    allowInsecureHttp,
    fetchImpl,
    sleepImpl,
    signal: opts.signal,
    overallDeadlineMs: opts.overallDeadlineMs,
  };
}

/**
 * Sleep between retries via the (possibly injected) `sleepImpl`,
 * interruptible by an external abort signal. Resolves `false` when the
 * sleep ran to completion and `true` when the signal was already
 * aborted or aborted while the sleep was pending — in the aborted case
 * the underlying sleep may still be pending in the background, but the
 * caller stops immediately and makes no further attempt. Without a
 * signal this is exactly the injected sleep. (The sibling escrow
 * delivery rejects its sleep promise on abort; this module's
 * report-don't-throw convention turns the same event into a boolean
 * the delivery loop converts into an aborted result.)
 *
 * The requested wait is clamped to the Node `setTimeout` ceiling
 * (`MAX_NODE_TIMER_MS`) before it reaches the sleep implementation,
 * so a recording `sleepImpl` observes the capped schedule and an
 * exponential backoff that grows past the ceiling waits the ceiling
 * instead of misfiring after 1ms (see `clampTimerMs`). The ceiling
 * is applied here — the single choke point for every backoff sleep
 * in this module — rather than at each call site, so the delivery
 * loop and the outbox runner share one rule.
 */
async function sleepWithSignal(
  ms: number,
  sleepImpl: (ms: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<boolean> {
  const waitMs = clampTimerMs(ms);
  if (signal === undefined) {
    await sleepImpl(waitMs);
    return false;
  }
  if (signal.aborted) return true;
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<boolean>((resolve) => {
    onAbort = () => resolve(true);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([
      sleepImpl(waitMs).then(() => false),
      aborted,
    ]);
  } finally {
    if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
  }
}

/**
 * Deliver one signed payout webhook to one endpoint.
 *
 * A null/non-object `webhook` or `opts` (#1330) throws a configuration
 * error (`cannot deliver payout webhook: webhook must be an object` /
 * `…: opts must be an object`) before any request is made, never a
 * bare `TypeError`.
 */
export async function deliverPayoutWebhook(
  url: string,
  webhook: PayoutWebhook,
  opts: DeliverPayoutWebhookOptions = {},
): Promise<DeliverWebhookResult> {
  // A null/non-object webhook is a caller bug (#1330): fail closed
  // before any field is read, never as `Cannot read properties of
  // null (reading 'payload')` inside the signing serialization.
  // The options guard lives in `resolveDeliverOptions` below, so a
  // null options value fails the same way before any request.
  assertObjectInput(webhook, "webhook", "cannot deliver payout webhook");
  const {
    timeoutMs,
    maxAttempts,
    backoffMs,
    maxRetryDelayMs,
    jitterMs,
    allowInsecureHttp,
    fetchImpl,
    sleepImpl,
    signal,
    overallDeadlineMs,
  } = resolveDeliverOptions(opts);

  if (signal?.aborted) {
    // Pre-aborted: the caller asked to stop before we started. Zero
    // fetch calls, and the abort is reported (not thrown) with zero
    // attempts — the same early-exit position escrow's throwing
    // variant takes, adapted to this module's result convention.
    return { ok: false, attempts: 0, error: PAYOUT_DELIVERY_ABORTED };
  }

  let target: URL;
  try {
    target = new URL(url);
  } catch {
    throw new Error(
      `cannot deliver payout webhook: invalid url ${JSON.stringify(url)}`,
    );
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    throw new Error(
      `cannot deliver payout webhook: unsupported protocol ${JSON.stringify(
        target.protocol,
      )} (http/https only)`,
    );
  }
  if (target.protocol === "http:" && !allowInsecureHttp) {
    throw new Error(
      "cannot deliver payout webhook: insecure http url rejected: use https or set allowInsecureHttp: true",
    );
  }

  // Overall deadline: one timer for the whole call, mirroring the
  // fan-out's (`deliverPayoutWebhookToMany`). It flips
  // `deadlineExceeded` and aborts the deadline controller; the
  // controller's signal is composed with the caller's own signal, so
  // neither can outrun the deadline and whichever fires first wins.
  // The timer stays ref'd (never unref'd): a hanging fetch stub is
  // the one case where the timer is the only handle that can settle
  // the call, and it is always cleared in the `finally` below once
  // the delivery has settled.
  let deadlineExceeded = false;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let deadlineSignal: AbortSignal | undefined;
  if (overallDeadlineMs !== undefined) {
    const deadlineController = new AbortController();
    deadlineSignal = deadlineController.signal;
    deadlineTimer = setTimeout(() => {
      deadlineExceeded = true;
      deadlineController.abort();
      // The armed deadline is clamped to the Node `setTimeout` ceiling
      // (see `clampTimerMs`): an over-ceiling `overallDeadlineMs`
      // still stops a hanging endpoint after the ceiling instead of
      // misfiring after 1ms. The deadline error text still reports
      // the configured value.
    }, clampTimerMs(overallDeadlineMs));
  }
  const deadlineError = `payout webhook delivery timed out: overall deadline of ${overallDeadlineMs}ms exceeded`;
  // The one abort outcome, attributed: a delivery the deadline
  // stopped reports the deadline error text with `deadlineExceeded:
  // true`; a delivery the caller's own signal stopped keeps the
  // plain abort text. Every abort return below goes through here,
  // so the attribution cannot drift between paths.
  const abortResult = (
    attempts: number,
    status?: number,
  ): DeliverWebhookResult =>
    deadlineExceeded
      ? {
          ok: false,
          attempts,
          ...(status !== undefined ? { status } : {}),
          error: deadlineError,
          deadlineExceeded: true,
        }
      : {
          ok: false,
          attempts,
          ...(status !== undefined ? { status } : {}),
          error: PAYOUT_DELIVERY_ABORTED,
        };
  // Compose the deadline with the caller's own signal (or pass the
  // caller's signal through untouched when no deadline is set:
  // `combineAbortSignals` returns a lone input as-is, so the
  // no-deadline path is byte-for-byte the historical one).
  const { signal: composedSignal, dispose: disposeDeadlineSignal } =
    combineAbortSignals([signal, deadlineSignal]);

  try {
    const body = canonicalJson(webhook.payload);
    let lastStatus: number | undefined;
    let lastError = "unknown error";
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (composedSignal?.aborted) {
        // Aborted between attempts (e.g. the signal fired just as a
        // backoff sleep completed, or the deadline fired after the
        // previous attempt settled): start no new attempt and report
        // the attempts actually made so far (`attempt` is their
        // count). The deadline is checked here too, so a deadline
        // that fires between attempts never starts another one.
        return abortResult(attempt);
      }
      const attempts = attempt + 1;
      let response: Response;
      try {
        response = await postOnce(
          fetchImpl,
          target,
          webhook.signature,
          webhook.payload.eventId,
          body,
          timeoutMs,
          composedSignal,
          webhook.keyId,
        );
      } catch (err) {
        if (composedSignal?.aborted) {
          // The caller asked to stop, or the deadline fired: report
          // the abort immediately, never treat it as a retryable
          // network failure.
          return abortResult(attempts);
        }
        lastStatus = undefined;
        lastError = err instanceof Error ? err.message : String(err);
        if (attempt < maxAttempts - 1) {
          const aborted = await sleepWithSignal(
            jitteredBackoffMs(attempt, backoffMs, jitterMs),
            sleepImpl,
            composedSignal,
          );
          if (aborted) {
            return abortResult(attempts);
          }
          continue;
        }
        return { ok: false, attempts, error: lastError };
      }
      if (response.ok) {
        return { ok: true, attempts, status: response.status };
      }
      lastStatus = response.status;
      lastError = `server responded with status ${response.status}`;
      if (response.status === 429 || (response.status >= 500 && response.status <= 599)) {
        if (attempt < maxAttempts - 1) {
          const aborted = await sleepWithSignal(
            retryDelayMs(response, attempt, backoffMs, maxRetryDelayMs, jitterMs),
            sleepImpl,
            composedSignal,
          );
          if (aborted) {
            return abortResult(attempts, lastStatus);
          }
          continue;
        }
        return { ok: false, attempts, status: lastStatus, error: lastError };
      }
      // Other 3xx/4xx: retrying the identical signed request changes
      // nothing, and a redirect must never be followed with the payload.
      return {
        ok: false,
        attempts,
        status: response.status,
        error: `webhook delivery failed with status ${response.status} (not retried)`,
      };
    }
    // Unreachable (maxAttempts >= 1 guarantees a return inside the loop),
    // kept so the function has an explicit terminal result.
    return { ok: false, attempts: maxAttempts, status: lastStatus, error: lastError };
  } finally {
    // Every exit path clears the deadline timer (so a settled
    // delivery never keeps the process alive until the budget
    // expires) and detaches the composed-signal listeners.
    if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
    disposeDeadlineSignal();
  }
}

/* ------------------------------------------------------------------ */
/* Multi-endpoint fan-out delivery                                     */
/* ------------------------------------------------------------------ */

/**
 * One fan-out destination for {@link deliverPayoutWebhookToMany}. Each
 * endpoint has its OWN signing secret: the shared payload is signed
 * independently per endpoint, so one endpoint's secret can never verify
 * another endpoint's delivery. The delivery-option fields override the
 * call-level options of {@link deliverPayoutWebhookToMany} for this
 * endpoint only (retry counts are therefore counted per endpoint).
 */
export interface PayoutWebhookEndpoint {
  /** Destination URL (http/https), validated per endpoint. */
  url: string;
  /** This endpoint's signing secret (non-empty string or Buffer). */
  secret: string | Buffer;
  /** Per-endpoint fetch override; defaults to the call-level `fetchImpl`. */
  fetchImpl?: PayoutWebhookFetchImpl;
  /** Per-endpoint sleep override; defaults to the call-level `sleepImpl`. */
  sleepImpl?: (ms: number) => Promise<void>;
  /** Per-endpoint override of the call-level `timeoutMs`. */
  timeoutMs?: number;
  /** Per-endpoint override of the call-level `maxAttempts`. */
  maxAttempts?: number;
  /** Per-endpoint override of the call-level `backoffMs`. */
  backoffMs?: number;
  /** Per-endpoint override of the call-level `maxRetryDelayMs`. */
  maxRetryDelayMs?: number;
  /** Per-endpoint override of the call-level `jitterMs`. */
  jitterMs?: number;
  /**
   * Per-endpoint override of the call-level `allowInsecureHttp`:
   * an `http:` endpoint without an explicit opt-in at either level
   * is reported for that endpoint alone as
   * `{ ok: false, attempts: 0, error: "cannot deliver payout webhook: insecure http url rejected: …" }`.
   */
  allowInsecureHttp?: boolean;
  /** Per-endpoint override of the call-level `signal`. */
  signal?: AbortSignal;
}

/** Options for {@link deliverPayoutWebhookToMany}. All fields optional. */
export interface DeliverPayoutWebhookToManyOptions
  extends DeliverPayoutWebhookOptions {
  /**
   * Payload `at` timestamp shared by every endpoint's copy of the
   * event. Resolved ONCE per call (defaults to the real clock) so all
   * endpoints receive the same logical event, not one event per
   * endpoint with drifting timestamps.
   */
  now?: Date | string;
  /**
   * Payload `eventId` shared by every endpoint (see the eventId
   * semantics on {@link deliverPayoutWebhookToMany}). Defaults to one
   * freshly generated `crypto.randomUUID()` per call; inject a fixed
   * value in tests for determinism. Must be a non-empty string.
   */
  eventId?: string;
  /**
   * Maximum number of endpoints in one call. When set and
   * `endpoints.length` exceeds it, the call throws a caller
   * configuration error before any request is made (zero fetch calls)
   * — an unbounded fan-out is how one settlement event turns into an
   * endpoint explosion. Must be a positive integer when present.
   */
  maxEndpoints?: number;
  /**
   * Maximum number of endpoint deliveries in flight at once. When
   * set, the fan-out runs as a bounded pool: a new endpoint starts
   * only when a running one settles, so a 50-endpoint fan-out never
   * opens 50 simultaneous connections. When unset, every endpoint
   * starts at once (the historical behaviour, unchanged). Must be a
   * positive integer when present. The per-endpoint result shape is
   * identical either way (`results[i]` still corresponds to
   * `endpoints[i]`), and `overallDeadlineMs` keeps its meaning: the
   * deadline still aborts every in-flight delivery, and an endpoint
   * that has not started when the deadline fires is reported as a
   * deadline failure with 0 attempts and no request made.
   */
  maxConcurrency?: number;
  /**
   * Overall wall-clock budget for the whole fan-out, in milliseconds.
   * When set, a timer aborts every in-flight endpoint delivery once
   * the budget expires (composed with each endpoint's own signal, so
   * a per-endpoint signal override cannot bypass the deadline); an
   * endpoint stopped this way reports
   * `{ ok: false, error: "payout webhook delivery timed out: overall deadline of <ms>ms exceeded" }`
   * instead of the plain abort text, and the aggregate result carries
   * `deadlineExceeded: true`. Endpoints that already completed keep
   * their results, and `delivered`/`failed` count exactly what
   * happened. Must be a positive integer when present (validated in
   * the shared `resolveDeliverOptions`, so a bad value throws the
   * single-delivery configuration error before any request). The armed
   * timer is clamped to the Node `setTimeout` ceiling (`2^31 - 1`
   * ms, ~24.8 days): a larger configured deadline still stops a
   * hanging endpoint after the ceiling instead of misfiring after
   * 1ms, and the deadline error text still reports the configured
   * value. Honest limit:
   * the deadline aborts via the fetch signal, exactly like an
   * external abort — a fetch implementation that ignores its signal
   * cannot be force-stopped by the deadline either.
   */
  overallDeadlineMs?: number;
}

/**
 * Aggregate outcome of {@link deliverPayoutWebhookToMany}. `results[i]`
 * always corresponds to `endpoints[i]` (input order is preserved even
 * though deliveries run concurrently), and `delivered + failed` always
 * equals `results.length`.
 */
export interface DeliverPayoutWebhookToManyResult {
  /** Per-endpoint results, in the same order as the input endpoints. */
  results: DeliverWebhookResult[];
  /** How many endpoints reported `ok: true`. */
  delivered: number;
  /** How many endpoints reported `ok: false`. */
  failed: number;
  /**
   * `true` only when an `overallDeadlineMs` budget was set and its
   * timer fired before every endpoint had settled. `false` in every
   * other case, including a call with no deadline at all.
   */
  deadlineExceeded: boolean;
}

/**
 * Fan one PAID task's payout webhook out to many endpoints at once —
 * the marketplace-platform shape where a single settlement event must
 * notify billing, risk, notifications, and other systems, each holding
 * its own secret.
 *
 * Semantics:
 * - Each endpoint gets an independent {@link buildPayoutWebhook} signed
 *   with that endpoint's own secret, delivered via
 *   {@link deliverPayoutWebhook} with the endpoint's option overrides
 *   applied over the call-level options. Retry budgets are therefore
 *   per endpoint: one endpoint burning its retries never consumes
 *   another's.
 * - eventId semantics: ONE shared `eventId` (and one shared `at`) for
 *   the whole call. This is a single logical settlement event fanned
 *   out, not N distinct events — each receiver deduplicates on the
 *   `eventId` within its own endpoint, exactly as for a retried
 *   single-endpoint delivery. Two separate calls (two settlements, or
 *   a caller re-fan-out) get different `eventId`s unless the caller
 *   pins one via `opts.eventId`.
 * - Every endpoint's request independently carries an
 *   `Idempotency-Key` header and an `X-Event-Id` header with that
 *   shared `eventId` (one request per endpoint, each with its own
 *   header values equal to the shared `eventId` — the endpoints do
 *   not get different ids, because they receive the same logical
 *   event). Both headers are transport-layer hints, not part of the
 *   signature: receivers verify the body first and deduplicate on
 *   the verified body's `eventId`.
 * - The call-level `signal` is passed through to every endpoint's
 *   delivery, and an endpoint may override it with its own `signal`.
 *   Aborting stops that endpoint's delivery exactly as in a
 *   single-endpoint call (reported in its result, never thrown); the
 *   result array still carries one entry per endpoint, in input order.
 * - Deliveries run concurrently. One endpoint's failure — retries
 *   exhausted, network error, even a per-endpoint configuration problem
 *   such as an invalid URL or an empty secret — is reported as that
 *   endpoint's `{ ok: false, attempts: 0, error }` result and never
 *   blocks or fails the other endpoints. `maxConcurrency` (when set) bounds
 *   that concurrency: at most that many deliveries are in flight at
 *   once, and the next endpoint starts only when one settles.
 *   Unset, every endpoint starts at once.
 * - Call-level configuration errors DO throw before any request is
 *   made: a missing/empty/non-array `endpoints`, invalid global
 *   delivery options, an invalid shared `now`/`eventId`, or a non-PAID
 *   task are caller bugs, not per-endpoint outcomes.
 * - `maxEndpoints` caps the fan-out size: more endpoints than the cap
 *   throws before any request, and an invalid cap (non-integer, <= 0,
 *   non-finite, non-number) throws the same way.
 * - `maxConcurrency` caps the in-flight concurrency: an invalid cap
 *   (non-integer, <= 0, non-finite, non-number) throws before any
 *   request, the same way as `maxEndpoints`. A deadline that fires
 *   while endpoints are still queued reports those endpoints as
 *   deadline failures with 0 attempts and no request made.
 * - `overallDeadlineMs` caps the whole call's wall-clock time: when
 *   the budget expires, every still-in-flight endpoint is aborted
 *   through a deadline signal composed with that endpoint's own
 *   signal (a per-endpoint signal override does NOT exempt an
 *   endpoint from the deadline). A deadline-stopped endpoint reports
 *   the deadline timeout error, not the plain abort text; endpoints
 *   that already finished keep their results, and the aggregate
 *   result reports `deadlineExceeded: true`.
 *
 * Honest limit: there is no durable queue and no cross-process retry.
 * If the process dies mid-fan-out, some endpoints may have received the
 * event and others not; the caller reconciles by re-delivering and
 * letting receivers deduplicate on the shared `eventId`.
 */
/**
 * Combine several abort signals into one that fires when ANY input
 * fires, with a `dispose()` that detaches the forwarding listeners.
 * With zero or one live input the input signal is returned as-is
 * (dispose is then a no-op), so the no-deadline path is untouched.
 * An already-aborted input aborts the combined signal immediately.
 */
function combineAbortSignals(
  signals: Array<AbortSignal | undefined>,
): { signal: AbortSignal | undefined; dispose: () => void } {
  const live = signals.filter((s): s is AbortSignal => s !== undefined);
  if (live.length <= 1) {
    return { signal: live[0], dispose: () => {} };
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  for (const s of live) s.addEventListener("abort", onAbort, { once: true });
  if (live.some((s) => s.aborted)) controller.abort();
  return {
    signal: controller.signal,
    dispose: () => {
      for (const s of live) s.removeEventListener("abort", onAbort);
    },
  };
}

export async function deliverPayoutWebhookToMany(
  task: TaskLifecycle,
  endpoints: PayoutWebhookEndpoint[],
  opts: DeliverPayoutWebhookToManyOptions = {},
): Promise<DeliverPayoutWebhookToManyResult> {
  if (!Array.isArray(endpoints) || endpoints.length === 0) {
    throw new Error(
      "cannot deliver payout webhook to many endpoints: endpoints must be a non-empty array",
    );
  }
  // A null/non-object task is a caller bug (#1330): fail closed
  // before any field is read, never as `Cannot read properties of
  // null (reading 'state')` in the PAID check below.
  assertObjectInput(task, "task", "cannot build payout webhook");
  // Global delivery options are call-level configuration: validate them
  // once, up front, with the same rules as a single delivery. (Per-
  // endpoint overrides are validated per endpoint, inside the fan-out,
  // so a bad override fails only its own endpoint.)
  resolveDeliverOptions(opts);
  // Fan-out limits are call-level configuration too: validate them
  // before any request, with the same "cannot deliver payout webhook
  // to many endpoints: …" prefix as the endpoints check above.
  if (
    opts.maxEndpoints !== undefined &&
    (!Number.isInteger(opts.maxEndpoints) || opts.maxEndpoints < 1)
  ) {
    throw new Error(
      `cannot deliver payout webhook to many endpoints: maxEndpoints must be a positive integer, got ${String(
        opts.maxEndpoints,
      )}`,
    );
  }
  if (
    opts.maxEndpoints !== undefined &&
    endpoints.length > opts.maxEndpoints
  ) {
    throw new Error(
      `cannot deliver payout webhook to many endpoints: ${endpoints.length} endpoints exceed maxEndpoints ${opts.maxEndpoints}`,
    );
  }
  if (
    opts.maxConcurrency !== undefined &&
    (!Number.isInteger(opts.maxConcurrency) || opts.maxConcurrency < 1)
  ) {
    throw new Error(
      `cannot deliver payout webhook to many endpoints: maxConcurrency must be a positive integer, got ${String(
        opts.maxConcurrency,
      )}`,
    );
  }
  // `overallDeadlineMs` is validated in the shared
  // `resolveDeliverOptions` above (positive integer, same rule as a
  // single delivery), so there is no second fan-out-only check here.
  // A non-PAID task cannot build any endpoint's webhook: also a
  // call-level configuration error, checked before any request.
  if (task.state !== "PAID") {
    throw new Error(
      `cannot build payout webhook: task ${task.id} is in state ${task.state}, only PAID tasks have a completed settlement to announce`,
    );
  }
  // One logical event: resolve the shared timestamp and eventId once.
  const now = opts.now ?? new Date();
  const eventId = opts.eventId ?? randomUUID();
  // The shared build inputs are call-level configuration too: validate
  // them up front (same rules/messages as buildPayoutWebhook) so a bad
  // `now`/`eventId` throws instead of failing every endpoint one by one.
  if (Number.isNaN(new Date(now).getTime())) {
    throw new Error(
      `cannot build payout webhook: invalid 'now' timestamp for task ${task.id}`,
    );
  }
  if (typeof eventId !== "string" || eventId.length === 0) {
    throw new Error(
      `cannot build payout webhook: 'eventId' must be a non-empty string for task ${task.id}`,
    );
  }

  // Overall deadline: one timer for the whole call. It flips
  // `deadlineExceeded` and aborts the shared deadline controller; the
  // per-endpoint delivery below composes that controller's signal
  // with the endpoint's own signal, so no endpoint can outrun it.
  // The timer stays ref'd (never unref'd): a hanging fetch stub is
  // the one case where the timer is the only handle that can settle
  // the call, and it is always cleared in the finally-equivalent
  // step below once every delivery has settled.
  let deadlineExceeded = false;
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  let deadlineSignal: AbortSignal | undefined;
  if (opts.overallDeadlineMs !== undefined) {
    const deadlineController = new AbortController();
    deadlineSignal = deadlineController.signal;
    deadlineTimer = setTimeout(() => {
      deadlineExceeded = true;
      deadlineController.abort();
      // The armed deadline is clamped to the Node `setTimeout` ceiling
      // (see `clampTimerMs`): an over-ceiling `overallDeadlineMs`
      // still stops a hanging endpoint after the ceiling instead of
      // misfiring after 1ms. The deadline error text still reports
      // the configured value.
    }, clampTimerMs(opts.overallDeadlineMs));
  }

  // One endpoint's delivery, in input position `index`. Every failure
  // mode is a per-endpoint result, never a throw: only the call-level
  // validation above throws.
  const deadlineError = `payout webhook delivery timed out: overall deadline of ${opts.overallDeadlineMs}ms exceeded`;
  const deliverOne = async (
    endpoint: PayoutWebhookEndpoint,
    index: number,
  ): Promise<DeliverWebhookResult> => {
    try {
      if (
        endpoint === null ||
        typeof endpoint !== "object" ||
        typeof endpoint.url !== "string"
      ) {
        throw new Error(
          `cannot deliver payout webhook to many endpoints: endpoints[${index}] must be an object with a string url and a secret`,
        );
      }
      const webhook = buildPayoutWebhook(task, endpoint.secret, {
        now,
        eventId,
      });
      // Compose the deadline with the endpoint's own signal (or the
      // call-level one): a per-endpoint signal override does not
      // exempt the endpoint from the overall deadline.
      const { signal, dispose } = combineAbortSignals([
        endpoint.signal ?? opts.signal,
        deadlineSignal,
      ]);
      try {
        // Per-endpoint overrides fall back to the call-level options;
        // either side may be unset, so each field is spread in only
        // when defined — DeliverPayoutWebhookOptions no longer accepts
        // an explicit undefined (exactOptionalPropertyTypes).
        const timeoutMs = endpoint.timeoutMs ?? opts.timeoutMs;
        const maxAttempts = endpoint.maxAttempts ?? opts.maxAttempts;
        const backoffMs = endpoint.backoffMs ?? opts.backoffMs;
        const maxRetryDelayMs =
          endpoint.maxRetryDelayMs ?? opts.maxRetryDelayMs;
        const jitterMs = endpoint.jitterMs ?? opts.jitterMs;
        const allowInsecureHttp =
          endpoint.allowInsecureHttp ?? opts.allowInsecureHttp;
        const fetchImpl = endpoint.fetchImpl ?? opts.fetchImpl;
        const sleepImpl = endpoint.sleepImpl ?? opts.sleepImpl;
        return await deliverPayoutWebhook(endpoint.url, webhook, {
          ...(timeoutMs !== undefined ? { timeoutMs } : {}),
          ...(maxAttempts !== undefined ? { maxAttempts } : {}),
          ...(backoffMs !== undefined ? { backoffMs } : {}),
          ...(maxRetryDelayMs !== undefined ? { maxRetryDelayMs } : {}),
          ...(jitterMs !== undefined ? { jitterMs } : {}),
          ...(allowInsecureHttp !== undefined ? { allowInsecureHttp } : {}),
          ...(fetchImpl !== undefined ? { fetchImpl } : {}),
          ...(sleepImpl !== undefined ? { sleepImpl } : {}),
          ...(signal !== undefined ? { signal } : {}),
        });
      } finally {
        dispose();
      }
    } catch (err) {
      // Per-endpoint pre-flight failures (invalid URL, empty secret,
      // invalid per-endpoint override) fail only this endpoint.
      return {
        ok: false,
        attempts: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };

  // Unbounded (the historical path): every endpoint starts at once.
  // Bounded (`maxConcurrency` set): a pool of at most that many
  // workers, each taking the next endpoint only when one settles.
  // `results[i]` still corresponds to `endpoints[i]` either way, and
  // the single-worker loop below assigns indices without awaiting
  // between read and increment, so no two workers take one endpoint.
  const rawResults: DeliverWebhookResult[] = new Array(endpoints.length);
  if (opts.maxConcurrency === undefined) {
    const settled = await Promise.all(
      endpoints.map((endpoint, index) => deliverOne(endpoint, index)),
    );
    for (let i = 0; i < settled.length; i++) rawResults[i] = settled[i]!;
  } else {
    const workerCount = Math.min(opts.maxConcurrency, endpoints.length);
    let next = 0;
    const runWorker = async (): Promise<void> => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= endpoints.length) return;
        if (deadlineSignal?.aborted) {
          // The deadline fired before this endpoint started: report
          // the deadline failure without making a request.
          rawResults[index] = {
            ok: false,
            attempts: 0,
            error: deadlineError,
            deadlineExceeded: true,
          };
          continue;
        }
        rawResults[index] = await deliverOne(endpoints[index]!, index);
      }
    };
    await Promise.all(
      Array.from({ length: workerCount }, () => runWorker()),
    );
  }
  if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
  // Rewrite only the plain abort outcomes of a deadline-expired call:
  // those are exactly the endpoints the deadline stopped. Endpoints
  // that failed on their own merits (500, network error, bad URL)
  // keep their own error text, and completed endpoints keep theirs.
  const results =
    deadlineExceeded && opts.overallDeadlineMs !== undefined
      ? rawResults.map((r) =>
          !r.ok && r.error === PAYOUT_DELIVERY_ABORTED
            ? {
                ...r,
                error: `payout webhook delivery timed out: overall deadline of ${opts.overallDeadlineMs}ms exceeded`,
                deadlineExceeded: true,
              }
            : r,
        )
      : rawResults;
  const delivered = results.filter((r) => r.ok).length;
  return {
    results,
    delivered,
    failed: results.length - delivered,
    deadlineExceeded,
  };
}

/**
 * One POST attempt with a per-attempt timeout. The timeout aborts the
 * attempt's `AbortController`; a fetch rejection caused by that abort
 * is translated into a clear timeout error. Network errors propagate
 * unchanged so the caller's `error` field names the real cause.
 *
 * Signal composition: the per-attempt timeout and the caller's
 * external `signal` both feed the SAME attempt `AbortController` —
 * the timeout via its timer, the external signal via an `abort`
 * listener forwarded into `controller.abort()` (an already-aborted
 * external signal aborts the attempt before the fetch starts). The
 * fetch only ever sees the composed controller signal, and the catch
 * below attributes the abort: timeout first, then external abort
 * (reported with the module's one abort error text), so the delivery
 * loop can tell "stop, the caller said so" apart from a retryable
 * network failure.
 */
async function postOnce(
  fetchImpl: PayoutWebhookFetchImpl,
  target: URL,
  signature: string,
  eventId: string,
  body: string,
  timeoutMs: number,
  externalSignal?: AbortSignal,
  // Ed25519 key id (backlog #1547): sent as the `X-Key-Id` header
  // when the webhook was Ed25519-signed, so the receiver can resolve
  // the right public key before verifying. Absent on the HMAC path
  // (a shared secret has no key to name) — the header is then omitted
  // entirely, never sent empty. Like `X-Event-Id`, it is a
  // transport-layer hint, not covered by the signature: a receiver
  // must verify the signature over the raw body and treat a header
  // value that disagrees with the verified body as untrusted.
  keyId?: string,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
    // The armed timeout is clamped to the Node `setTimeout` ceiling
    // (see `clampTimerMs`): an over-ceiling `timeoutMs` waits the
    // ceiling instead of misfiring after 1ms. The error text below
    // still reports the configured value, which is what the caller
    // asked for — only the armed timer is capped.
  }, clampTimerMs(timeoutMs));
  // No unref(): with an injected fetchImpl that only settles via this
  // abort, the timeout timer can be the only handle that settles the
  // awaited attempt — unref'ing it lets the event loop drain first.
  // The timer is always cleared in the finally below, so it never
  // outlives the attempt.
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, {
        once: true,
      });
    }
  }
  try {
    return await fetchImpl(target.toString(), {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Hub-Signature-256": signature,
        // Transport-layer idempotency hint only: the signature covers
        // the body, not this header, so receivers must verify the body
        // and deduplicate on the verified body's eventId.
        "Idempotency-Key": eventId,
        // Transport-layer event-dedup hint, same value and same
        // unsigned status as Idempotency-Key: a gateway that dedups
        // on an X-Event-Id header can key on it without parsing the
        // body (and without a body at all when parsing fails), but it
        // must still verify the signature and deduplicate on the
        // verified body's eventId — a header value that disagrees
        // with the verified body is untrusted.
        "X-Event-Id": eventId,
        // Key identifier for the Ed25519 path only (backlog #1547):
        // the receiver resolves this id to a public key before
        // verifying. Omitted on the HMAC path.
        ...(keyId !== undefined ? { "X-Key-Id": keyId } : {}),
      },
      body,
      signal: controller.signal,
      // Never follow redirects: the signed payload must not be re-posted
      // to a redirect target (see the delivery policy above).
      redirect: "manual",
    });
  } catch (err) {
    if (timedOut) {
      throw new Error(`webhook delivery timed out after ${timeoutMs}ms`);
    }
    if (externalSignal?.aborted) {
      throw new Error(PAYOUT_DELIVERY_ABORTED);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}
