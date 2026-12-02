import test from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  MAX_EVIDENCE_LENGTH,
  parseHistory,
  verifyHistoryChain,
  type TaskLifecycleOptions,
} from "../src/index.js";

/**
 * `requireArbitrationEvidence` — opt-in up-front enforcement of an
 * evidence reference on arbitration rulings (backlog #1480), the
 * dataquest mirror of escrow-state-machine-ts's `requireVerifyEvidence`
 * gate (backlog #78) for VERIFY_PASS.
 *
 * Rules under test:
 *  - enabled: ARBITRATE_APPROVE / ARBITRATE_REJECT / ARBITRATE_SPLIT without `evidence`
 *    throws `arbitration evidence required: …` and leaves no history
 *    residue
 *  - enabled: the same dispatch with a non-empty `evidence` passes and
 *    the reference is recorded verbatim on the audit entry
 *  - disabled (default): an unevidenced ruling stays legal
 *  - `evidence` is arbitration-only: any other event carrying it throws
 *    `invalid dispatch options: …`, gate on or off
 *  - evidence shape: empty / non-string / overlong values throw up
 *    front; the cap is MAX_EVIDENCE_LENGTH
 *  - non-boolean option values throw `invalid option` at construction
 *  - the flag is pure instance configuration, never written into the
 *    toJSON() snapshot: a restored task starts gate-off, and
 *    fromHistory(id, history, { requireArbitrationEvidence: true })
 *    re-enables it on a history-only rebuild
 *  - parseHistory / parseSnapshot reject evidence on non-arbitration
 *    entries and malformed evidence, fail-closed
 *  - a rejected dispatch consumes no idempotency key; a retry under the
 *    same key with different evidence is a different dispatch
 *    (fingerprint conflict), not a silent no-op
 *  - evidence is covered by the audit hash chain: tampering it breaks
 *    verifyHistoryChain
 */

/** Drive a task from DRAFT to DISPUTED, with optional ctor options. */
function toDisputed(id: string, opts?: TaskLifecycleOptions): TaskLifecycle {
  const t = new TaskLifecycle(id, opts);
  t.dispatch("PUBLISH", { actor: "researcher" });
  t.dispatch("ACCEPT", { actor: "contributor" });
  t.dispatch("START_CAPTURE", { actor: "contributor" });
  t.dispatch("SUBMIT", { actor: "contributor" });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
  t.dispatch("REJECT", { actor: "reviewer" });
  t.dispatch("DISPUTE", { actor: "contributor" });
  assert.equal(t.state, "DISPUTED");
  return t;
}

test("enabled: ARBITRATE_APPROVE without evidence throws and leaves no trace", () => {
  const t = toDisputed("arb-ev-1", { requireArbitrationEvidence: true });
  const before = t.history.length;
  assert.throws(
    () => t.dispatch("ARBITRATE_APPROVE", { actor: "moderator" }),
    /arbitration evidence required: dispatch\("ARBITRATE_APPROVE"\) requires a non-empty evidence reference when requireArbitrationEvidence is enabled/,
  );
  assert.equal(t.history.length, before);
  assert.equal(t.state, "DISPUTED");
});

test("enabled: ARBITRATE_REJECT without evidence throws and leaves no trace", () => {
  const t = toDisputed("arb-ev-2", { requireArbitrationEvidence: true });
  const before = t.history.length;
  assert.throws(
    () => t.dispatch("ARBITRATE_REJECT", { actor: "moderator" }),
    /arbitration evidence required: dispatch\("ARBITRATE_REJECT"\)/,
  );
  assert.equal(t.history.length, before);
  assert.equal(t.state, "DISPUTED");
});

test("enabled: ARBITRATE_APPROVE with evidence passes and records it verbatim", () => {
  const t = toDisputed("arb-ev-3", { requireArbitrationEvidence: true });
  assert.equal(
    t.dispatch("ARBITRATE_APPROVE", {
      actor: "moderator",
      evidence: "case-2026-031",
    }),
    "APPROVED",
  );
  const last = t.history[t.history.length - 1]!;
  assert.equal(last.event, "ARBITRATE_APPROVE");
  assert.equal(last.evidence, "case-2026-031");
});

test("enabled: ARBITRATE_REJECT with evidence passes and records it verbatim", () => {
  const t = toDisputed("arb-ev-4", { requireArbitrationEvidence: true });
  assert.equal(
    t.dispatch("ARBITRATE_REJECT", {
      actor: "moderator",
      evidence: "https://tickets.example/dq-118",
    }),
    "REJECTED",
  );
  const last = t.history[t.history.length - 1]!;
  assert.equal(last.event, "ARBITRATE_REJECT");
  assert.equal(last.evidence, "https://tickets.example/dq-118");
});

test("disabled by default: unevidenced rulings stay legal", () => {
  const approve = toDisputed("arb-ev-5");
  assert.equal(
    approve.dispatch("ARBITRATE_APPROVE", { actor: "moderator" }),
    "APPROVED",
  );
  assert.equal(approve.history[approve.history.length - 1]!.evidence, undefined);
  const reject = toDisputed("arb-ev-6");
  assert.equal(
    reject.dispatch("ARBITRATE_REJECT", { actor: "moderator" }),
    "REJECTED",
  );
  assert.equal(reject.history[reject.history.length - 1]!.evidence, undefined);
});

test("evidence is arbitration-only: other events carrying it throw, gate on or off", () => {
  for (const opts of [undefined, { requireArbitrationEvidence: true }] as const) {
    const t = new TaskLifecycle(`arb-ev-7-${opts ? "on" : "off"}`, opts);
    assert.throws(
      () => t.dispatch("PUBLISH", { actor: "researcher", evidence: "case-1" }),
      /invalid dispatch options: evidence only allowed on ARBITRATE_APPROVE\/ARBITRATE_REJECT\/ARBITRATE_SPLIT events, got PUBLISH/,
    );
    assert.equal(t.history.length, 0);
    assert.equal(t.state, "DRAFT");
  }
});

test("evidence shape: empty, non-string, and overlong values throw up front", () => {
  const t = toDisputed("arb-ev-8", { requireArbitrationEvidence: true });
  for (const bad of ["", 42, null, {}, []] as const) {
    assert.throws(
      () =>
        t.dispatch("ARBITRATE_APPROVE", {
          actor: "moderator",
          evidence: bad as never,
        }),
      /invalid dispatch options: evidence must be a non-empty string/,
    );
  }
  assert.throws(
    () =>
      t.dispatch("ARBITRATE_APPROVE", {
        actor: "moderator",
        evidence: "x".repeat(MAX_EVIDENCE_LENGTH + 1),
      }),
    new RegExp(
      `invalid dispatch options: evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${MAX_EVIDENCE_LENGTH + 1}`,
    ),
  );
  // Exactly at the cap is legal.
  assert.equal(
    t.dispatch("ARBITRATE_APPROVE", {
      actor: "moderator",
      evidence: "x".repeat(MAX_EVIDENCE_LENGTH),
    }),
    "APPROVED",
  );
});

test("non-boolean requireArbitrationEvidence values throw at construction", () => {
  for (const bad of ["yes", 1, 0, null, {}, []] as const) {
    assert.throws(
      () =>
        new TaskLifecycle("arb-ev-9", {
          requireArbitrationEvidence: bad as never,
        }),
      /invalid option: requireArbitrationEvidence must be a boolean/,
    );
  }
});

test("flag is instance-only: snapshot keeps the evidence but drops the gate", () => {
  const t = toDisputed("arb-ev-10", { requireArbitrationEvidence: true });
  t.dispatch("ARBITRATE_APPROVE", {
    actor: "moderator",
    evidence: "case-2026-031",
  });
  const snapshot = t.toJSON();
  assert.equal(
    "requireArbitrationEvidence" in snapshot,
    false,
    "the flag must never be written into the snapshot",
  );
  // The evidence itself survives the round-trip as audit data.
  const restored = TaskLifecycle.fromJSON(snapshot);
  const last = restored.history[restored.history.length - 1]!;
  assert.equal(last.event, "ARBITRATE_APPROVE");
  assert.equal(last.evidence, "case-2026-031");
  // …but a task restored from a gated task's snapshot is gate-off: the
  // flag did not survive the snapshot, so the same ruling needs no
  // evidence after restore.
  const gated = toDisputed("arb-ev-10b", { requireArbitrationEvidence: true });
  const restored2 = TaskLifecycle.fromJSON(gated.toJSON());
  assert.equal(restored2.state, "DISPUTED");
  assert.equal(
    restored2.dispatch("ARBITRATE_APPROVE", { actor: "moderator" }),
    "APPROVED",
  );
});

test("fromHistory with the flag re-enables the gate on a history-only rebuild", () => {
  const t = toDisputed("arb-ev-11");
  const rebuilt = TaskLifecycle.fromHistory(t.id, t.history, {
    requireArbitrationEvidence: true,
  });
  assert.equal(rebuilt.state, "DISPUTED");
  assert.throws(
    () => rebuilt.dispatch("ARBITRATE_APPROVE", { actor: "moderator" }),
    /arbitration evidence required/,
  );
  assert.equal(
    rebuilt.dispatch("ARBITRATE_APPROVE", {
      actor: "moderator",
      evidence: "case-2026-031",
    }),
    "APPROVED",
  );
});

test("parseHistory rejects evidence on non-arbitration entries and malformed evidence", () => {
  const t = toDisputed("arb-ev-12", { requireArbitrationEvidence: true });
  t.dispatch("ARBITRATE_APPROVE", {
    actor: "moderator",
    evidence: "case-2026-031",
  });
  const history = JSON.parse(JSON.stringify(t.history)) as Record<
    string,
    unknown
  >[];
  // Evidence smuggled onto a PUBLISH entry.
  const smuggled = JSON.parse(JSON.stringify(history)) as Record<
    string,
    unknown
  >[];
  smuggled[0]!.evidence = "case-1";
  assert.throws(
    () => parseHistory(smuggled),
    /invalid history: entry\[0\]: evidence only allowed on ARBITRATE_APPROVE\/ARBITRATE_REJECT\/ARBITRATE_SPLIT entries/,
  );
  // Empty evidence on the arbitration entry.
  const emptied = JSON.parse(JSON.stringify(history)) as Record<
    string,
    unknown
  >[];
  emptied[emptied.length - 1]!.evidence = "";
  assert.throws(
    () => parseHistory(emptied),
    /invalid history: entry\[\d+\]: evidence must be a non-empty string/,
  );
  // Overlong evidence on the arbitration entry.
  const overlong = JSON.parse(JSON.stringify(history)) as Record<
    string,
    unknown
  >[];
  overlong[overlong.length - 1]!.evidence = "x".repeat(MAX_EVIDENCE_LENGTH + 1);
  assert.throws(
    () => parseHistory(overlong),
    new RegExp(
      `invalid history: entry\\[\\d+\\]: evidence must be at most ${MAX_EVIDENCE_LENGTH} characters`,
    ),
  );
  // The untampered history parses clean.
  assert.equal(parseHistory(history).length, history.length);
});

test("fromJSON rejects a snapshot whose history carries smuggled evidence", () => {
  const t = toDisputed("arb-ev-13");
  const snapshot = JSON.parse(JSON.stringify(t.toJSON())) as {
    history: Record<string, unknown>[];
  };
  snapshot.history[0]!.evidence = "case-1";
  assert.throws(
    () => TaskLifecycle.fromJSON(snapshot),
    /evidence only allowed on ARBITRATE_APPROVE\/ARBITRATE_REJECT\/ARBITRATE_SPLIT entries/,
  );
});

test("a rejected dispatch consumes no idempotency key; a different evidence under the same key conflicts", () => {
  const t = toDisputed("arb-ev-14", { requireArbitrationEvidence: true });
  // Failed attempt (no evidence) consumes nothing: retry with the same
  // key and evidence succeeds.
  assert.throws(
    () =>
      t.dispatch("ARBITRATE_APPROVE", {
        actor: "moderator",
        idempotencyKey: "arb-key-1",
      }),
    /arbitration evidence required/,
  );
  assert.equal(
    t.dispatch("ARBITRATE_APPROVE", {
      actor: "moderator",
      evidence: "case-2026-031",
      idempotencyKey: "arb-key-1",
    }),
    "APPROVED",
  );
  // Same key, same evidence: a redelivery, a no-op.
  const len = t.history.length;
  assert.equal(
    t.dispatch("ARBITRATE_APPROVE", {
      actor: "moderator",
      evidence: "case-2026-031",
      idempotencyKey: "arb-key-1",
    }),
    "APPROVED",
  );
  assert.equal(t.history.length, len);
  // Same key, different evidence: a different ruling, a conflict.
  const t2 = toDisputed("arb-ev-14b", { requireArbitrationEvidence: true });
  t2.dispatch("ARBITRATE_APPROVE", {
    actor: "moderator",
    evidence: "case-2026-031",
    idempotencyKey: "arb-key-2",
  });
  assert.throws(
    () =>
      t2.dispatch("ARBITRATE_APPROVE", {
        actor: "moderator",
        evidence: "case-OTHER",
        idempotencyKey: "arb-key-2",
      }),
    /dispatch conflict: idempotency key "arb-key-2" was already used for ARBITRATE_APPROVE, got ARBITRATE_APPROVE/,
  );
});

test("evidence is covered by the audit hash chain", () => {
  const t = toDisputed("arb-ev-15", { requireArbitrationEvidence: true });
  t.dispatch("ARBITRATE_APPROVE", {
    actor: "moderator",
    evidence: "case-2026-031",
  });
  assert.equal(verifyHistoryChain(t.history), true);
  const tampered = t.history.map((entry) => ({ ...entry }));
  tampered[tampered.length - 1]!.evidence = "case-FORGED";
  assert.equal(verifyHistoryChain(tampered), false);
});
