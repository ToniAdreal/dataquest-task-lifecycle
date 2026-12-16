/**
 * `TaskLifecycleRestoreSignedSnapshotOptions` shape pins
 * (backlog #1774): the third argument of
 * `TaskLifecycle.restoreSignedSnapshot(envelope, secret, opts?)`
 * (alias `fromSignedSnapshot`).
 *
 * The type extends `TaskLifecycleOptions` and adds a millisecond
 * `now` clock, but the restore path does not hand the whole object
 * to the constructor: `restoreSignedSnapshot` strips `now`, then
 * `fromJSON` builds its own constructor options from the parsed
 * snapshot. Rules under test, each pinned as measured:
 *  - `now` is a plain millisecond number (not a clock function),
 *    read only when the envelope carries `expiresAt`; expiry is
 *    inclusive (`now > Date.parse(expiresAt)` throws, restoring at
 *    exactly `expiresAt` succeeds); `null` / `undefined` fall back
 *    to `Date.now()`; a non-finite or non-number `now` on an
 *    expiring envelope is a named configuration error, while the
 *    same value on a non-expiring envelope is never read
 *  - the fixed validation order: envelope secret, envelope shape,
 *    MAC, then `now` validation and expiry, then snapshot parsing
 *    and the `fromJSON` option handling — so a tampered envelope
 *    fails as a MAC mismatch before any clock complaint, and an
 *    expired envelope throws before an invalid gate override or a
 *    malformed snapshot is ever looked at
 *  - only three inherited fields change the restored task:
 *    `auditSecret` (re-verifies and re-attaches the keyed hash
 *    chain) and the four payout/actor gates
 *    (`requirePayoutRef` / `requirePayoutAmount` /
 *    `requireExactPayout` / `requireActor`), where an explicit
 *    non-`undefined` value overrides the snapshot's gate and an
 *    explicit `undefined` does not; a non-boolean gate value is
 *    the constructor's named `invalid option: …` error
 *  - every other inherited field is inert on this path: budgets
 *    (`maxResubmits` / `maxDisputes` / `maxPayoutAmount`),
 *    `maxVisitsByState`, `rolePolicy`, `slaDeadlines`, and the
 *    idempotency seeding fields keep the snapshot's values (or
 *    their absence), valid or invalid restore-side values alike —
 *    a restore cannot silently re-budget, re-policy, or re-seed
 *  - `requireArbitrationEvidence` is inert too, and doubly so:
 *    it is never written into the snapshot, and the restore path
 *    does not re-attach it, so a restored task always arbitrates
 *    gate-off even when the option is passed; only the
 *    history-only rebuild (`fromHistory`) re-enables it
 *  - unknown option keys are ignored, not rejected: the
 *    constructor's unknown-option whitelist is never triggered
 *    here because `fromJSON` constructs its own options object —
 *    a misspelled `noww` silently falls back to the real clock
 *    and a misspelled `maxResubmit` installs no budget, the
 *    exact opposite of the constructor and `fromHistory`, which
 *    both throw `invalid task options: unknown option "…"`
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { TaskLifecycle, verifyHistoryChain } from "../src/index.js";
import type {
  TaskLifecycleOptions,
  TaskLifecycleRestoreSignedSnapshotOptions,
  TaskLifecycleSignedSnapshotEnvelope,
} from "../src/index.js";

const SECRET = "1774-envelope-secret-for-tests";
const AUDIT_SECRET = "1774-audit-secret-for-tests";

/** Fixed expiry instant for the clock tests (ms since the epoch). */
const EXPIRES_MS = 1_700_000_060_000;
const EXPIRES_AT = new Date(EXPIRES_MS).toISOString();
const FAR_FUTURE = "2999-01-01T00:00:00.000Z";
const EXPIRED_RE = new RegExp(
  `TaskLifecycle: signed snapshot envelope expired at ${EXPIRES_AT.replaceAll(".", "\\.")}$`,
);
const NOW_RE =
  /TaskLifecycle: invalid signed snapshot envelope: restore option now must be a finite number of milliseconds since the epoch$/;
const CHAIN_BROKEN_RE =
  /invalid history: entry\[0\]: history hash chain is broken \(an entry was tampered with, deleted, or reordered\) at entry seq 1/;

/** A task in OPEN with one fingerprinted PUBLISH entry (seq 1). */
function seeded(
  opts: TaskLifecycleOptions = {},
  id = "task-restore-opts-1",
): TaskLifecycle {
  const task = new TaskLifecycle(id, opts);
  task.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-11-09T00:00:00.000Z",
    idempotencyKey: "pub-1",
  });
  return task;
}

function plainEnvelope(
  opts: TaskLifecycleOptions = {},
  id?: string,
): TaskLifecycleSignedSnapshotEnvelope {
  return seeded(opts, id).exportSignedSnapshot(SECRET);
}

function expiringEnvelope(
  opts: TaskLifecycleOptions = {},
  id?: string,
): TaskLifecycleSignedSnapshotEnvelope {
  return seeded(opts, id).exportSignedSnapshot(SECRET, {
    expiresAt: EXPIRES_AT,
  });
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Drive a fresh task to REJECTED (the RESUBMIT / DISPUTE fork). */
function rejectedTask(
  opts: TaskLifecycleOptions = {},
  id = "task-restore-opts-rejected",
): TaskLifecycle {
  const task = new TaskLifecycle(id, opts);
  task.dispatch("PUBLISH", { actor: "w", at: "2026-11-09T00:00:00.000Z" });
  task.dispatch("ACCEPT", { actor: "w", at: "2026-11-09T01:00:00.000Z" });
  task.dispatch("START_CAPTURE", {
    actor: "w",
    at: "2026-11-09T02:00:00.000Z",
  });
  task.dispatch("SUBMIT", { actor: "w", at: "2026-11-09T03:00:00.000Z" });
  task.dispatch("BEGIN_REVIEW", {
    actor: "w",
    at: "2026-11-09T04:00:00.000Z",
  });
  task.dispatch("REJECT", { actor: "w", at: "2026-11-09T05:00:00.000Z" });
  return task;
}

/** Drive a fresh task to DISPUTED (the arbitration fork). */
function disputedTask(
  opts: TaskLifecycleOptions = {},
  id = "task-restore-opts-disputed",
): TaskLifecycle {
  const task = rejectedTask(opts, id);
  task.dispatch("DISPUTE", { actor: "w", at: "2026-11-09T06:00:00.000Z" });
  return task;
}

/** Drive a fresh task to PAYOUT_PENDING. */
function payoutPendingTask(
  opts: TaskLifecycleOptions = {},
  id = "task-restore-opts-payout",
): TaskLifecycle {
  const task = new TaskLifecycle(id, opts);
  task.dispatch("PUBLISH", { actor: "w", at: "2026-11-09T00:00:00.000Z" });
  task.dispatch("ACCEPT", { actor: "w", at: "2026-11-09T01:00:00.000Z" });
  task.dispatch("START_CAPTURE", {
    actor: "w",
    at: "2026-11-09T02:00:00.000Z",
  });
  task.dispatch("SUBMIT", { actor: "w", at: "2026-11-09T03:00:00.000Z" });
  task.dispatch("BEGIN_REVIEW", {
    actor: "w",
    at: "2026-11-09T04:00:00.000Z",
  });
  task.dispatch("APPROVE", { actor: "w", at: "2026-11-09T05:00:00.000Z" });
  task.dispatch("REQUEST_PAYOUT", {
    actor: "w",
    at: "2026-11-09T06:00:00.000Z",
  });
  return task;
}

/**
 * Independent canonical-JSON re-implementation for the MAC-valid
 * but malformed envelope below (keys sorted recursively, array
 * order preserved) — the MAC is recomputed in the test, not
 * trusted from the implementation under test.
 */
function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (
    typeof value === "number" ||
    typeof value === "string" ||
    typeof value === "boolean"
  )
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
  throw new Error(`test canonicalizer: non-JSON value ${typeof value}`);
}

// ---- the `now` clock: inclusive boundary ----

test("now: restoring at exactly expiresAt succeeds, 1 ms past throws (both spellings)", () => {
  const envelope = expiringEnvelope();
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
      now: EXPIRES_MS - 1,
    }).state,
    "OPEN",
  );
  // The boundary itself is inclusive: `now > expiresAt` is the
  // only expired reading.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
      now: EXPIRES_MS,
    }).state,
    "OPEN",
  );
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: EXPIRES_MS + 1,
      }),
    EXPIRED_RE,
  );
  // Fractional readings compare as-is: half a millisecond past
  // the boundary is already expired.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
      now: EXPIRES_MS - 0.5,
    }).state,
    "OPEN",
  );
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: EXPIRES_MS + 0.5,
      }),
    EXPIRED_RE,
  );
  // The alias shares the same clock and the same boundary.
  assert.equal(
    TaskLifecycle.fromSignedSnapshot(envelope, SECRET, {
      now: EXPIRES_MS,
    }).state,
    "OPEN",
  );
  assert.throws(
    () =>
      TaskLifecycle.fromSignedSnapshot(envelope, SECRET, {
        now: EXPIRES_MS + 1,
      }),
    EXPIRED_RE,
  );
  // A failed expired attempt consumes nothing: the same envelope
  // still restores at the boundary afterwards.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
      now: EXPIRES_MS,
    }).state,
    "OPEN",
  );
});

test("now: omitted, null, and undefined fall back to the real clock", () => {
  // EXPIRES_AT is in 2023, so the real clock reads it as expired
  // however the fallback is spelled.
  const envelope = expiringEnvelope();
  assert.throws(
    () => TaskLifecycle.restoreSignedSnapshot(envelope, SECRET),
    EXPIRED_RE,
  );
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: undefined,
      } as unknown as TaskLifecycleRestoreSignedSnapshotOptions),
    EXPIRED_RE,
  );
  // `null` coalesces to the default clock too — it is not a
  // validation error.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: null as unknown as number,
      }),
    EXPIRED_RE,
  );
  const farFuture = seeded().exportSignedSnapshot(SECRET, {
    expiresAt: FAR_FUTURE,
  });
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(farFuture, SECRET).state,
    "OPEN",
  );
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(farFuture, SECRET, {
      now: null as unknown as number,
    }).state,
    "OPEN",
  );
  // Zero and negative finite readings are ordinary instants
  // before the boundary, not errors.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, { now: 0 }).state,
    "OPEN",
  );
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
      now: -1e15,
    }).state,
    "OPEN",
  );
});

test("now: a non-finite or non-number reading on an expiring envelope is a named error", () => {
  const envelope = expiringEnvelope();
  const badReadings: Array<[string, unknown]> = [
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["numeric string", String(EXPIRES_MS)],
    ["boolean", true],
    ["BigInt", 10n],
    ["Date", new Date(EXPIRES_MS)],
    // A clock *function* is the dedupe/outbox restore shape; on
    // this path it is just a non-number.
    ["clock function", () => EXPIRES_MS],
    ["object", {}],
    ["array", []],
  ];
  for (const [label, now] of badReadings) {
    assert.throws(
      () =>
        TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
          now: now as number,
        }),
      NOW_RE,
      label,
    );
  }
});

test("now: on a non-expiring envelope the clock is never read", () => {
  const envelope = plainEnvelope();
  for (const now of [
    Number.NaN,
    "not-a-clock",
    () => 1,
    null,
    5n,
  ] as unknown[]) {
    assert.equal(
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: now as number,
      }).state,
      "OPEN",
    );
  }
  // The rest of the options still apply alongside the unread
  // clock.
  const restored = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
    now: Number.NaN,
    requireActor: true,
  });
  assert.equal(restored.toJSON().requireActor, true);
});

// ---- validation order ----

test("order: secret, then MAC, then clock, then snapshot and gate handling", () => {
  const envelope = expiringEnvelope();
  // The envelope secret is validated before anything about the
  // clock.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, "", { now: Number.NaN }),
    /TaskLifecycle: signed snapshot secret must not be empty$/,
  );
  // A tampered snapshot fails as a MAC mismatch — never as an
  // expiry and never as a clock complaint.
  const tampered = clone(envelope);
  tampered.snapshot.state = "PAID";
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(tampered, SECRET, {
        now: EXPIRES_MS + 1,
      }),
    /signed snapshot MAC mismatch/,
  );
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(tampered, SECRET, {
        now: Number.NaN,
      }),
    /signed snapshot MAC mismatch/,
  );
  // Past the MAC, the clock is judged before the snapshot is
  // parsed and before any gate override is validated.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: EXPIRES_MS + 1,
        requireActor: "yes" as unknown as boolean,
      }),
    EXPIRED_RE,
  );
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: Number.NaN,
        requireActor: "yes" as unknown as boolean,
      }),
    NOW_RE,
  );
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: EXPIRES_MS + 1,
        auditSecret: 42 as unknown as string,
      }),
    EXPIRED_RE,
  );
  // At the boundary the clock passes and the gate validation is
  // what throws.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: EXPIRES_MS,
        requireActor: "yes" as unknown as boolean,
      }),
    /invalid option: requireActor must be a boolean, got yes$/,
  );
});

test("order: expiry is judged before snapshot parsing (MAC-valid malformed snapshot)", () => {
  const badSnapshot = {
    v: 1,
    id: "task-restore-opts-bad",
    state: "OPEN",
    history: [
      {
        seq: 1,
        event: "PUBLISH",
        from: "DRAFT",
        to: "OPEN",
        at: "2026-11-09T00:00:00.000Z",
        prevHash: "GENESIS",
        hash: "0".repeat(64),
      },
    ],
    slaDeadlines: {},
  };
  const mac = createHmac("sha256", SECRET)
    .update(
      canonicalJson({ expiresAt: EXPIRES_AT, snapshot: badSnapshot }),
      "utf8",
    )
    .digest("hex");
  const envelope = { v: 1, snapshot: badSnapshot, expiresAt: EXPIRES_AT, mac };
  // Expired: the expiry error wins; the broken chain inside the
  // snapshot is never reached.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: EXPIRES_MS + 1,
      }),
    EXPIRED_RE,
  );
  // At the boundary the clock passes and strict snapshot
  // validation is what throws.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        now: EXPIRES_MS,
      }),
    CHAIN_BROKEN_RE,
  );
});

// ---- options object shape ----

test("opts shape: omitted, empty, null, and non-object options all restore plainly", () => {
  const envelope = plainEnvelope();
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, undefined).state,
    "OPEN",
  );
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {}).state,
    "OPEN",
  );
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(
      envelope,
      SECRET,
      null as unknown as TaskLifecycleRestoreSignedSnapshotOptions,
    ).state,
    "OPEN",
  );
  for (const opts of ["x", 42, true, []] as unknown[]) {
    assert.equal(
      TaskLifecycle.restoreSignedSnapshot(
        envelope,
        SECRET,
        opts as TaskLifecycleRestoreSignedSnapshotOptions,
      ).state,
      "OPEN",
    );
  }
  // A frozen options object restores fine: nothing is written
  // back into it.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(
      envelope,
      SECRET,
      Object.freeze({ now: EXPIRES_MS }),
    ).state,
    "OPEN",
  );
});

test("opts shape: neither the caller's options nor the envelope is mutated", () => {
  const envelope = expiringEnvelope();
  const envelopeBefore = JSON.stringify(envelope);
  const opts: TaskLifecycleRestoreSignedSnapshotOptions = {
    now: EXPIRES_MS,
    requireActor: true,
  };
  const restored = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, opts);
  assert.equal(restored.state, "OPEN");
  assert.deepEqual(Object.keys(opts).sort(), ["now", "requireActor"]);
  assert.equal(opts.now, EXPIRES_MS);
  assert.equal(opts.requireActor, true);
  assert.equal(JSON.stringify(envelope), envelopeBefore);
});

test("opts shape: the restored task is a fresh instance; the source is untouched", () => {
  const source = seeded({}, "task-restore-opts-fresh");
  const envelope = source.exportSignedSnapshot(SECRET);
  const restored = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
    now: EXPIRES_MS,
  });
  restored.dispatch("ACCEPT", {
    actor: "sponsor",
    at: "2026-11-10T00:00:00.000Z",
  });
  assert.equal(restored.state, "ACCEPTED");
  assert.equal(source.state, "OPEN");
  assert.equal(source.history.length, 1);
});

// ---- unknown keys: ignored here, rejected at construction ----

test("unknown keys are ignored on restore (no constructor whitelist)", () => {
  const envelope = plainEnvelope({ maxResubmits: 1 }, "task-restore-opts-unk");
  const withUnknown = {
    bogus: 1,
    maxResubmit: 0,
  } as unknown as TaskLifecycleRestoreSignedSnapshotOptions;
  const restored = TaskLifecycle.restoreSignedSnapshot(
    envelope,
    SECRET,
    withUnknown,
  );
  assert.equal(restored.state, "OPEN");
  // The misspelled budget installs nothing and removes nothing:
  // the snapshot's budget stands.
  assert.equal(restored.toJSON().maxResubmits, 1);
  // A misspelled clock is equally silent: `noww` is ignored and
  // the real clock judges the 2023 envelope expired.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(expiringEnvelope(), SECRET, {
        noww: EXPIRES_MS - 60_000,
      } as unknown as TaskLifecycleRestoreSignedSnapshotOptions),
    EXPIRED_RE,
  );
  // Unknown keys beside a correct clock change nothing.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(expiringEnvelope(), SECRET, {
      bogus: 1,
      now: EXPIRES_MS,
    } as unknown as TaskLifecycleRestoreSignedSnapshotOptions).state,
    "OPEN",
  );
});

test("unknown keys contrast: the constructor and fromHistory reject them", () => {
  assert.throws(
    () =>
      new TaskLifecycle("task-restore-opts-ctor", {
        bogus: 1,
      } as unknown as TaskLifecycleOptions),
    /invalid task options: unknown option "bogus"$/,
  );
  // `now` itself is not a constructor option.
  assert.throws(
    () =>
      new TaskLifecycle("task-restore-opts-ctor", {
        now: 1,
      } as unknown as TaskLifecycleOptions),
    /invalid task options: unknown option "now"$/,
  );
  const history = seeded({}, "task-restore-opts-hist").history;
  assert.throws(
    () =>
      TaskLifecycle.fromHistory("task-restore-opts-hist", history, {
        bogus: 1,
      } as unknown as TaskLifecycleOptions),
    /invalid task options: unknown option "bogus"$/,
  );
});

// ---- auditSecret: the chain passthrough ----

test("auditSecret: a keyed chain restores only under its own secret", () => {
  const envelope = plainEnvelope(
    { auditSecret: AUDIT_SECRET },
    "task-restore-opts-keyed",
  );
  assert.throws(
    () => TaskLifecycle.restoreSignedSnapshot(envelope, SECRET),
    CHAIN_BROKEN_RE,
  );
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        auditSecret: "wrong-audit-secret",
      }),
    CHAIN_BROKEN_RE,
  );
  const restored = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
    auditSecret: AUDIT_SECRET,
  });
  assert.equal(restored.state, "OPEN");
  assert.equal(
    verifyHistoryChain(restored.history, { auditSecret: AUDIT_SECRET }),
    true,
  );
  assert.equal(verifyHistoryChain(restored.history), false);
  // The secret is re-attached, not just checked: the next
  // dispatch extends the keyed chain.
  restored.dispatch("ACCEPT", {
    actor: "sponsor",
    at: "2026-11-10T00:00:00.000Z",
  });
  assert.equal(
    verifyHistoryChain(restored.history, { auditSecret: AUDIT_SECRET }),
    true,
  );
  assert.equal(verifyHistoryChain(restored.history), false);
  // The reverse direction is fail-closed too.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(plainEnvelope(), SECRET, {
        auditSecret: AUDIT_SECRET,
      }),
    CHAIN_BROKEN_RE,
  );
  // An explicit `undefined` is an omission, not a secret.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(plainEnvelope(), SECRET, {
      auditSecret: undefined,
    } as unknown as TaskLifecycleRestoreSignedSnapshotOptions).state,
    "OPEN",
  );
});

test("auditSecret: Buffer and string forms are equivalent, and the Buffer is copied", () => {
  const envelope = plainEnvelope(
    { auditSecret: AUDIT_SECRET },
    "task-restore-opts-keyed-buf",
  );
  const buf = Buffer.from(AUDIT_SECRET, "utf8");
  const restored = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
    auditSecret: buf,
  });
  // Mutating the caller's buffer after restore cannot change
  // what the restored task MACs with.
  buf.fill(0);
  restored.dispatch("ACCEPT", {
    actor: "sponsor",
    at: "2026-11-10T00:00:00.000Z",
  });
  assert.equal(
    verifyHistoryChain(restored.history, { auditSecret: AUDIT_SECRET }),
    true,
  );
});

test("auditSecret: invalid secret values are named errors", () => {
  const envelope = plainEnvelope(
    { auditSecret: AUDIT_SECRET },
    "task-restore-opts-keyed-bad",
  );
  const cases: Array<[unknown, RegExp]> = [
    [
      42,
      /invalid history: auditSecret must be a non-empty string or Buffer, got number$/,
    ],
    [
      true,
      /invalid history: auditSecret must be a non-empty string or Buffer, got boolean$/,
    ],
    [
      null,
      /invalid history: auditSecret must be a non-empty string or Buffer, got object$/,
    ],
    [
      "",
      /invalid history: auditSecret must not be empty \(an empty secret provides no MAC security\)$/,
    ],
    [
      Buffer.alloc(0),
      /invalid history: auditSecret must not be empty \(an empty secret provides no MAC security\)$/,
    ],
  ];
  for (const [auditSecret, re] of cases) {
    assert.throws(
      () =>
        TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
          auditSecret: auditSecret as string,
        }),
      re,
    );
  }
});

// ---- the four gates: explicit overrides ----

test("gates: requireActor:true overrides a gate-off snapshot", () => {
  const restored = TaskLifecycle.restoreSignedSnapshot(
    plainEnvelope({}, "task-restore-opts-gate-on"),
    SECRET,
    { requireActor: true },
  );
  assert.equal(restored.toJSON().requireActor, true);
  assert.throws(
    () =>
      restored.dispatch("ACCEPT", { at: "2026-11-10T00:00:00.000Z" }),
    /actor required: dispatch must carry a non-empty actor when requireActor is enabled$/,
  );
  assert.equal(restored.state, "OPEN");
  assert.equal(
    restored.dispatch("ACCEPT", {
      actor: "sponsor",
      at: "2026-11-10T00:00:00.000Z",
    }),
    "ACCEPTED",
  );
});

test("gates: requireActor:false overrides a gate-on snapshot; undefined does not", () => {
  const envelope = plainEnvelope(
    { requireActor: true },
    "task-restore-opts-gate-off",
  );
  const byDefault = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET);
  assert.throws(
    () =>
      byDefault.dispatch("ACCEPT", { at: "2026-11-10T00:00:00.000Z" }),
    /actor required:/,
  );
  const overridden = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
    requireActor: false,
  });
  assert.equal("requireActor" in overridden.toJSON(), false);
  assert.equal(
    overridden.dispatch("ACCEPT", { at: "2026-11-10T00:00:00.000Z" }),
    "ACCEPTED",
  );
  const untouched = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
    requireActor: undefined,
  } as unknown as TaskLifecycleRestoreSignedSnapshotOptions);
  assert.equal(untouched.toJSON().requireActor, true);
  assert.throws(
    () =>
      untouched.dispatch("ACCEPT", { at: "2026-11-10T00:00:00.000Z" }),
    /actor required:/,
  );
});

test("gates: requirePayoutRef overrides are observable at payout time", () => {
  const envelope = payoutPendingTask(
    {},
    "task-restore-opts-payoutref",
  ).exportSignedSnapshot(SECRET);
  const gated = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
    requirePayoutRef: true,
  });
  assert.throws(
    () =>
      gated.dispatch("PAYOUT_COMPLETE", {
        actor: "w",
        at: "2026-11-10T00:00:00.000Z",
      }),
    /payout reference required: PAYOUT_COMPLETE must carry a non-empty payoutRef when requirePayoutRef is enabled$/,
  );
  assert.equal(gated.state, "PAYOUT_PENDING");
  assert.equal(
    gated.dispatch("PAYOUT_COMPLETE", {
      actor: "w",
      at: "2026-11-10T00:00:00.000Z",
      payoutRef: "tx-1774",
    }),
    "PAID",
  );
  const ungated = TaskLifecycle.restoreSignedSnapshot(
    payoutPendingTask(
      { requirePayoutRef: true },
      "task-restore-opts-payoutref-off",
    ).exportSignedSnapshot(SECRET),
    SECRET,
    { requirePayoutRef: false },
  );
  assert.equal(
    ungated.dispatch("PAYOUT_COMPLETE", {
      actor: "w",
      at: "2026-11-10T00:00:00.000Z",
    }),
    "PAID",
  );
});

test("gates: all four overrides land in the restored snapshot", () => {
  const restored = TaskLifecycle.restoreSignedSnapshot(
    plainEnvelope({}, "task-restore-opts-gates-all"),
    SECRET,
    {
      requirePayoutRef: true,
      requirePayoutAmount: true,
      requireExactPayout: true,
      requireActor: true,
    },
  );
  const snapshot = restored.toJSON();
  assert.equal(snapshot.requirePayoutRef, true);
  assert.equal(snapshot.requirePayoutAmount, true);
  assert.equal(snapshot.requireExactPayout, true);
  assert.equal(snapshot.requireActor, true);
});

test("gates: a non-boolean gate value is the constructor's named error", () => {
  const envelope = plainEnvelope();
  for (const field of [
    "requireActor",
    "requirePayoutRef",
    "requirePayoutAmount",
    "requireExactPayout",
  ] as const) {
    assert.throws(
      () =>
        TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
          [field]: "yes",
        } as unknown as TaskLifecycleRestoreSignedSnapshotOptions),
      new RegExp(`invalid option: ${field} must be a boolean, got yes$`),
      field,
    );
    assert.throws(
      () =>
        TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
          [field]: null,
        } as unknown as TaskLifecycleRestoreSignedSnapshotOptions),
      new RegExp(`invalid option: ${field} must be a boolean, got null$`),
      field,
    );
  }
});

// ---- inert inherited fields: the snapshot wins ----

test("inert: restore-side budgets never re-budget the task", () => {
  const envelope = plainEnvelope(
    { maxResubmits: 1, maxDisputes: 2, maxPayoutAmount: 500 },
    "task-restore-opts-budgets",
  );
  const restored = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
    maxResubmits: 99,
    maxDisputes: 9,
    maxPayoutAmount: 1,
  });
  assert.equal(restored.toJSON().maxResubmits, 1);
  assert.equal(restored.toJSON().maxDisputes, 2);
  assert.equal(restored.toJSON().maxPayoutAmount, 500);
  // Invalid budget values are equally inert — they are never
  // validated on this path.
  const restoredInvalid = TaskLifecycle.restoreSignedSnapshot(
    envelope,
    SECRET,
    {
      maxResubmits: -1,
      maxDisputes: "x" as unknown as number,
      maxPayoutAmount: Number.NaN,
    },
  );
  assert.equal(restoredInvalid.toJSON().maxResubmits, 1);
  // And a budgetless snapshot gains no budget from the options.
  const budgetless = TaskLifecycle.restoreSignedSnapshot(
    plainEnvelope({}, "task-restore-opts-nobudget"),
    SECRET,
    { maxResubmits: 0 },
  );
  assert.equal("maxResubmits" in budgetless.toJSON(), false);
  // Behaviorally: an exhausted snapshot budget stays exhausted
  // however generous the restore-side value is.
  const exhausted = TaskLifecycle.restoreSignedSnapshot(
    rejectedTask({ maxResubmits: 0 }, "task-restore-opts-exhausted")
      .exportSignedSnapshot(SECRET),
    SECRET,
    { maxResubmits: 5 },
  );
  assert.throws(
    () =>
      exhausted.dispatch("RESUBMIT", {
        actor: "w",
        at: "2026-11-10T00:00:00.000Z",
      }),
    /resubmit budget exhausted: 0 of 0 RESUBMITs already used$/,
  );
  assert.equal(exhausted.state, "REJECTED");
});

test("inert: rolePolicy, maxVisitsByState, and slaDeadlines keep the snapshot's values", () => {
  const policyEnvelope = plainEnvelope(
    { rolePolicy: { ACCEPT: ["sponsor"] } },
    "task-restore-opts-policy",
  );
  const restored = TaskLifecycle.restoreSignedSnapshot(
    policyEnvelope,
    SECRET,
    { rolePolicy: { ACCEPT: ["anyone"] } },
  );
  assert.deepEqual(restored.toJSON().rolePolicy, { ACCEPT: ["sponsor"] });
  assert.throws(
    () =>
      restored.dispatch("ACCEPT", {
        actor: "anyone",
        at: "2026-11-10T00:00:00.000Z",
      }),
    /actor not authorized for ACCEPT: "anyone" is not in \[sponsor\]$/,
  );
  assert.equal(
    restored.dispatch("ACCEPT", {
      actor: "sponsor",
      at: "2026-11-10T00:00:00.000Z",
    }),
    "ACCEPTED",
  );
  // A policy supplied only at restore installs nothing.
  const noPolicy = TaskLifecycle.restoreSignedSnapshot(
    plainEnvelope({}, "task-restore-opts-nopolicy"),
    SECRET,
    { rolePolicy: { ACCEPT: ["sponsor"] } },
  );
  assert.equal(
    noPolicy.dispatch("ACCEPT", {
      actor: "anyone",
      at: "2026-11-10T00:00:00.000Z",
    }),
    "ACCEPTED",
  );
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(policyEnvelope, SECRET, {
      rolePolicy: "x",
    } as unknown as TaskLifecycleRestoreSignedSnapshotOptions).state,
    "OPEN",
  );

  const visits = TaskLifecycle.restoreSignedSnapshot(
    plainEnvelope({ maxVisitsByState: { OPEN: 3 } }, "task-restore-opts-visits"),
    SECRET,
    { maxVisitsByState: { OPEN: 99 } },
  );
  assert.deepEqual(visits.toJSON().maxVisitsByState, { OPEN: 3 });
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(
      plainEnvelope({ maxVisitsByState: { OPEN: 3 } }, "task-restore-opts-visits2"),
      SECRET,
      { maxVisitsByState: { OPEN: -1 } },
    ).state,
    "OPEN",
  );

  const withSla = seeded({}, "task-restore-opts-sla");
  withSla.setSlaDeadline("2026-12-01T00:00:00.000Z", "OPEN");
  const slaRestored = TaskLifecycle.restoreSignedSnapshot(
    withSla.exportSignedSnapshot(SECRET),
    SECRET,
    { slaDeadlines: { OPEN: "2030-01-01T00:00:00.000Z" } },
  );
  assert.deepEqual(slaRestored.toJSON().slaDeadlines, {
    OPEN: "2026-12-01T00:00:00.000Z",
  });
  const noSla = TaskLifecycle.restoreSignedSnapshot(
    plainEnvelope({}, "task-restore-opts-nosla"),
    SECRET,
    { slaDeadlines: { OPEN: "2030-01-01T00:00:00.000Z" } },
  );
  assert.deepEqual(noSla.toJSON().slaDeadlines, {});
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(
      withSla.exportSignedSnapshot(SECRET),
      SECRET,
      { slaDeadlines: { OPEN: "not-a-date" } },
    ).state,
    "OPEN",
  );
});

test("inert: idempotency seeding options neither seed nor disturb snapshot keys", () => {
  const restored = TaskLifecycle.restoreSignedSnapshot(
    plainEnvelope({}, "task-restore-opts-idem"),
    SECRET,
    { idempotencyKeys: ["seed-1"] },
  );
  // The restore-side seed was not installed: the key executes.
  assert.equal(
    restored.dispatch("ACCEPT", {
      actor: "sponsor",
      at: "2026-11-10T00:00:00.000Z",
      idempotencyKey: "seed-1",
    }),
    "ACCEPTED",
  );
  // The snapshot's own consumed key keeps its fingerprint
  // binding: a same-fingerprint replay is a no-op, a different
  // event under the key conflicts.
  const replayed = TaskLifecycle.restoreSignedSnapshot(
    plainEnvelope({}, "task-restore-opts-idem2"),
    SECRET,
    { idempotencyKeys: ["other"] },
  );
  const before = replayed.history.length;
  assert.equal(
    replayed.dispatch("PUBLISH", {
      actor: "researcher",
      at: "2026-11-12T00:00:00.000Z",
      idempotencyKey: "pub-1",
    }),
    "OPEN",
  );
  assert.equal(replayed.history.length, before);
  assert.throws(
    () =>
      replayed.dispatch("ACCEPT", {
        actor: "sponsor",
        at: "2026-11-10T00:00:00.000Z",
        idempotencyKey: "pub-1",
      }),
    /dispatch conflict: idempotency key "pub-1" was already used for PUBLISH, got ACCEPT/,
  );
  // Invalid seeding values are never validated on this path.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(plainEnvelope(), SECRET, {
      idempotencyKeys: "x" as unknown as string[],
      idempotencyKeyFingerprints: 42 as unknown as Record<string, never>,
    }).state,
    "OPEN",
  );
});

test("inert: requireArbitrationEvidence is never re-attached by a signed restore", () => {
  // Live, the gate blocks an evidence-less ruling.
  const live = disputedTask(
    { requireArbitrationEvidence: true },
    "task-restore-opts-arb-live",
  );
  assert.throws(
    () =>
      live.dispatch("ARBITRATE_APPROVE", {
        actor: "mod",
        at: "2026-11-09T07:00:00.000Z",
      }),
    /arbitration evidence required:/,
  );
  // The gate is instance policy, not snapshot state.
  assert.equal("requireArbitrationEvidence" in live.toJSON(), false);
  const envelope = live.exportSignedSnapshot(SECRET);
  // Restored plainly, the task arbitrates gate-off.
  const restored = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET);
  assert.equal(
    restored.dispatch("ARBITRATE_APPROVE", {
      actor: "mod",
      at: "2026-11-09T07:00:00.000Z",
    }),
    "APPROVED",
  );
  // Passing the option at restore does not re-enable it either —
  // the signed restore has no path that installs this gate.
  const restoredWithOpt = TaskLifecycle.restoreSignedSnapshot(
    envelope,
    SECRET,
    { requireArbitrationEvidence: true },
  );
  assert.equal(
    restoredWithOpt.dispatch("ARBITRATE_APPROVE", {
      actor: "mod",
      at: "2026-11-09T07:00:00.000Z",
    }),
    "APPROVED",
  );
  // Even a non-boolean value is inert here.
  assert.equal(
    TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
      requireArbitrationEvidence: "yes" as unknown as boolean,
    }).state,
    "DISPUTED",
  );
  // Contrast: the history-only rebuild does re-enable the gate.
  const rebuilt = TaskLifecycle.fromHistory(
    "task-restore-opts-arb-live",
    disputedTask({}, "task-restore-opts-arb-hist").history,
    { requireArbitrationEvidence: true },
  );
  assert.throws(
    () =>
      rebuilt.dispatch("ARBITRATE_APPROVE", {
        actor: "mod",
        at: "2026-11-09T07:00:00.000Z",
      }),
    /arbitration evidence required:/,
  );
});

// ---- combined shape ----

test("combined: now, auditSecret, and a gate override compose in one restore", () => {
  const envelope = seeded(
    { auditSecret: AUDIT_SECRET },
    "task-restore-opts-combined",
  ).exportSignedSnapshot(SECRET, { expiresAt: EXPIRES_AT });
  const opts: TaskLifecycleRestoreSignedSnapshotOptions = {
    now: EXPIRES_MS,
    auditSecret: AUDIT_SECRET,
    requireActor: true,
  };
  const restored = TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, opts);
  assert.equal(restored.state, "OPEN");
  assert.equal(restored.toJSON().requireActor, true);
  assert.equal(
    verifyHistoryChain(restored.history, { auditSecret: AUDIT_SECRET }),
    true,
  );
  assert.throws(
    () =>
      restored.dispatch("ACCEPT", { at: "2026-11-10T00:00:00.000Z" }),
    /actor required:/,
  );
  // One millisecond later the same options fail at the clock,
  // before the keyed chain is ever re-verified.
  assert.throws(
    () =>
      TaskLifecycle.restoreSignedSnapshot(envelope, SECRET, {
        ...opts,
        now: EXPIRES_MS + 1,
        auditSecret: "wrong-audit-secret",
      }),
    EXPIRED_RE,
  );
});
