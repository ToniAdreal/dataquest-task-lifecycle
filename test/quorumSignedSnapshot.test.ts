import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createHmac,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from "node:crypto";
import {
  approvalStatement,
  createQuorum,
  diffQuorumSnapshots,
  exportSignedQuorumSnapshot,
  restoreQuorum,
  restoreSignedQuorumSnapshot,
  type QuorumConfig,
  type QuorumSnapshot,
} from "../src/index.js";

/**
 * Quorum signed snapshot envelope + diff (backlog #1527), the
 * dataquest port of escrow-state-machine-ts's
 * `exportSignedQuorumSnapshot` / `restoreSignedQuorumSnapshot` /
 * `diffQuorumSnapshots` (backlog #1138 / #1175): HMAC-SHA256 over
 * the canonical JSON of the snapshot (or `{ expiresAt, snapshot }`
 * when an expiry is set), constant-time MAC comparison at restore,
 * MAC checked before expiry and before any snapshot parsing, and a
 * field-by-field diff for the governance-audit question.
 *
 * Rules under test:
 *  - sign -> restore round-trips the full audit trail: verified
 *    flags and evidence survive, and the restored quorum keeps
 *    counting under the same config
 *  - a string secret and a Buffer secret both round-trip; export
 *    is deterministic (same quorum, same secret -> same envelope)
 *  - tampering with any covered field (a verified flag, the
 *    threshold, a signer id, the mac, the expiresAt) fails as a
 *    MAC mismatch, as does the wrong secret
 *  - envelope shape is strict: unknown fields (including a
 *    smuggled `secret`), a version other than 1, and a malformed
 *    mac all fail before any snapshot parsing
 *  - expiry: `expiresAt` / `maxAgeMs` are mutually exclusive,
 *    `now` needs `maxAgeMs`, unknown options fail closed; an
 *    expired envelope throws, restoring at exactly `expiresAt`
 *    still succeeds, and a tampered `expiresAt` reports a MAC
 *    mismatch, never an expiry
 *  - a MAC-valid envelope whose snapshot is itself malformed
 *    fails through the strict snapshot validation, and a restore
 *    under a different config fails the config match
 *  - the signed and unsigned forms never accept each other
 *  - `diffQuorumSnapshots` reports threshold / signer-set /
 *    expiry-window moves and added / removed / modified approvals
 *    (an in-place verified upgrade is one modification), is pure,
 *    and validates both inputs
 */

const FIXED_NOW = 1_700_000_000_000; // 2023-11-14T22:13:20.000Z
const SECRET = "quorum-envelope-test-secret";

function makeKeys(): { publicKeys: Record<string, KeyObject>; privateKeys: Record<string, KeyObject> } {
  const publicKeys: Record<string, KeyObject> = {};
  const privateKeys: Record<string, KeyObject> = {};
  for (const id of ["mod-1", "mod-2", "mod-3"]) {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    publicKeys[id] = publicKey;
    privateKeys[id] = privateKey;
  }
  return { publicKeys, privateKeys };
}

function baseConfig(
  overrides: Partial<QuorumConfig> = {},
): { config: QuorumConfig; privateKeys: Record<string, KeyObject> } {
  const { publicKeys, privateKeys } = makeKeys();
  return {
    config: {
      threshold: 2,
      signers: ["mod-1", "mod-2", "mod-3"],
      now: () => FIXED_NOW,
      signerPublicKeys: publicKeys,
      ...overrides,
    },
    privateKeys,
  };
}

function signFor(
  signerId: string,
  privateKey: KeyObject,
  statementContext?: string,
): Buffer {
  return sign(null, approvalStatement(signerId, statementContext), privateKey);
}

/** A quorum with one plain vote and one verified vote with evidence. */
function votedQuorum() {
  const { config, privateKeys } = baseConfig();
  const quorum = createQuorum(config);
  quorum.approve("mod-1");
  quorum.approveSigned(
    "mod-2",
    signFor("mod-2", privateKeys["mod-2"]!),
    "review-notes#42",
  );
  return { quorum, config };
}

/** Canonical JSON (sorted keys, array order kept) for hand-signing envelopes in tests. */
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

test("signed round-trip: verified flags and evidence survive, counting continues", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  assert.equal(envelope.v, 1);
  assert.match(envelope.mac, /^[0-9a-f]{64}$/);
  assert.equal(envelope.expiresAt, undefined);
  const restored = restoreSignedQuorumSnapshot(config, envelope, SECRET);
  assert.deepEqual(restored.approvalLog(), quorum.approvalLog());
  assert.equal(restored.hasQuorum(), true);
  assert.deepEqual(restored.snapshot(), quorum.snapshot());
  restored.approve("mod-3");
  assert.equal(restored.approvalCount(), 3);
});

test("Buffer secret round-trips; export is deterministic", () => {
  const { quorum, config } = votedQuorum();
  const a = exportSignedQuorumSnapshot(quorum, Buffer.from(SECRET, "utf8"));
  const b = exportSignedQuorumSnapshot(quorum, SECRET);
  assert.deepEqual(a, b);
  const restored = restoreSignedQuorumSnapshot(
    config,
    a,
    Buffer.from(SECRET, "utf8"),
  );
  assert.deepEqual(restored.approvalLog(), quorum.approvalLog());
});

test("tampering a verified flag fails as a MAC mismatch", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  const tampered = structuredClone(envelope);
  const entry = tampered.snapshot.approvals.find((e) => e.signerId === "mod-2")!;
  delete entry.verified;
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, tampered, SECRET),
    /signed snapshot MAC mismatch/,
  );
});

test("tampering the threshold fails as a MAC mismatch", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  const tampered = structuredClone(envelope);
  tampered.snapshot.threshold = 3;
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, tampered, SECRET),
    /signed snapshot MAC mismatch/,
  );
});

test("tampering a signer id fails as a MAC mismatch", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  const tampered = structuredClone(envelope);
  tampered.snapshot.approvals[0]!.signerId = "mod-3";
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, tampered, SECRET),
    /signed snapshot MAC mismatch/,
  );
});

test("tampering the mac fails as a MAC mismatch", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  const flipped =
    envelope.mac[0] === "0" ? `1${envelope.mac.slice(1)}` : `0${envelope.mac.slice(1)}`;
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, { ...envelope, mac: flipped }, SECRET),
    /signed snapshot MAC mismatch/,
  );
});

test("wrong secret fails as a MAC mismatch", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, envelope, "wrong-secret"),
    /signed snapshot MAC mismatch/,
  );
});

test("unknown envelope field (smuggled secret) fails before parsing", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  assert.throws(
    () =>
      restoreSignedQuorumSnapshot(config, { ...envelope, secret: SECRET }, SECRET),
    /invalid signed snapshot envelope: unknown field "secret"/,
  );
});

test("envelope version other than 1 fails", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, { ...envelope, v: 2 }, SECRET),
    /invalid signed snapshot envelope: unsupported envelope version 2 \(expected 1\)/,
  );
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, { snapshot: envelope.snapshot, mac: envelope.mac }, SECRET),
    /invalid signed snapshot envelope: unsupported envelope version undefined \(expected 1\)/,
  );
});

test("malformed mac fails as an invalid envelope, not a MAC mismatch", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  for (const badMac of [
    envelope.mac.slice(0, 63),
    `${envelope.mac}00`,
    "z".repeat(64),
    envelope.mac.toUpperCase(),
  ]) {
    assert.throws(
      () => restoreSignedQuorumSnapshot(config, { ...envelope, mac: badMac }, SECRET),
      /invalid signed snapshot envelope: mac must be a 64-character lowercase hex HMAC-SHA256 digest/,
    );
  }
});

test("non-object and array envelopes fail as invalid envelopes", () => {
  const { config } = baseConfig();
  for (const bad of [null, "envelope", 42, [], undefined]) {
    assert.throws(
      () => restoreSignedQuorumSnapshot(config, bad, SECRET),
      /invalid signed snapshot envelope: expected an object/,
    );
  }
});

test("tampering expiresAt fails as a MAC mismatch, never as an expiry", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET, {
    expiresAt: new Date(FIXED_NOW + 60_000).toISOString(),
  });
  const tampered = structuredClone(envelope);
  tampered.expiresAt = new Date(FIXED_NOW + 3_600_000).toISOString();
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, tampered, SECRET, { now: FIXED_NOW }),
    /signed snapshot MAC mismatch/,
  );
});

test("expired envelope throws; restoring at exactly expiresAt succeeds", () => {
  const { quorum, config } = votedQuorum();
  const expiresAt = new Date(FIXED_NOW + 60_000).toISOString();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET, { expiresAt });
  assert.equal(envelope.expiresAt, expiresAt);
  assert.throws(
    () =>
      restoreSignedQuorumSnapshot(config, envelope, SECRET, {
        now: FIXED_NOW + 60_001,
      }),
    new RegExp(`signed snapshot envelope expired at ${expiresAt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
  );
  const atBoundary = restoreSignedQuorumSnapshot(config, envelope, SECRET, {
    now: FIXED_NOW + 60_000,
  });
  assert.deepEqual(atBoundary.approvalLog(), quorum.approvalLog());
});

test("maxAgeMs resolves expiresAt against opts.now; window enforced", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET, {
    maxAgeMs: 60_000,
    now: FIXED_NOW,
  });
  assert.equal(
    envelope.expiresAt,
    new Date(FIXED_NOW + 60_000).toISOString(),
  );
  const inside = restoreSignedQuorumSnapshot(config, envelope, SECRET, {
    now: FIXED_NOW + 59_999,
  });
  assert.equal(inside.hasQuorum(), true);
  assert.throws(
    () =>
      restoreSignedQuorumSnapshot(config, envelope, SECRET, {
        now: FIXED_NOW + 60_001,
      }),
    /signed snapshot envelope expired at/,
  );
});

test("export option errors fail fast: combined expiry, stray now, unknown key, bad values", () => {
  const { quorum } = votedQuorum();
  assert.throws(
    () =>
      exportSignedQuorumSnapshot(quorum, SECRET, {
        expiresAt: new Date(FIXED_NOW + 60_000).toISOString(),
        maxAgeMs: 60_000,
      }),
    /must not combine expiresAt and maxAgeMs/,
  );
  assert.throws(
    () => exportSignedQuorumSnapshot(quorum, SECRET, { now: FIXED_NOW }),
    /option now is only used with maxAgeMs/,
  );
  assert.throws(
    () =>
      exportSignedQuorumSnapshot(quorum, SECRET, {
        expiry: new Date(FIXED_NOW + 60_000).toISOString(),
      } as never),
    /unknown option "expiry"/,
  );
  assert.throws(
    () =>
      exportSignedQuorumSnapshot(quorum, SECRET, {
        expiresAt: "2023-11-14 22:14:20",
      }),
    /expiresAt must be a canonical ISO-8601 UTC timestamp string/,
  );
  for (const badMaxAge of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "60000"]) {
    assert.throws(
      () =>
        exportSignedQuorumSnapshot(quorum, SECRET, {
          maxAgeMs: badMaxAge as never,
          now: FIXED_NOW,
        }),
      /maxAgeMs must be a positive finite number/,
    );
  }
  assert.throws(
    () =>
      exportSignedQuorumSnapshot(quorum, SECRET, {
        maxAgeMs: 60_000,
        now: Number.NaN,
      }),
    /option now must be a finite number/,
  );
  assert.throws(
    () => exportSignedQuorumSnapshot(quorum, SECRET, [] as never),
    /options must be an object/,
  );
});

test("secret errors fail fast: empty string, empty Buffer, wrong type", () => {
  const { quorum, config } = votedQuorum();
  assert.throws(
    () => exportSignedQuorumSnapshot(quorum, ""),
    /signed snapshot secret must not be empty/,
  );
  assert.throws(
    () => exportSignedQuorumSnapshot(quorum, Buffer.alloc(0)),
    /signed snapshot secret must not be empty/,
  );
  assert.throws(
    () => exportSignedQuorumSnapshot(quorum, 42 as never),
    /signed snapshot secret must be a non-empty string or Buffer, got number/,
  );
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, envelope, ""),
    /signed snapshot secret must not be empty/,
  );
});

test("export rejects a non-quorum before checking the secret", () => {
  for (const bad of [null, undefined, 42, "quorum", {}, { snapshot: "x" }]) {
    assert.throws(
      () => exportSignedQuorumSnapshot(bad as never, SECRET),
      /exportSignedQuorumSnapshot: quorum must be a Quorum/,
    );
  }
});

test("MAC-valid envelope with a malformed snapshot fails snapshot validation", () => {
  const { config } = baseConfig();
  // Hand-sign a snapshot whose threshold exceeds the signer count:
  // the MAC passes, so the failure must come from the strict
  // snapshot shape bar, not from the MAC check.
  const badSnapshot = {
    v: 1,
    threshold: 99,
    signers: ["mod-1", "mod-2", "mod-3"],
    approvals: [],
  } as unknown as QuorumSnapshot;
  const mac = createHmac("sha256", SECRET)
    .update(canonicalJson(badSnapshot), "utf8")
    .digest("hex");
  assert.throws(
    () =>
      restoreSignedQuorumSnapshot(
        config,
        { v: 1, snapshot: badSnapshot, mac },
        SECRET,
      ),
    /invalid quorum snapshot: threshold 99 exceeds signer count 3/,
  );
});

test("restore under a different config fails the config match after the MAC", () => {
  const { quorum } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  const { config: otherConfig } = baseConfig({ threshold: 3 });
  assert.throws(
    () => restoreSignedQuorumSnapshot(otherConfig, envelope, SECRET),
    /invalid quorum snapshot: threshold 2 does not match config threshold 3/,
  );
});

test("signed and unsigned forms never accept each other", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  // An unsigned snapshot has no mac: the signed restore rejects it
  // as an invalid envelope (missing v -> version error).
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, quorum.snapshot(), SECRET),
    /invalid signed snapshot envelope/,
  );
  // A signed envelope has fields the unsigned path rejects.
  assert.throws(
    () => restoreQuorum(config, envelope),
    /invalid quorum snapshot: unknown field "snapshot"/,
  );
});

test("envelope without expiry never expires", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET);
  const restored = restoreSignedQuorumSnapshot(config, envelope, SECRET, {
    now: FIXED_NOW + 365 * 24 * 3_600_000,
  });
  assert.equal(restored.hasQuorum(), true);
});

test("restore option errors fail closed", () => {
  const { quorum, config } = votedQuorum();
  const envelope = exportSignedQuorumSnapshot(quorum, SECRET, {
    expiresAt: new Date(FIXED_NOW + 60_000).toISOString(),
  });
  assert.throws(
    () =>
      restoreSignedQuorumSnapshot(config, envelope, SECRET, {
        clock: FIXED_NOW,
      } as never),
    /invalid signed snapshot envelope: unknown option "clock"/,
  );
  assert.throws(
    () =>
      restoreSignedQuorumSnapshot(config, envelope, SECRET, {
        now: Number.NaN,
      }),
    /restore option now must be a finite number/,
  );
  assert.throws(
    () => restoreSignedQuorumSnapshot(config, envelope, SECRET, [] as never),
    /restore options must be an object/,
  );
});

test("diff: identical snapshots report no change", () => {
  const { quorum } = votedQuorum();
  const snap = quorum.snapshot();
  assert.deepEqual(diffQuorumSnapshots(snap, structuredClone(snap)), {
    approvalsChanged: false,
  });
});

test("diff: added approvals and the master switch", () => {
  const { quorum } = votedQuorum();
  const before = quorum.snapshot();
  quorum.approve("mod-3");
  const diff = diffQuorumSnapshots(before, quorum.snapshot());
  assert.equal(diff.approvalsChanged, true);
  assert.equal(diff.approvalsAdded?.length, 1);
  assert.equal(diff.approvalsAdded?.[0]!.signerId, "mod-3");
  assert.equal(diff.approvalsRemoved, undefined);
  assert.equal(diff.approvalsModified, undefined);
  assert.equal(diff.thresholdChanged, undefined);
});

test("diff: revoke reports removed approvals", () => {
  const { quorum } = votedQuorum();
  const before = quorum.snapshot();
  quorum.revoke("mod-1");
  const diff = diffQuorumSnapshots(before, quorum.snapshot());
  assert.equal(diff.approvalsChanged, true);
  assert.equal(diff.approvalsRemoved?.length, 1);
  assert.equal(diff.approvalsRemoved?.[0]!.signerId, "mod-1");
  assert.equal(diff.approvalsAdded, undefined);
});

test("diff: in-place verified upgrade is one modification, not add plus remove", () => {
  const { config, privateKeys } = baseConfig();
  const quorum = createQuorum(config);
  quorum.approve("mod-1");
  const before = quorum.snapshot();
  quorum.approveSigned("mod-1", signFor("mod-1", privateKeys["mod-1"]!));
  const diff = diffQuorumSnapshots(before, quorum.snapshot());
  assert.equal(diff.approvalsChanged, true);
  assert.equal(diff.approvalsAdded, undefined);
  assert.equal(diff.approvalsRemoved, undefined);
  assert.equal(diff.approvalsModified?.length, 1);
  assert.equal(diff.approvalsModified?.[0]!.signerId, "mod-1");
  assert.equal(diff.approvalsModified?.[0]!.verified, true);
});

test("diff: threshold, signer set, and expiry window moves", () => {
  const { config } = baseConfig();
  const a = createQuorum(config).snapshot();
  const { config: configB } = baseConfig({ threshold: 3 });
  const b = createQuorum(configB).snapshot();
  const diff = diffQuorumSnapshots(a, b);
  assert.deepEqual(diff.thresholdChanged, { from: 2, to: 3 });
  assert.equal(diff.approvalsChanged, false);

  const configC: QuorumConfig = {
    threshold: 2,
    signers: ["mod-1", "mod-2", "mod-4"],
    now: () => FIXED_NOW,
  };
  const c = createQuorum(configC).snapshot();
  const signerDiff = diffQuorumSnapshots(a, c);
  assert.deepEqual(signerDiff.signersChanged, {
    from: ["mod-1", "mod-2", "mod-3"],
    to: ["mod-1", "mod-2", "mod-4"],
  });

  const { config: configD } = baseConfig({ maxApprovalAgeMs: 60_000 });
  const d = createQuorum(configD).snapshot();
  const windowDiff = diffQuorumSnapshots(a, d);
  assert.deepEqual(windowDiff.maxApprovalAgeMsChanged, {
    from: undefined,
    to: 60_000,
  });
  const cleared = diffQuorumSnapshots(d, a);
  assert.deepEqual(cleared.maxApprovalAgeMsChanged, {
    from: 60_000,
    to: undefined,
  });
});

test("diff: signer reordering is not a change", () => {
  const { config } = baseConfig();
  const a = createQuorum(config).snapshot();
  const { config: configReordered } = baseConfig({
    signers: ["mod-3", "mod-2", "mod-1"],
  });
  const b = createQuorum(configReordered).snapshot();
  assert.deepEqual(diffQuorumSnapshots(a, b), { approvalsChanged: false });
});

test("diff: expired re-approval is one added entry; diff is pure and detached", () => {
  let now = FIXED_NOW;
  const { config, privateKeys } = baseConfig({
    maxApprovalAgeMs: 60_000,
    now: () => now,
  });
  const quorum = createQuorum(config);
  quorum.approve("mod-1");
  const before = quorum.snapshot();
  now = FIXED_NOW + 60_001; // first approval expired
  quorum.approve("mod-1"); // fresh entry, old one stays in the trail
  const after = quorum.snapshot();
  const diff = diffQuorumSnapshots(before, after);
  assert.equal(diff.approvalsAdded?.length, 1);
  assert.equal(diff.approvalsRemoved, undefined);
  // Purity: inputs unchanged, returned entries are detached copies.
  const beforeClone = structuredClone(before);
  const afterClone = structuredClone(after);
  diffQuorumSnapshots(before, after);
  assert.deepEqual(before, beforeClone);
  assert.deepEqual(after, afterClone);
  diff.approvalsAdded![0]!.signerId = "tampered";
  assert.equal(after.approvals[1]!.signerId, "mod-1");
  void privateKeys;
});

test("diff: malformed input throws the snapshot shape error", () => {
  const { quorum } = votedQuorum();
  const good = quorum.snapshot();
  const bad = structuredClone(good);
  bad.approvals[0]!.at = "not-a-date";
  assert.throws(
    () => diffQuorumSnapshots(bad, good),
    /invalid quorum snapshot: approvals\[0\]: at must be canonical ISO-8601/,
  );
  assert.throws(
    () => diffQuorumSnapshots(good, null as never),
    /invalid quorum snapshot: expected a JSON object/,
  );
});
