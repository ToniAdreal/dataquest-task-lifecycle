import assert from "node:assert/strict";
import test from "node:test";

import {
  DeadlineExtensionManager,
  evaluateDeadline,
  TaskLifecycle,
} from "../src/index.js";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const T0 = "2026-06-01T00:00:00.000Z";
const DEADLINE = "2026-06-03T00:00:00.000Z"; // T0 + 2 days

function capturingTask(id = "task-1", contributor = "alice"): TaskLifecycle {
  const t = new TaskLifecycle(id);
  t.dispatch("PUBLISH", { actor: "researcher", at: T0 });
  t.dispatch("ACCEPT", { actor: contributor, at: T0 });
  t.dispatch("START_CAPTURE", { actor: contributor, at: T0 });
  t.setSlaDeadline(DEADLINE, "CAPTURING");
  return t;
}

function at(msFromT0: number): string {
  return new Date(Date.parse(T0) + msFromT0).toISOString();
}

test("extension: approval moves the SLA deadline by exactly the requested amount and audits it", () => {
  const mgr = new DeadlineExtensionManager();
  const task = capturingTask();
  const req = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "DATA_ACCESS",
    requestedMs: DAY,
    at: at(DAY),
  });
  assert.equal(req.id, "ext-task-1-1");
  assert.equal(req.status, "pending");
  assert.equal(req.originalDeadline, DEADLINE);
  assert.equal(req.proposedDeadline, "2026-06-04T00:00:00.000Z");
  // Deadline unchanged until decided.
  assert.equal(task.getSlaDeadline("CAPTURING"), DEADLINE);

  const approved = mgr.approveExtension(task, req.id, {
    decidedBy: "researcher",
    at: at(DAY + HOUR),
    note: "source data was late",
  });
  assert.equal(approved.status, "approved");
  assert.equal(approved.decidedBy, "researcher");
  assert.equal(task.getSlaDeadline("CAPTURING"), "2026-06-04T00:00:00.000Z");
  assert.equal(mgr.pendingRequests().length, 0);

  const audit = mgr.auditTrail();
  assert.deepEqual(
    audit.map((e) => [e.seq, e.type, e.actor]),
    [
      [1, "EXTENSION_REQUESTED", "alice"],
      [2, "EXTENSION_APPROVED", "researcher"],
    ],
  );
  assert.equal(audit[1]!.newDeadline, "2026-06-04T00:00:00.000Z");
  assert.equal(audit[0]!.newDeadline, undefined);
});

test("extension: per-request and cumulative caps fail closed at request time", () => {
  const mgr = new DeadlineExtensionManager({
    maxExtensionMsPerRequest: 2 * DAY,
    maxTotalExtensionMsPerTask: 3 * DAY,
  });
  const task = capturingTask();
  assert.throws(
    () =>
      mgr.requestExtension(task, {
        contributor: "alice",
        reasonCode: "ILLNESS",
        requestedMs: 2 * DAY + 1,
        at: at(HOUR),
      }),
    /exceeds per-request cap/,
  );
  const first = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "ILLNESS",
    requestedMs: 2 * DAY,
    at: at(HOUR),
  });
  mgr.approveExtension(task, first.id, { decidedBy: "researcher", at: at(2 * HOUR) });
  // Approved 2d + new ask 2d > cumulative cap 3d: rejected before queueing.
  assert.throws(
    () =>
      mgr.requestExtension(task, {
        contributor: "alice",
        reasonCode: "ILLNESS",
        requestedMs: 2 * DAY,
        at: at(3 * HOUR),
      }),
    /exceeds cumulative cap/,
  );
  // Exactly at the cumulative cap is allowed.
  const second = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "EQUIPMENT",
    requestedMs: DAY,
    at: at(3 * HOUR),
  });
  assert.equal(second.proposedDeadline, "2026-06-06T00:00:00.000Z");
});

test("extension: pending request suspends expiry past deadline and grace; rejection restores it immediately", () => {
  const mgr = new DeadlineExtensionManager({ gracePeriodMs: DAY });
  const task = capturingTask();
  const req = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "DEPENDENCY_DELAY",
    requestedMs: DAY,
    at: at(DAY),
  });
  // Well past deadline + grace, still undecided: no expiry.
  const suspended = mgr.assessDeadline(task, at(10 * DAY));
  assert.equal(suspended.status, "pending-extension");
  assert.equal(suspended.shouldExpire, false);
  assert.equal(suspended.lateButAccepted, true);
  assert.equal(suspended.pendingRequestId, req.id);
  assert.equal(mgr.classifySubmission(task, at(10 * DAY)), "late-but-accepted");

  mgr.rejectExtension(task, req.id, { decidedBy: "researcher", at: at(10 * DAY) });
  // Original deadline untouched, suspension gone: immediately expirable.
  assert.equal(task.getSlaDeadline("CAPTURING"), DEADLINE);
  const after = mgr.assessDeadline(task, at(10 * DAY));
  assert.equal(after.status, "overdue");
  assert.equal(after.shouldExpire, true);
  assert.equal(mgr.classifySubmission(task, at(10 * DAY)), "past-grace");
});

test("extension: grace window is half-open — deadline instant is late-but-accepted, grace end expires", () => {
  const mgr = new DeadlineExtensionManager({ gracePeriodMs: DAY });
  const task = capturingTask();
  assert.equal(mgr.assessDeadline(task, at(2 * DAY - 1)).status, "on-time");
  assert.equal(mgr.classifySubmission(task, at(2 * DAY - 1)), "on-time");

  const atDeadline = mgr.assessDeadline(task, DEADLINE);
  assert.equal(atDeadline.status, "in-grace");
  assert.equal(atDeadline.lateButAccepted, true);
  assert.equal(atDeadline.shouldExpire, false);
  assert.equal(atDeadline.graceEndsAt, "2026-06-04T00:00:00.000Z");
  assert.equal(mgr.classifySubmission(task, at(3 * DAY - 1)), "late-but-accepted");

  const atGraceEnd = mgr.assessDeadline(task, "2026-06-04T00:00:00.000Z");
  assert.equal(atGraceEnd.status, "overdue");
  assert.equal(atGraceEnd.shouldExpire, true);
  assert.equal(atGraceEnd.lateButAccepted, false);
});

test("extension: zero grace means the deadline instant itself is expirable", () => {
  const mgr = new DeadlineExtensionManager({ gracePeriodMs: 0 });
  const task = capturingTask();
  assert.equal(mgr.assessDeadline(task, at(2 * DAY - 1)).shouldExpire, false);
  assert.equal(mgr.assessDeadline(task, DEADLINE).shouldExpire, true);
  // And a request at the deadline is already too late to resurrect it.
  assert.throws(
    () =>
      mgr.requestExtension(task, {
        contributor: "alice",
        reasonCode: "OTHER",
        requestedMs: HOUR,
        at: DEADLINE,
      }),
    /past its grace period/,
  );
});

test("extension: request inside grace is allowed, at grace end is not", () => {
  const mgr = new DeadlineExtensionManager({ gracePeriodMs: DAY });
  const task = capturingTask();
  const req = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "ILLNESS",
    requestedMs: DAY,
    at: at(3 * DAY - 1),
  });
  assert.equal(req.status, "pending");
  mgr.rejectExtension(task, req.id, { decidedBy: "researcher", at: at(3 * DAY - 1) });
  assert.throws(
    () =>
      mgr.requestExtension(task, {
        contributor: "alice",
        reasonCode: "ILLNESS",
        requestedMs: DAY,
        at: at(3 * DAY),
      }),
    /past its grace period/,
  );
});

test("extension: contributor cannot decide their own request; double decision fails", () => {
  const mgr = new DeadlineExtensionManager();
  const task = capturingTask();
  const req = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "OTHER",
    requestedMs: HOUR,
    at: at(HOUR),
  });
  assert.throws(
    () => mgr.approveExtension(task, req.id, { decidedBy: "alice", at: at(2 * HOUR) }),
    /cannot decide their own/,
  );
  assert.throws(
    () => mgr.rejectExtension(task, req.id, { decidedBy: "alice", at: at(2 * HOUR) }),
    /cannot decide their own/,
  );
  mgr.approveExtension(task, req.id, { decidedBy: "researcher", at: at(2 * HOUR) });
  assert.throws(
    () => mgr.approveExtension(task, req.id, { decidedBy: "researcher", at: at(3 * HOUR) }),
    /already approved/,
  );
  assert.throws(
    () => mgr.rejectExtension(task, "ext-nope-9", { decidedBy: "researcher" }),
    /unknown request/,
  );
});

test("extension: only the recorded contributor, in a held state, with a deadline, one pending at a time", () => {
  const mgr = new DeadlineExtensionManager();
  const task = capturingTask();
  assert.throws(
    () =>
      mgr.requestExtension(task, {
        contributor: "mallory",
        reasonCode: "OTHER",
        requestedMs: HOUR,
        at: at(HOUR),
      }),
    /not the recorded ACCEPT actor/,
  );
  const req = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "OTHER",
    requestedMs: HOUR,
    at: at(HOUR),
  });
  assert.throws(
    () =>
      mgr.requestExtension(task, {
        contributor: "alice",
        reasonCode: "OTHER",
        requestedMs: HOUR,
        at: at(2 * HOUR),
      }),
    /already has pending request/,
  );
  mgr.rejectExtension(task, req.id, { decidedBy: "researcher", at: at(2 * HOUR) });

  const open = new TaskLifecycle("task-open");
  open.dispatch("PUBLISH", { actor: "researcher", at: T0 });
  open.setSlaDeadline(DEADLINE, "OPEN");
  assert.throws(
    () =>
      mgr.requestExtension(open, {
        contributor: "alice",
        reasonCode: "OTHER",
        requestedMs: HOUR,
        at: at(HOUR),
      }),
    /not a contributor-held state/,
  );

  const noDeadline = new TaskLifecycle("task-nodl");
  noDeadline.dispatch("PUBLISH", { actor: "researcher", at: T0 });
  noDeadline.dispatch("ACCEPT", { actor: "alice", at: T0 });
  assert.throws(
    () =>
      mgr.requestExtension(noDeadline, {
        contributor: "alice",
        reasonCode: "OTHER",
        requestedMs: HOUR,
        at: at(HOUR),
      }),
    /no SLA deadline/,
  );
  assert.equal(mgr.assessDeadline(noDeadline, at(30 * DAY)).status, "no-deadline");
  assert.equal(mgr.classifySubmission(noDeadline, at(30 * DAY)), "no-deadline");
});

test("extension: approval fails closed if the task moved state or the deadline moved since the request", () => {
  const mgr = new DeadlineExtensionManager();
  const task = capturingTask();
  const req = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "SCOPE_CLARIFICATION",
    requestedMs: DAY,
    at: at(HOUR),
  });
  task.dispatch("SUBMIT", { actor: "alice", at: at(2 * HOUR) });
  assert.throws(
    () => mgr.approveExtension(task, req.id, { decidedBy: "researcher", at: at(3 * HOUR) }),
    /now in SUBMITTED/,
  );
  // Still pending and rejectable after the failed approval.
  assert.equal(mgr.getRequest(req.id)!.status, "pending");
  mgr.rejectExtension(task, req.id, { decidedBy: "researcher", at: at(3 * HOUR) });

  const task2 = capturingTask("task-2");
  const req2 = mgr.requestExtension(task2, {
    contributor: "alice",
    reasonCode: "OTHER",
    requestedMs: DAY,
    at: at(HOUR),
  });
  task2.setSlaDeadline("2026-06-05T00:00:00.000Z", "CAPTURING");
  assert.throws(
    () => mgr.approveExtension(task2, req2.id, { decidedBy: "researcher", at: at(2 * HOUR) }),
    /moved since the request/,
  );
});

test("extension: reputation signal — approved is never a violation, frequency past allowance is a light penalty", () => {
  const mgr = new DeadlineExtensionManager();
  for (const id of ["task-a", "task-b", "task-c"]) {
    const task = capturingTask(id);
    const req = mgr.requestExtension(task, {
      contributor: "alice",
      reasonCode: "DATA_ACCESS",
      requestedMs: DAY,
      at: at(HOUR),
    });
    mgr.approveExtension(task, req.id, { decidedBy: "researcher", at: at(2 * HOUR) });
  }
  const taskD = capturingTask("task-d");
  const rejected = mgr.requestExtension(taskD, {
    contributor: "alice",
    reasonCode: "OTHER",
    requestedMs: DAY,
    at: at(HOUR),
  });
  mgr.rejectExtension(taskD, rejected.id, { decidedBy: "researcher", at: at(2 * HOUR) });

  const signal = mgr.reputationSignal("alice");
  assert.equal(signal.requests, 4);
  assert.equal(signal.approved, 3);
  assert.equal(signal.rejected, 1);
  assert.equal(signal.pending, 0);
  assert.equal(signal.totalApprovedMs, 3 * DAY);
  // First approved is free; two extra at 0.5 each.
  assert.equal(signal.penaltyPoints, 1);
  assert.equal(signal.approvedIsViolation, false);

  const newcomer = mgr.reputationSignal("bob");
  assert.equal(newcomer.requests, 0);
  assert.equal(newcomer.penaltyPoints, 0);
});

test("extension: invalid policy and inputs fail closed with named errors", () => {
  assert.throws(
    () => new DeadlineExtensionManager({ gracePeriodMs: -1 }),
    /gracePeriodMs must be a non-negative/,
  );
  assert.throws(
    () =>
      new DeadlineExtensionManager({
        maxExtensionMsPerRequest: 10 * DAY,
        maxTotalExtensionMsPerTask: DAY,
      }),
    /must not exceed/,
  );
  assert.throws(
    () =>
      new DeadlineExtensionManager({
        bogus: 1,
      } as never),
    /unknown option "bogus"/,
  );
  const mgr = new DeadlineExtensionManager();
  const task = capturingTask();
  assert.throws(
    () =>
      mgr.requestExtension(task, {
        contributor: "alice",
        reasonCode: "WHATEVER" as never,
        requestedMs: HOUR,
        at: at(HOUR),
      }),
    /unknown reasonCode/,
  );
  assert.throws(
    () =>
      mgr.requestExtension(task, {
        contributor: "alice",
        reasonCode: "OTHER",
        requestedMs: 0,
        at: at(HOUR),
      }),
    /requestedMs must be a positive/,
  );
  assert.throws(() => mgr.assessDeadline(task, "not-a-date"), /invalid assessDeadline now/);
});

test("extension: evaluateDeadline boundary table, and terminal tasks never expire", () => {
  const deadlineMs = Date.parse(DEADLINE);
  assert.deepEqual(
    evaluateDeadline({ deadlineMs, nowMs: deadlineMs - 1, gracePeriodMs: DAY, hasPendingRequest: false }),
    { status: "on-time", lateButAccepted: false, shouldExpire: false },
  );
  assert.deepEqual(
    evaluateDeadline({ deadlineMs, nowMs: deadlineMs + DAY, gracePeriodMs: DAY, hasPendingRequest: true }),
    { status: "pending-extension", lateButAccepted: true, shouldExpire: false },
  );
  assert.deepEqual(
    evaluateDeadline({ deadlineMs: undefined, nowMs: deadlineMs, gracePeriodMs: DAY, hasPendingRequest: false }),
    { status: "no-deadline", lateButAccepted: false, shouldExpire: false },
  );

  const mgr = new DeadlineExtensionManager({ gracePeriodMs: 0 });
  const task = capturingTask();
  task.dispatch("ABANDON", { actor: "alice", at: at(HOUR) });
  task.setSlaDeadline(DEADLINE, "ABANDONED");
  const assessment = mgr.assessDeadline(task, at(30 * DAY));
  assert.equal(assessment.shouldExpire, false);
  assert.equal(assessment.lateButAccepted, false);
});

test("extension: returned requests and audit entries are frozen copies", () => {
  const mgr = new DeadlineExtensionManager();
  const task = capturingTask();
  const req = mgr.requestExtension(task, {
    contributor: "alice",
    reasonCode: "OTHER",
    requestedMs: HOUR,
    at: at(HOUR),
  });
  assert.ok(Object.isFrozen(req));
  assert.ok(Object.isFrozen(mgr.requests()));
  assert.ok(Object.isFrozen(mgr.auditTrail()[0]!));
  mgr.approveExtension(task, req.id, { decidedBy: "researcher", at: at(2 * HOUR) });
  // The earlier snapshot still says pending; the manager's record moved.
  assert.equal(req.status, "pending");
  assert.equal(mgr.getRequest(req.id)!.status, "approved");
});
