/**
 * expireOverdueTasks watchdog executor (#108).
 *
 * `expiredTasks()` is a pure filter, but it has a trap: EXPIRE edges exist
 * on every non-terminal state except REJECTED and DISPUTED (backlog
 * #1428 added them on IN_REVIEW / APPROVED / PAYOUT_PENDING), so a
 * hand-written `for` loop dispatching EXPIRE aborts the whole batch on
 * the first overdue task that has no EXPIRE edge (e.g. REJECTED).
 * expireOverdueTasks() reports per-task outcomes instead and never lets
 * one unexpirable task block the rest.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  TaskLifecycle,
  ExpireOverdueResult,
  expireOverdueTasks,
  expiredTasks,
} from "../src/index.js";

const PAST = new Date("2026-01-01T00:00:00.000Z");
const FUTURE = new Date("2027-01-01T00:00:00.000Z");
const NOW = new Date("2026-06-01T00:00:00.000Z");
const PUBLISH_AT = "2026-01-01T00:00:00.000Z";
const ACCEPT_AT = "2026-02-01T00:00:00.000Z";
const CAPTURE_AT = "2026-02-15T00:00:00.000Z";
const SUBMIT_AT = "2026-03-01T00:00:00.000Z";
const REVIEW_AT = "2026-03-15T00:00:00.000Z";
const ABANDON_AT = "2026-04-01T00:00:00.000Z";

function openTask(id: string): TaskLifecycle {
  const t = new TaskLifecycle(id);
  t.dispatch("PUBLISH", { actor: "poster", at: PUBLISH_AT });
  return t; // OPEN — has an EXPIRE edge
}

function rejectedTask(id: string): TaskLifecycle {
  const t = openTask(id);
  t.dispatch("ACCEPT", { actor: "contributor", at: ACCEPT_AT });
  t.dispatch("START_CAPTURE", { actor: "contributor", at: CAPTURE_AT });
  t.dispatch("SUBMIT", { actor: "contributor", at: SUBMIT_AT });
  t.dispatch("BEGIN_REVIEW", { actor: "reviewer", at: REVIEW_AT });
  t.dispatch("REJECT", { actor: "reviewer", at: REVIEW_AT });
  return t; // REJECTED — no EXPIRE edge (backlog #1428: IN_REVIEW gained one)
}

function abandonedTask(id: string): TaskLifecycle {
  const t = openTask(id);
  t.dispatch("ACCEPT", { actor: "contributor", at: ACCEPT_AT });
  t.dispatch("ABANDON", { actor: "contributor", at: ABANDON_AT });
  return t; // ABANDONED — terminal
}

function byId(results: ExpireOverdueResult[], id: string): ExpireOverdueResult {
  const found = results.find((r) => r.task.id === id);
  assert.ok(found, `expected a result entry for task ${id}`);
  return found;
}

describe("expireOverdueTasks", () => {
  it("expires a mixed batch with correct per-item outcomes", () => {
    const expirable = openTask("expirable");
    expirable.setSlaDeadline(PAST);

    const stuck = rejectedTask("stuck");
    stuck.setSlaDeadline(PAST);

    const notOverdue = openTask("not-overdue");
    notOverdue.setSlaDeadline(FUTURE);

    const noDeadline = openTask("no-deadline");

    const terminal = abandonedTask("terminal");
    terminal.setSlaDeadline(PAST, "ABANDONED"); // past deadline, but terminal

    const results = expireOverdueTasks(
      [expirable, stuck, notOverdue, noDeadline, terminal],
      NOW,
    );

    // only overdue non-terminal tasks are attempted
    assert.equal(results.length, 2);

    const ok = byId(results, "expirable");
    assert.equal(ok.expired, true);
    assert.equal(ok.error, undefined);
    assert.equal(ok.task.state, "EXPIRED");

    const blocked = byId(results, "stuck");
    assert.equal(blocked.expired, false);
    // REJECTED has no EXPIRE edge: classified unexpirable, not failed
    assert.equal(blocked.unexpirable, true);
    assert.equal("error" in blocked, false);
    // the classified task is untouched: still REJECTED, no new history
    assert.equal(blocked.task.state, "REJECTED");
  });

  it("does not block the rest of the batch on the first unexpirable task", () => {
    const stuck = rejectedTask("first");
    stuck.setSlaDeadline(PAST);
    const expirable = openTask("second");
    expirable.setSlaDeadline(PAST);

    // unexpirable task deliberately listed FIRST
    const results = expireOverdueTasks([stuck, expirable], NOW);
    assert.equal(results.length, 2);
    assert.equal(byId(results, "first").expired, false);
    assert.equal(byId(results, "second").expired, true);
    assert.equal(byId(results, "second").task.state, "EXPIRED");
  });

  it("returns an empty array for empty input", () => {
    assert.deepEqual(expireOverdueTasks([], NOW), []);
  });

  it("respects the now parameter", () => {
    const t = openTask("t-time");
    t.setSlaDeadline(new Date("2026-06-01T00:00:00.000Z"));
    assert.equal(
      expireOverdueTasks([t], new Date("2026-05-01T00:00:00.000Z")).length,
      0,
    );
    const results = expireOverdueTasks([t], new Date("2026-07-01T00:00:00.000Z"));
    assert.equal(results.length, 1);
    assert.equal(results[0]!.expired, true);
  });

  it("leaves classified tasks untouched: state and history unchanged", () => {
    const stuck = rejectedTask("stuck");
    stuck.setSlaDeadline(PAST);
    const before = JSON.stringify(stuck.history);

    const results = expireOverdueTasks([stuck], NOW);
    assert.equal(results.length, 1);
    assert.equal(results[0]!.expired, false);
    assert.equal(results[0]!.unexpirable, true);
    assert.equal("error" in results[0]!, false);
    assert.equal(stuck.state, "REJECTED");
    assert.equal(JSON.stringify(stuck.history), before);
  });

  it("successful expiry is an auditable dispatch: appends to history with a seq gap", () => {
    const t = openTask("audited");
    t.setSlaDeadline(PAST);
    const historyBefore = t.history.length;

    const results = expireOverdueTasks([t], NOW);
    assert.equal(results[0]!.expired, true);
    const history = t.history;
    assert.equal(history.length, historyBefore + 1);
    const last = history[history.length - 1]!;
    assert.equal(last.event, "EXPIRE");
    assert.equal(last.from, "OPEN");
    assert.equal(last.to, "EXPIRED");
    assert.equal(last.actor, "system");
    assert.equal(last.seq, historyBefore + 1);
    // hash chain covers the new entry (tamper evidence survives the watchdog)
    assert.match(last.hash ?? "", /^[0-9a-f]{64}$/);
  });

  it("result entries keep batch order and expose the task identity", () => {
    const a = openTask("a");
    a.setSlaDeadline(PAST);
    const b = openTask("b");
    b.setSlaDeadline(PAST);
    const results = expireOverdueTasks([a, b], NOW);
    assert.deepEqual(
      results.map((r) => r.task.id),
      ["a", "b"],
    );
    assert.ok(results.every((r) => r.expired));
  });

  it("pure filter expiredTasks is unchanged: it still selects the unexpirable overdue task", () => {
    const expirable = openTask("expirable");
    expirable.setSlaDeadline(PAST);
    const stuck = rejectedTask("stuck");
    stuck.setSlaDeadline(PAST);

    // the pure filter answers "who is overdue" — REJECTED included…
    assert.deepEqual(
      expiredTasks([expirable, stuck], NOW).map((t) => t.id),
      ["expirable", "stuck"],
    );
    // …while the executor splits the per-task outcome
    const results = expireOverdueTasks([expirable, stuck], NOW);
    assert.deepEqual(
      results.map((r) => r.expired),
      [true, false],
    );
  });
});
