import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  GENESIS_PREV_HASH,
  TaskLifecycle,
  parseHistory,
  verifyHistoryChain,
} from "../src/index.js";
import type { TaskHistoryEntry } from "../src/index.js";

// Backlog #1723: GENESIS_PREV_HASH is the anchor the whole audit hash
// chain hangs from — findFirstChainBreak seeds its expectedPrev walk
// with it, so the first entry's prevHash must equal the constant or
// the chain fails at entry 0. The existing chain tests pin the
// constant's value and the genesis linkage of a dispatch-built
// history, but none directly pins the genesis-anchor verdicts: a
// rewritten first prevHash (arbitrary string or a plausible-looking
// digest) must be detected and named at entry[0] / seq 1, and the
// empty / single-entry boundaries must hold. These tests pin the
// literal "GENESIS" as well as the constant, so a drifted constant
// value turns them red.

const SECRET = "audit-secret-for-genesis-tests";

const BROKEN_AT_GENESIS =
  /invalid history: entry\[0\]: history hash chain is broken \(an entry was tampered with, deleted, or reordered\) at entry seq 1/;

function chainedTask(): TaskLifecycle {
  const task = new TaskLifecycle("genesis-1");
  task.dispatch("PUBLISH", { actor: "researcher", note: "data spec v2" });
  task.dispatch("ACCEPT", { actor: "contributor-7" });
  task.dispatch("START_CAPTURE", { actor: "contributor-7" });
  task.dispatch("SUBMIT", { actor: "contributor-7", note: "batch-42" });
  return task;
}

function wireClone(entries: readonly TaskHistoryEntry[]): TaskHistoryEntry[] {
  return JSON.parse(JSON.stringify(entries)) as TaskHistoryEntry[];
}

describe("GENESIS_PREV_HASH: the constant and the genesis anchor", () => {
  it("pins the constant's literal value", () => {
    assert.equal(GENESIS_PREV_HASH, "GENESIS");
  });

  it("a dispatch-built history anchors its first entry to the constant", () => {
    const history = chainedTask().history;
    assert.equal(history[0]!.prevHash, GENESIS_PREV_HASH);
    assert.equal(history[0]!.prevHash, "GENESIS");
    assert.equal(verifyHistoryChain(history), true);
    assert.deepEqual(parseHistory(wireClone(history)), [...history]);
  });

  it("rewriting the genesis prevHash to an arbitrary string breaks the chain at entry 0", () => {
    const tampered = wireClone(chainedTask().history);
    tampered[0]!.prevHash = "NOT-GENESIS";
    assert.equal(verifyHistoryChain(tampered), false);
    assert.throws(() => parseHistory(tampered), BROKEN_AT_GENESIS);
  });

  it("rewriting the genesis prevHash to a plausible digest breaks the chain at entry 0", () => {
    const tampered = wireClone(chainedTask().history);
    // A 64-hex string shaped like a real predecessor hash: the walk
    // compares against GENESIS_PREV_HASH, not against "looks like a
    // hash", so a well-formed forgery still fails at the anchor.
    tampered[0]!.prevHash = "0".repeat(64);
    assert.equal(verifyHistoryChain(tampered), false);
    assert.throws(() => parseHistory(tampered), BROKEN_AT_GENESIS);
  });

  it("pointing the genesis prevHash at its own hash breaks the chain at entry 0", () => {
    const tampered = wireClone(chainedTask().history);
    tampered[0]!.prevHash = tampered[0]!.hash;
    assert.equal(verifyHistoryChain(tampered), false);
    assert.throws(() => parseHistory(tampered), BROKEN_AT_GENESIS);
  });

  it("a case-mangled genesis prevHash breaks the chain at entry 0", () => {
    const tampered = wireClone(chainedTask().history);
    tampered[0]!.prevHash = "genesis";
    assert.equal(verifyHistoryChain(tampered), false);
    assert.throws(() => parseHistory(tampered), BROKEN_AT_GENESIS);
  });

  it("a genesis-anchor break is reported before any later break", () => {
    const tampered = wireClone(chainedTask().history);
    tampered[0]!.prevHash = "NOT-GENESIS";
    tampered[2]!.actor = "mallory";
    assert.equal(verifyHistoryChain(tampered), false);
    // The named entry is the genesis entry, not the later tampered one.
    assert.throws(() => parseHistory(tampered), BROKEN_AT_GENESIS);
  });
});

describe("GENESIS_PREV_HASH: empty and single-entry boundaries", () => {
  it("an empty history has no genesis entry and verifies vacuously", () => {
    assert.equal(verifyHistoryChain([]), true);
    assert.deepEqual(parseHistory([]), []);
  });

  it("a single-entry history anchors to the constant and verifies", () => {
    const task = new TaskLifecycle("genesis-single");
    task.dispatch("PUBLISH", { actor: "researcher" });
    assert.equal(task.history.length, 1);
    assert.equal(task.history[0]!.prevHash, GENESIS_PREV_HASH);
    assert.equal(verifyHistoryChain(task.history), true);
    assert.deepEqual(parseHistory(wireClone(task.history)), [...task.history]);
  });

  it("a single-entry history with a rewritten genesis prevHash fails at entry 0", () => {
    const task = new TaskLifecycle("genesis-single-tampered");
    task.dispatch("PUBLISH", { actor: "researcher" });
    const tampered = wireClone(task.history);
    tampered[0]!.prevHash = "FORGED-GENESIS";
    assert.equal(verifyHistoryChain(tampered), false);
    assert.throws(() => parseHistory(tampered), BROKEN_AT_GENESIS);
  });

  it("a hashless legacy history carries no genesis anchor to check", () => {
    // The anchor rule applies to chained histories only: a fully
    // hashless log has no prevHash at all and passes as legacy, so
    // the genesis pin must not be read as "entry 0 always carries
    // GENESIS_PREV_HASH".
    const legacy = wireClone(chainedTask().history).map(
      ({ prevHash, hash, ...rest }) => rest as TaskHistoryEntry,
    );
    assert.equal(legacy[0]!.prevHash, undefined);
    assert.equal(verifyHistoryChain(legacy), true);
    assert.equal(parseHistory(legacy).length, 4);
  });
});

describe("GENESIS_PREV_HASH: keyed chains anchor the same way", () => {
  it("a keyed history anchors its first entry to the constant", () => {
    const task = new TaskLifecycle("genesis-keyed", { auditSecret: SECRET });
    task.dispatch("PUBLISH", { actor: "researcher" });
    task.dispatch("ACCEPT", { actor: "contributor-7" });
    assert.equal(task.history[0]!.prevHash, GENESIS_PREV_HASH);
    assert.equal(
      verifyHistoryChain(task.history, { auditSecret: SECRET }),
      true,
    );
  });

  it("rewriting a keyed genesis prevHash fails under the secret at entry 0", () => {
    const task = new TaskLifecycle("genesis-keyed-tampered", {
      auditSecret: SECRET,
    });
    task.dispatch("PUBLISH", { actor: "researcher" });
    task.dispatch("ACCEPT", { actor: "contributor-7" });
    const tampered = wireClone(task.history);
    tampered[0]!.prevHash = "NOT-GENESIS";
    assert.equal(verifyHistoryChain(tampered, { auditSecret: SECRET }), false);
    assert.throws(
      () => parseHistory(tampered, { auditSecret: SECRET }),
      BROKEN_AT_GENESIS,
    );
  });
});
