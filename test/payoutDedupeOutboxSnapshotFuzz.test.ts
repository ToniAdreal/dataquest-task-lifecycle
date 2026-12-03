/**
 * Signed payout dedupe / outbox snapshot envelope parser fuzz
 * (backlog #1559): the dataquest port of the #1550 quorum-snapshot
 * fuzz to the two remaining signed-snapshot restore entries in
 * `src/settlementWebhook.ts`:
 * `PayoutEventDedupe.restoreSignedSnapshot(envelope, secret, opts?)`
 * (`src/settlementWebhook.ts:2493`) and
 * `PayoutWebhookOutbox.restoreSignedSnapshot(envelope, secret, opts?)`
 * (`src/settlementWebhook.ts:3590`). Both eat attacker-controlled
 * `unknown` envelopes (HMAC-SHA256 `{ v: 1, snapshot, mac }`, with an
 * optional canonical `expiresAt`) and until now were only covered by
 * hand-written corrupt samples
 * (`test/payoutEventDedupeSignedSnapshot.test.ts`,
 * `test/payoutWebhookOutboxSignedSnapshot.test.ts`). #1550 only fuzzed
 * the quorum snapshot restore, never these two entries; and a
 * restored snapshot here directly decides which payout `eventId`s
 * stay deduplicated and which outbox pairs still need a retry — a
 * silently accepted bad snapshot means a double payout or a dropped
 * redelivery.
 *
 * This file subjects both restores to deterministic seeded structural
 * mutations (fixed seed 20261203, mulberry32 — the same generator and
 * seed as the sibling fuzz corpora):
 *
 *   - corpus A: 700 mutations of a no-expiry dedupe envelope over a
 *     seeded store (evt-a / evt-b / evt-e live at restore time,
 *     evt-c / evt-d live at export time but expired by restore time,
 *     so the golden itself exercises the expiry-drop rule)
 *   - corpus B: 300 mutations of the same dedupe store exported with
 *     `expiresAt: 2023-11-15T00:00:00.000Z`, restored with `now` at
 *     T_RESTORE (inside the window)
 *   - corpus C: 300 mutations of a no-expiry outbox envelope over a
 *     seeded ledger (two endpoints; pending, retry, and dead-lettered
 *     pairs)
 *   - corpus D: 300 mutations of the same outbox ledger exported with
 *     the same `expiresAt`, restored with `now` at T_EXPORT
 *
 * Half of each signed corpus is re-signed after mutation with the
 * real secret (via the same independent canonical-JSON
 * re-implementation the hand-written tests use), so the mutations
 * reach the inner snapshot validation instead of dying at the MAC
 * check; the other half keeps the stale MAC, so every tamper is
 * caught by the MAC first. Every mutated envelope goes through a
 * JSON round-trip before restore — the persisted form the restore is
 * documented to receive (`JSON.parse` of the stored envelope).
 *
 * The contract under fuzz is deliberately either/or, with the same
 * assertion calibre as #1550: a mutated input is either accepted AND
 * is a sanitized fixed point (dedupe: the restored store's exported
 * snapshot is exactly the fed entries minus the entries expired at
 * restore time, with duplicate ids collapsed to their last
 * occurrence — and `has()` agrees id by id — re-exporting the
 * restored store re-restores to the same snapshot, and when nothing
 * was sanitized away the re-exported MAC equals the fed MAC;
 * outbox: the restored ledger's pending / dead-lettered sets equal
 * the fed entries with duplicate pairs collapsed to their last
 * occurrence, re-export re-restores to the same sets), or it is
 * rejected with a plain `Error` whose message starts with one of
 * the restore's documented prefixes (`PayoutEventDedupe: invalid
 * signed snapshot envelope:`, `PayoutEventDedupe: signed snapshot
 * MAC mismatch:`, `PayoutEventDedupe: signed snapshot envelope
 * expired at `, `PayoutEventDedupe: invalid snapshot:`, the
 * secret / canonicalization configuration prefixes — and the
 * `PayoutWebhookOutbox:` twins). A TypeError / ReferenceError /
 * SyntaxError / RangeError escaping, or a silently accepted forged
 * id / inflated attempts count / cleared dead letter, fails the run.
 *
 * Timing guard (backlog #246, same pre-emptive alignment as the
 * sibling fuzz files): the per-call 50ms wall-clock budget is
 * asserted on the corpus MEDIAN, plus a separate catastrophic
 * worst-case bound of 20x the budget, so a handful of scheduler
 * pauses cannot fail the run but one pathological input cannot hide
 * behind the median either.
 *
 * Two deliberate restore properties this fuzz pins rather than
 * "fixing": (1) a MAC-valid envelope whose snapshot was re-signed
 * after mutation is trusted as written by the snapshot's owner —
 * a forged id, an inflated `attempts`, or a cleared dead letter in
 * it restores as-is, because the MAC proves the writer held the
 * secret; only a tamper WITHOUT the secret must fail. That is the
 * design the hand-written tests pin ("a tampered eventId is
 * rejected" — with the stale MAC), and the fixed-point assertion
 * covers the re-signed side by demanding the restored state equal
 * the fed snapshot exactly (sanitized only by the documented
 * expiry / duplicate-collapse rules). (2) Restoring a dedupe
 * drops entries already expired against the restore clock and
 * never extends a TTL; restoring an outbox derives pending vs
 * dead-lettered from `attempts` against the restoring outbox's
 * `maxAttempts`, so a snapshot restored under a different cap
 * re-derives the boundary honestly — the fixed point is computed
 * against the restore options actually used, not the golden's.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createHmac } from "node:crypto";
import { PayoutEventDedupe, PayoutWebhookOutbox } from "../src/index.js";
import type {
  PayoutEventDedupeSignedSnapshotEnvelope,
  PayoutEventDedupeSnapshot,
  PayoutWebhookOutboxEntry,
  PayoutWebhookOutboxSignedSnapshotEnvelope,
  PayoutWebhookOutboxSnapshot,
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
const CORPUS_A_CASES = 700;
const CORPUS_B_CASES = 300;
const CORPUS_C_CASES = 300;
const CORPUS_D_CASES = 300;
/** Catastrophic single-case bound: 20x the median budget (see header). */
const CATASTROPHIC_MS = MAX_MS * 20;

const SECRET_DEDUPE = "payout-dedupe-snapshot-signing-secret-for-tests";
const SECRET_OUTBOX = "outbox-snapshot-signing-secret-for-tests";
const WRONG_SECRET = "snapshot-signing-secret-WRONG";
const TTL_MS = 3_600_000; // 1 hour, the dedupe default
const MAX_ATTEMPTS = 3; // the outbox default
const T_EXPORT = 1_700_000_000_000; // 2023-11-14T22:13:20.000Z
const T_RESTORE = T_EXPORT + 2_000;
const EXPIRES_AT = "2023-11-15T00:00:00.000Z";
const ENDPOINT_A = "https://books.example/hooks/settlement";
const ENDPOINT_B = "https://ledger.example/hooks/settlement";

const DEDUPE_RESTORE_OPTS = { ttlMs: TTL_MS, now: () => T_RESTORE };
const OUTBOX_RESTORE_OPTS = { maxAttempts: MAX_ATTEMPTS, now: () => T_EXPORT };

/** Deep-clone a JSON value so mutations don't fight Object.freeze. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Independent canonical-JSON re-implementation (keys sorted
 * recursively, array order preserved) for re-signing mutated
 * snapshots — the same helper the hand-written tests use, so a
 * re-signed envelope passes the library's MAC check exactly when
 * the mutation is MAC-covered and must then face the snapshot
 * validation underneath.
 */
function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  throw new Error(`cannot canonicalize ${typeof value}`);
}

function macFor(snapshot: unknown, secret: string, expiresAt?: string): string {
  const input = expiresAt === undefined ? snapshot : { expiresAt, snapshot };
  return createHmac("sha256", secret)
    .update(canonicalJson(input), "utf8")
    .digest("hex");
}

type Rand = () => number;

function makePicker(rand: Rand) {
  const int = (n: number): number => Math.floor(rand() * n);
  const pick = <T>(arr: readonly T[]): T => arr[int(arr.length)]!;
  return { int, pick };
}

/** Seeded dedupe: evt-a / evt-b / evt-e live at restore time, evt-c / evt-d live at export time but expired by restore time. */
function seededDedupe(): PayoutEventDedupe {
  let t = T_EXPORT;
  const dedupe = new PayoutEventDedupe({ ttlMs: TTL_MS, now: () => t });
  const record = (id: string, at: number): void => {
    t = at;
    dedupe.checkAndRecord(id);
  };
  record("evt-d", T_EXPORT - 3_599_500);
  record("evt-c", T_EXPORT - 3_599_000);
  record("evt-b", T_EXPORT - 2_000);
  record("evt-a", T_EXPORT - 1_000);
  record("evt-e", T_EXPORT - 500);
  t = T_EXPORT;
  return dedupe;
}

/** Seeded outbox: two endpoints; pending, retry, and dead-lettered pairs. */
function seededOutbox(): PayoutWebhookOutbox {
  const outbox = new PayoutWebhookOutbox({
    maxAttempts: MAX_ATTEMPTS,
    now: () => T_EXPORT,
  });
  const fail = (
    endpoint: string,
    eventId: string,
    error: string | undefined,
    at: number,
  ): void => {
    outbox.recordAttempt({ endpoint, eventId, ok: false, ...(error !== undefined ? { error } : {}), at });
  };
  fail(ENDPOINT_A, "evt-0001", "first", T_EXPORT - 1_000);
  fail(ENDPOINT_A, "evt-0002", "first", T_EXPORT - 3_000);
  fail(ENDPOINT_A, "evt-0002", "second", T_EXPORT - 2_000);
  fail(ENDPOINT_A, "evt-0003", "one", T_EXPORT - 5_000);
  fail(ENDPOINT_A, "evt-0003", "two", T_EXPORT - 4_000);
  fail(ENDPOINT_A, "evt-0003", "three", T_EXPORT - 3_000);
  fail(ENDPOINT_B, "evt-0001", undefined, T_EXPORT - 500);
  fail(ENDPOINT_B, "evt-0002", "alpha", T_EXPORT - 6_000);
  fail(ENDPOINT_B, "evt-0002", "beta", T_EXPORT - 5_000);
  fail(ENDPOINT_B, "evt-0002", "timeout", T_EXPORT - 4_000);
  return outbox;
}

const GOLDEN_DEDUPE = (() => {
  const dedupe = seededDedupe();
  return dedupe.exportSignedSnapshot(SECRET_DEDUPE);
})();
const GOLDEN_DEDUPE_EXPIRING = (() => {
  const dedupe = seededDedupe();
  return dedupe.exportSignedSnapshot(SECRET_DEDUPE, {
    expiresAt: EXPIRES_AT,
  });
})();
const GOLDEN_OUTBOX = (() => {
  const outbox = seededOutbox();
  return outbox.exportSignedSnapshot(SECRET_OUTBOX);
})();
const GOLDEN_OUTBOX_EXPIRING = (() => {
  const outbox = seededOutbox();
  return outbox.exportSignedSnapshot(SECRET_OUTBOX, {
    expiresAt: EXPIRES_AT,
  });
})();

type Kind = "dedupe" | "outbox";

/** One structural mutation of a golden envelope object. */
function mutateEnvelope(
  golden:
    | PayoutEventDedupeSignedSnapshotEnvelope
    | PayoutWebhookOutboxSignedSnapshotEnvelope,
  strangerSnapshot: unknown,
  kind: Kind,
  rand: Rand,
): unknown {
  const { int, pick } = makePicker(rand);
  const env = clone(golden) as unknown as Record<string, unknown>;
  const snap = env.snapshot as Record<string, unknown>;
  const entries = Array.isArray(snap?.entries)
    ? (snap.entries as unknown[])
    : [];
  const secret = kind === "dedupe" ? SECRET_DEDUPE : SECRET_OUTBOX;
  const op = int(12);
  switch (op) {
    case 0: {
      // delete a top-level field
      delete env[pick(["v", "snapshot", "mac", "expiresAt"] as const)];
      break;
    }
    case 1: {
      // retype a top-level field
      const field = pick(["v", "mac", "expiresAt", "snapshot"] as const);
      if (field === "v") env.v = pick([2, "1", null, 0, 1.5, true]);
      else if (field === "mac")
        env.mac = pick([
          "0".repeat(63),
          "0".repeat(65),
          "A".repeat(64),
          "g".repeat(64),
          42,
          null,
          "",
          "abcd",
        ]);
      else if (field === "expiresAt")
        env.expiresAt = pick([
          "2023-11-15 00:00:00",
          "2023-11-15T00:00:00Z",
          "2023-11-15",
          42,
          null,
          "",
          "not-a-date",
        ]);
      else env.snapshot = pick([null, 42, "x", [], true]);
      break;
    }
    case 2: {
      // inject an unknown top-level field (including a smuggled secret)
      env[pick(["secret", "bogus", "extra", "signature"])] = pick([
        secret,
        1,
        "x",
        null,
      ]);
      break;
    }
    case 3: {
      // tamper the snapshot's version
      snap.v = pick([2, "1", null, 0, 1.5, true]);
      break;
    }
    case 4: {
      // tamper one entry: forge an id / inflate attempts / move a
      // timestamp / break a field / add an unknown field — the
      // double-payout and dropped-redelivery attacks the envelope
      // exists to stop.
      if (entries.length === 0) {
        // Degenerate golden: invent an entry from nothing.
        if (kind === "dedupe") entries.push(["evt-new", T_EXPORT - 100]);
        else
          entries.push({
            endpoint: ENDPOINT_A,
            eventId: "evt-new",
            attempts: 1,
            lastAt: T_EXPORT - 100,
          });
        break;
      }
      const i = int(entries.length);
      if (kind === "dedupe") {
        const entry = entries[i] as unknown[];
        if (!Array.isArray(entry) || entry.length !== 2) {
          entries[i] = pick([null, 42, "x", [], true]);
          break;
        }
        const sub = int(7);
        if (sub === 0) {
          // Rename the id — to a forged id, to an id already in the
          // store (a duplicate-collapse probe), to an empty / typed /
          // overlong id.
          entry[0] = pick([
            "evt-forged",
            "evt-a",
            "",
            42,
            null,
            "x".repeat(300),
          ]);
        } else if (sub === 1) {
          // Move the first-seen timestamp — into the future (still
          // live), to the epoch (long expired), to the exact TTL
          // boundary (expired), or to a non-number.
          entry[1] = pick([
            T_EXPORT + 1000,
            0,
            -1,
            "x",
            null,
            42,
            T_RESTORE - TTL_MS,
            1.5,
          ]);
        } else if (sub === 2) {
          entry[0] =
            typeof entry[0] === "string"
              ? (entry[0] as string).slice(0, 2)
              : "ev";
        } else if (sub === 3) {
          entry.push("extra");
        } else if (sub === 4) {
          entry.pop();
        } else if (sub === 5) {
          entries[i] = pick([null, 42, "x", {}, true]);
        } else {
          entries.push([...entry]);
        }
      } else {
        const entry = entries[i] as Record<string, unknown>;
        if (
          typeof entry !== "object" ||
          entry === null ||
          Array.isArray(entry)
        ) {
          entries[i] = pick([null, 42, "x", [], true]);
          break;
        }
        const sub = int(8);
        if (sub === 0) {
          entry.endpoint = pick([
            "",
            42,
            null,
            ENDPOINT_B,
            "https://evil.example/hook",
          ]);
        } else if (sub === 1) {
          entry.eventId = pick([
            "evt-forged",
            "evt-0001",
            "",
            42,
            null,
            "x".repeat(300),
          ]);
        } else if (sub === 2) {
          // Inflate the failure count — the push-into-dead-letter
          // attack — or move it across the pending/dead boundary.
          entry.attempts = pick([-1, 1.5, "3", null, 0, 4, 100, 2]);
        } else if (sub === 3) {
          entry.lastAt = pick(["x", null, -5, T_EXPORT + 1000, 0, 1.5]);
        } else if (sub === 4) {
          entry.lastError = pick([42, null, {}, ""]);
        } else if (sub === 5) {
          delete entry[
            pick([
              "endpoint",
              "eventId",
              "attempts",
              "lastAt",
              "lastError",
            ] as const)
          ];
        } else if (sub === 6) {
          entry[pick(["bogus", "note", "signature"])] = pick([1, "x", null]);
        } else {
          entries.push({ ...entry });
        }
      }
      break;
    }
    case 5: {
      // reshape the entries array: drop / duplicate / reorder /
      // replace an entry, or invent a shape-valid entry.
      if (entries.length === 0) {
        if (kind === "dedupe") entries.push(["evt-new", T_EXPORT - 100]);
        else
          entries.push({
            endpoint: ENDPOINT_A,
            eventId: "evt-new",
            attempts: 1,
            lastAt: T_EXPORT - 100,
          });
        break;
      }
      const sub = int(5);
      if (sub === 0) {
        entries.splice(int(entries.length), 1);
      } else if (sub === 1) {
        const i = int(entries.length);
        entries.splice(i, 0, clone(entries[i]));
      } else if (sub === 2) {
        const i = int(entries.length);
        const j = int(entries.length);
        [entries[i], entries[j]] = [entries[j], entries[i]];
      } else if (sub === 3) {
        entries[int(entries.length)] = pick([
          null,
          42,
          "x",
          [],
          true,
          { endpoint: "x" },
        ]);
      } else if (kind === "dedupe") {
        entries.push(["evt-new", T_EXPORT - 100]);
      } else {
        entries.push({
          endpoint: ENDPOINT_A,
          eventId: "evt-new",
          attempts: 1,
          lastAt: T_EXPORT - 100,
        });
      }
      break;
    }
    case 6: {
      // inject an unknown field inside the snapshot itself
      snap[pick(["bogus", "deadline", "extra", "mac"])] = pick([1, "x", null]);
      break;
    }
    case 7: {
      // move the expiry: extend it, pull it into the past, park it
      // exactly on the restore clock (still valid), or drop it from
      // an envelope that expires — or add one to an envelope that
      // never expires.
      if (rand() < 0.5) {
        env.expiresAt = pick([
          "2024-11-15T00:00:00.000Z",
          "2023-11-13T00:00:00.000Z",
          "2023-11-14T22:13:22.000Z",
          "2023-11-14T22:13:21.999Z",
        ]);
      } else {
        delete env.expiresAt;
      }
      break;
    }
    case 8: {
      // truncate the mac or an entry string
      if (typeof env.mac === "string" && rand() < 0.5) {
        env.mac = (env.mac as string).slice(0, int(64));
      } else if (entries.length > 0) {
        const i = int(entries.length);
        if (kind === "dedupe") {
          const entry = entries[i] as unknown[];
          if (Array.isArray(entry) && typeof entry[0] === "string")
            entry[0] = (entry[0] as string).slice(0, int(6));
          else entries[i] = ["ev", T_EXPORT - 100];
        } else {
          const entry = entries[i] as Record<string, unknown>;
          if (
            typeof entry === "object" &&
            entry !== null &&
            typeof entry.lastError === "string"
          )
            entry.lastError = (entry.lastError as string).slice(
              0,
              int((entry.lastError as string).length),
            );
          else if (typeof entry === "object" && entry !== null)
            entry.eventId = "evt";
          else entries[i] = { endpoint: ENDPOINT_A, eventId: "evt", attempts: 1, lastAt: T_EXPORT - 100 };
        }
      } else {
        env.mac = (env.mac as string).slice(0, 32);
      }
      break;
    }
    case 9: {
      // retype the entries container itself
      snap.entries = pick([null, 42, "x", {}, true]);
      break;
    }
    case 10: {
      // swap the whole snapshot for a same-shaped stranger: an
      // empty snapshot, or the other class's snapshot (a dedupe
      // envelope carrying outbox entries and vice versa).
      if (rand() < 0.5) {
        env.snapshot = { v: 1, entries: [] };
      } else {
        env.snapshot = clone(strangerSnapshot);
      }
      break;
    }
    case 11: {
      // benign reshapes the restore must still accept: reorder the
      // entries, or re-record the same id / pair with a later
      // timestamp (a legitimate fresh entry).
      if (rand() < 0.5) {
        if (entries.length >= 2) {
          const i = int(entries.length);
          const j = int(entries.length);
          [entries[i], entries[j]] = [entries[j], entries[i]];
        }
      } else if (entries.length > 0) {
        const i = int(entries.length);
        if (kind === "dedupe") {
          const entry = entries[i] as unknown[];
          if (Array.isArray(entry))
            entries.push([entry[0], T_EXPORT - 100]);
          else entries.push(["evt-new", T_EXPORT - 100]);
        } else {
          const entry = entries[i] as Record<string, unknown>;
          if (
            typeof entry === "object" &&
            entry !== null &&
            !Array.isArray(entry)
          )
            entries.push({
              endpoint: entry.endpoint,
              eventId: entry.eventId,
              attempts: 1,
              lastAt: T_EXPORT - 100,
            });
          else
            entries.push({
              endpoint: ENDPOINT_A,
              eventId: "evt-new",
              attempts: 1,
              lastAt: T_EXPORT - 100,
            });
        }
      } else if (kind === "dedupe") {
        entries.push(["evt-new", T_EXPORT - 100]);
      } else {
        entries.push({
          endpoint: ENDPOINT_A,
          eventId: "evt-new",
          attempts: 1,
          lastAt: T_EXPORT - 100,
        });
      }
      break;
    }
  }
  return env;
}

/**
 * Re-sign a mutated envelope with the real secret when the mutation
 * left a MAC-coverable shape, so the case reaches the inner snapshot
 * validation. Returns false when the mutation broke the shape
 * beyond re-signing (non-JSON value, non-object snapshot): the case
 * then keeps its stale MAC and must fail at the MAC check instead.
 */
function tryResign(env: unknown, kind: Kind): boolean {
  const record = env as Record<string, unknown>;
  const snapshot = record.snapshot;
  if (
    typeof snapshot !== "object" ||
    snapshot === null ||
    Array.isArray(snapshot)
  )
    return false;
  const expiresAt =
    typeof record.expiresAt === "string" ? record.expiresAt : undefined;
  try {
    record.mac = macFor(
      snapshot,
      kind === "dedupe" ? SECRET_DEDUPE : SECRET_OUTBOX,
      expiresAt,
    );
    return true;
  } catch {
    return false;
  }
}

interface FuzzCase {
  envelope: unknown;
  resigned: boolean;
}

function buildCorpora(): {
  a: FuzzCase[];
  b: FuzzCase[];
  c: FuzzCase[];
  d: FuzzCase[];
} {
  const build = (
    golden:
      | PayoutEventDedupeSignedSnapshotEnvelope
      | PayoutWebhookOutboxSignedSnapshotEnvelope,
    strangerSnapshot: unknown,
    kind: Kind,
    n: number,
    rand: Rand,
  ): FuzzCase[] =>
    Array.from({ length: n }, (_, i) => {
      const resigned = i % 2 === 0;
      const mutated = mutateEnvelope(golden, strangerSnapshot, kind, rand);
      const didResign = resigned && tryResign(mutated, kind);
      // The persisted form: JSON round-trip before restore.
      const envelope = JSON.parse(JSON.stringify(mutated)) as unknown;
      return { envelope, resigned: didResign };
    });
  return {
    a: build(
      GOLDEN_DEDUPE,
      GOLDEN_OUTBOX.snapshot,
      "dedupe",
      CORPUS_A_CASES,
      mulberry32(SEED),
    ),
    b: build(
      GOLDEN_DEDUPE_EXPIRING,
      GOLDEN_OUTBOX.snapshot,
      "dedupe",
      CORPUS_B_CASES,
      mulberry32(SEED),
    ),
    c: build(
      GOLDEN_OUTBOX,
      GOLDEN_DEDUPE.snapshot,
      "outbox",
      CORPUS_C_CASES,
      mulberry32(SEED),
    ),
    d: build(
      GOLDEN_OUTBOX_EXPIRING,
      GOLDEN_DEDUPE.snapshot,
      "outbox",
      CORPUS_D_CASES,
      mulberry32(SEED),
    ),
  };
}

/** Rejection prefixes the dedupe signed restore is documented to throw. */
const DEDUPE_REJECTION_PREFIXES: readonly string[] = [
  "PayoutEventDedupe: invalid signed snapshot envelope:",
  "PayoutEventDedupe: signed snapshot MAC mismatch:",
  "PayoutEventDedupe: signed snapshot envelope expired at ",
  "PayoutEventDedupe: invalid snapshot:",
  "PayoutEventDedupe: signed snapshot secret must not be empty",
  "PayoutEventDedupe: signed snapshot secret must be a non-empty string or Buffer, got ",
  "PayoutEventDedupe: cannot canonicalize ",
];

/** Rejection prefixes the outbox signed restore is documented to throw. */
const OUTBOX_REJECTION_PREFIXES: readonly string[] = [
  "PayoutWebhookOutbox: invalid signed snapshot envelope:",
  "PayoutWebhookOutbox: signed snapshot MAC mismatch:",
  "PayoutWebhookOutbox: signed snapshot envelope expired at ",
  "PayoutWebhookOutbox: invalid snapshot:",
  "PayoutWebhookOutbox: signed snapshot secret must not be empty",
  "PayoutWebhookOutbox: signed snapshot secret must be a non-empty string or Buffer, got ",
  // The outbox MAC path shares the dedupe's `canonicalJsonForSnapshot`
  // helper, which hardcodes the dedupe label — a non-finite number in
  // an outbox snapshot therefore throws with the dedupe prefix (see
  // the NaN case in the hostile-inputs test). Pinned as-is: the error
  // is still a plain fail-closed Error, only its label names the
  // sibling class.
  "PayoutEventDedupe: cannot canonicalize ",
];

function assertPlainInvalid(err: unknown, prefixes: readonly string[]): void {
  assert.ok(err instanceof Error, `expected an Error, got ${String(err)}`);
  assert.equal(
    (err as Error).constructor,
    Error,
    `expected a plain Error, got ${(err as Error).constructor?.name}: ${(err as Error).message}`,
  );
  assert.ok(
    prefixes.some((p) => (err as Error).message.startsWith(p)),
    `error message ${JSON.stringify((err as Error).message)} must start with one of ${prefixes.join(" | ")}`,
  );
}

/**
 * The dedupe entries a restore must keep: live at the restore clock
 * (`now - seenAtMs < ttlMs`), with duplicate ids collapsed to their
 * last occurrence — mirroring `PayoutEventDedupe.restore` exactly,
 * including that an expired later occurrence does NOT evict an
 * earlier live one (the restore loop `continue`s past expired
 * entries without deleting). The corpora never approach the
 * `maxEntries` cap (5 golden entries, at most 2 invented), so no
 * capacity trim is modelled here; the length guard fails loudly if
 * that assumption ever breaks.
 */
function expectedDedupeEntries(
  fedEntries: unknown,
  nowMs: number,
  ttlMs: number,
): Array<[string, number]> {
  const entries = fedEntries as Array<[string, number]>;
  assert.ok(
    entries.length <= 10,
    `fuzz corpus grew past the modelled cap: ${entries.length} entries`,
  );
  const live = new Map<string, number>();
  for (const [eventId, at] of entries) {
    if (nowMs - at < ttlMs) {
      live.delete(eventId);
      live.set(eventId, at);
    }
  }
  return [...live.entries()];
}

/** Accepted dedupe envelopes must be sanitized fixed points. */
function assertDedupeFixedPoint(
  fed: PayoutEventDedupeSignedSnapshotEnvelope,
  restored: PayoutEventDedupe,
): void {
  const fedEntries = (fed.snapshot as PayoutEventDedupeSnapshot).entries;
  const expected = expectedDedupeEntries(fedEntries, T_RESTORE, TTL_MS);
  const exported = restored.exportSnapshot();
  assert.deepEqual(exported, { v: 1, entries: expected });
  // The dedupe determination agrees id by id with the fed snapshot
  // after the documented sanitization: live ids still dedupe,
  // expired / dropped ids do not.
  const expectedIds = new Set(expected.map(([id]) => id));
  for (const [id] of fedEntries) {
    assert.equal(
      restored.has(id),
      expectedIds.has(id),
      `dedupe determination for ${id}`,
    );
  }
  assert.equal(restored.stats().size, expected.length);
  // Second-order fixed point: re-exporting the restored dedupe and
  // restoring that envelope again yields the same snapshot.
  const reExported = restored.exportSignedSnapshot(
    SECRET_DEDUPE,
    fed.expiresAt !== undefined
      ? { expiresAt: fed.expiresAt }
      : undefined,
  );
  if (
    JSON.stringify(fed.snapshot) ===
    JSON.stringify({ v: 1, entries: expected })
  ) {
    // Nothing was sanitized away, so the re-export must reproduce
    // the fed envelope's MAC exactly.
    assert.equal(reExported.mac, fed.mac);
  }
  const restoredAgain = PayoutEventDedupe.restoreSignedSnapshot(
    reExported,
    SECRET_DEDUPE,
    DEDUPE_RESTORE_OPTS,
  );
  assert.deepEqual(restoredAgain.exportSnapshot(), exported);
}

/**
 * The outbox entries a restore must keep: duplicate
 * `(endpoint, eventId)` pairs collapsed to their last occurrence —
 * mirroring `PayoutWebhookOutbox.restore`. The corpora never
 * approach the `maxEntries` cap, so no capacity trim is modelled;
 * the length guard fails loudly if that assumption ever breaks.
 */
function expectedOutboxEntries(
  fedEntries: unknown,
): PayoutWebhookOutboxEntry[] {
  const entries = fedEntries as PayoutWebhookOutboxEntry[];
  assert.ok(
    entries.length <= 10,
    `fuzz corpus grew past the modelled cap: ${entries.length} entries`,
  );
  const byKey = new Map<string, PayoutWebhookOutboxEntry>();
  for (const entry of entries) {
    const key = `${entry.endpoint}\0${entry.eventId}`;
    byKey.delete(key);
    byKey.set(key, { ...entry });
  }
  return [...byKey.values()];
}

function sortOutboxEntries(
  entries: readonly PayoutWebhookOutboxEntry[],
): PayoutWebhookOutboxEntry[] {
  return [...entries].sort((a, b) =>
    a.endpoint < b.endpoint
      ? -1
      : a.endpoint > b.endpoint
        ? 1
        : a.eventId < b.eventId
          ? -1
          : a.eventId > b.eventId
            ? 1
            : 0,
  );
}

function sortPairs(entries: readonly PayoutWebhookOutboxEntry[]): string[] {
  return entries
    .map((e) => `${e.endpoint}\0${e.eventId}`)
    .sort();
}

/** Accepted outbox envelopes must be sanitized fixed points. */
function assertOutboxFixedPoint(
  fed: PayoutWebhookOutboxSignedSnapshotEnvelope,
  restored: PayoutWebhookOutbox,
): void {
  const fedEntries = (fed.snapshot as PayoutWebhookOutboxSnapshot).entries;
  const expected = expectedOutboxEntries(fedEntries);
  const exported = restored.exportSnapshot();
  // The ledger is a set of pairs: export order groups by endpoint
  // bucket, so the comparison sorts both sides by (endpoint,
  // eventId) instead of demanding fed order.
  assert.deepEqual(
    sortOutboxEntries(exported.entries),
    sortOutboxEntries(expected),
  );
  // The pending / dead-lettered sets agree with the fed snapshot
  // after duplicate-collapse, against the restoring outbox's
  // `maxAttempts`.
  const expectedPending = sortPairs(
    expected.filter((e) => e.attempts < MAX_ATTEMPTS),
  );
  const expectedDead = sortPairs(
    expected.filter((e) => e.attempts >= MAX_ATTEMPTS),
  );
  assert.deepEqual(sortPairs(restored.pending()), expectedPending);
  assert.deepEqual(sortPairs(restored.deadLetter()), expectedDead);
  assert.deepEqual(restored.stats(), {
    size: expected.length,
    pending: expectedPending.length,
    deadLettered: expectedDead.length,
    totalAttempts: expected.reduce((n, e) => n + e.attempts, 0),
  });
  // Second-order fixed point: re-exporting the restored outbox and
  // restoring that envelope again yields the same ledger.
  const reExported = restored.exportSignedSnapshot(
    SECRET_OUTBOX,
    fed.expiresAt !== undefined
      ? { expiresAt: fed.expiresAt }
      : undefined,
  );
  const restoredAgain = PayoutWebhookOutbox.restoreSignedSnapshot(
    reExported,
    SECRET_OUTBOX,
    OUTBOX_RESTORE_OPTS,
  );
  assert.deepEqual(
    sortOutboxEntries(restoredAgain.exportSnapshot().entries),
    sortOutboxEntries(exported.entries),
  );
}

function checkTimings(
  label: string,
  dts: number[],
  accepted: number,
  rejected: number,
): void {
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
    accepted > 0 && rejected > 0,
    `${label}: accepted=${accepted} rejected=${rejected}`,
  );
  console.log(
    `fuzz ${label}: ${dts.length} cases, ${accepted} accepted, ${rejected} rejected, median ${median.toFixed(2)}ms, worst ${worst.toFixed(1)}ms`,
  );
}

function runDedupeCorpus(
  label: string,
  corpus: readonly FuzzCase[],
): void {
  let accepted = 0;
  let rejected = 0;
  let acceptedResigned = 0;
  let acceptedStaleMac = 0;
  const dts: number[] = [];
  for (const { envelope, resigned } of corpus) {
    const t0 = performance.now();
    try {
      const restored = PayoutEventDedupe.restoreSignedSnapshot(
        envelope,
        SECRET_DEDUPE,
        DEDUPE_RESTORE_OPTS,
      );
      accepted++;
      if (resigned) acceptedResigned++;
      else acceptedStaleMac++;
      assertDedupeFixedPoint(
        envelope as PayoutEventDedupeSignedSnapshotEnvelope,
        restored,
      );
    } catch (err) {
      rejected++;
      assertPlainInvalid(err, DEDUPE_REJECTION_PREFIXES);
    }
    dts.push(performance.now() - t0);
  }
  console.log(
    `fuzz ${label}: ${acceptedResigned} re-signed accepted, ${acceptedStaleMac} stale-MAC accepted`,
  );
  checkTimings(label, dts, accepted, rejected);
}

function runOutboxCorpus(
  label: string,
  corpus: readonly FuzzCase[],
): void {
  let accepted = 0;
  let rejected = 0;
  let acceptedResigned = 0;
  let acceptedStaleMac = 0;
  const dts: number[] = [];
  for (const { envelope, resigned } of corpus) {
    const t0 = performance.now();
    try {
      const restored = PayoutWebhookOutbox.restoreSignedSnapshot(
        envelope,
        SECRET_OUTBOX,
        OUTBOX_RESTORE_OPTS,
      );
      accepted++;
      if (resigned) acceptedResigned++;
      else acceptedStaleMac++;
      assertOutboxFixedPoint(
        envelope as PayoutWebhookOutboxSignedSnapshotEnvelope,
        restored,
      );
    } catch (err) {
      rejected++;
      assertPlainInvalid(err, OUTBOX_REJECTION_PREFIXES);
    }
    dts.push(performance.now() - t0);
  }
  console.log(
    `fuzz ${label}: ${acceptedResigned} re-signed accepted, ${acceptedStaleMac} stale-MAC accepted`,
  );
  checkTimings(label, dts, accepted, rejected);
}

test("fuzz: golden controls restore cleanly through both restore paths", () => {
  // The dedupe golden pins its own fixture: evt-d / evt-c recorded
  // first (oldest), all five live at export time.
  assert.deepEqual(GOLDEN_DEDUPE.snapshot, {
    v: 1,
    entries: [
      ["evt-d", T_EXPORT - 3_599_500],
      ["evt-c", T_EXPORT - 3_599_000],
      ["evt-b", T_EXPORT - 2_000],
      ["evt-a", T_EXPORT - 1_000],
      ["evt-e", T_EXPORT - 500],
    ],
  });
  assert.deepEqual(GOLDEN_DEDUPE_EXPIRING.expiresAt, EXPIRES_AT);
  const restoredA = PayoutEventDedupe.restoreSignedSnapshot(
    GOLDEN_DEDUPE,
    SECRET_DEDUPE,
    DEDUPE_RESTORE_OPTS,
  );
  assertDedupeFixedPoint(GOLDEN_DEDUPE, restoredA);
  // Only the three ids still live at restore time dedupe; the two
  // expired at restore time do not.
  assert.equal(restoredA.has("evt-a"), true);
  assert.equal(restoredA.has("evt-b"), true);
  assert.equal(restoredA.has("evt-e"), true);
  assert.equal(restoredA.has("evt-c"), false);
  assert.equal(restoredA.has("evt-d"), false);
  assert.equal(restoredA.size, 3);
  const restoredB = PayoutEventDedupe.restoreSignedSnapshot(
    GOLDEN_DEDUPE_EXPIRING,
    SECRET_DEDUPE,
    DEDUPE_RESTORE_OPTS,
  );
  assertDedupeFixedPoint(GOLDEN_DEDUPE_EXPIRING, restoredB);
  assert.deepEqual(restoredB.exportSnapshot(), restoredA.exportSnapshot());
  // Restoring exactly at expiresAt still succeeds (all five entries
  // are expired against that clock, so the store comes back empty).
  const atExpiry = PayoutEventDedupe.restoreSignedSnapshot(
    GOLDEN_DEDUPE_EXPIRING,
    SECRET_DEDUPE,
    { ttlMs: TTL_MS, now: () => Date.parse(EXPIRES_AT) },
  );
  assert.equal(atExpiry.size, 0);
  assert.deepEqual(atExpiry.exportSnapshot(), { v: 1, entries: [] });

  // The outbox golden pins its own fixture: three pairs on endpoint
  // A (pending, retry, dead) and two on endpoint B (pending, dead).
  assert.deepEqual(GOLDEN_OUTBOX.snapshot, {
    v: 1,
    entries: [
      {
        endpoint: ENDPOINT_A,
        eventId: "evt-0001",
        attempts: 1,
        lastAt: T_EXPORT - 1_000,
        lastError: "first",
      },
      {
        endpoint: ENDPOINT_A,
        eventId: "evt-0002",
        attempts: 2,
        lastAt: T_EXPORT - 2_000,
        lastError: "second",
      },
      {
        endpoint: ENDPOINT_A,
        eventId: "evt-0003",
        attempts: 3,
        lastAt: T_EXPORT - 3_000,
        lastError: "three",
      },
      {
        endpoint: ENDPOINT_B,
        eventId: "evt-0001",
        attempts: 1,
        lastAt: T_EXPORT - 500,
      },
      {
        endpoint: ENDPOINT_B,
        eventId: "evt-0002",
        attempts: 3,
        lastAt: T_EXPORT - 4_000,
        lastError: "timeout",
      },
    ],
  });
  assert.deepEqual(GOLDEN_OUTBOX_EXPIRING.expiresAt, EXPIRES_AT);
  const restoredC = PayoutWebhookOutbox.restoreSignedSnapshot(
    GOLDEN_OUTBOX,
    SECRET_OUTBOX,
    OUTBOX_RESTORE_OPTS,
  );
  assertOutboxFixedPoint(GOLDEN_OUTBOX, restoredC);
  assert.deepEqual(restoredC.stats(), {
    size: 5,
    pending: 3,
    deadLettered: 2,
    totalAttempts: 10,
  });
  const restoredD = PayoutWebhookOutbox.restoreSignedSnapshot(
    GOLDEN_OUTBOX_EXPIRING,
    SECRET_OUTBOX,
    OUTBOX_RESTORE_OPTS,
  );
  assertOutboxFixedPoint(GOLDEN_OUTBOX_EXPIRING, restoredD);
  assert.deepEqual(
    sortOutboxEntries(restoredD.exportSnapshot().entries),
    sortOutboxEntries(restoredC.exportSnapshot().entries),
  );
  // Restoring exactly at expiresAt still succeeds with the ledger
  // intact (the outbox has no entry TTL).
  const outboxAtExpiry = PayoutWebhookOutbox.restoreSignedSnapshot(
    GOLDEN_OUTBOX_EXPIRING,
    SECRET_OUTBOX,
    { maxAttempts: MAX_ATTEMPTS, now: () => Date.parse(EXPIRES_AT) },
  );
  assert.deepEqual(outboxAtExpiry.stats(), {
    size: 5,
    pending: 3,
    deadLettered: 2,
    totalAttempts: 10,
  });
});

test("fuzz: corpora are deterministic for the fixed seed and sized as documented", () => {
  const a = buildCorpora();
  const b = buildCorpora();
  const total = a.a.length + a.b.length + a.c.length + a.d.length;
  assert.equal(
    total,
    CORPUS_A_CASES + CORPUS_B_CASES + CORPUS_C_CASES + CORPUS_D_CASES,
  );
  assert.equal(total, 1600);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  // Each signed corpus is half re-signed: the re-signed half must
  // reach the inner snapshot validation, the stale-MAC half the MAC
  // check.
  for (const [label, corpus] of [
    ["A", a.a],
    ["B", a.b],
    ["C", a.c],
    ["D", a.d],
  ] as const) {
    const resigned = corpus.filter((c) => c.resigned).length;
    assert.ok(
      resigned > corpus.length * 0.3,
      `${label}: only ${resigned}/${corpus.length} cases re-signed`,
    );
  }
});

test("fuzz: corpus A (dedupe, no-expiry envelope) never throws a non-Error and never accepts a forgery", () => {
  const { a } = buildCorpora();
  runDedupeCorpus("restoreSignedSnapshot/dedupe/no-expiry", a);
});

test("fuzz: corpus B (dedupe, expiring envelope) never throws a non-Error and never accepts a forgery", () => {
  const { b } = buildCorpora();
  runDedupeCorpus("restoreSignedSnapshot/dedupe/expiring", b);
});

test("fuzz: corpus C (outbox, no-expiry envelope) never throws a non-Error and never accepts a forgery", () => {
  const { c } = buildCorpora();
  runOutboxCorpus("restoreSignedSnapshot/outbox/no-expiry", c);
});

test("fuzz: corpus D (outbox, expiring envelope) never throws a non-Error and never accepts a forgery", () => {
  const { d } = buildCorpora();
  runOutboxCorpus("restoreSignedSnapshot/outbox/expiring", d);
});

test("fuzz: non-object envelopes, truncated JSON, and hostile secrets fail closed with a plain Error", () => {
  for (const bad of [null, undefined, 42, "x", true, {}, Number.NaN]) {
    assert.throws(
      () =>
        PayoutEventDedupe.restoreSignedSnapshot(bad, SECRET_DEDUPE, DEDUPE_RESTORE_OPTS),
      (err: unknown) => {
        assertPlainInvalid(err, DEDUPE_REJECTION_PREFIXES);
        return true;
      },
    );
    assert.throws(
      () =>
        PayoutWebhookOutbox.restoreSignedSnapshot(bad, SECRET_OUTBOX, OUTBOX_RESTORE_OPTS),
      (err: unknown) => {
        assertPlainInvalid(err, OUTBOX_REJECTION_PREFIXES);
        return true;
      },
    );
  }
  // An array is not an envelope, and a bare snapshot is not one
  // either — the unsigned path's shape is rejected here first.
  for (const bad of [[], [GOLDEN_DEDUPE], clone(GOLDEN_DEDUPE.snapshot)]) {
    assert.throws(
      () =>
        PayoutEventDedupe.restoreSignedSnapshot(bad, SECRET_DEDUPE, DEDUPE_RESTORE_OPTS),
      (err: unknown) => {
        assertPlainInvalid(err, DEDUPE_REJECTION_PREFIXES);
        return true;
      },
    );
  }
  for (const bad of [[], [GOLDEN_OUTBOX], clone(GOLDEN_OUTBOX.snapshot)]) {
    assert.throws(
      () =>
        PayoutWebhookOutbox.restoreSignedSnapshot(bad, SECRET_OUTBOX, OUTBOX_RESTORE_OPTS),
      (err: unknown) => {
        assertPlainInvalid(err, OUTBOX_REJECTION_PREFIXES);
        return true;
      },
    );
  }
  // A truncated JSON document fed straight to the restore (the
  // persisted form cut short) is not an object and fails with the
  // envelope prefix — it never reaches the MAC check as a string.
  const dedupeJson = JSON.stringify(GOLDEN_DEDUPE);
  const outboxJson = JSON.stringify(GOLDEN_OUTBOX);
  for (const cut of [0, 1, 10, Math.floor(dedupeJson.length / 2), dedupeJson.length - 1]) {
    const truncated = dedupeJson.slice(0, cut);
    assert.throws(
      () =>
        PayoutEventDedupe.restoreSignedSnapshot(truncated, SECRET_DEDUPE, DEDUPE_RESTORE_OPTS),
      (err: unknown) => {
        assertPlainInvalid(err, DEDUPE_REJECTION_PREFIXES);
        return true;
      },
    );
    // And the same truncation at the JSON.parse boundary is a
    // SyntaxError from the parser, not from the library.
    assert.throws(() => JSON.parse(truncated), SyntaxError);
  }
  for (const cut of [0, 1, 10, Math.floor(outboxJson.length / 2), outboxJson.length - 1]) {
    const truncated = outboxJson.slice(0, cut);
    assert.throws(
      () =>
        PayoutWebhookOutbox.restoreSignedSnapshot(truncated, SECRET_OUTBOX, OUTBOX_RESTORE_OPTS),
      (err: unknown) => {
        assertPlainInvalid(err, OUTBOX_REJECTION_PREFIXES);
        return true;
      },
    );
    assert.throws(() => JSON.parse(truncated), SyntaxError);
  }
  // A wrong secret fails as a MAC mismatch; an empty or mistyped
  // secret fails as a configuration error — both plain Errors.
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(GOLDEN_DEDUPE, WRONG_SECRET, DEDUPE_RESTORE_OPTS),
    /PayoutEventDedupe: signed snapshot MAC mismatch/,
  );
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(GOLDEN_OUTBOX, WRONG_SECRET, OUTBOX_RESTORE_OPTS),
    /PayoutWebhookOutbox: signed snapshot MAC mismatch/,
  );
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(GOLDEN_DEDUPE, "", DEDUPE_RESTORE_OPTS),
    /PayoutEventDedupe: signed snapshot secret must not be empty/,
  );
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(GOLDEN_OUTBOX, "", OUTBOX_RESTORE_OPTS),
    /PayoutWebhookOutbox: signed snapshot secret must not be empty/,
  );
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(GOLDEN_DEDUPE, 42 as unknown as string, DEDUPE_RESTORE_OPTS),
    /PayoutEventDedupe: signed snapshot secret must be a non-empty string or Buffer, got number/,
  );
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(GOLDEN_OUTBOX, 42 as unknown as string, OUTBOX_RESTORE_OPTS),
    /PayoutWebhookOutbox: signed snapshot secret must be a non-empty string or Buffer, got number/,
  );
  // A Buffer secret verifies the same envelope as the string form.
  const dedupeRestored = PayoutEventDedupe.restoreSignedSnapshot(
    GOLDEN_DEDUPE,
    Buffer.from(SECRET_DEDUPE, "utf8"),
    DEDUPE_RESTORE_OPTS,
  );
  assert.equal(dedupeRestored.size, 3);
  const outboxRestored = PayoutWebhookOutbox.restoreSignedSnapshot(
    GOLDEN_OUTBOX,
    Buffer.from(SECRET_OUTBOX, "utf8"),
    OUTBOX_RESTORE_OPTS,
  );
  assert.equal(outboxRestored.size, 5);
  // A non-finite number inside the snapshot cannot be canonicalized
  // for the MAC: the library fails with its canonicalization
  // prefix, never with a bare TypeError from the HMAC update.
  const nanDedupe = {
    v: 1,
    snapshot: { v: 1, entries: [["evt-x", Number.NaN]] },
    mac: "0".repeat(64),
  };
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(nanDedupe, SECRET_DEDUPE, DEDUPE_RESTORE_OPTS),
    /PayoutEventDedupe: cannot canonicalize a non-finite number for snapshot signing/,
  );
  const nanOutbox = {
    v: 1,
    snapshot: {
      v: 1,
      entries: [
        {
          endpoint: ENDPOINT_A,
          eventId: "evt-x",
          attempts: 1,
          lastAt: Number.NaN,
        },
      ],
    },
    mac: "0".repeat(64),
  };
  // Note the dedupe label: the outbox MAC path shares the dedupe's
  // `canonicalJsonForSnapshot` helper, which hardcodes that label.
  // The error is still a plain fail-closed Error; only the label
  // names the sibling class.
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(nanOutbox, SECRET_OUTBOX, OUTBOX_RESTORE_OPTS),
    /PayoutEventDedupe: cannot canonicalize a non-finite number for snapshot signing/,
  );
  // The two classes do not accept each other's snapshot: a dedupe
  // envelope carrying outbox entries (re-signed, so the MAC is
  // valid) fails the dedupe snapshot validation, and vice versa.
  const crossDedupe = clone(GOLDEN_DEDUPE) as unknown as Record<string, unknown>;
  crossDedupe.snapshot = clone(GOLDEN_OUTBOX.snapshot);
  crossDedupe.mac = macFor(crossDedupe.snapshot, SECRET_DEDUPE);
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(crossDedupe, SECRET_DEDUPE, DEDUPE_RESTORE_OPTS),
    /PayoutEventDedupe: invalid snapshot: entries\[0\] must be a \[eventId, seenAtMs\] pair/,
  );
  const crossOutbox = clone(GOLDEN_OUTBOX) as unknown as Record<string, unknown>;
  crossOutbox.snapshot = clone(GOLDEN_DEDUPE.snapshot);
  crossOutbox.mac = macFor(crossOutbox.snapshot, SECRET_OUTBOX);
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(crossOutbox, SECRET_OUTBOX, OUTBOX_RESTORE_OPTS),
    /PayoutWebhookOutbox: invalid snapshot: entries\[0\] must be an object/,
  );
});

test("fuzz: an expired envelope is rejected and restore options are validated", () => {
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(GOLDEN_DEDUPE_EXPIRING, SECRET_DEDUPE, {
        ttlMs: TTL_MS,
        now: () => Date.parse(EXPIRES_AT) + 1,
      }),
    new RegExp(
      `PayoutEventDedupe: signed snapshot envelope expired at ${EXPIRES_AT}`,
    ),
  );
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(GOLDEN_OUTBOX_EXPIRING, SECRET_OUTBOX, {
        maxAttempts: MAX_ATTEMPTS,
        now: () => Date.parse(EXPIRES_AT) + 1,
      }),
    new RegExp(
      `PayoutWebhookOutbox: signed snapshot envelope expired at ${EXPIRES_AT}`,
    ),
  );
  // A tampered expiry reports a MAC mismatch, never an expiry.
  const tamperedDedupe = clone(GOLDEN_DEDUPE_EXPIRING);
  tamperedDedupe.expiresAt = "2024-11-15T00:00:00.000Z";
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(tamperedDedupe, SECRET_DEDUPE, {
        ttlMs: TTL_MS,
        now: () => Date.parse("2023-11-16T00:00:00.000Z"),
      }),
    /PayoutEventDedupe: signed snapshot MAC mismatch/,
  );
  const tamperedOutbox = clone(GOLDEN_OUTBOX_EXPIRING);
  tamperedOutbox.expiresAt = "2024-11-15T00:00:00.000Z";
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(tamperedOutbox, SECRET_OUTBOX, {
        maxAttempts: MAX_ATTEMPTS,
        now: () => Date.parse("2023-11-16T00:00:00.000Z"),
      }),
    /PayoutWebhookOutbox: signed snapshot MAC mismatch/,
  );
  // A null options value and a non-function / non-finite clock fail
  // closed with plain Errors, never a bare TypeError. (`undefined`
  // is not a caller bug here: the parameter defaults to `{}`.)
  for (const badOpts of [null, 42, "x", []] as const) {
    assert.throws(
      () =>
        PayoutEventDedupe.restoreSignedSnapshot(GOLDEN_DEDUPE, SECRET_DEDUPE, badOpts as never),
      /PayoutEventDedupe: opts must be an object/,
    );
    assert.throws(
      () =>
        PayoutWebhookOutbox.restoreSignedSnapshot(GOLDEN_OUTBOX, SECRET_OUTBOX, badOpts as never),
      /PayoutWebhookOutbox: opts must be an object/,
    );
  }
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(GOLDEN_DEDUPE, SECRET_DEDUPE, {
        ttlMs: TTL_MS,
        now: 1234 as unknown as () => number,
      }),
    /PayoutEventDedupe: invalid signed snapshot envelope: restore option now must be a function/,
  );
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(GOLDEN_OUTBOX, SECRET_OUTBOX, {
        maxAttempts: MAX_ATTEMPTS,
        now: 1234 as unknown as () => number,
      }),
    /PayoutWebhookOutbox: invalid signed snapshot envelope: restore option now must be a function/,
  );
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(GOLDEN_DEDUPE, SECRET_DEDUPE, {
        ttlMs: TTL_MS,
        now: () => Number.NaN,
      }),
    /PayoutEventDedupe: invalid signed snapshot envelope: restore option now must return a finite number/,
  );
  assert.throws(
    () =>
      PayoutWebhookOutbox.restoreSignedSnapshot(GOLDEN_OUTBOX, SECRET_OUTBOX, {
        maxAttempts: MAX_ATTEMPTS,
        now: () => Number.NaN,
      }),
    /PayoutWebhookOutbox: invalid signed snapshot envelope: restore option now must return a finite number/,
  );
});

test("fuzz: benign envelope variants still restore", () => {
  // JSON round-trip (the persisted form) and shuffled key order.
  const roundTrippedDedupe = JSON.parse(
    JSON.stringify(GOLDEN_DEDUPE),
  ) as PayoutEventDedupeSignedSnapshotEnvelope;
  const restoredDedupe = PayoutEventDedupe.restoreSignedSnapshot(
    roundTrippedDedupe,
    SECRET_DEDUPE,
    DEDUPE_RESTORE_OPTS,
  );
  assert.equal(restoredDedupe.size, 3);
  const shuffledDedupe = {
    mac: GOLDEN_DEDUPE.mac,
    snapshot: GOLDEN_DEDUPE.snapshot,
    v: 1,
  } as PayoutEventDedupeSignedSnapshotEnvelope;
  assert.deepEqual(
    PayoutEventDedupe.restoreSignedSnapshot(
      shuffledDedupe,
      SECRET_DEDUPE,
      DEDUPE_RESTORE_OPTS,
    ).exportSnapshot(),
    restoredDedupe.exportSnapshot(),
  );
  const roundTrippedOutbox = JSON.parse(
    JSON.stringify(GOLDEN_OUTBOX),
  ) as PayoutWebhookOutboxSignedSnapshotEnvelope;
  const restoredOutbox = PayoutWebhookOutbox.restoreSignedSnapshot(
    roundTrippedOutbox,
    SECRET_OUTBOX,
    OUTBOX_RESTORE_OPTS,
  );
  assert.equal(restoredOutbox.size, 5);
  const shuffledOutbox = {
    mac: GOLDEN_OUTBOX.mac,
    snapshot: GOLDEN_OUTBOX.snapshot,
    v: 1,
  } as PayoutWebhookOutboxSignedSnapshotEnvelope;
  assert.deepEqual(
    sortOutboxEntries(
      PayoutWebhookOutbox.restoreSignedSnapshot(
        shuffledOutbox,
        SECRET_OUTBOX,
        OUTBOX_RESTORE_OPTS,
      ).exportSnapshot().entries,
    ),
    sortOutboxEntries(restoredOutbox.exportSnapshot().entries),
  );
  // An envelope exported without expiresAt never expires, even far
  // in the future — the dedupe's entries are all expired against
  // that clock so the store comes back empty, while the outbox
  // ledger (which has no entry TTL) comes back intact.
  const farFutureDedupe = PayoutEventDedupe.restoreSignedSnapshot(
    GOLDEN_DEDUPE,
    SECRET_DEDUPE,
    { ttlMs: TTL_MS, now: () => Date.parse("2031-01-01T00:00:00.000Z") },
  );
  assert.equal(farFutureDedupe.size, 0);
  const farFutureOutbox = PayoutWebhookOutbox.restoreSignedSnapshot(
    GOLDEN_OUTBOX,
    SECRET_OUTBOX,
    {
      maxAttempts: MAX_ATTEMPTS,
      now: () => Date.parse("2031-01-01T00:00:00.000Z"),
    },
  );
  assert.deepEqual(farFutureOutbox.stats(), {
    size: 5,
    pending: 3,
    deadLettered: 2,
    totalAttempts: 10,
  });
});
