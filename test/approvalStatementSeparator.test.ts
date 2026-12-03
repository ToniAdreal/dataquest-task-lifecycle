import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import {
  approvalStatement,
  createQuorum,
  restoreQuorum,
} from "../src/index.js";

/**
 * Separator ambiguity in the canonical approval statement (backlog
 * #1558): `approvalStatement` joins its fields with `:` into
 * `dataquest-quorum:approve:<signerId>[:<statementContext>]`, and
 * until this fix neither field was checked for `:` — so two different
 * (signer, context) pairs minted byte-identical statements
 * (`mod-1` + `x:y` and `mod-1:x` + `y` both read
 * `dataquest-quorum:approve:mod-1:x:y`) and one signature could be
 * re-read as another signer's vote in another arbitration. `:` is now
 * a reserved separator: a signer id or a statement context containing
 * it is rejected at the mint point (`approvalStatement`), at quorum
 * construction (`createQuorum`), and at restore (the restoring
 * config goes through the same validation), while legal statements
 * keep their exact bytes.
 *
 * Rules under test:
 *  - `approvalStatement` throws a named error for a `:` in either
 *    field, wherever it sits (start, middle, end, repeated)
 *  - both members of each colliding pair are rejected, so no two
 *    distinct pairs can mint identical bytes any more
 *  - legal ids and contexts — spaces, Unicode, `-`/`_` separators —
 *    still mint the exact historical bytes
 *  - `createQuorum` fails fast at construction on a `:` signer id
 *    or a `:` statementContext, before any vote can be recorded
 *  - `restoreQuorum` inherits the same bar through the restoring
 *    config; `approveSigned` for a never-registrable `:` signer id
 *    fails as an unknown signer, and the legal happy path is
 *    unchanged
 */

test("approvalStatement rejects a ':' in the signer id", () => {
  for (const bad of ["mod-1:x", ":mod-1", "mod-1:", "a:b:c", "mod:1:x"]) {
    assert.throws(
      () => approvalStatement(bad),
      (error: unknown) =>
        error instanceof Error &&
        error.message ===
          `invalid approval statement: signerId must not contain ":", got ${JSON.stringify(bad)}`,
    );
  }
});

test("approvalStatement rejects a ':' in the statement context", () => {
  for (const bad of ["x:y", ":task", "task:", "a:b:c", "task:042:approve"]) {
    assert.throws(
      () => approvalStatement("mod-1", bad),
      (error: unknown) =>
        error instanceof Error &&
        error.message ===
          `invalid approval statement: statementContext must not contain ":", got ${JSON.stringify(bad)}`,
    );
  }
});

test("the mod-1/x:y collision pair can no longer mint identical bytes", () => {
  // Before the fix both of these minted
  // `dataquest-quorum:approve:mod-1:x:y`. Now each member is refused
  // at the mint point, so no identical byte string can be produced.
  assert.throws(
    () => approvalStatement("mod-1", "x:y"),
    /invalid approval statement: statementContext must not contain ":"/,
  );
  assert.throws(
    () => approvalStatement("mod-1:x", "y"),
    /invalid approval statement: signerId must not contain ":"/,
  );
});

test("the mirrored mod-1:x/y collision pair is refused the same way", () => {
  assert.throws(
    () => approvalStatement("mod-1:x", "y"),
    /invalid approval statement: signerId must not contain ":"/,
  );
  assert.throws(
    () => approvalStatement("mod-1", "x:y"),
    /invalid approval statement: statementContext must not contain ":"/,
  );
  // And a signer id carrying the context's tail is refused even
  // without any context at all.
  assert.throws(
    () => approvalStatement("mod-1:x:y"),
    /invalid approval statement: signerId must not contain ":"/,
  );
});

test("legal statements keep their exact historical bytes", () => {
  assert.equal(
    approvalStatement("mod-1").toString("utf8"),
    "dataquest-quorum:approve:mod-1",
  );
  assert.equal(
    approvalStatement("mod-1", "task-042-approve").toString("utf8"),
    "dataquest-quorum:approve:mod-1:task-042-approve",
  );
  // Spaces and Unicode are legal — only `:` is reserved.
  assert.equal(
    approvalStatement("mod-1", "task 042 approve").toString("utf8"),
    "dataquest-quorum:approve:mod-1:task 042 approve",
  );
  assert.equal(
    approvalStatement("mod-1", "任务-042-审批").toString("utf8"),
    "dataquest-quorum:approve:mod-1:任务-042-审批",
  );
  assert.equal(
    approvalStatement("mod 1", "task_042").toString("utf8"),
    "dataquest-quorum:approve:mod 1:task_042",
  );
});

test("createQuorum rejects a signer id containing ':' at construction", () => {
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1", "mod-2:x"],
      }),
    /quorum signer id must not contain ":", got "mod-2:x"/,
  );
  // A leading or trailing colon is refused too, even on the first
  // signer, and the quorum never comes into existence.
  assert.throws(
    () => createQuorum({ threshold: 1, signers: [":mod-1"] }),
    /quorum signer id must not contain ":", got ":mod-1"/,
  );
  assert.throws(
    () => createQuorum({ threshold: 1, signers: ["mod-1:"] }),
    /quorum signer id must not contain ":", got "mod-1:"/,
  );
});

test("createQuorum rejects a statementContext containing ':' at construction", () => {
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        statementContext: "task-042:approve",
      }),
    /quorum statementContext must not contain ":", got "task-042:approve"/,
  );
  assert.throws(
    () =>
      createQuorum({
        threshold: 1,
        signers: ["mod-1"],
        statementContext: ":",
      }),
    /quorum statementContext must not contain ":", got ":"/,
  );
});

test("approveSigned still verifies on the legal happy path", () => {
  const pair = generateKeyPairSync("ed25519");
  const quorum = createQuorum({
    threshold: 1,
    signers: ["mod-1"],
    signerPublicKeys: { "mod-1": pair.publicKey as KeyObject },
    statementContext: "task-042-approve",
  });
  const signature = sign(
    null,
    approvalStatement("mod-1", "task-042-approve"),
    pair.privateKey,
  );
  quorum.approveSigned("mod-1", signature);
  assert.equal(quorum.approvalCount(), 1);
  assert.equal(quorum.hasQuorum(), true);
});

test("approveSigned for a ':' signer id fails as an unknown signer", () => {
  const pair = generateKeyPairSync("ed25519");
  const quorum = createQuorum({
    threshold: 1,
    signers: ["mod-1"],
    signerPublicKeys: { "mod-1": pair.publicKey as KeyObject },
  });
  // The id could never be registered (construction refuses `:`), so
  // the vote fails at the signer lookup before any crypto runs.
  assert.throws(
    () => quorum.approveSigned("mod-1:x", Buffer.alloc(64)),
    /unknown quorum signer: "mod-1:x"/,
  );
  assert.equal(quorum.approvalCount(), 0);
});

test("restoreQuorum inherits the ':' bar through the restoring config", () => {
  const quorum = createQuorum({ threshold: 1, signers: ["mod-1"] });
  quorum.approve("mod-1");
  const snapshot = quorum.snapshot();
  assert.throws(
    () =>
      restoreQuorum(
        { threshold: 1, signers: ["mod-1"], statementContext: "task:1" },
        snapshot,
      ),
    /quorum statementContext must not contain ":", got "task:1"/,
  );
  assert.throws(
    () =>
      restoreQuorum(
        { threshold: 1, signers: ["mod-1:x"] },
        snapshot,
      ),
    /quorum signer id must not contain ":", got "mod-1:x"/,
  );
  // The same snapshot restores fine under a legal config.
  const restored = restoreQuorum(
    { threshold: 1, signers: ["mod-1"] },
    snapshot,
  );
  assert.equal(restored.approvalCount(), 1);
});
