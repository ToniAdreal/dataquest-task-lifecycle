/**
 * Task lifecycle state machine for a two-sided human-data marketplace.
 *
 * Reproduced from the DataQuest portfolio case study ("State Machine: Task
 * Lifecycle"): a task moves from creation through contributor capture,
 * reviewer QA, and payout — with explicit handling of the edge cases the
 * case study calls out: abandonment, expiration, and dispute resolution.
 *
 * Roles (from the case study): Contributor (gig worker capturing data),
 * QA Specialist (reviewer), Senior Moderator (dispute arbitration),
 * Researcher/Admin (publishes tasks).
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Maximum note length accepted by dispatch() and parseHistory().
 *
 * Rationale: the audit history is append-only and unbounded, and every
 * entry is serialized verbatim by toJSON() / historyToNdjson() when
 * snapshots and NDJSON logs are written to disk. A multi-megabyte note
 * would permanently inflate the persisted log on every export (and its
 * hash chain entry); a 32_768-character ceiling keeps a single note
 * well under ~128 KiB worst case while remaining generous for any
 * honest human annotation. Callers that need larger payloads should
 * store them out-of-band and reference them with a payoutRef/note.
 */
export const MAX_NOTE_LENGTH = 32_768;

/**
 * Maximum arbitration-evidence length accepted by dispatch() and
 * parseHistory().
 *
 * Rationale: evidence is a reference, not a payload — a dispute case
 * id, a ticket URL, or an attestation hash is normally tens of
 * characters — so the same 32,768-character ceiling as
 * {@link MAX_NOTE_LENGTH} is deliberately generous: it keeps a single
 * evidence reference well under ~128 KiB worst case while leaving
 * orders of magnitude of headroom over any honest identifier. The cap
 * is enforced at the same two points as the note cap (`dispatch()` and
 * the snapshot/history parser), so an oversized reference can neither
 * be written by the live path nor smuggled in through a rehydrated
 * snapshot, and it can never inflate the append-only history or the
 * signed snapshot envelope that serializes it verbatim. Callers that
 * need to point at a larger artifact should store it out-of-band and
 * reference it by ID. Mirrors escrow-state-machine-ts's
 * `MAX_EVIDENCE_LENGTH` (same value, same enforcement points).
 */
export const MAX_EVIDENCE_LENGTH = 32_768;

/**
 * Maximum payoutRef length accepted by dispatch(), parseHistory(), and
 * reconcilePayouts().
 *
 * Rationale: a payoutRef is a short external identifier (a payout batch
 * id, a bank/ledger transfer id — `xfer-88f2` is 8 characters, and real
 * transfer ids rarely exceed a few dozen). 256 characters leaves an
 * order of magnitude of headroom for any honest identifier, while the
 * ref is written verbatim into the append-only audit history and fanned
 * out in payout-webhook payloads and NDJSON exports — an unbounded ref
 * would permanently inflate every export. The cap is a rejection, never
 * a truncation: truncating a ref would change which transfer it names.
 * Read-only lookups (tasksByPayoutRef/tasksByFilters) deliberately
 * impose no cap — they only read a ref, never persist it.
 */
export const MAX_PAYOUT_REF_LENGTH = 256;

/**
 * Maximum actor length accepted by dispatch() and parseHistory().
 *
 * Rationale: an actor is a short person/service identifier (a role
 * name, a username, `system` — the demo's longest is 16 characters).
 * 256 characters leaves an order of magnitude of headroom for any
 * honest identifier, while the actor is written verbatim into the
 * append-only audit history and fanned out in snapshots, NDJSON
 * exports, and payout-webhook payloads — an unbounded actor would
 * permanently inflate every export. The cap is a rejection, never a
 * truncation: truncating an actor would change who the audit trail
 * says performed the dispatch.
 *
 * Deliberate asymmetry: rolePolicy actor names are NOT capped (see
 * the {@link RolePolicy} docs). A policy is task configuration, never
 * — so an overlong policy name carries no volume risk, and capping it
 * would break restoring snapshots that already carry such a name.
 * An overlong policy name is only dead configuration: dispatch()
 * rejects any actor longer than this cap before the RBAC check, so
 * the name can never match a legal dispatch.
 */
export const MAX_ACTOR_LENGTH = 256;

/**
 * Maximum task id length accepted by the constructor, the snapshot
 * parser, and {@link TaskLifecycle.fromHistory}.
 *
 * Rationale: a task id is a short identifier (the demo's longest is
 * `DEMO-001`, 8 characters; a UUID is 36). 256 characters leaves an
 * order of magnitude of headroom for any honest identifier, while the
 * id is written verbatim into every history entry, snapshot, NDJSON
 * export, and payout-webhook payload (`taskId`) — an unbounded id
 * would permanently inflate every export. The cap is a rejection,
 * never a truncation: truncating an id would change which task a log
 * belongs to. The same ceiling is used by the sibling
 * escrow-state-machine-ts repo (`MAX_ESCROW_ID_LENGTH`).
 */
export const MAX_TASK_ID_LENGTH = 256;

/**
 * Maximum dispatch idempotency-key length accepted by dispatch(),
 * the constructor seed, the snapshot parser, and
 * {@link TaskLifecycle.fromHistory} (via the constructor).
 *
 * Rationale: an idempotency key is a short caller-supplied identifier
 * (the demo's longest is `webhook-dlv-9f3a`, 16 characters; a UUID is
 * 36). 256 characters leaves an order of magnitude of headroom for any
 * honest key, while the key is written verbatim into every snapshot
 * that carries it and into diff output — an unbounded key would
 * permanently inflate every export. The cap is a rejection, never a
 * truncation: truncating a key would change which deliveries the key
 * dedupes. The same ceiling is used by the sibling
 * escrow-state-machine-ts repo (`MAX_IDEMPOTENCY_KEY_LENGTH`), and it
 * matches {@link MAX_TASK_ID_LENGTH} and the webhook
 * `MAX_EVENT_ID_LENGTH`: all three guard short caller-supplied
 * identifiers that land in persisted artifacts.
 */
export const MAX_IDEMPOTENCY_KEY_LENGTH = 256;

export type TaskState =
  | "DRAFT"
  | "OPEN"
  | "ACCEPTED"
  | "CAPTURING"
  | "SUBMITTED"
  | "IN_REVIEW"
  | "APPROVED"
  | "PAYOUT_PENDING"
  | "PAID"
  | "REJECTED"
  | "DISPUTED"
  | "SPLIT_SETTLED"
  | "ABANDONED"
  | "EXPIRED";

export type TaskEvent =
  | "PUBLISH"
  | "ACCEPT"
  | "START_CAPTURE"
  | "SUBMIT"
  | "BEGIN_REVIEW"
  | "APPROVE"
  | "REJECT"
  | "RESUBMIT"
  | "REQUEST_PAYOUT"
  | "PAYOUT_COMPLETE"
  | "PARTIAL_PAYOUT"
  | "DISPUTE"
  | "ARBITRATE_APPROVE"
  | "ARBITRATE_REJECT"
  | "ARBITRATE_SPLIT"
  | "ABANDON"
  | "EXPIRE";

const TRANSITIONS: Record<TaskState, Partial<Record<TaskEvent, TaskState>>> = {
  DRAFT: { PUBLISH: "OPEN" },
  OPEN: { ACCEPT: "ACCEPTED", EXPIRE: "EXPIRED" },
  ACCEPTED: {
    START_CAPTURE: "CAPTURING",
    ABANDON: "ABANDONED",
    EXPIRE: "EXPIRED",
  },
  CAPTURING: {
    SUBMIT: "SUBMITTED",
    ABANDON: "ABANDONED",
    EXPIRE: "EXPIRED",
  },
  SUBMITTED: { BEGIN_REVIEW: "IN_REVIEW", EXPIRE: "EXPIRED" },
  IN_REVIEW: { APPROVE: "APPROVED", REJECT: "REJECTED", EXPIRE: "EXPIRED" },
  APPROVED: { REQUEST_PAYOUT: "PAYOUT_PENDING", EXPIRE: "EXPIRED" },
  PAYOUT_PENDING: {
    PAYOUT_COMPLETE: "PAID",
    PARTIAL_PAYOUT: "PAYOUT_PENDING",
    EXPIRE: "EXPIRED",
  },
  PAID: {},
  REJECTED: { DISPUTE: "DISPUTED", RESUBMIT: "CAPTURING" },
  DISPUTED: {
    ARBITRATE_APPROVE: "APPROVED",
    ARBITRATE_REJECT: "REJECTED",
    ARBITRATE_SPLIT: "SPLIT_SETTLED",
  },
  SPLIT_SETTLED: {},
  ABANDONED: {},
  EXPIRED: {},
};

const TERMINAL: ReadonlySet<TaskState> = new Set([
  "PAID",
  "SPLIT_SETTLED",
  "ABANDONED",
  "EXPIRED",
]);

export interface TransitionEdge {
  from: TaskState;
  event: TaskEvent;
  to: TaskState;
}

/**
 * Full transition table: the single source of truth for docs and diagrams.
 * Edges are emitted in declaration order (state, then event within state).
 */
export function transitionTable(): TransitionEdge[] {
  const edges: TransitionEdge[] = [];
  for (const from of Object.keys(TRANSITIONS) as TaskState[]) {
    const events = TRANSITIONS[from];
    for (const event of Object.keys(events) as TaskEvent[]) {
      edges.push({ from, event, to: events[event]! });
    }
  }
  return edges;
}

/**
 * Transition table as canonical JSON (declaration order, 2-space indent).
 * Committed snapshot: test/__snapshots__/transitionTable.snapshot.json.
 */
export function transitionTableJson(): string {
  return JSON.stringify(transitionTable(), null, 2) + "\n";
}

/**
 * Render the transition table as a Mermaid stateDiagram-v2 block.
 * Paste the output into README.md verbatim; test/stateDiagram.test.ts
 * fails if the README copy drifts from this generated text.
 */
export function stateDiagram(): string {
  const lines = ["```mermaid", "stateDiagram-v2", "    direction LR", "    [*] --> DRAFT"];
  for (const { from, event, to } of transitionTable()) {
    lines.push(`    ${from} --> ${to} : ${event}`);
  }
  lines.push("```");
  return lines.join("\n");
}

/**
 * Pure transition function: current state + event -> next state.
 *
 * A state outside the state set fails fast with a named error
 * (`invalid transition: unknown state …`) instead of dying as a bare
 * `TypeError` on `TRANSITIONS[state][event]`; a valid state with an
 * illegal event keeps the existing `invalid transition: <event> from
 * <state>` error. The guard uses `Object.hasOwn` (not `in`) so
 * prototype-chain names such as "toString" are rejected as unknown
 * states rather than read off `Object.prototype`.
 */
export function transition(state: TaskState, event: TaskEvent): TaskState {
  if (typeof state !== "string" || !Object.hasOwn(TRANSITIONS, state)) {
    const got =
      state === null
        ? "null"
        : typeof state === "string"
          ? `"${state}"`
          : String(state);
    throw new Error(`invalid transition: unknown state ${got}`);
  }
  const next = TRANSITIONS[state][event];
  if (!next) throw new Error(`invalid transition: ${event} from ${state}`);
  return next;
}

const STATES: ReadonlySet<TaskState> = new Set(
  Object.keys(TRANSITIONS) as TaskState[],
);
const EVENTS: ReadonlySet<TaskEvent> = new Set(
  (Object.values(TRANSITIONS) as Partial<Record<TaskEvent, TaskState>>[]).flatMap(
    (edges) => Object.keys(edges) as TaskEvent[],
  ),
);

/**
 * Events allowed from a state (for UI gating).
 *
 * A state outside the state set fails fast with a named error
 * (`invalid allowedEvents: unknown state …`) instead of dying as a
 * bare `TypeError` on `Object.keys(TRANSITIONS[state])`. Same guard
 * shape as {@link transition} (backlog #1365): `Object.hasOwn` (not
 * `in`) so prototype-chain names such as "toString" are rejected as
 * unknown states rather than read off `Object.prototype`. Terminal
 * states return an empty array.
 */
export function allowedEvents(state: TaskState): TaskEvent[] {
  if (typeof state !== "string" || !Object.hasOwn(TRANSITIONS, state)) {
    const got =
      state === null
        ? "null"
        : typeof state === "string"
          ? `"${state}"`
          : String(state);
    throw new Error(`invalid allowedEvents: unknown state ${got}`);
  }
  return Object.keys(TRANSITIONS[state]) as TaskEvent[];
}

/**
 * Is a state terminal (no outgoing transitions)?
 *
 * A state outside the state set fails fast with a named error
 * (`invalid isTerminal: unknown state …`) instead of silently
 * returning `false` for a mistyped or uninitialised state. Same
 * guard shape as {@link transition} (backlog #1365) and
 * {@link allowedEvents} (backlog #1367): `Object.hasOwn` (not `in`)
 * so prototype-chain names such as "toString" are rejected as
 * unknown states rather than read off `Object.prototype`. The
 * terminal set is `PAID`, `SPLIT_SETTLED`, `ABANDONED`, `EXPIRED` — exactly the
 * states with no outgoing edges in {@link transitionTable}.
 */
export function isTerminal(state: TaskState): boolean {
  if (typeof state !== "string" || !Object.hasOwn(TRANSITIONS, state)) {
    const got =
      state === null
        ? "null"
        : typeof state === "string"
          ? `"${state}"`
          : String(state);
    throw new Error(`invalid isTerminal: unknown state ${got}`);
  }
  return TERMINAL.has(state);
}

/**
 * Is the task currently past its SLA deadline?
 *
 * Reads the deadline attached to the task's CURRENT state (see
 * TaskLifecycle.setSlaDeadline). Returns false when no deadline is set,
 * and false for terminal states — a completed/abandoned/expired task is
 * no longer "overdue", even if its deadline passed. Advisory only: it
 * never transitions the task; a watchdog dispatches EXPIRE explicitly.
 *
 * An invalid `now` (not a Date, or an invalid Date) throws
 * `invalid now: expected a valid Date` fail-fast, before any deadline
 * is read (backlog #1334, overturning #1248's silent-empty decision
 * to align with escrow #1259): a broken watchdog clock must fail
 * loudly, never silently report "nothing overdue". This is the single
 * funnel every other `now` entry in this file reads through —
 * {@link expiredTasks}, the `overdue` axis of {@link tasksByFilters},
 * and {@link expireOverdueTasks} all inherit the guard.
 *
 * A task that is not a `TaskLifecycle` throws
 * `invalid isOverdue: task must be a TaskLifecycle, got …`
 * fail-fast, before the `now` check (backlog #1371, single form of
 * the shared guard {@link assertTaskInstanceBatch}): the deadline
 * read calls `task.getSlaDeadline()`, which only a real task
 * guarantees — a `null` task used to die as a bare `TypeError`
 * there, and a shape-only stand-in would die the same way at the
 * method call, so the guard is `instanceof`, not a shape scan (the
 * same trade-off {@link expiredTasks} documents). The guard runs
 * before the `now` check, matching the batch selectors' order, so a
 * malformed task is never masked by a bad clock value.
 */
export function isOverdue(task: TaskLifecycle, now: Date = new Date()): boolean {
  assertTaskInstance("isOverdue", task);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("invalid now: expected a valid Date");
  }
  const deadline = task.getSlaDeadline(task.state);
  if (deadline === undefined) return false;
  if (task.isTerminal) return false;
  return now.getTime() >= Date.parse(deadline);
}

/**
 * Watchdog helper: from a batch of tasks, return the ones a watchdog
 * should expire right now — non-terminal AND past their SLA deadline.
 *
 * This is just `isOverdue()` over a list, but it captures the documented
 * watchdog pattern so callers do it in one line:
 *
 *   for (const task of expiredTasks(allTasks)) task.dispatch("EXPIRE", { actor: "system" });
 *
 * Pure: reads the tasks, never mutates or dispatches. The `now` default
 * is the real clock, so unit tests pin it to a fixed date. A non-array
 * batch, or a batch entry that is not a `TaskLifecycle`, throws
 * `invalid expiredTasks: …` fail-fast, before the `now` check
 * (backlog #1342, shared guard {@link assertTaskInstanceBatch}): a
 * `null` batch used to die as a bare `TypeError`, and a `[null]`
 * batch died inside `isOverdue` reading `getSlaDeadline`. An invalid
 * `now` throws `invalid now: expected a valid Date` fail-fast — even
 * for an empty batch, so a broken clock can never silently screen an
 * empty list as "nothing overdue" (backlog #1334; the guard is checked
 * here, before the filter, because an empty batch would otherwise
 * never reach {@link isOverdue}).
 *
 * NOTE: this returns every overdue task. Since backlog #1428 every
 * non-terminal state except DRAFT, REJECTED and DISPUTED carries an
 * `EXPIRE` edge, so every task this returns is one
 * {@link expireOverdueTasks} can actually expire — except the overdue
 * DRAFT / REJECTED / DISPUTED ones, which the executor classifies
 * as `{ expired: false, unexpirable: true }` instead of failing
 * them (backlog #1440; see {@link stuckTasks} for the selector
 * that lists exactly those tasks).
 */
export function expiredTasks(
  tasks: readonly TaskLifecycle[],
  now: Date = new Date(),
): TaskLifecycle[] {
  assertTaskInstanceBatch("expiredTasks", tasks);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("invalid now: expected a valid Date");
  }
  return tasks.filter((task) => isOverdue(task, now));
}

/**
 * Watchdog helper: from a batch of tasks, return the ones that are
 * overdue but can never expire — non-terminal AND past their SLA
 * deadline AND with no `EXPIRE` edge from their current state.
 *
 * Today that is exactly the `DRAFT`, `REJECTED` and `DISPUTED`
 * tasks: the transition table deliberately carries no `EXPIRE` edge
 * from any of them (a draft that missed its deadline must be
 * published or reworked, not expired out from under its author; a
 * rejected task goes back through dispute or resubmission; a
 * disputed task waits on arbitration, which expiry must not walk
 * out of unilaterally). The set is read off the transition table
 * (`allowedEvents`), not hard-coded to those three states, so it
 * stays correct if the table ever gains or loses an edge.
 *
 * This is the companion to {@link expiredTasks}: the two selectors
 * partition the overdue batch — every overdue task is either in
 * `stuckTasks` (unexpirable, needs a human decision) or expirable
 * by {@link expireOverdueTasks}, never both, never neither. An
 * operator that only watches `expiredTasks` re-reads the same
 * stuck tasks every round; screening `stuckTasks` tells them
 * which ones to route to a human instead of re-trying expiry.
 *
 * Pure: reads the tasks, never mutates or dispatches, returns the
 * same task objects in input order. The `now` default is the real
 * clock, so unit tests pin it to a fixed date. The batch is
 * validated before anything is read: a non-array batch or a
 * non-`TaskLifecycle` entry throws a named
 * `invalid stuckTasks: …` error instead of a bare `TypeError`.
 * An invalid `now` throws `invalid now: expected a valid Date`
 * fail-fast — even for an empty batch, so a broken clock can never
 * silently screen an empty list as "nothing stuck" (backlog #1334;
 * the guard is checked here, before the filter, because an empty
 * batch would otherwise never reach {@link isOverdue}).
 */
export function stuckTasks(
  tasks: readonly TaskLifecycle[],
  now: Date = new Date(),
): TaskLifecycle[] {
  assertTaskInstanceBatch("stuckTasks", tasks);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("invalid now: expected a valid Date");
  }
  return tasks.filter(
    (task) =>
      isOverdue(task, now) && !allowedEvents(task.state).includes("EXPIRE"),
  );
}

/**
 * Watchdog helper: from a batch of tasks, return the ones whose SLA
 * deadline is coming up — non-terminal AND with a deadline inside the
 * half-open window `(now, now + withinMs]`.
 *
 * This is the "warn before it is too late" counterpart to
 * {@link expiredTasks}: an overdue task (deadline at or before `now`)
 * belongs to `expiredTasks`, not here — the window's lower bound is
 * exclusive, so a task that just crossed its deadline is never reported
 * twice, once by each helper. A task whose deadline lands exactly on
 * `now + withinMs` is included (the upper bound is inclusive: a
 * deadline "within 24 hours" includes one exactly 24 hours out).
 *
 * The deadline read is the one attached to the task's CURRENT state
 * (see {@link isOverdue}) — a deadline set for a state the task has
 * already left does not count, and a task with no deadline for its
 * current state is never selected. Terminal states are never selected,
 * even when a deadline for the terminal state falls inside the window.
 *
 * Pure: reads the tasks, never mutates or dispatches. The `now`
 * default is the real clock, so unit tests pin it to a fixed date.
 * `withinMs` must be a non-negative finite number of milliseconds;
 * an invalid value (or an invalid `now`) fails fast instead of
 * silently returning an empty list. The `now` guard matches
 * {@link isOverdue} — `null`, a non-Date, and an invalid Date all
 * fail fast with `invalid now: expected a valid Date`. A non-array batch, or a batch
 * entry that is not a `TaskLifecycle`, throws
 * `invalid tasksApproachingDeadline: …` fail-fast, before the
 * `withinMs` check (backlog #1350, shared guard
 * {@link assertTaskInstanceBatch}): the filter reads `isTerminal`
 * and `getSlaDeadline()`, which only a real task guarantees — a
 * `null` batch used to die as a bare `TypeError`.
 *
 *   const atRisk = tasksApproachingDeadline(allTasks, 24 * 3600_000, now);
 *   // nudge the assignee / reassign, before the deadline passes
 */
export function tasksApproachingDeadline(
  tasks: readonly TaskLifecycle[],
  withinMs: number,
  now: Date = new Date(),
): TaskLifecycle[] {
  assertTaskInstanceBatch("tasksApproachingDeadline", tasks);
  if (
    typeof withinMs !== "number" ||
    !Number.isFinite(withinMs) ||
    withinMs < 0
  ) {
    throw new Error(
      "invalid tasksApproachingDeadline: withinMs must be a non-negative finite number of milliseconds",
    );
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("invalid now: expected a valid Date");
  }
  const nowMs = now.getTime();
  return tasks.filter((task) => {
    if (task.isTerminal) return false;
    const deadline = task.getSlaDeadline(task.state);
    if (deadline === undefined) return false;
    const deadlineMs = Date.parse(deadline);
    if (!Number.isFinite(deadlineMs)) return false;
    return deadlineMs > nowMs && deadlineMs <= nowMs + withinMs;
  });
}

/** A task together with its next SLA deadline, as returned by {@link nextSlaDeadline}. */
export interface NextSlaDeadline {
  task: TaskLifecycle;
  /** Canonical ISO deadline attached to the task's current state. */
  deadline: string;
}

/**
 * Scheduler helper: from a batch of tasks, return the single task whose
 * SLA deadline comes next — the earliest current-state deadline strictly
 * after `now` — together with that deadline.
 *
 * This is the "when do I wake up next" counterpart to the watchdog
 * screens: `expiredTasks()` answers "past deadline", and
 * `tasksApproachingDeadline()` answers "inside a warning window", but a
 * scheduler that polls needs one concrete answer — which task expires
 * first, and when — without hand-rolling a min over the batch and
 * risking the same traps: a deadline set for a state the task has
 * already left, a terminal task's deadline, or an already-overdue task
 * that `expiredTasks()` already owns. All three are excluded here: only
 * non-terminal tasks with a deadline attached to their CURRENT state,
 * strictly after `now`, are candidates. A deadline exactly at `now` is
 * overdue, not next, and belongs to `expiredTasks()`.
 *
 * Ties keep input order: when two tasks share the earliest deadline,
 * the first one in the input array wins, so repeated calls over an
 * unchanged batch are stable. Returns undefined when no task qualifies
 * (empty input, no current-state deadlines, or every deadline at or
 * before `now`).
 *
 * Pure: reads the tasks, never mutates or dispatches. The returned
 * `task` is the same object from the input array, so the caller can act
 * on it directly; the returned `deadline` is the canonical ISO string
 * `getSlaDeadline()` already stores. This helper itself never
 * dispatches — when the deadline arrives, expiry still goes through
 * `expireOverdueTasks()`:
 *
 *   const next = nextSlaDeadline(allTasks, now);
 *   // schedule a wake-up at next.deadline, then run expireOverdueTasks()
 *
 * An invalid `now` fails fast instead of silently returning undefined.
 * The guard matches {@link isOverdue} — `null`, a non-Date, and an
 * invalid Date all fail fast with `invalid now: expected a valid Date`.
 *
 * Fail-fast, before any deadline is read (backlog #1363, shared guard
 * {@link assertTaskInstanceBatch}): a non-array batch, or a batch
 * entry that is not a `TaskLifecycle`, throws `invalid
 * nextSlaDeadline: …` naming the offending index. The guard runs
 * before the `now` check, so a malformed batch is never masked by a
 * bad `now`. The `instanceof` strength is the same as
 * {@link expiredTasks} and {@link staleTasks}: the scan reads
 * `isTerminal` and calls `getSlaDeadline()`, which only a real task
 * guarantees — a shape-only stand-in is rejected here, unlike the
 * shape-guarded settlement readers.
 */
export function nextSlaDeadline(
  tasks: readonly TaskLifecycle[],
  now: Date = new Date(),
): NextSlaDeadline | undefined {
  assertTaskInstanceBatch("nextSlaDeadline", tasks);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("invalid now: expected a valid Date");
  }
  const nowMs = now.getTime();
  let best: NextSlaDeadline | undefined;
  for (const task of tasks) {
    if (task.isTerminal) continue;
    const deadline = task.getSlaDeadline(task.state);
    if (deadline === undefined) continue;
    // getSlaDeadline() only ever returns canonical ISO (setSlaDeadline
    // normalizes on the way in, snapshot parsing rejects the rest),
    // so this parse cannot fail on library-produced tasks; the
    // finiteness guard is belt-and-braces against a hand-built one.
    const deadlineMs = Date.parse(deadline);
    if (!Number.isFinite(deadlineMs) || deadlineMs <= nowMs) continue;
    if (best !== undefined && deadlineMs >= Date.parse(best.deadline)) {
      continue;
    }
    best = { task, deadline };
  }
  return best;
}

/** A task together with its next SLA deadline anywhere in its SLA map, as returned by {@link nextTaskDeadline}. */
export interface NextTaskDeadline {
  task: TaskLifecycle;
  /** The state whose deadline is the earliest — the task's current state, or any other non-terminal state in its SLA map. */
  state: TaskState;
  /** That state's deadline, as canonical ISO-8601 (as stored by the task). */
  deadline: string;
}

/**
 * Scheduler helper: from a batch of tasks, return the single earliest
 * SLA deadline anywhere in any task's per-state SLA map — together with
 * the task and the state it belongs to.
 *
 * This is the whole-map counterpart to {@link nextSlaDeadline}, which
 * reads only each task's CURRENT state's deadline (the deadline that
 * binds right now, the one the watchdog screens use). That helper is
 * the right pick for "when does the next task actually become overdue".
 * This one answers the planning question instead — "what is the
 * earliest SLA date attached to any of these tasks, in any state" — so
 * it scans every non-terminal state's deadline in each task's map:
 * the winner may be the task's current state, a state it has not
 * reached yet (a planned SLA for a later step), or a state it already
 * left (the map is caller-managed planning data, so a stale entry
 * still counts here — clear it with `clearSlaDeadline` when it no
 * longer applies). A deadline attached to a terminal state
 * (PAID/SPLIT_SETTLED/ABANDONED/EXPIRED) never counts: the task is done when it
 * gets there, so nothing about that state schedules anything.
 *
 * Only non-terminal tasks qualify, and only deadlines strictly after
 * `now`: a deadline exactly at `now` is overdue, not next, and
 * belongs to `expiredTasks()`. A task whose deadlines are all at or
 * before `now` — or that carries only terminal-state deadlines — has
 * no candidate here. Ties keep input order: when two tasks share the
 * earliest deadline, the first one in the input array wins; within
 * one task, states are scanned in transition-table declaration order,
 * so the first of two equally-early states wins. Returns undefined
 * when no task qualifies (empty input, no deadlines, or every
 * deadline at or before `now`).
 *
 * Pure: reads the tasks, never mutates or dispatches. The returned
 * `task` is the same object from the input array, so the caller can
 * act on it directly; the returned `deadline` is the canonical ISO
 * string `getSlaDeadline()` already stores. This helper itself never
 * dispatches — when the deadline arrives, expiry still goes through
 * `expireOverdueTasks()`:
 *
 *   const next = nextTaskDeadline(allTasks, now);
 *   // schedule a wake-up at next.deadline, then run expireOverdueTasks()
 *
 * An invalid `now` fails fast instead of silently returning undefined.
 * The guard matches {@link isOverdue} — `null`, a non-Date, and an
 * invalid Date all fail fast with `invalid now: expected a valid Date`.
 *
 * Fail-fast, before any deadline is read (backlog #1363, shared guard
 * {@link assertTaskInstanceBatch}): a non-array batch, or a batch
 * entry that is not a `TaskLifecycle`, throws `invalid
 * nextTaskDeadline: …` naming the offending index. The guard runs
 * before the `now` check, so a malformed batch is never masked by a
 * bad `now`. The `instanceof` strength is the same as
 * {@link nextSlaDeadline}: the scan reads `isTerminal` and calls
 * `getSlaDeadline()`, which only a real task guarantees — a
 * shape-only stand-in is rejected here, unlike the shape-guarded
 * settlement readers.
 */
export function nextTaskDeadline(
  tasks: readonly TaskLifecycle[],
  now: Date = new Date(),
): NextTaskDeadline | undefined {
  assertTaskInstanceBatch("nextTaskDeadline", tasks);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("invalid now: expected a valid Date");
  }
  const nowMs = now.getTime();
  let best: NextTaskDeadline | undefined;
  for (const task of tasks) {
    if (task.isTerminal) continue;
    for (const state of Object.keys(TRANSITIONS) as TaskState[]) {
      if (TERMINAL.has(state)) continue;
      const deadline = task.getSlaDeadline(state);
      if (deadline === undefined) continue;
      // getSlaDeadline() only ever returns canonical ISO (setSlaDeadline
      // normalizes on the way in, snapshot parsing rejects the rest),
      // so this parse cannot fail on library-produced tasks; the
      // finiteness guard is belt-and-braces against a hand-built one.
      const deadlineMs = Date.parse(deadline);
      if (!Number.isFinite(deadlineMs) || deadlineMs <= nowMs) continue;
      if (best !== undefined && deadlineMs >= Date.parse(best.deadline)) {
        continue;
      }
      best = { task, state, deadline };
    }
  }
  return best;
}

/**
 * Batch filter: from a batch of tasks, return the ones currently in the
 * given state, in input order.
 *
 * This is the generic counterpart to the watchdog screens: `expiredTasks()`
 * answers "past an absolute SLA deadline" and `staleTasks()` answers
 * "stuck in this state too long", but a caller that simply wants to list
 * every IN_REVIEW task had to hand-write the same filter — and a
 * hand-written filter has no shared answer for an unknown state string.
 * This helper gives that listing one shared, pure entry point:
 *
 *   const inReview = tasksByState(allTasks, "IN_REVIEW");
 *
 * Pure: reads the tasks' current states, never mutates, dispatches, or
 * copies the tasks — the returned array holds the same task objects, in
 * input order, so callers can act on them directly. An unknown state
 * (anything outside the TaskState set) fails fast instead of silently
 * returning an empty list, so a typo ("in_review", "OPENN") cannot masquerade
 * as "no tasks in this state". Terminal states filter exactly like any
 * other state — unlike the watchdog screens, this helper has no
 * terminal exclusion to apply.
 *
 * Fail-fast, before the state is validated (backlog #1363, shared
 * guard {@link assertTaskInstanceBatch}): a non-array batch, or a
 * batch entry that is not a `TaskLifecycle`, throws `invalid
 * tasksByState: …` naming the offending index, so a `null` batch no
 * longer dies as a bare `filter` TypeError and a malformed batch is
 * never masked by an unknown state. The `instanceof` strength is
 * the same as {@link expiredTasks} — the last single-axis selector
 * from backlog #1350 still unguarded — so a shape-only stand-in is
 * rejected here, unlike the shape-guarded `tasksByActor` /
 * `tasksByPayoutRef` / `tasksByEvent` selectors.
 */
export function tasksByState(
  tasks: readonly TaskLifecycle[],
  state: TaskState,
): TaskLifecycle[] {
  assertTaskInstanceBatch("tasksByState", tasks);
  if (!STATES.has(state)) {
    throw new Error(`invalid tasksByState: unknown state "${String(state)}"`);
  }
  return tasks.filter((task) => task.state === state);
}

/**
 * Batch filter: from a batch of tasks, return the ones whose audit
 * history contains at least one entry signed by the given actor, in
 * input order.
 *
 * This is the actor counterpart to {@link tasksByState}: a caller that
 * wants to list every task a given moderator ever touched had to
 * hand-write the same history scan — and a hand-written scan has no
 * shared answer for an empty actor string (which dispatch itself
 * rejects: `undefined` is the anonymous form, an empty string is not
 * an actor at all). This helper gives that listing one shared, pure
 * entry point:
 *
 *   const moderated = tasksByActor(allTasks, "moderator");
 *
 * Pure: reads the tasks' histories, never mutates, dispatches, or
 * copies the tasks — the returned array holds the same task objects,
 * in input order, so callers can act on them directly. A task matches
 * as soon as any one history entry carries the actor, and matches only
 * once no matter how many of its entries do. Entries without an actor
 * never match, so anonymous work is never attributed to anyone. An
 * empty or non-string actor fails fast instead of silently returning
 * an empty list, so a typo or a missing variable cannot masquerade
 * as "this actor touched nothing". A non-array batch, or a batch
 * entry that is not a task-shaped object (a string `id`, a string
 * `state`, and an array `history`), throws
 * `invalid tasksByActor: …` fail-fast, before the actor check
 * (backlog #1350, shared guard {@link assertTaskBatch}): the filter
 * reads only `state` and `history`, so the #893 defensive stand-in
 * keeps passing — a `null` batch used to die as a bare `TypeError`.
 */
export function tasksByActor(
  tasks: readonly TaskLifecycle[],
  actor: string,
): TaskLifecycle[] {
  assertTaskBatch(tasks, "tasksByActor");
  if (typeof actor !== "string" || actor.length === 0) {
    throw new Error(
      `invalid tasksByActor: actor must be a non-empty string, got ${JSON.stringify(actor)}`,
    );
  }
  return tasks.filter((task) =>
    task.history.some((entry) => entry.actor === actor),
  );
}

/**
 * Batch filter: from a batch of tasks, return the ones whose settlement
 * names the given external payout reference, in input order.
 *
 * This is the payout-reference counterpart to {@link tasksByActor}: a
 * caller that wants to list every task settled under one transfer id
 * (one payout batch, one bank transfer) had to hand-write the same
 * history scan — and a hand-written scan has no shared answer for an
 * empty reference string (which dispatch itself rejects: `undefined`
 * is the advisory form, an empty string is not a reference at all).
 * This helper gives that listing one shared, pure entry point:
 *
 *   const settled = tasksByPayoutRef(allTasks, "xfer-88f2");
 *
 * Only a `PAYOUT_COMPLETE` entry counts. That is the same evidence
 * rule {@link unreconciledPayouts} uses: a reference on
 * `REQUEST_PAYOUT` alone does not reconcile the task, because the
 * request is not the settlement — and a reference attached to any
 * other event (dispatch accepts `payoutRef` as generic audit
 * metadata, like actor/note) is not settlement evidence either. So a
 * task whose completion entry carries no reference never matches, no
 * matter what its request or earlier entries say, and a task whose
 * completion entry carries the reference matches exactly once.
 *
 * Pure: reads the tasks' histories, never mutates, dispatches, or
 * copies the tasks — the returned array holds the same task objects,
 * in input order, so callers can act on them directly. Matching is
 * exact and case-sensitive, like the stored reference itself. An
 * empty or non-string reference fails fast instead of silently
 * returning an empty list, so a typo or a missing variable cannot
 * masquerade as "no task settled under this transfer". A non-array
 * batch, or a batch entry that is not a task-shaped object (a string
 * `id`, a string `state`, and an array `history`), throws
 * `invalid tasksByPayoutRef: …` fail-fast, before the reference
 * check (backlog #1350, shared guard {@link assertTaskBatch}): the
 * filter reads only `state` and `history`, so the #893 defensive
 * stand-in keeps passing — a `null` batch used to die as a bare
 * `TypeError`.
 */
export function tasksByPayoutRef(
  tasks: readonly TaskLifecycle[],
  payoutRef: string,
): TaskLifecycle[] {
  assertTaskBatch(tasks, "tasksByPayoutRef");
  if (typeof payoutRef !== "string" || payoutRef.length === 0) {
    throw new Error(
      `invalid tasksByPayoutRef: payoutRef must be a non-empty string, got ${JSON.stringify(payoutRef)}`,
    );
  }
  return tasks.filter((task) =>
    task.history.some(
      (entry) =>
        entry.event === "PAYOUT_COMPLETE" && entry.payoutRef === payoutRef,
    ),
  );
}

/**
 * Batch filter: from a batch of tasks, return the ones whose audit
 * history contains at least one entry for the given event, in input
 * order.
 *
 * This is the event counterpart to {@link tasksByActor}: a caller
 * that wants to list every task ever disputed, or every task that
 * went through a resubmit round, had to hand-write the same history
 * scan — and a hand-written scan has no shared answer for an
 * unknown event string. This helper gives that listing one shared,
 * pure entry point:
 *
 *   const disputed = tasksByEvent(allTasks, "DISPUTE");
 *
 * Pure: reads the tasks' histories, never mutates, dispatches, or
 * copies the tasks — the returned array holds the same task objects,
 * in input order, so callers can act on them directly. A task
 * matches as soon as any one history entry carries the event, and
 * matches only once no matter how many of its entries do, so a task
 * that resubmitted twice is listed once. Terminal tasks match
 * exactly like any other task — an EXPIRED task still answers "was
 * it ever expired", because the question is about its history, not
 * its current state. An unknown event (anything outside the
 * TaskEvent set, including a state name such as "DISPUTED") fails
 * fast instead of silently returning an empty list, so a typo
 * ("DISPUT") cannot masquerade as "no task ever saw this event".
 * A non-array batch, or a batch entry that is not a task-shaped
 * object (a string `id`, a string `state`, and an array `history`),
 * throws `invalid tasksByEvent: …` fail-fast, before the event
 * check (backlog #1350, shared guard {@link assertTaskBatch}): the
 * filter reads only `state` and `history`, so the #893 defensive
 * stand-in keeps passing — a `null` batch used to die as a bare
 * `TypeError`.
 */
export function tasksByEvent(
  tasks: readonly TaskLifecycle[],
  event: TaskEvent,
): TaskLifecycle[] {
  assertTaskBatch(tasks, "tasksByEvent");
  if (!EVENTS.has(event)) {
    throw new Error(
      `invalid tasksByEvent: unknown event "${String(event)}"`,
    );
  }
  return tasks.filter((task) =>
    task.history.some((entry) => entry.event === event),
  );
}

/**
 * Combined batch filter: which conditions a task must satisfy to be
 * selected, one per axis of the single-axis selectors.
 *
 * Every field is optional; a field left out (or the whole object left
 * empty) does not filter on that axis. Conditions combine with AND:
 * a task is selected only when it satisfies every condition given.
 */
export interface TasksByFiltersOptions {
  /** Current state the task must be in (same rule as {@link tasksByState}). */
  state?: TaskState;
  /** Actor whose name must appear on at least one history entry (same rule as {@link tasksByActor}). */
  actor?: string;
  /** Event that must appear at least once in the history (same rule as {@link tasksByEvent}). */
  event?: TaskEvent;
  /** Payout reference the `PAYOUT_COMPLETE` entry must carry (same rule as {@link tasksByPayoutRef}). */
  payoutRef?: string;
  /**
   * Overdue axis (same rule as {@link isOverdue}): `true` keeps only
   * tasks past their SLA deadline, `false` keeps only tasks that are
   * not overdue (no deadline, terminal, or deadline still ahead).
   * Omitted means no overdue filtering. Judged against the `now`
   * argument of {@link tasksByFilters}, boundary inclusive
   * (`now >= deadline` counts as overdue).
   */
  overdue?: boolean;
}

/**
 * Batch filter: from a batch of tasks, return the ones matching every
 * condition given, in input order.
 *
 * This is the combined counterpart to the single-axis selectors
 * {@link tasksByState}, {@link tasksByActor}, {@link tasksByEvent},
 * and {@link tasksByPayoutRef}: a board that wants "tasks the
 * moderator disputed while IN_REVIEW" had to chain the single-axis
 * filters and intersect the results — and each chained filter
 * re-scanned every task's history. This helper does the same
 * intersection in one pass:
 *
 *   const moderatedDisputes = tasksByFilters(allTasks, {
 *     state: "IN_REVIEW",
 *     actor: "moderator",
 *     event: "DISPUTE",
 *   });
 *
 * Pure: reads the tasks' current states and histories, never
 * mutates, dispatches, or copies the tasks — the returned array
 * holds the same task objects, in input order, so callers can act
 * on them directly. An empty condition object selects every task,
 * so the same call shape serves both "everything" and "exactly
 * this slice". Each condition uses its single-axis selector's
 * validation and matching rule, so `state` rejects unknown states,
 * `event` rejects unknown events, and an empty or non-string
 * `actor`/`payoutRef` fails fast instead of silently returning an
 * empty list — a typo in any axis cannot masquerade as "no task
 * matches this combination". The `overdue` axis uses {@link isOverdue}'s rule
 * (past SLA deadline, non-terminal, boundary `now >= deadline`
 * inclusive); `false` selects the complement (no deadline,
 * terminal, or deadline still ahead). The `now` argument pins the
 * screening instant for that axis and defaults to the real clock,
 * so unit tests pin it to a fixed date; an invalid `now` throws
 * fail-fast when the `overdue` axis is present. The same fail-closed
 * rule covers the filter keys themselves: only `state`, `actor`,
 * `event`, `payoutRef`, and `overdue` are accepted, so a misspelled axis name such as
 * `states` throws `invalid tasksByFilters: unknown filter
 * "states"` instead of being silently ignored and returning the
 * unfiltered batch — and a non-object `filters` argument throws
 * instead of surfacing a `TypeError` from the first property read.
 * Mirrors the escrow state machine's `escrowsByFilters`, which has
 * the same `state`/`actor`/`event`/`overdue` axes and no `payoutRef` counterpart.
 * The batch itself is guarded first: a non-array batch, or an entry
 * that is not a `TaskLifecycle`, throws `invalid tasksByFilters: …`
 * before any filter is validated (backlog #1342, shared guard
 * {@link assertTaskInstanceBatch}) — without it,
 * `tasksByFilters([null], {})` silently returned `[null]` when no
 * filter axis was set.
 */
export function tasksByFilters(
  tasks: readonly TaskLifecycle[],
  filters: TasksByFiltersOptions,
  now: Date = new Date(),
): TaskLifecycle[] {
  assertTaskInstanceBatch("tasksByFilters", tasks);
  if (
    typeof filters !== "object" ||
    filters === null ||
    Array.isArray(filters)
  ) {
    throw new Error(
      `invalid tasksByFilters: filters must be an object, got ${filters === null ? "null" : Array.isArray(filters) ? "array" : typeof filters}`,
    );
  }
  for (const key of Object.keys(filters)) {
    if (
      key !== "state" &&
      key !== "actor" &&
      key !== "event" &&
      key !== "payoutRef" &&
      key !== "overdue"
    ) {
      throw new Error(
        `invalid tasksByFilters: unknown filter "${key}"`,
      );
    }
  }
  if (filters.state !== undefined && !STATES.has(filters.state)) {
    throw new Error(
      `invalid tasksByFilters: unknown state "${String(filters.state)}"`,
    );
  }
  if (
    filters.actor !== undefined &&
    (typeof filters.actor !== "string" || filters.actor.length === 0)
  ) {
    throw new Error(
      `invalid tasksByFilters: actor must be a non-empty string, got ${JSON.stringify(filters.actor)}`,
    );
  }
  if (filters.event !== undefined && !EVENTS.has(filters.event)) {
    throw new Error(
      `invalid tasksByFilters: unknown event "${String(filters.event)}"`,
    );
  }
  if (
    filters.payoutRef !== undefined &&
    (typeof filters.payoutRef !== "string" ||
      filters.payoutRef.length === 0)
  ) {
    throw new Error(
      `invalid tasksByFilters: payoutRef must be a non-empty string, got ${JSON.stringify(filters.payoutRef)}`,
    );
  }
  if (filters.overdue !== undefined && typeof filters.overdue !== "boolean") {
    throw new Error(
      `invalid tasksByFilters: overdue must be a boolean, got ${JSON.stringify(filters.overdue)}`,
    );
  }
  // Same guard shape as `isOverdue` (backlog #1334): the `instanceof`
  // check keeps a non-Date `now` on the fail-fast config error instead
  // of dying as a bare TypeError from `now.getTime()`.
  if (
    filters.overdue !== undefined &&
    (!(now instanceof Date) || Number.isNaN(now.getTime()))
  ) {
    throw new Error("invalid now: expected a valid Date");
  }
  return tasks.filter((task) => {
    if (filters.state !== undefined && task.state !== filters.state) {
      return false;
    }
    if (
      filters.actor !== undefined &&
      !task.history.some((entry) => entry.actor === filters.actor)
    ) {
      return false;
    }
    if (
      filters.event !== undefined &&
      !task.history.some((entry) => entry.event === filters.event)
    ) {
      return false;
    }
    if (
      filters.payoutRef !== undefined &&
      !task.history.some(
        (entry) =>
          entry.event === "PAYOUT_COMPLETE" &&
          entry.payoutRef === filters.payoutRef,
      )
    ) {
      return false;
    }
    if (
      filters.overdue !== undefined &&
      isOverdue(task, now) !== filters.overdue
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Per-task outcome of {@link expireOverdueTasks}.
 */
export interface ExpireOverdueResult {
  /** The task this outcome belongs to. */
  task: TaskLifecycle;
  /** True when the EXPIRE dispatch succeeded and the task is now EXPIRED. */
  expired: boolean;
  /**
   * Set when the EXPIRE dispatch threw; the message of the caught error.
   * Unexpirable tasks carry no error — their outcome is classified
   * via `unexpirable`, not failed.
   */
  error?: string;
  /**
   * True when the task is overdue but its current state has no
   * `EXPIRE` edge — today that means `DRAFT`, `REJECTED` or
   * `DISPUTED` (a draft must be published or reworked, a rejected
   * task goes back through dispute or resubmission, and arbitration
   * must not be walked out of unilaterally) — so the executor
   * classified it instead of failing it: no dispatch was attempted,
   * no `error` is reported, and the task is untouched (state and
   * history unchanged, no notification). Present only when true; a
   * live run and a dry run report it the same way, so a rehearsal
   * and the real run agree about which tasks are stuck. See
   * {@link stuckTasks} for the batch selector that lists exactly
   * these tasks.
   */
  unexpirable?: boolean;
  /**
   * The EXPIRE audit entry that the successful dispatch appended — a
   * frozen, detached copy of the task's last history entry, so an SLA
   * operations report can cite it (task id, from/to state, timestamp)
   * without re-reading `task.history`. Present only when `expired` is
   * true; failed dispatches leave this absent.
   */
  entry?: TaskHistoryEntry;
  /**
   * Dry-run only (`expireOverdueTasks(..., { dryRun: true })`):
   * whether the live run would expire this task — true exactly when
   * the task is in the screened set, an `EXPIRE` edge is legal from
   * its current state, the effective audit timestamp is not earlier
   * than its last history entry, and the `system` actor passes its
   * `rolePolicy` (when the policy lists `EXPIRE`). Present only on
   * dry-run results; the live run reports the actual outcome via
   * `expired` instead, and leaves this absent.
   */
  wouldExpire?: boolean;
}

/**
 * Fail-fast validation + normalization for the watchdog executors'
 * optional `at` timestamp ({@link expireOverdueTasks},
 * {@link actOnStaleTasks}).
 *
 * A `Date` is normalized with `toISOString()` (already canonical
 * form); a string must already be canonical ISO-8601 — dispatch's
 * own `at` bar (see {@link DispatchOptions}). Anything else — a
 * non-string/non-Date value, an invalid Date, a non-canonical
 * string — throws `invalid at: …` before any task is touched, so a
 * bad pin can never half-stamp a batch. `undefined` means "no pin":
 * the executor falls back to the screening `now` (the #552 semantic,
 * mirrored from escrow's `expireOverdueEscrows`), never to the wall
 * clock — see {@link expireOverdueTasks} and {@link actOnStaleTasks}.
 */
function resolveWatchdogAt(at: Date | string | undefined): string | undefined {
  if (at === undefined) return undefined;
  if (at instanceof Date) {
    if (!Number.isFinite(at.getTime())) {
      throw new Error("invalid at: expected a valid Date");
    }
    return at.toISOString();
  }
  if (typeof at === "string" && isCanonicalIso(at)) return at;
  throw new Error(
    `invalid at: expected a canonical ISO-8601 string or a valid Date, got ${
      typeof at === "string" ? JSON.stringify(at) : String(at)
    }`,
  );
}

/**
 * Options for {@link expireOverdueTasks}.
 */
export interface ExpireOverdueTasksOptions {
  /**
   * Dry run: predict instead of expiring. When true, the executor
   * dispatches nothing — no state change, no history append, no
   * subscription notification — and returns the same per-task
   * results the live run would have attempted, each carrying
   * `wouldExpire` (and, when false, either the same-wording `error`
   * the live run would have reported, or `unexpirable: true` when
   * the task's state has no `EXPIRE` edge). `expired` is false
   * throughout a dry run and `entry` is never present. Illegal values fail fast
   * (`opts` must be an object, `dryRun` must be a boolean).
   */
  dryRun?: boolean;
}

/**
 * Dry-run prediction for one screened task: replay, in the same
 * order, the checks the live `dispatch("EXPIRE", { actor: "system",
 * at: <auditAt> })` would run — without dispatching anything, so
 * the task is untouched and no listener is notified:
 *
 * (1) when the caller pinned `at`, the pin must not move the audit
 * clock backwards (same check dispatch runs first, same wording);
 * without an explicit pin the audit timestamp is the screening
 * `now` (the #552 semantic, mirrored from escrow), so the
 * prediction checks that instant against the last entry exactly
 * as the live run does — a task whose last entry sits after the
 * screening `now` predicts refusal, and the live run fails the
 * same way; (2) edge legality, read off the transition table via
 * `allowedEvents` — a state with no `EXPIRE` edge is classified
 * `unexpirable` (no error), the same classification the live run
 * reports; (3) RBAC, read off the task's snapshot policy —
 * the live run dispatches as the `system` actor, so a policy that
 * lists `EXPIRE` must include it. The `requireActor` gate needs no
 * prediction: the live run always passes an actor (`system`), and
 * `EXPIRE` carries no amount, so the money/cap checks never apply
 * to it.
 *
 * `auditAt` is the resolved audit timestamp — the `at` pin when
 * the caller passed one, else the screening `now` (the #552
 * semantic). The screening `now` is therefore consulted here only
 * as the audit timestamp, never as a second screening instant: a
 * backdated screening `now` with a valid `at` pin still predicts
 * expiry, exactly as the live run would expire it.
 */
function predictExpireOverdueTask(
  task: TaskLifecycle,
  auditAt: string | undefined,
): ExpireOverdueResult {
  // (1) Backward clock: dispatch validates the resolved audit
  // timestamp against the last history entry — the explicit `at`
  // pin when given, else the screening `now` (the #552 semantic).
  // `auditAt` is undefined only for an empty batch, where this
  // function is never called; the guard stays so the check is
  // total on its own terms.
  const history = task.history;
  const last = history[history.length - 1];
  if (
    auditAt !== undefined &&
    last !== undefined &&
    Date.parse(auditAt) < Date.parse(last.at)
  ) {
    return {
      task,
      expired: false,
      wouldExpire: false,
      error: `invalid dispatch options: at ${auditAt} is earlier than the previous entry's at ${last.at}`,
    };
  }
  // (2) Edge legality from the transition table, no dispatch. A
  // state with no EXPIRE edge is classified `unexpirable`, not
  // failed — the live run reports the same classification (no error),
  // so a rehearsal and the real run agree about which tasks are
  // stuck. The check runs after the clock check above, so a backdated
  // `at` still surfaces its own error first, exactly as the live run
  // does (dispatch checks the clock before edge legality).
  if (!allowedEvents(task.state).includes("EXPIRE")) {
    return {
      task,
      expired: false,
      wouldExpire: false,
      unexpirable: true,
    };
  }
  // (3) RBAC: the live run dispatches as `system`; toJSON writes the
  // policy only when non-empty, so an absent policy means unrestricted.
  const allowedRoles = task.toJSON().rolePolicy?.["EXPIRE"];
  if (allowedRoles !== undefined && !allowedRoles.includes("system")) {
    return {
      task,
      expired: false,
      wouldExpire: false,
      error: `actor not authorized for EXPIRE: "system" is not in [${allowedRoles.join(", ")}]`,
    };
  }
  return { task, expired: false, wouldExpire: true };
}

/**
 * Watchdog executor: attempt an explicit `dispatch("EXPIRE")` for every
 * task that {@link isOverdue} reports as overdue, and report the
 * per-task outcome.
 *
 * This exists because a hand-written loop over `expiredTasks()` has a
 * real trap: `expiredTasks()` only checks the deadline and the terminal
 * flag, but `EXPIRE` is not a legal event from every non-terminal state.
 * `EXPIRE` edges exist on every non-terminal state except DRAFT,
 * REJECTED and DISPUTED (backlog #1428 added the edges on IN_REVIEW,
 * APPROVED and PAYOUT_PENDING, which used to be unexpirable) — an
 * overdue REJECTED task (or a DISPUTED one, when a deadline was set
 * for it, or an overdue DRAFT) throws
 * `invalid transition: EXPIRE from REJECTED`, aborting a naive loop on
 * the first such task. This executor instead classifies them as
 * `{ expired: false, unexpirable: true }` (no error, no dispatch
 * attempted, task untouched) and keeps going, so one unexpirable
 * task never blocks the rest of the batch. The two outcomes are
 * distinct on purpose: `error` means the expiry was attempted and
 * failed (a backdated `now`, or a `rolePolicy` that does not admit
 * `system`); `unexpirable` means the task can never expire from its
 * current state and belongs with a human, not in a retry queue. The
 * batch selector for exactly those tasks is {@link stuckTasks}.
 *
 * Successful outcomes also carry `entry` — a frozen, detached copy of
 * the EXPIRE audit entry just appended — so a caller can write an SLA
 * operations report (which task, from which state, when) without
 * re-reading the task's history; failures omit it.
 *
 * Attribution: every successful EXPIRE dispatch is signed with the
 * `system` actor, exactly like {@link actOnStaleTasks}'s default ABANDON
 * action, so a later auditor can tell a watchdog-driven expiry apart
 * from a human-driven EXPIRE dispatch in the append-only history.
 *
 * The optional `at` pins the EXPIRE audit entry's timestamp — pass a
 * `Date` (normalized with `toISOString()`) or a canonical ISO-8601
 * string, and deterministic replays get deterministic watchdog
 * entries instead of wall-clock stamps. Omitted, the pin stays the
 * screening `now` (the #552 semantic, mirrored from escrow's
 * `expireOverdueEscrows`): every EXPIRE entry in the batch carries
 * the same timestamp as the screening decision, so a fixed `now`
 * yields identical histories across runs and replays — a caller
 * replaying a past `now` now gets deterministic entries where it
 * used to get wall-clock stamps. An `at` earlier than a task's last
 * history entry trips dispatch's non-decreasing-timestamp check and
 * lands as a per-task `{ expired: false, error }` — the batch
 * continues, same isolation as an illegal transition — and the same
 * applies to an unpinned screening `now` that predates a task's
 * last entry. An invalid `at` (a non-Date/non-string value, an
 * invalid Date, a non-canonical string) throws `invalid at: …`
 * before any task is screened or dispatched, so a bad pin can
 * never half-stamp a batch. An invalid `now` (not a Date, or an
 * invalid Date) throws `invalid now: expected a valid Date` before
 * any task is screened or dispatched (backlog #1334, overturning
 * #1248's silent-empty decision to align with escrow #1259): a
 * broken watchdog clock must fail loudly, never silently screen an
 * empty batch as "nothing overdue" and fail later on a bare
 * RangeError. The guard lives in {@link isOverdue}, which the
 * screening funnel ({@link expiredTasks}) reads through; the pin
 * below is therefore only ever materialized from a proven-valid
 * instant. The batch guard is likewise inherited from that funnel
 * (backlog #1342): a non-array batch, or a non-task entry, throws
 * `invalid expiredTasks: …` before any screening — no duplicate
 * guard here.
 *
 * Same semantics as the manual pattern: nothing auto-migrates. Expiry
 * only happens through an explicit, auditable dispatch that lands in the
 * append-only history. Only overdue (non-terminal, past deadline) tasks
 * are attempted; the result has one entry per attempted task, in batch
 * order. The `now` default is the real clock, so unit tests pin it.
 *
 * Dry run (`opts.dryRun: true`): the safe rehearsal port for an
 * operator about to expire a batch — the executor screens the same
 * set, in the same order, but dispatches nothing: no state change, no
 * history append, no subscription notification. Each result carries
 * `wouldExpire` (true exactly when the live run would have expired
 * that task) and, when false, either the same-wording `error` the
 * live run would have reported (a backdated audit timestamp, or a
 * `rolePolicy` that does not admit `system`) or `unexpirable: true`
 * when the task's state has no `EXPIRE` edge — the live run
 * classifies those the same way, with no error; `expired` is false
 * throughout and `entry` is never present. The prediction replays the
 * live dispatch's checks off the transition table and the task's own
 * history and snapshot policy — it never dispatches, so a dry run
 * leaves no residue and the same batch can immediately be expired
 * for real. Note the clock check reads the resolved audit
 * timestamp — the `at` pin when given, else the screening `now` —
 * so the prediction and the live run agree even when the screening
 * instant predates a task's last entry. Illegal `opts` throw
 * fail-fast, before any screening.
 */
export function expireOverdueTasks(
  tasks: readonly TaskLifecycle[],
  now: Date = new Date(),
  at?: Date | string,
  opts?: ExpireOverdueTasksOptions,
): ExpireOverdueResult[] {
  // Fail fast on illegal opts before screening or dispatching
  // anything: a malformed option must never half-run a batch.
  if (opts !== undefined) {
    if (typeof opts !== "object" || opts === null || Array.isArray(opts)) {
      throw new Error(
        "invalid expireOverdueTasks options: opts must be an object",
      );
    }
    if (opts.dryRun !== undefined && typeof opts.dryRun !== "boolean") {
      throw new Error(
        `invalid expireOverdueTasks options: dryRun must be a boolean, got ${JSON.stringify(opts.dryRun)}`,
      );
    }
  }
  // Fail fast on a bad `at` before screening or dispatching anything:
  // a malformed pin must never half-stamp a batch.
  const atOpt = resolveWatchdogAt(at);
  const screened = expiredTasks(tasks, now);
  // Omitted, the pin stays the screening `now` (the #552 semantic,
  // mirrored from escrow's expireOverdueEscrows). Resolved after
  // screening: `now` was validated fail-fast at entry — `expiredTasks`
  // funnels through `isOverdue`'s guard (backlog #1334, overturning
  // #1248) — so this toISOString() cannot throw a bare RangeError for
  // an invalid `now`. (Before #1334 the pin was conditional on a
  // non-empty batch, which kept the RangeError away by screening
  // nothing instead; the guard, not the conditional pin, is what
  // closes that hole now — same shape as escrow #1259.)
  const atIso = atOpt ?? now.toISOString();
  if (opts?.dryRun === true) {
    // Predict against the resolved audit timestamp — the `at` pin
    // when given, else the screening `now` — so the rehearsal and
    // the live run agree about the clock check too.
    return screened.map((task) => predictExpireOverdueTask(task, atIso));
  }
  return screened.map((task) => {
    try {
      // Attributed to the `system` actor, like actOnStaleTasks' default
      // action: watchdog-driven expiry must stay distinguishable from a
      // human-driven EXPIRE dispatch in the append-only audit trail.
      // `at` pins the audit timestamp (deterministic replay); omitted,
      // the pin stays the screening `now`, so every entry in the batch
      // carries the same timestamp as the screening decision.
      task.dispatch("EXPIRE", {
        actor: "system",
        ...(atIso !== undefined ? { at: atIso } : {}),
      });
      // The history getter returns frozen detached copies, so the last
      // entry is already the immutable audit record of this dispatch.
      const history = task.history;
      return { task, expired: true, entry: history[history.length - 1]! };
    } catch (err) {
      // A missing EXPIRE edge is a classification, not a failure:
      // the task is overdue but unexpirable (DRAFT, REJECTED or
      // DISPUTED), so report `unexpirable: true` with no error
      // instead of re-reporting the transition error every round.
      // Any other dispatch failure (backdated `at`, a rolePolicy
      // that does not admit `system`) still reports its error. The
      // edge check runs here, after the dispatch attempt, so a
      // backdated `at` still surfaces its own error first — exactly
      // the order the dry-run predictor uses.
      if (!allowedEvents(task.state).includes("EXPIRE")) {
        return { task, expired: false, unexpirable: true };
      }
      return {
        task,
        expired: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

/**
 * Fail-fast validation for `staleTasks()` configuration.
 *
 * Every key must be a known `TaskState`, every value a non-negative finite
 * number of milliseconds (0 is legal: "stale the instant it entered").
 */
function assertMaxAgeByState(
  value: unknown,
): asserts value is Partial<Record<TaskState, number>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(
      "invalid maxAgeByState: expected an object mapping TaskState to a non-negative millisecond budget",
    );
  }
  for (const [state, maxAge] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (!STATES.has(state as TaskState)) {
      throw new Error(`invalid maxAgeByState: unknown state "${state}"`);
    }
    if (
      typeof maxAge !== "number" ||
      !Number.isFinite(maxAge) ||
      maxAge < 0
    ) {
      throw new Error(
        `invalid maxAgeByState: budget for "${state}" must be a non-negative finite number of milliseconds`,
      );
    }
  }
}

/**
 * Watchdog helper: from a batch of tasks, return the ones that have been
 * sitting in their CURRENT non-terminal state longer than the per-state
 * budget — "stale" tasks a watchdog might want to nudge, page, or expire
 * explicitly.
 *
 * The dwell clock starts at the `at` timestamp of the task's most recent
 * history entry (the moment it entered its current state). A task is stale
 * when `now - enteredAt > maxAgeByState[state]` (strictly past the budget).
 * Terminal states are never selected — a completed task cannot be "stale";
 * states absent from the map are ignored (no budget = no staleness). A
 * task with no history yet has no measurable dwell time and is never
 * selected.
 *
 * This is the `expiredTasks()` companion: `expiredTasks()` answers
 * "past an absolute SLA deadline", `staleTasks()` answers "stuck in this
 * state too long" (e.g. nobody picked up an OPEN task, a review has been
 * pending for a week). Pure: reads the tasks, never mutates or dispatches.
 * The `now` default is the real clock, so unit tests pin it to a fixed
 * date. The `now` guard matches {@link isOverdue} — `null`, a
 * non-Date, and an invalid Date all fail fast with
 * `invalid now: expected a valid Date`. A non-array batch, or a batch entry that is not a
 * `TaskLifecycle`, throws `invalid staleTasks: …` fail-fast, before
 * the budget check (backlog #1350, shared guard
 * {@link assertTaskInstanceBatch}): the filter reads `isTerminal`,
 * `state`, and `history`, which only a real task guarantees — a
 * `null` batch used to die as a bare `TypeError`.
 *
 *   const stale = staleTasks(allTasks, {
 *     IN_REVIEW: 7 * 24 * 3600_000, // a week
 *     OPEN: 30 * 24 * 3600_000,    // a month
 *   });
 *
 * Prefer {@link actOnStaleTasks} over acting on this list with a
 * hand-written loop: `ABANDON` (the usual stale action) is only a legal
 * event from ACCEPTED and CAPTURING, so a loop that dispatches it on
 * every stale task aborts on the first stale SUBMITTED / IN_REVIEW /
 * OPEN task. The hand-written loop is still the clearest way to see the
 * semantics:
 *
 *   for (const task of stale) {
 *     task.dispatch("ABANDON", { actor: "system" }); // or notify, not expire
 *   }
 */
export function staleTasks(
  tasks: readonly TaskLifecycle[],
  maxAgeByState: Partial<Record<TaskState, number>>,
  now: Date = new Date(),
): TaskLifecycle[] {
  assertTaskInstanceBatch("staleTasks", tasks);
  assertMaxAgeByState(maxAgeByState);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("invalid now: expected a valid Date");
  }
  const nowMs = now.getTime();
  return tasks.filter((task) => {
    if (task.isTerminal) return false;
    const maxAgeMs = maxAgeByState[task.state];
    if (maxAgeMs === undefined) return false;
    const history = task.history;
    if (history.length === 0) return false;
    // parseHistory() validates canonical ISO on every append, so this
    // parse cannot fail on entries produced by dispatch()/fromJSON().
    const enteredAt = Date.parse(history[history.length - 1]!.at);
    if (!Number.isFinite(enteredAt)) return false;
    return nowMs - enteredAt > maxAgeMs;
  });
}

/** Action {@link actOnStaleTasks} runs for each stale task. */
export type StaleTaskAction = (task: TaskLifecycle) => void;

/**
 * Per-task outcome of {@link actOnStaleTasks}.
 */
export interface StaleActionResult {
  /** The task this outcome belongs to. */
  task: TaskLifecycle;
  /** True when the action ran for this task without throwing. */
  acted: boolean;
  /** Set when the action threw; the message of the caught error. */
  error?: string;
  /**
   * Dry-run only (`actOnStaleTasks(..., { dryRun: true })`):
   * whether the live run would attempt this task — true exactly
   * when the task is in the `staleTasks()` selection. The executor
   * cannot predict whether the action would succeed (the default
   * ABANDON dispatch is illegal from SUBMITTED, IN_REVIEW and
   * OPEN, and an arbitrary caller-supplied action can throw for
   * its own reasons), so `wouldAct` answers only "selected",
   * never "would succeed" — unlike `expireOverdueTasks`, whose
   * fixed EXPIRE action lets the dry run predict the outcome.
   * Present only on dry-run results; the live run reports the
   * actual outcome via `acted` instead, and leaves this absent.
   */
  wouldAct?: boolean;
  /**
   * The audit entry the successful action appended — a frozen,
   * detached copy of the task's last history entry, so a stale-patrol
   * report can cite it (task id, from/to state, timestamp) without
   * re-reading `task.history`. Present only when the action ran
   * successfully AND appended to the history (the default ABANDON
   * dispatch does; a notify-only custom action does not). Failed
   * actions leave this absent.
   */
  entry?: TaskHistoryEntry;
}

/**
 * Watchdog executor: run an action for every task {@link staleTasks}
 * selects, and report the per-task outcome.
 *
 * This exists because a hand-written loop over `staleTasks()` has the
 * same trap {@link expireOverdueTasks} fixed for `expiredTasks()`:
 * `staleTasks()` only checks dwell time and the terminal flag, but the
 * usual stale action — `dispatch("ABANDON", { actor: "system" })`, the
 * default here — is not a legal event from every non-terminal state.
 * `ABANDON` edges exist only on ACCEPTED and CAPTURING, so a stale
 * SUBMITTED, IN_REVIEW or OPEN task throws
 * `invalid transition: ABANDON from SUBMITTED` (etc.), aborting a naive
 * loop on the first such task and leaving the rest of the batch
 * unprocessed. This executor catches the error per task
 * (`acted: false, error: <message>`) and keeps going, so one
 * unactionable task never blocks the rest of the batch.
 *
 * Only stale tasks are attempted; the result has one entry per
 * attempted task, in batch order. Non-stale and terminal tasks are
 * untouched and produce no entry. Successful outcomes also carry
 * `entry` — a frozen, detached copy of the audit entry the action
 * appended — when the action actually grew the history (the default
 * ABANDON dispatch does); a notify-only custom action appends
 * nothing, so its successful outcomes omit `entry`, and failed
 * actions omit it as well. Pass a custom `action` to do
 * something other than abandon — e.g. notify-only paging that leaves
 * the task in its current state:
 *
 *   actOnStaleTasks(tasks, (t) => pageOnCall(t.id), budgets);
 *
 * Configuration is validated fail-fast before any action runs:
 * an invalid `maxAgeByState` or `now` (via `staleTasks()`) or a
 * non-function `action` throws and no task is touched. The `now`
 * default is the real clock, so unit tests pin it.
 *
 * The optional `at` pins the default ABANDON dispatch's audit
 * timestamp — a `Date` (normalized with `toISOString()`) or a
 * canonical ISO-8601 string — so deterministic replays get
 * deterministic watchdog entries instead of wall-clock stamps.
 * Omitted, the pin stays the screening `now` (the #552 semantic,
 * mirrored from {@link expireOverdueTasks}): every entry in the
 * batch carries the same instant as the screening decision, so a
 * caller replaying a batch at a fixed `now` needs no `at` pin at
 * all to stay deterministic — an explicit pin still wins when one
 * is passed. A custom `action` manages its own timestamps: the
 * executor cannot stamp a dispatch it does not make, so `at` is
 * ignored when one is passed (it is still validated fail-fast, so
 * a bad pin is never silently accepted). An `at` earlier than a
 * task's last history entry trips dispatch's non-decreasing-timestamp
 * check and lands as a per-task `{ acted: false, error }` — the
 * batch continues. An invalid `at` throws `invalid at: …` before
 * any action runs.
 *
 * Dry run (`opts.dryRun: true`): the safe rehearsal port for an
 * operator about to run a stale-task sweep — the executor screens
 * the same set, in the same order, but calls nothing: no state
 * change, no history append, no subscription notification. Each
 * result carries `wouldAct: true` (the task is in the stale
 * selection) with `acted: false` and no `error`/`entry`; an action
 * that would have thrown is never invoked, so a dry run never
 * throws for an action's sake. The same batch can immediately be
 * acted on for real. `at` is still validated fail-fast in a dry
 * run, so a bad pin is never silently accepted. Illegal `opts`
 * throw fail-fast, before any screening or action. This mirrors
 * the sibling escrow `actOnStaleEscrows` dry-run port (backlog
 * #1083) — same trailing `opts`, same `wouldAct` semantics, so a
 * caller rehearsing a sweep across both repos reads one contract.
 */
export interface ActOnStaleTasksOptions {
  /**
   * Dry run: predict instead of acting. When true, the executor
   * selects the same stale tasks but calls the action for none
   * of them, and returns one `{ task, acted: false, wouldAct:
   * true }` result per selected task. `acted` is false
   * throughout a dry run and `error`/`entry` are never present.
   * Illegal values fail fast (`opts` must be an object, `dryRun`
   * must be a boolean).
   */
  dryRun?: boolean;
}

export function actOnStaleTasks(
  tasks: readonly TaskLifecycle[],
  action: StaleTaskAction | undefined,
  maxAgeByState: Partial<Record<TaskState, number>>,
  now: Date = new Date(),
  at?: Date | string,
  opts?: ActOnStaleTasksOptions,
): StaleActionResult[] {
  if (opts !== undefined) {
    if (typeof opts !== "object" || opts === null || Array.isArray(opts)) {
      throw new Error(
        "invalid actOnStaleTasks options: opts must be an object",
      );
    }
    if (opts.dryRun !== undefined && typeof opts.dryRun !== "boolean") {
      throw new Error(
        `invalid actOnStaleTasks options: dryRun must be a boolean, got ${JSON.stringify(opts.dryRun)}`,
      );
    }
  }
  if (action !== undefined && typeof action !== "function") {
    throw new Error("invalid action: expected a function (task) => void");
  }
  // Fail fast on a bad `at` before screening or acting on anything:
  // a malformed pin must never half-stamp a batch. A custom action
  // manages its own timestamps, so `at` only stamps the default
  // ABANDON dispatch below. The pin is validated in a dry run too:
  // the dry run screens the same batch, so a bad pin is rejected
  // before any result is produced.
  const atOpt = resolveWatchdogAt(at);
  // staleTasks() validates maxAgeByState and now fail-fast, before any
  // action runs.
  const selected = staleTasks(tasks, maxAgeByState, now);
  // Omitted, the pin stays the screening `now` (the #552 semantic,
  // mirrored from `expireOverdueTasks`): the audit entry carries the
  // same instant as the screening decision, so a caller replaying a
  // batch at a fixed `now` gets deterministic entries instead of a
  // wall-clock stamp. Resolved after screening: `now` was validated
  // fail-fast by `staleTasks()`, so this toISOString() cannot throw a
  // bare RangeError for an invalid `now`.
  const atIso = atOpt ?? now.toISOString();
  const run: StaleTaskAction =
    action ??
    ((task) => task.dispatch("ABANDON", { actor: "system", at: atIso }));
  if (opts?.dryRun === true) {
    return selected.map((task) => ({ task, acted: false, wouldAct: true }));
  }
  return selected.map((task) => {
    // History is append-only, so growth across the action is exactly
    // "the action appended an audit entry". The history getter returns
    // frozen detached copies, so the last entry is already the
    // immutable audit record of the action — same pattern as
    // expireOverdueTasks().
    const before = task.history.length;
    try {
      run(task);
      const history = task.history;
      return history.length > before
        ? { task, acted: true, entry: history[history.length - 1]! }
        : { task, acted: true };
    } catch (err) {
      return {
        task,
        acted: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

/**
 * Settlement predicate: whether a task's settlement is complete — the
 * task is `PAID` and its last `PAYOUT_COMPLETE` entry carries both a
 * `payoutRef` and a `payoutAmount`.
 *
 * This is the single source of truth for the settlement-complete
 * screen that {@link unreconciledPayouts} and {@link reconcilePayouts}
 * used to hand-write inline in two places: the same three conditions,
 * spelled twice, with nothing stopping them drifting apart. Both
 * helpers now call this function, so the screen has exactly one
 * definition.
 *
 * The check reads the last `PAYOUT_COMPLETE` entry (the one that
 * moved the task to `PAID`), not `REQUEST_PAYOUT`: a reference on the
 * request but none on the completion still means the settlement
 * itself is unevidenced. An amount of 0 still counts as recorded (a
 * zero-value settlement is still a settlement, the same rule the
 * `requirePayoutAmount` gate uses); only `undefined` is missing. A
 * `PAID` task with no `PAYOUT_COMPLETE` entry at all is not complete
 * — it cannot arise through the validated construction paths
 * (dispatch/fromJSON/fromHistory all guarantee the entry), but if it
 * ever did, missing completion evidence is exactly what
 * {@link unreconciledPayouts} flags, not silently passes, so the
 * predicate aligns with that screen rather than with the state alone.
 *
 * Strict variant: `isSettlementComplete(task, { exact: true })` (see
 * {@link IsSettlementCompleteOptions}) additionally requires the
 * cumulative settled amount — every `PARTIAL_PAYOUT` installment plus
 * the final `PAYOUT_COMPLETE` amount (backlog #1635) — to equal the
 * quote on the last `ACCEPT` entry in integer minor units — the
 * read-side counterpart to the `requireExactPayout` dispatch gate. A
 * task whose last `ACCEPT` entry carries no quote can never be
 * exactly complete (there is nothing to compare the settlement
 * against), so it reports `false` even though the default call
 * reports `true`. The default stays presence-only: an under- or
 * overpayment is still "complete" until a caller asks for exactness,
 * so `unreconciledPayouts()` (which calls this predicate without
 * options) keeps its existing population. Note the presence check
 * itself is unchanged: it still reads the completion entry only —
 * installments alone, without a `PAYOUT_COMPLETE` entry carrying
 * both fields, never make a task complete.
 *
 * Pure: reads the task, never mutates or dispatches.
 *
 * Shape guard (backlog #1362): a task that is not a task-shaped
 * object — a string `id`, a string `state`, and an array `history` —
 * throws `invalid isSettlementComplete: task must be a
 * TaskLifecycle` fail-fast (shared guard {@link assertTask}, the
 * same one {@link payoutMismatch} uses), instead of dying as a bare
 * `TypeError` reading `state`. A history entry that is not an object
 * throws `invalid isSettlementComplete: entry[N]: …` naming the
 * offending index, the same `entry[N]` convention
 * {@link verifyHistoryChain} uses. The guard is a shape check, not
 * `instanceof TaskLifecycle`, so the #893 defensive stand-in — a
 * PAID task with no `PAYOUT_COMPLETE` entry at all — still passes.
 * {@link unreconciledPayouts} and {@link reconcilePayouts} inherit
 * both guards through this shared predicate: their own batch guards
 * check only the task shape, and the entry scan here is the one
 * place the history is walked.
 */
/** Options for {@link isSettlementComplete}. */
export interface IsSettlementCompleteOptions {
  /**
   * When `true`, the task is only complete when the cumulative settled
   * amount — every `PARTIAL_PAYOUT` installment plus the final
   * `PAYOUT_COMPLETE` amount (backlog #1635) — equals the quoted
   * amount in integer minor units ({@link toMinorUnits}) — the
   * read-side counterpart to the `requireExactPayout` dispatch gate.
   * A task with no quote on its last `ACCEPT` entry can never be
   * exactly complete (there is nothing to compare the settlement
   * against), so it reports `false`. Default `false`: presence of
   * both fields is enough, exactly as before.
   */
  exact?: boolean;
}

export function isSettlementComplete(
  task: TaskLifecycle,
  opts?: IsSettlementCompleteOptions,
): boolean {
  assertTask(task, "isSettlementComplete");
  if (opts !== undefined) {
    if (typeof opts !== "object" || opts === null || Array.isArray(opts)) {
      throw new Error("invalid isSettlementComplete: opts must be an object");
    }
    if (opts.exact !== undefined && typeof opts.exact !== "boolean") {
      throw new Error(
        `invalid isSettlementComplete: exact must be a boolean, got ${String(opts.exact)}`,
      );
    }
  }
  if (task.state !== "PAID") return false;
  let complete: TaskHistoryEntry | undefined;
  let quoted: number | undefined;
  for (let i = 0; i < task.history.length; i++) {
    const entry = task.history[i];
    if (!isRecord(entry)) {
      throw new Error(
        `invalid isSettlementComplete: entry[${i}]: history entry must be an object, got ${entry === null ? "null" : typeof entry}`,
      );
    }
    if (entry.event === "PAYOUT_COMPLETE") {
      complete = entry as unknown as TaskHistoryEntry;
    }
    if (entry.event === "ACCEPT") {
      quoted = entry.quotedAmount;
    }
  }
  if (complete === undefined) return false;
  if (
    complete.payoutRef === undefined ||
    complete.payoutAmount === undefined
  ) {
    return false;
  }
  if (opts?.exact === true) {
    if (quoted === undefined) return false;
    // Cumulative settled amount (backlog #1635): every PARTIAL_PAYOUT
    // installment plus the final PAYOUT_COMPLETE amount. Without
    // installments this is exactly the completion entry's amount.
    const paidMinorUnits = cumulativePaidMinorUnits(task.history);
    if (paidMinorUnits === undefined) return false;
    return paidMinorUnits === toMinorUnits(quoted);
  }
  return true;
}

/**
 * Reconciliation helper: from a batch of tasks, return the ones whose
 * settlement lacks external payment evidence — currently PAID, but the
 * `PAYOUT_COMPLETE` audit entry carries no `payoutRef` or no
 * `payoutAmount`.
 *
 * This is the reconciliation tooling the `dispatch()` docs point at: a
 * `PAYOUT_COMPLETE` without a `payoutRef` or without a `payoutAmount`
 * is legal (advisory only — the library cannot verify whether an
 * external payment really happened), so finance ops need a one-liner
 * to find the tasks that still need chasing:
 *
 *   for (const task of unreconciledPayouts(allTasks)) {
 *     alertFinance(task.id, "paid but settlement evidence incomplete");
 *   }
 *
 * The check looks at the `PAYOUT_COMPLETE` entry (the one that moved the
 * task to PAID), not the `REQUEST_PAYOUT` entry: a reference on the
 * request but none on the completion still means the settlement itself
 * is unevidenced. It checks both fields: a reference without a settled
 * amount cannot be checked against a ledger by amount, and an amount
 * without a reference cannot be paired to a transfer at all — either
 * gap leaves the settlement unreconciled. An amount of 0 still counts
 * as recorded (a zero-value settlement is still a settlement, the same
 * rule the `requirePayoutAmount` gate uses); only `undefined` is
 * missing. Defensive: a PAID task with no `PAYOUT_COMPLETE` entry
 * at all is also returned — it cannot arise through the validated
 * construction paths (dispatch/fromJSON/fromHistory all guarantee the
 * entry), but if it ever did, missing completion evidence is exactly
 * what reconciliation should flag, not silently pass.
 *
 * Pure: reads the tasks, never mutates or dispatches. An empty input
 * returns an empty array. A non-array batch, or a batch entry that is
 * not task-shaped, throws `invalid unreconciledPayouts: …`
 * fail-fast (backlog #1342, shape guard {@link assertTaskBatch},
 * the same guard as the other settlement readers, backlog #1341):
 * a `null` batch used to die as a bare `TypeError` reading `filter`,
 * and a `[null]` batch died reading `state`. The guard is a shape
 * check, not `instanceof TaskLifecycle`, so the #893 defensive
 * stand-in — a PAID task with no `PAYOUT_COMPLETE` entry at all —
 * still passes. The screen itself is {@link isSettlementComplete}:
 * this helper returns the `PAID` tasks for which that predicate is false.
 */
export function unreconciledPayouts(
  tasks: readonly TaskLifecycle[],
): TaskLifecycle[] {
  assertTaskBatch(tasks, "unreconciledPayouts");
  return tasks.filter(
    (task) => task.state === "PAID" && !isSettlementComplete(task),
  );
}

/** One unreconciled payout together with its age, as returned by {@link payoutAging}. */
export interface PayoutAgingEntry {
  /** Task id of the unreconciled PAID task. */
  id: string;
  /**
   * Whole days from the `PAYOUT_COMPLETE` entry to `now` (floor of the
   * exact age). A completion timestamp in the future — clock skew, not
   * a real age — counts as 0 days, never negative.
   */
  ageDays: number;
}

/** An unreconciled payout with no usable completion timestamp, as returned by {@link payoutAging}. */
export interface UnknownPayoutAgingEntry {
  /** Task id of the unreconciled PAID task. */
  id: string;
}

/** The four-way result of {@link payoutAging}, in input order within each bucket. */
export interface PayoutAgingResult {
  /** Age under 7 whole days (`ageDays < 7`). */
  under7Days: PayoutAgingEntry[];
  /** Age from 7 up to (not including) 30 whole days (`7 <= ageDays < 30`). */
  days7To30: PayoutAgingEntry[];
  /** Age of 30 whole days or more (`ageDays >= 30`). */
  over30Days: PayoutAgingEntry[];
  /** No `PAYOUT_COMPLETE` entry (or no parseable timestamp on it): aged by nothing, dropped by nothing. */
  unknown: UnknownPayoutAgingEntry[];
}

/**
 * Aging helper: from a batch of tasks, bucket the
 * {@link unreconciledPayouts} population by how long its settlement has
 * sat unevidenced — the "how overdue is the chase" answer the bare
 * screen does not give, so finance ops can triage by staleness instead
 * of hand-computing a time difference per task with an ad-hoc origin.
 *
 * The age origin is fixed, not caller-chosen: the `PAYOUT_COMPLETE`
 * entry's `at` timestamp (the last such entry when a history carries
 * more than one, mirroring the entry {@link unreconciledPayouts}
 * reads). Buckets are on whole days, with pinned endpoints: exactly 7
 * days lands in `days7To30`, exactly 30 days lands in `over30Days`.
 * A task in the unreconciled population with no `PAYOUT_COMPLETE`
 * entry at all — unreachable through the validated construction paths,
 * but exactly what the screen's defensive branch flags — goes to
 * `unknown` rather than being silently dropped, as does a completion
 * entry whose timestamp does not parse. Reconciled tasks (a reference
 * and a settled amount on the completion entry) and non-PAID tasks
 * never appear in any bucket: this ages the unreconciled population
 * only, it does not re-screen the batch.
 *
 * Pure: reads the tasks, never mutates or dispatches. An invalid
 * `now` fails fast instead of returning an empty result. The `now`
 * default is the real clock, so unit tests pin it to a fixed date.
 * The batch guard is inherited from {@link unreconciledPayouts}
 * (backlog #1342): a non-array batch, or a non-task entry, throws
 * the same `invalid unreconciledPayouts: …` error — no duplicate
 * guard here. The `now` leg is NOT inherited: this function reads
 * `now.getTime()` before it calls `unreconciledPayouts(tasks)`, so
 * it carries its own front guard, word-for-word the same as
 * {@link isOverdue} (backlog #1393, correcting #1342's blanket
 * inheritance claim, which only covered the batch leg). Guard order
 * is `now` first, batch second: a bad clock is never masked by a
 * bad batch.
 *
 *   const aging = payoutAging(allTasks, now);
 *   // chase over30Days first, then days7To30, then under7Days
 */
export function payoutAging(
  tasks: readonly TaskLifecycle[],
  now: Date = new Date(),
): PayoutAgingResult {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("invalid now: expected a valid Date");
  }
  const nowMs = now.getTime();
  const DAY_MS = 24 * 60 * 60 * 1000;
  const result: PayoutAgingResult = {
    under7Days: [],
    days7To30: [],
    over30Days: [],
    unknown: [],
  };
  for (const task of unreconciledPayouts(tasks)) {
    let complete: TaskHistoryEntry | undefined;
    for (const entry of task.history) {
      if (entry.event === "PAYOUT_COMPLETE") complete = entry;
    }
    if (complete === undefined) {
      result.unknown.push({ id: task.id });
      continue;
    }
    const completedMs = Date.parse(complete.at);
    if (!Number.isFinite(completedMs)) {
      result.unknown.push({ id: task.id });
      continue;
    }
    const ageDays = Math.max(
      0,
      Math.floor((nowMs - completedMs) / DAY_MS),
    );
    const entry: PayoutAgingEntry = { id: task.id, ageDays };
    if (ageDays < 7) result.under7Days.push(entry);
    else if (ageDays < 30) result.days7To30.push(entry);
    else result.over30Days.push(entry);
  }
  return result;
}

/**
 * Exact decimal minor-unit count of a finite number, as a `BigInt`
 * (backlog #1404).
 *
 * `String(amount)` is the shortest decimal that round-trips to the
 * same double, so parsing it recovers the decimal value the caller
 * meant (`19.99`, not `19.989999999999998`): the `Math.round(amount
 * * 100)` this replaces read the binary double instead, so `1.005 *
 * 100` came out `100.49999999999999` and rounded down to `100` cents,
 * and `37.785` lost a cent the same way (`3778` instead of `3779`).
 * The conversion is done in integer arithmetic (`BigInt`), never
 * through a float multiply, so no binary-float dust can move a value
 * across a half-cent boundary. Rounding is to the nearest cent with
 * ties rounding half away from zero (round half up in magnitude):
 * `10.005` → `1001`, `-10.005` → `-1001`. The old rule followed
 * `Math.round` (toward +Infinity), which rounded a negative tie
 * toward zero (`-10.005` → `-1000`): a negative half-cent came out
 * a cent short of its positive mirror, so `toMinorUnits(-x)` was
 * not `-toMinorUnits(x)` at exact ties. The new rule is
 * sign-symmetric by construction — the magnitude is computed on the
 * unsigned digits and the sign is only applied at the end — so a
 * payout and its refund mirror each other to the cent. A zero result
 * is always `0n`, never `-0n`.
 *
 * `String()` of a finite double is always plain or scientific decimal
 * notation, so the regex below cannot fail on a finite input; the
 * throw is a loud guard, not a reachable branch.
 */
function decimalMinorUnits(amount: number): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(
    String(amount),
  );
  if (match === null) {
    throw new Error(
      `minor units conversion overflowed: cannot represent ${String(amount)} as a decimal amount`,
    );
  }
  const negative = match[1] === "-";
  const fracPart = match[3] ?? "";
  const exponent = match[4] === undefined ? 0 : Number(match[4]);
  // Value = digits * 10^(exponent - fracDigits); minor units
  // multiply by 100, so the shift gains 2.
  const digits = BigInt(match[2] + fracPart);
  const shift = exponent - fracPart.length + 2;
  let minor: bigint;
  if (shift >= 0) {
    minor = digits * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    // Round to nearest; on an exact tie round half away from zero
    // (round half up in magnitude): a positive tie rounds up and a
    // negative tie rounds down, so 1000.5 becomes 1001 and -1000.5
    // becomes -1001. The digits here are unsigned, so the tie test
    // is the same on both signs; the sign is applied at the end.
    const twiceRemainder = remainder * 2n;
    const roundUp = twiceRemainder >= divisor;
    minor = roundUp ? quotient + 1n : quotient;
  }
  return negative ? -minor : minor;
}

/**
 * Convert a major-unit amount to integer minor units (cents), rounding
 * to the nearest cent. This is the single conversion the money helpers
 * use: amounts `dispatch()` writes are guaranteed to be exactly
 * representable in minor units (see {@link DispatchOptions}), so for
 * them the conversion is exact; for a legacy amount read from an old
 * snapshot (sub-cent precision, see {@link TaskHistoryEntry.payoutAmount})
 * it rounds to the nearest cent per entry, never at the batch total.
 *
 * The rounding is decimal-exact (backlog #1404): the amount is read
 * as the shortest decimal that round-trips to it (`String(amount)`),
 * then converted in integer arithmetic, so `1.005` is exactly `101`
 * cents and `37.785` exactly `3779` — the old `Math.round(amount *
 * 100)` read the binary double and lost a cent on both (`100` and
 * `3778`). Ties round half away from zero (round half up in
 * magnitude): `10.005` → `1001`, `-10.005` → `-1001`; the converter
 * is sign-symmetric (`toMinorUnits(-x) === -toMinorUnits(x)` for
 * every finite `x`). A zero result is always `0`, never `-0`.
 *
 * Finite-only: a non-finite input (NaN, ±Infinity) is a caller error,
 * and a finite input whose minor-unit product overflows the double
 * range (`1e308` → `Infinity` cents) is rejected too — either way the
 * converter throws `minor units conversion overflowed: …` instead of
 * handing a silent `Infinity` downstream. `parseHistory`'s legacy
 * acceptance is deliberately untouched: an old log carrying `1e308`
 * still parses; only converting or summing it fails, loudly.
 *
 * Safe-integer-only (backlog #1423): a finite input whose minor-unit
 * count is not a safe integer (`90071992547409.93` → `9007199254740994`
 * cents, past `Number.MAX_SAFE_INTEGER`) is rejected the same way.
 * The `Number(...)` cast of the exact `BigInt` count silently rounds
 * past the safe range, so without this check a live task could hold
 * an amount no integer-cent sum can represent exactly — and two such
 * entries could add up to a wrong-but-finite batch total. The check
 * itself is inclusive (`Number.isSafeInteger`, so an exact
 * `MAX_SAFE_INTEGER` count would pass); in practice no double input
 * reaches exactly that count — the nearest reachable values are
 * `90071992547409.91` → `9007199254740990` cents (passes) and
 * `90071992547409.92` → `9007199254740992` cents (throws) — because
 * the shortest decimal of the doubles in between collapses to one
 * decimal place. The converter's boundary is therefore the safe
 * range itself, not a particular amount.
 */
export function toMinorUnits(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new Error(
      `minor units conversion overflowed: amount must be a finite number, got ${String(amount)}`,
    );
  }
  const minorUnits = Number(decimalMinorUnits(amount));
  if (!Number.isFinite(minorUnits)) {
    throw new Error(
      `minor units conversion overflowed: ${String(amount)} is too large to represent in minor units`,
    );
  }
  if (!Number.isSafeInteger(minorUnits)) {
    throw new Error(
      `minor units conversion overflowed: ${String(amount)} exceeds Number.MAX_SAFE_INTEGER in minor units`,
    );
  }
  return minorUnits;
}

/**
 * Convert integer minor units (cents) back to a major-unit amount. The
 * input must be an integer — a fractional "minor unit" is a caller
 * error, not a representable amount — so anything else throws.
 */
export function fromMinorUnits(minorUnits: number): number {
  if (!Number.isInteger(minorUnits)) {
    throw new Error(
      `minor units must be an integer, got ${String(minorUnits)}`,
    );
  }
  return minorUnits / 100;
}

/**
 * Format integer minor units (cents) as a fixed two-decimal string for
 * display on statements and reconciliation output: `10098` becomes
 * `"100.98"`, `0` becomes `"0.00"`, and a negative amount keeps its
 * leading minus (`-100` becomes `"-1.00"`). The format is deliberately
 * bare — exactly two decimal places, no thousands separator, no
 * currency symbol — because the currency is the caller's context (the
 * same no-currency convention as {@link toMinorUnits}), and a bare
 * string keeps statement text stable across callers instead of each
 * one inventing its own decimal/separator convention.
 *
 * The input must be an integer, with the same error as
 * {@link fromMinorUnits}; a fractional "minor unit" is a caller error,
 * not a representable amount. The split is done in integer arithmetic
 * (`whole = (abs - cents) / 100`), never through a float division
 * followed by rounding, so large amounts (including
 * `Number.MAX_SAFE_INTEGER`) format exactly, with no precision drift.
 */
export function formatMinorUnits(minorUnits: number): string {
  if (!Number.isInteger(minorUnits)) {
    throw new Error(
      `minor units must be an integer, got ${String(minorUnits)}`,
    );
  }
  const sign = minorUnits < 0 ? "-" : "";
  const abs = Math.abs(minorUnits);
  const cents = abs % 100;
  const whole = (abs - cents) / 100;
  return `${sign}${whole}.${String(cents).padStart(2, "0")}`;
}

/**
 * Parse a strict decimal amount string into integer minor units
 * (cents): `"12.34"` becomes `1234`, `"-0.50"` becomes `-50`. This is
 * the string counterpart to {@link toMinorUnits} for reconciliation
 * and CSV-import callers, who receive amounts as text and previously
 * had to go through `Number()` first — a step that silently accepted
 * `"12.345"` (sub-cent, then rounded by the converter), `"1,234.56"`
 * (thousands separator), and `"1.2e3"` (scientific notation) with no
 * single answer for any of them.
 *
 * The grammar is deliberately narrow: an optional minus sign, at
 * least one digit, and an optional fraction of one or two digits.
 * Surrounding whitespace is trimmed; anything else fails fast —
 * thousands separators, scientific notation, a leading `+`, a bare
 * decimal point (`".5"`), a trailing point (`"12."`), internal
 * whitespace, or any other impurity. An empty (or whitespace-only)
 * string and a non-string input fail fast too. The conversion itself
 * is exact integer arithmetic (via `BigInt`), never a float
 * multiply-and-round, so `"0.29"` is exactly `29` and a value whose
 * minor units exceed `Number.MAX_SAFE_INTEGER` throws instead of
 * returning a rounded-off integer. A zero result is always `0`,
 * never `-0`, so `parseMinorUnits("-0.00") === 0`.
 *
 * Round-trip: `parseMinorUnits(formatMinorUnits(n)) === n` for every
 * integer `n` in the safe range, including negatives.
 */
export function parseMinorUnits(text: string): number {
  if (typeof text !== "string") {
    throw new Error(
      `invalid minor units amount: expected a string, got ${JSON.stringify(text)}`,
    );
  }
  const trimmed = text.trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (match === null) {
    throw new Error(
      `invalid minor units amount: ${JSON.stringify(text)} is not a strict decimal amount (optional minus, at most 2 decimal places, no thousands separator, no scientific notation)`,
    );
  }
  const fraction = (match[3] ?? "").padEnd(2, "0");
  const total =
    BigInt(match[2]!) * 100n + BigInt(fraction === "" ? "0" : fraction);
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error(
      `minor units conversion overflowed: ${JSON.stringify(text)} is too large to represent in minor units`,
    );
  }
  const minorUnits = Number(total);
  if (minorUnits === 0) return 0;
  return match[1] === "-" ? -minorUnits : minorUnits;
}

/**
 * Single-task form of {@link assertTaskInstanceBatch} (backlog #1371):
 * the task must be a `TaskLifecycle`, checked with `instanceof`, not
 * a shape scan. The single-task readers call `task.getSlaDeadline()`
 * (and read `state` / `isTerminal`), which only a real task
 * guarantees — a shape-only stand-in passes a property scan and
 * still dies at the method call, so the `instanceof` trade-off is
 * the same as the batch guard's (see {@link expiredTasks}).
 */
function assertTaskInstance(fnName: string, task: unknown): void {
  if (!(task instanceof TaskLifecycle)) {
    throw new Error(
      `invalid ${fnName}: task must be a TaskLifecycle, got ${task === null ? "null" : typeof task}`,
    );
  }
}

/**
 * Shared batch guard for the batch selectors that need real instances
 * ({@link expiredTasks}, {@link tasksByFilters}): the batch must be
 * an array, and every entry must be a `TaskLifecycle` — checked with
 * `instanceof`, not a shape scan, following escrow's
 * `assertEscrowBatch` (backlog #1340). The selectors read `state`,
 * `history`, `isTerminal`, and `getSlaDeadline()`, which only a real
 * `TaskLifecycle` guarantees: `expiredTasks` (and the `overdue` axis
 * of `tasksByFilters`) calls `isOverdue`, which dies as a bare
 * `TypeError` on a shape-only stand-in. No caller in this repo
 * (tests included) passes a plain-object stand-in to either
 * selector. `unreconciledPayouts` deliberately does NOT use this
 * guard: it reads only `state` and `history` (via
 * {@link isSettlementComplete}), and the #893 defensive stand-in —
 * a PAID task with no `PAYOUT_COMPLETE` entry at all — flows
 * through it (and {@link payoutAging}), so it uses the shape guard
 * {@link assertTaskBatch} instead, like the other settlement
 * readers (backlog #1341). The guard runs first, before any
 * filter-parameter validation, so a malformed batch is never masked
 * by (or mistaken for) a bad filter value. {@link expireOverdueTasks}
 * inherits the guard through the funnel it screens with
 * ({@link expiredTasks}) (backlog #1342).
 */
function assertTaskInstanceBatch(
  fnName: string,
  tasks: readonly TaskLifecycle[],
): void {
  if (!Array.isArray(tasks)) {
    throw new Error(
      `invalid ${fnName}: tasks must be an array, got ${tasks === null ? "null" : typeof tasks}`,
    );
  }
  for (let i = 0; i < tasks.length; i++) {
    if (!(tasks[i] instanceof TaskLifecycle)) {
      throw new Error(
        `invalid ${fnName}: tasks[${i}] must be a TaskLifecycle, got ${tasks[i] === null ? "null" : typeof tasks[i]}`,
      );
    }
  }
}

/**
 * Shared shape guard for the settlement read helpers
 * ({@link totalPaidOut}, {@link totalQuoted}, {@link payoutMismatch}):
 * a batch must be an array, and every entry must be a task-shaped
 * object — a string `id`, a string `state`, and an array `history` —
 * or it throws naming the first offending index. The guard is a shape
 * check, not `instanceof TaskLifecycle`, following
 * {@link reconcilePayouts} (backlog #1337): the codebase deliberately
 * passes defensive stand-ins shaped like a task (a PAID task with no
 * `PAYOUT_COMPLETE` entry at all, backlog #893), and those must keep
 * passing. The three legs are all required: the readers below touch
 * `state` and `history`, and an entry missing the `id` leg would be
 * indistinguishable from a task the caller meant to reconcile — the
 * same reasoning that made `reconcilePayouts` reject an id-only
 * object instead of letting it slip through as "nothing to
 * reconcile". Checked before any figure is read, so the shape error
 * is the one the caller sees even when the batch also carries an
 * overflowing amount.
 */
function assertTaskBatch(
  tasks: unknown,
  fnName: string,
): asserts tasks is readonly TaskLifecycle[] {
  if (!Array.isArray(tasks)) {
    throw new Error(`invalid ${fnName}: tasks must be an array`);
  }
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    if (
      task === null ||
      typeof task !== "object" ||
      typeof (task as TaskLifecycle).id !== "string" ||
      typeof (task as TaskLifecycle).state !== "string" ||
      !Array.isArray((task as TaskLifecycle).history)
    ) {
      throw new Error(
        `invalid ${fnName}: tasks[${i}] must be a task object with a string id, string state, and array history, got ${JSON.stringify(task)}`,
      );
    }
  }
}

/**
 * Single-task form of {@link assertTaskBatch}, for
 * {@link payoutMismatch}: a non-object task, or one missing the
 * string `id` / string `state` / array `history` legs, is a caller
 * bug — without the guard a `null` task died as a bare `TypeError`
 * and a plain `{}` silently answered `undefined` ("no mismatch to
 * report" for a task that was never a task). The message names the
 * function and the expected type; the entry-level detail lives in
 * the batch guard above.
 */
function assertTask(task: unknown, fnName: string): asserts task is TaskLifecycle {
  if (
    task === null ||
    typeof task !== "object" ||
    typeof (task as TaskLifecycle).id !== "string" ||
    typeof (task as TaskLifecycle).state !== "string" ||
    !Array.isArray((task as TaskLifecycle).history)
  ) {
    throw new Error(`invalid ${fnName}: task must be a TaskLifecycle`);
  }
}

/**
 * Arbitrated split settlement, in integer cents (backlog #1541, port
 * of escrow-state-machine-ts `settleArbitrationSplitCents` minus its
 * platform-fee leg — this repo has no fee concept, so the worker leg
 * is paid in full and the remainder is refunded in full).
 *
 * Pure arithmetic, no task involved: given the quoted gross in cents
 * and the arbitrated worker share, return the division
 * `{ grossCents, workerCents, refundCents, balanced }` where
 * `refundCents = grossCents - workerCents` and `balanced` is the
 * conservation verdict (`workerCents + refundCents === grossCents`).
 * Both inputs must be safe non-negative integer cents and the worker
 * share must not exceed the gross — anything else throws a caller
 * error, fail-fast, before any figure is returned. A zero worker
 * share settles cleanly (full refund); a worker share equal to the
 * gross settles cleanly (no refund). The dispatch-side sum check in
 * `dispatch()` enforces the same arithmetic against the live quote;
 * this helper is the reusable, testable form for reporting and
 * reconciliation callers.
 */
export interface ArbitrationSplitSettlementInputsCents {
  grossCents: number;
  workerCents: number;
}

export interface ArbitrationSplitSettlementCents {
  grossCents: number;
  workerCents: number;
  refundCents: number;
  balanced: boolean;
}

export function settleArbitrationSplitCents(
  inputs: ArbitrationSplitSettlementInputsCents,
): ArbitrationSplitSettlementCents {
  if (!isRecord(inputs)) {
    throw new Error(
      `invalid settleArbitrationSplitCents: inputs must be an object { grossCents, workerCents }, got ${inputs === null ? "null" : Array.isArray(inputs) ? "array" : typeof inputs}`,
    );
  }
  for (const field of Object.keys(inputs)) {
    if (field !== "grossCents" && field !== "workerCents") {
      throw new Error(
        `invalid settleArbitrationSplitCents: inputs has unknown field "${field}"`,
      );
    }
  }
  const { grossCents, workerCents } = inputs;
  if (
    typeof grossCents !== "number" ||
    !Number.isSafeInteger(grossCents) ||
    grossCents < 0
  ) {
    throw new Error(
      `invalid settleArbitrationSplitCents: grossCents must be a non-negative safe integer number of cents, got ${JSON.stringify(grossCents)}`,
    );
  }
  if (
    typeof workerCents !== "number" ||
    !Number.isSafeInteger(workerCents) ||
    workerCents < 0
  ) {
    throw new Error(
      `invalid settleArbitrationSplitCents: workerCents must be a non-negative safe integer number of cents, got ${JSON.stringify(workerCents)}`,
    );
  }
  if (workerCents > grossCents) {
    throw new Error(
      `invalid settleArbitrationSplitCents: workerCents must not exceed grossCents, got workerCents ${workerCents} and grossCents ${grossCents}`,
    );
  }
  const refundCents = grossCents - workerCents;
  return {
    grossCents,
    workerCents,
    refundCents,
    balanced: workerCents + refundCents === grossCents,
  };
}

/**
 * Cumulative settled amount recorded on a task's audit history, in
 * integer minor units ({@link toMinorUnits}): every `PARTIAL_PAYOUT`
 * installment's `payoutAmount` plus the final `PAYOUT_COMPLETE`
 * amount, when present (backlog #1635). A task with no installment
 * and no completion entry returns `undefined` — "nothing settled
 * yet" — so callers can tell "no payment recorded" from a recorded
 * zero. There is at most one `PAYOUT_COMPLETE` entry (PAID is
 * terminal), so the last-wins reading the older readers used is
 * the same value this sum returns when no installments exist; the
 * sum only changes the answer once installments are recorded.
 *
 * Amounts are summed in minor units, so no binary-float error can
 * accumulate across installments. A legacy sub-cent amount rounds
 * per entry through {@link toMinorUnits}, the same rule the readers
 * already applied to the single completion entry; a legacy giant
 * whose conversion overflows throws `minor units conversion
 * overflowed: …` fail-fast, the same converter contract the
 * readers rely on.
 */
function cumulativePaidMinorUnits(
  history: readonly TaskHistoryEntry[],
): number | undefined {
  let paid: number | undefined;
  for (const entry of history) {
    if (
      (entry.event === "PARTIAL_PAYOUT" ||
        entry.event === "PAYOUT_COMPLETE") &&
      entry.payoutAmount !== undefined
    ) {
      paid = (paid ?? 0) + toMinorUnits(entry.payoutAmount);
    }
  }
  return paid;
}

/**
 * Reconciliation helper: sum the actual settled payout amounts across a
 * batch of `PAID` tasks. For each task it reads the cumulative settled
 * amount — every `PARTIAL_PAYOUT` installment plus the `PAYOUT_COMPLETE`
 * amount (see {@link DispatchOptions}) — and accumulates the sum in
 * integer minor units ({@link toMinorUnits}), returning the total in
 * major units — so no binary-float error can accumulate across the
 * batch, however many tasks it holds (the same money convention as the
 * sibling escrow-state-machine-ts, applied per entry instead of once
 * at the total). Without installments the cumulative amount is exactly
 * the completion entry's amount, so the no-installment behavior is
 * unchanged.
 *
 * Honest accounting rules, all deliberate:
 *  - only `PAID` tasks contribute; in-flight or otherwise-terminated
 *    tasks are ignored;
 *  - a `PAID` task whose `PAYOUT_COMPLETE` entry carries no `payoutAmount`
 *    contributes 0 — the library cannot observe the external payment, so
 *    this sums only what was recorded, not what was owed;
 *  - per-entry amounts are stored verbatim after `dispatch()` validates
 *    them as minor-unit amounts (at most 2 decimal places); a legacy
 *    entry read from an old snapshot with sub-cent precision is rounded
 *    to the nearest cent per entry by {@link toMinorUnits} (see
 *    {@link TaskHistoryEntry.payoutAmount});
 *  - empty input returns 0.
 *
 * Overflow is fail-fast, not silent: `dispatch()` cannot write a giant
 * amount (its minor-unit round-trip gate rejects it), but a legacy
 * snapshot only checks that `payoutAmount` is finite and ≥ 0, so a
 * legacy `1e308` entry rehydrates fine and its minor-unit conversion
 * overflows to `Infinity`. Summing such a value — or a batch whose
 * individually finite minor-unit amounts sum past the finite range —
 * throws `total paid out computation overflowed: inputs too large`
 * instead of returning `Infinity` and poisoning a reconciliation
 * total. The check runs after every addition, so a single overflowing
 * entry is caught at its own addition rather than only at the return,
 * and no partial total is ever returned. Since backlog #844,
 * `toMinorUnits` itself fails fast on the conversion overflow, so the
 * single-entry case is translated back into this same message here —
 * the read-side error contract is unchanged; only the accumulation
 * case still relies on the per-addition check. Since backlog #1423
 * the per-addition check is `Number.isSafeInteger`, not just finite:
 * two individually safe entries can sum past `MAX_SAFE_INTEGER`
 * minor units into a wrong-but-finite total (`90071992547409.91`
 * twice), and that accumulation-only overflow throws here too
 * instead of returning a rounded total. This changes only the
 * read side: legacy snapshots stay readable (their acceptance is
 * unchanged); only summing them fails, loudly.
 *
 * Fail-fast, before any figure is summed (backlog #1341): a
 * non-array batch throws `invalid totalPaidOut: tasks must be an
 * array`, and a non-task entry throws naming its index — a string
 * batch used to iterate its characters and silently answer 0 ("zero
 * paid out"), and a `null` entry died as a bare `TypeError`. See
 * {@link assertTaskBatch} for the shape the guard checks. Since
 * backlog #1459, a task id appearing twice in the batch also throws
 * `invalid totalPaidOut: duplicate task "<id>"` before any figure is
 * summed — the same task counted twice would double its settled
 * amount in the total; the check covers every task regardless of
 * state, mirroring {@link summarizeTaskSettlements} (#1324).
 *
 * Pure: reads the tasks, never mutates or dispatches.
 */
export function totalPaidOut(tasks: readonly TaskLifecycle[]): number {
  assertTaskBatch(tasks, "totalPaidOut");
  // A task id may appear only once in the batch (backlog #1459): the
  // same task passed twice would otherwise be counted twice and
  // double its settled amount in the total. Checked before any figure
  // is summed, so the duplicate-task error is the one the caller sees
  // even when the batch also carries an overflowing amount — and it
  // covers every task regardless of state, mirroring
  // summarizeTaskSettlements (#1324): a duplicated id is a caller
  // bug, not a total detail.
  const seenTaskIds = new Set<string>();
  for (const task of tasks) {
    if (seenTaskIds.has(task.id)) {
      throw new Error(
        `invalid totalPaidOut: duplicate task ${JSON.stringify(task.id)}`,
      );
    }
    seenTaskIds.add(task.id);
  }
  let totalMinorUnits = 0;
  for (const task of tasks) {
    if (task.state !== "PAID") continue;
    // Cumulative settled amount (backlog #1635): every PARTIAL_PAYOUT
    // installment plus the final PAYOUT_COMPLETE amount. Without
    // installments this is exactly the completion entry's amount,
    // so the no-installment behavior is unchanged.
    let entryMinorUnits: number | undefined;
    try {
      entryMinorUnits = cumulativePaidMinorUnits(task.history);
    } catch {
      // The converter fails fast on a legacy giant (backlog #844); a
      // settled entry's conversion failure is this function's own
      // overflow error, so the #838 read-side contract is unchanged.
      throw new Error("total paid out computation overflowed: inputs too large");
    }
    if (entryMinorUnits !== undefined) {
      totalMinorUnits += entryMinorUnits;
      if (!Number.isSafeInteger(totalMinorUnits)) {
        throw new Error("total paid out computation overflowed: inputs too large");
      }
    }
  }
  if (!Number.isSafeInteger(totalMinorUnits)) {
    throw new Error("total paid out computation overflowed: inputs too large");
  }
  return totalMinorUnits / 100;
}

/**
 * Reconciliation helper: sum the quoted (owed) amounts across a batch
 * of `PAID` tasks — the batch form of the owed half that
 * {@link payoutMismatch} compares per task, and the pair of
 * {@link totalPaidOut}. For each task it reads the `quotedAmount`
 * recorded on its LAST `ACCEPT` entry (the same derivation
 * {@link payoutMismatch} uses) and accumulates the sum in integer
 * minor units ({@link toMinorUnits}), returning the total in major
 * units — so no binary-float error can accumulate across the batch,
 * however many tasks it holds.
 *
 * Honest accounting rules, all deliberate, aligned with
 * {@link totalPaidOut}:
 *  - only `PAID` tasks contribute; in-flight or otherwise-terminated
 *    tasks are ignored — even one that already carries an `ACCEPT`
 *    quote. A quote is a promise, not a settlement: the batch total
 *    answers "what was owed on the tasks that actually settled", so
 *    an in-flight quote never enters it. Callers that need the
 *    in-flight owed total read each task's `ACCEPT` entry directly.
 *  - a `PAID` task whose last `ACCEPT` entry carries no `quotedAmount`
 *    contributes 0 — the library cannot observe the agreed price, so
 *    this sums only what was recorded, not what was owed in the
 *    abstract;
 *  - the quote is read from the LAST `ACCEPT` entry: a re-quoted task
 *    contributes its latest agreed price, never an earlier one. (The
 *    live state machine permits only one `ACCEPT` per task —
 *    `parseHistory` enforces the transition table — so in practice
 *    the last entry is the only entry; the scan is written
 *    last-wins so the rule stays true for any history the reader
 *    accepts.)
 *  - per-entry amounts are stored verbatim after `dispatch()`
 *    validates them as minor-unit amounts (at most 2 decimal places);
 *    a legacy entry read from an old snapshot with sub-cent precision
 *    is rounded to the nearest cent per entry by {@link toMinorUnits}
 *    (see {@link TaskHistoryEntry.quotedAmount});
 *  - empty input returns 0.
 *
 * Overflow is fail-fast, not silent, with the same shape as
 * {@link totalPaidOut}: `dispatch()` cannot write a giant amount (its
 * minor-unit round-trip gate rejects it), but a legacy snapshot only
 * checks that `quotedAmount` is finite and ≥ 0, so a legacy `1e308`
 * entry rehydrates fine and its minor-unit conversion overflows to
 * `Infinity`. Summing such a value — or a batch whose individually
 * finite minor-unit amounts sum past the finite range — throws
 * `total quoted computation overflowed: inputs too large` instead of
 * returning `Infinity` and poisoning a reconciliation total. The
 * check runs after every addition, so a single overflowing entry is
 * caught at its own addition rather than only at the return, and no
 * partial total is ever returned. Since backlog #844,
 * `toMinorUnits` itself fails fast on the conversion overflow, so the
 * single-entry case is translated back into this same message here —
 * the read-side error contract mirrors `totalPaidOut`; only the
 * accumulation case still relies on the per-addition check. Since
 * backlog #1423 the per-addition check is `Number.isSafeInteger`,
 * not just finite: two individually safe quotes can sum past
 * `MAX_SAFE_INTEGER` minor units into a wrong-but-finite total, and
 * that accumulation-only overflow throws here too. This
 * changes only the read side: legacy snapshots stay readable (their
 * acceptance is unchanged); only summing them fails, loudly.
 *
 * Together with {@link totalPaidOut} this closes the batch
 * quoted-vs-settled comparison: `totalQuoted(tasks) -
 * totalPaidOut(tasks)` is the batch's net owed-minus-settled gap.
 * That gap equals the sum of `quoted - paid` over the tasks
 * {@link mismatchedPayouts} flags — each {@link payoutMismatch}
 * `delta` is `paid - quoted`, so the batch gap is the negated sum of
 * the per-task deltas — if and only if every `PAID` task in the batch
 * carries a recorded quote. A `PAID` task with no quote contributes 0
 * to `totalQuoted` but its settled amount to `totalPaidOut`, so the
 * gap additionally absorbs that settled amount: with quoteless
 * settled tasks the gap is the negated delta sum minus the settled
 * amounts of the quoteless `PAID` tasks. The demo batch pins the
 * shape (backlog #954): gap -9849 against a -249.5 delta sum, the
 * -10098.5 difference being exactly DEMO-001's quoteless settlement.
 * Do not read the gap as a pure per-task mismatch sum on a batch that
 * may contain quoteless settled tasks.
 *
 * Fail-fast, before any figure is summed (backlog #1341): the same
 * {@link assertTaskBatch} guard as {@link totalPaidOut} — a non-array
 * batch throws `invalid totalQuoted: tasks must be an array`, and a
 * non-task entry throws naming its index. A string batch used to
 * silently answer 0 the same way. Since backlog #1459, a task id
 * appearing twice in the batch also throws
 * `invalid totalQuoted: duplicate task "<id>"` before any figure is
 * summed — the same task counted twice would double its quoted
 * amount; the check covers every task regardless of state, mirroring
 * {@link summarizeTaskSettlements} (#1324).
 *
 * Pure: reads the tasks, never mutates or dispatches.
 */
export function totalQuoted(tasks: readonly TaskLifecycle[]): number {
  assertTaskBatch(tasks, "totalQuoted");
  // Same duplicate-task pre-scan as totalPaidOut (backlog #1459):
  // the same task passed twice would otherwise be counted twice and
  // double its quoted amount in the total. Checked before any figure
  // is summed, covering every task regardless of state, mirroring
  // summarizeTaskSettlements (#1324).
  const seenTaskIds = new Set<string>();
  for (const task of tasks) {
    if (seenTaskIds.has(task.id)) {
      throw new Error(
        `invalid totalQuoted: duplicate task ${JSON.stringify(task.id)}`,
      );
    }
    seenTaskIds.add(task.id);
  }
  let totalMinorUnits = 0;
  for (const task of tasks) {
    if (task.state !== "PAID") continue;
    let accept: TaskHistoryEntry | undefined;
    for (const entry of task.history) {
      if (entry.event === "ACCEPT") accept = entry;
    }
    if (accept?.quotedAmount !== undefined) {
      // The converter fails fast on a legacy giant (backlog #844); a
      // quoted entry's conversion failure is this function's own
      // overflow error, mirroring totalPaidOut's #838 contract.
      let entryMinorUnits: number;
      try {
        entryMinorUnits = toMinorUnits(accept.quotedAmount);
      } catch {
        throw new Error("total quoted computation overflowed: inputs too large");
      }
      totalMinorUnits += entryMinorUnits;
      if (!Number.isSafeInteger(totalMinorUnits)) {
        throw new Error("total quoted computation overflowed: inputs too large");
      }
    }
  }
  if (!Number.isSafeInteger(totalMinorUnits)) {
    throw new Error("total quoted computation overflowed: inputs too large");
  }
  return totalMinorUnits / 100;
}

/**
 * One batch's quoted-vs-settled settlement summary, as returned by
 * {@link summarizeTaskSettlements}. All money figures are integer
 * minor units (cents) — the same {@link toMinorUnits} convention as
 * {@link totalQuoted} and {@link totalPaidOut} — so no binary-float
 * error can leak into a reconciliation total, however many tasks the
 * batch holds.
 */
export interface TaskSettlementsSummary {
  /** Number of tasks in the batch, of every state. */
  tasks: number;
  /** Number of `PAID` tasks in the batch. */
  paid: number;
  /** Sum of the last `ACCEPT` quotes across `PAID` tasks, in minor units. */
  quotedTotal: number;
  /** Sum of the recorded `PAYOUT_COMPLETE` amounts across `PAID` tasks, in minor units. */
  paidTotal: number;
  /**
   * `quotedTotal - paidTotal`, in minor units: the batch's net
   * owed-minus-settled gap. Negative means the batch settled more
   * than it was quoted.
   */
  gap: number;
  /**
   * Number of `PAID` tasks whose settled amount differs from their
   * quote — the {@link payoutMismatch} population, the same tasks
   * {@link mismatchedPayouts} returns.
   */
  mismatched: number;
  /**
   * Number of `PAID` tasks with no recorded quote on their last
   * `ACCEPT` entry (or no `ACCEPT` entry at all).
   */
  unquotedPaid: number;
  /**
   * Settled amount of the `unquotedPaid` tasks, in minor units — the
   * part of `paidTotal` the gap cannot attribute to a quote.
   */
  unquotedPaidTotal: number;
}

/**
 * Reconciliation helper: summarize a whole batch's quoted-vs-settled
 * position in one call — the one-call form of the
 * {@link totalQuoted} / {@link totalPaidOut} pair, plus the two
 * splits a caller otherwise has to hand-scan for: how many `PAID`
 * tasks actually mismatch their quote, and how much settled money
 * has no recorded quote behind it. Until now a caller doing batch
 * reconciliation had to run the three helpers and re-derive the
 * quoteless deviation itself, and the gap's identity premise (every
 * `PAID` task carries a quote) was scattered across
 * {@link totalQuoted}'s documentation instead of being visible in
 * the numbers.
 *
 * Honest accounting rules, all deliberate, aligned with
 * {@link totalQuoted} and {@link totalPaidOut}:
 *  - `tasks` counts every task in the batch, of every state; only
 *    `PAID` tasks contribute to any money figure or to `paid`,
 *    `mismatched`, or the `unquotedPaid*` counts — a quote on an
 *    in-flight or otherwise-terminated task is a promise, not a
 *    settlement, so it never enters a total;
 *  - `quotedTotal` reads the quote from the LAST `ACCEPT` entry and
 *    `paidTotal` from the `PAYOUT_COMPLETE` entry, the same
 *    derivations `totalQuoted` and `totalPaidOut` use; a `PAID` task
 *    with no recorded quote contributes 0 to `quotedTotal` and is
 *    counted in `unquotedPaid`, with its settled amount in
 *    `unquotedPaidTotal`;
 *  - `gap` is `quotedTotal - paidTotal`, so the demo batch's gap
 *    (-984900 minor units) is the same -9849 major units
 *    `totalQuoted(tasks) - totalPaidOut(tasks)` reports;
 *  - `mismatched` counts the tasks `payoutMismatch` flags — both
 *    amounts recorded and different — so a task settled exactly as
 *    quoted, or one missing either amount, is never counted.
 *
 * The gap identity, now visible in the numbers instead of only in
 * documentation: `gap + unquotedPaidTotal` equals the negated sum of
 * the per-task `payoutMismatch` deltas (in minor units), for every
 * batch — the quoteless settled money is the only thing that can
 * push the gap away from the mismatch sum. A batch where every
 * `PAID` task carries a quote has `unquotedPaidTotal === 0`, so the
 * gap is exactly the negated delta sum.
 *
 * Single-currency, by construction: tasks carry no currency field
 * (the same no-currency convention as {@link toMinorUnits}), so the
 * summary is a single-currency figure — a batch mixing currencies
 * must be grouped by currency by the caller first, or the totals
 * silently add unlike money.
 *
 * Overflow is fail-fast, not silent, with the same shape as
 * {@link totalQuoted} and {@link totalPaidOut}: a legacy snapshot
 * amount whose minor-unit conversion overflows, or a batch whose
 * individually finite minor-unit amounts sum past the finite range,
 * throws `task settlements summary computation overflowed: inputs
 * too large` instead of returning a poisoned summary. The check runs
 * after every addition, so a single overflowing entry is caught at
 * its own addition rather than only at the return, and no partial
 * summary is ever returned. Since backlog #1423 the per-addition
 * checks are `Number.isSafeInteger`, not just finite: two
 * individually safe entries can sum past `MAX_SAFE_INTEGER` minor
 * units into a wrong-but-finite total, and that accumulation-only
 * overflow throws here too — the same guard covers `gap` and
 * `unquotedPaidTotal`, so a summary this function returns always
 * passes its own renderers' shape check (their `assertSummaryShape`
 * requires every figure to be a safe integer). This changes only the
 * read side: legacy snapshots stay readable (their acceptance is
 * unchanged); only summarizing them fails, loudly.
 *
 * Fail-fast, before any figure is summed (backlog #1363, shape
 * guard {@link assertTaskBatch}): a non-array batch throws
 * `invalid summarizeTaskSettlements: tasks must be an array`, and a
 * batch entry that is not a task-shaped object (a string `id`, a
 * string `state`, and an array `history`) throws naming its index —
 * so a `null` batch no longer dies as a bare `tasks is not
 * iterable` TypeError. The guard is a shape check, not `instanceof
 * TaskLifecycle`: the summary reads only `id`, `state`, and
 * `history` (and {@link payoutMismatch} shape-guards each PAID
 * task the same way), so the #893 defensive stand-in — a PAID task
 * with no `PAYOUT_COMPLETE` entry at all — keeps passing, the same
 * choice the other settlement readers made (backlog #1341). The
 * guard runs before the duplicate-id scan below, so a malformed
 * entry is never masked by a duplicate id.
 *
 * Fail-fast, before any figure is summed: a task id appearing twice
 * in the batch throws `invalid summarizeTaskSettlements: duplicate
 * task "<id>"` and returns no summary — the same task counted twice
 * would double its quote and its settled amount in the totals (and a
 * non-`PAID` duplicate would still inflate the `tasks` count, since
 * every task in the batch is counted). The check covers every task
 * regardless of state, mirroring the escrow-side
 * `summarizeSettlementReports` rule (backlog #1268) and this repo's
 * own {@link reconcilePayouts} duplicate-task pre-scan (backlog
 * #1253): a duplicated id is a caller bug, not a summary detail, so
 * it fails closed the way those two already do.
 *
 * Pure: reads the tasks, never mutates or dispatches. An empty input
 * returns an all-zero summary.
 */
export function summarizeTaskSettlements(
  tasks: readonly TaskLifecycle[],
): TaskSettlementsSummary {
  const overflow = (): Error =>
    new Error(
      "task settlements summary computation overflowed: inputs too large",
    );
  // Batch-shape first (backlog #1363): without this, a non-array
  // batch died as a bare `tasks is not iterable` TypeError here
  // while its entries were already guarded one level down, inside
  // payoutMismatch.
  assertTaskBatch(tasks, "summarizeTaskSettlements");
  // A task id may appear only once in the batch: the same object
  // passed twice, or two objects sharing one id, would otherwise be
  // counted twice and double the batch totals. Checked before any
  // accumulation, so the duplicate-task error is the one the caller
  // sees even when the batch also carries an overflowing amount —
  // and before any figure is summed, so no partial summary is ever
  // returned.
  const seenTaskIds = new Set<string>();
  for (const task of tasks) {
    if (seenTaskIds.has(task.id)) {
      throw new Error(
        `invalid summarizeTaskSettlements: duplicate task ${JSON.stringify(task.id)}`,
      );
    }
    seenTaskIds.add(task.id);
  }
  let paid = 0;
  let quotedTotal = 0;
  let paidTotal = 0;
  let mismatched = 0;
  let unquotedPaid = 0;
  let unquotedPaidTotal = 0;
  for (const task of tasks) {
    if (task.state !== "PAID") continue;
    paid += 1;
    let accept: TaskHistoryEntry | undefined;
    for (const entry of task.history) {
      if (entry.event === "ACCEPT") accept = entry;
    }
    let quotedMinorUnits = 0;
    if (accept?.quotedAmount !== undefined) {
      // The converter fails fast on a legacy giant (backlog #844); a
      // quoted entry's conversion failure is this function's own
      // overflow error, mirroring totalQuoted's #838 contract.
      try {
        quotedMinorUnits = toMinorUnits(accept.quotedAmount);
      } catch {
        throw overflow();
      }
    } else {
      unquotedPaid += 1;
    }
    let paidMinorUnits = 0;
    // Cumulative settled amount (backlog #1635): every PARTIAL_PAYOUT
    // installment plus the final PAYOUT_COMPLETE amount. Without
    // installments this is exactly the completion entry's amount, so
    // the gap identity (gap === quotedTotal - paidTotal) keeps
    // holding against totalPaidOut's cumulative reading.
    try {
      paidMinorUnits = cumulativePaidMinorUnits(task.history) ?? 0;
    } catch {
      // Same fail-fast translation as the quoted half, mirroring
      // totalPaidOut's contract.
      throw overflow();
    }
    if (accept?.quotedAmount === undefined) {
      unquotedPaidTotal += paidMinorUnits;
      if (!Number.isSafeInteger(unquotedPaidTotal)) throw overflow();
    }
    quotedTotal += quotedMinorUnits;
    if (!Number.isSafeInteger(quotedTotal)) throw overflow();
    paidTotal += paidMinorUnits;
    if (!Number.isSafeInteger(paidTotal)) throw overflow();
    if (payoutMismatch(task) !== undefined) mismatched += 1;
  }
  const gap = quotedTotal - paidTotal;
  if (!Number.isSafeInteger(gap)) throw overflow();
  return {
    tasks: tasks.length,
    paid,
    quotedTotal,
    paidTotal,
    gap,
    mismatched,
    unquotedPaid,
    unquotedPaidTotal,
  };
}

/**
 * One task's quoted-vs-settled discrepancy, as returned by
 * {@link payoutMismatch}.
 */
export interface PayoutMismatch {
  /** Quoted (owed) amount from the last `ACCEPT` entry. */
  quoted: number;
  /**
   * Actually settled amount: the cumulative total — every
   * `PARTIAL_PAYOUT` installment plus the `PAYOUT_COMPLETE` amount
   * (backlog #1635) — when installments exist; the completion entry's
   * amount verbatim otherwise, so a legacy sub-cent entry still
   * reports its recorded value while the delta below stays the
   * minor-unit comparison.
   */
  paid: number;
  /**
   * `paid - quoted`, in integer minor units ({@link toMinorUnits})
   * divided back to major units: negative means the task was
   * underpaid, positive overpaid. The delta is always an exact
   * multiple of 0.01 — a legacy sub-cent pair that rounds to the same
   * cent reports no mismatch at all (see {@link payoutMismatch}).
   */
  delta: number;
}

/**
 * Reconciliation helper: compare what a `PAID` task was quoted (owed)
 * against what actually settled.
 *
 * The quote is the `quotedAmount` on the LAST `ACCEPT` entry; the
 * settled amount is the cumulative paid amount — every `PARTIAL_PAYOUT`
 * installment plus the `PAYOUT_COMPLETE` amount (backlog #1635; the
 * same sum {@link totalPaidOut} reads). Returns
 * `{ quoted, paid, delta }` with
 * `delta = (toMinorUnits(paid) - toMinorUnits(quoted)) / 100` —
 * negative is an underpayment, positive an overpayment. The `paid`
 * field itself reports the cumulative total when installments exist
 * and the completion entry's amount verbatim otherwise: a legacy
 * sub-cent entry (quoted 100.005, paid 100.004) still reports
 * `paid: 100.004` with `delta: -0.01` — the verbatim amount is what
 * the ledger recorded, the minor-unit delta is what the comparison
 * means. Both amounts
 * are compared in integer minor units (cents), so the comparison is
 * exact: a legacy sub-cent pair that rounds to the same cent (quoted
 * 100.001, paid 100.002) is not a mismatch, and a pair a cent apart
 * (quoted 100.005, paid 100.004) reports `delta: -0.01` instead of a
 * delta-0 mismatch. That keeps the `summarizeTaskSettlements` gap
 * identity exact — `gap + unquotedPaidTotal` is the negated sum of
 * the per-task deltas in minor units — for legacy sub-cent pairs
 * too. A legacy amount whose minor-unit conversion overflows (e.g.
 * `1e308`) throws `minor units conversion overflowed: …` instead of
 * returning a poisoned delta: fail-fast, the same converter contract
 * `totalQuoted` and `totalPaidOut` rely on.
 *
 * Fail-fast, before any field is read (backlog #1341): a task that
 * is not a task-shaped object throws
 * `invalid payoutMismatch: task must be a TaskLifecycle` — a `null`
 * task used to die as a bare `TypeError`, and a plain `{}` silently
 * answered `undefined`, which is the same answer a genuinely
 * un-mismatched task gives. The guard checks the shape, not the
 * class, the same way {@link assertTaskBatch} does, so a defensive
 * stand-in shaped like a task (backlog #893) still passes.
 *
 * Returns `undefined` — "no mismatch to report" — when:
 *  - the task is not `PAID` (nothing has settled yet, or never will);
 *  - either amount was never recorded (no `ACCEPT` quote, or no
 *    `PAYOUT_COMPLETE` amount — the library cannot compare what it
 *    cannot observe);
 *  - `quoted` and `paid` round to the same minor-unit amount
 *    (settled as agreed, to the cent).
 *
 * Pure: reads the task, never mutates or dispatches.
 */
export function payoutMismatch(task: TaskLifecycle): PayoutMismatch | undefined {
  assertTask(task, "payoutMismatch");
  if (task.state !== "PAID") return undefined;
  let quoted: number | undefined;
  let paid: number | undefined;
  let hasInstallment = false;
  for (const entry of task.history) {
    if (entry.event === "ACCEPT") {
      quoted = entry.quotedAmount;
    }
    if (entry.event === "PAYOUT_COMPLETE") {
      paid = entry.payoutAmount;
    }
    if (
      entry.event === "PARTIAL_PAYOUT" &&
      entry.payoutAmount !== undefined
    ) {
      hasInstallment = true;
    }
  }
  // Cumulative settled amount (backlog #1635): every PARTIAL_PAYOUT
  // installment plus the final PAYOUT_COMPLETE amount. Without
  // installments this is exactly the completion entry's amount.
  const paidMinorUnits = cumulativePaidMinorUnits(task.history);
  if (quoted === undefined || paidMinorUnits === undefined) return undefined;
  const quotedMinorUnits = toMinorUnits(quoted);
  if (quotedMinorUnits === paidMinorUnits) return undefined;
  const delta = (paidMinorUnits - quotedMinorUnits) / 100;
  // `paid` reports what settled. With installments it is the
  // cumulative total (minor units back to major units); without them
  // it is the completion entry's amount verbatim — a legacy sub-cent
  // entry (100.004) still reports 100.004, while the delta stays the
  // minor-unit comparison (see the JSDoc).
  return {
    quoted,
    paid: hasInstallment ? paidMinorUnits / 100 : paid!,
    delta,
  };
}

/**
 * One task's outstanding payout balance, as returned by
 * {@link remainingOwed}. All three fields are integer minor units
 * (cents) — the same {@link toMinorUnits} convention
 * {@link payoutMismatch} compares in — so a caller can display the
 * balance without hand-scanning the history.
 */
export interface RemainingOwed {
  /** Quoted (owed) amount from the last `ACCEPT` entry, in minor units. */
  quoted: number;
  /** Actually settled amount from the `PAYOUT_COMPLETE` entry, in minor units. */
  paid: number;
  /**
   * `quoted - paid`, in minor units: positive means still owed,
   * zero means settled exactly as quoted, negative means overpaid.
   */
  remaining: number;
}

/**
 * Reconciliation helper: how much of a task's quote is still
 * outstanding.
 *
 * The quote is the `quotedAmount` on the LAST `ACCEPT` entry; the
 * settled amount is the cumulative paid amount — every `PARTIAL_PAYOUT`
 * installment plus the `PAYOUT_COMPLETE` amount (backlog #1635; the
 * same sum {@link payoutMismatch} reads). Returns
 * `{ quoted, paid, remaining }` in integer minor units
 * ({@link toMinorUnits}), with `remaining = quoted - paid` — so an
 * exactly-settled task reports `remaining: 0`, an underpayment a
 * positive balance, and an overpayment a negative one. A task that
 * overpays in installments reports the negative balance as the
 * installments land: overpayment is reported here, never blocked —
 * the dispatch-time gates (`requireExactPayout`, `maxPayoutAmount`)
 * are the ones that refuse an overpayment, and only when enabled
 * (see {@link TaskLifecycleOptions}).
 *
 * Returns `undefined` — "no balance to report" — when either amount
 * was never recorded (no `ACCEPT` quote, or no `PAYOUT_COMPLETE`
 * amount — the library cannot compare what it cannot observe). The
 * check is presence-based, not state-based: a task that has not
 * settled yet reports `undefined` because there is no payment to
 * compare, and a task whose settlement is recorded reports its
 * balance whether or not it is currently `PAID` (a `PAYOUT_COMPLETE`
 * entry only ever arises on the way to `PAID` through the validated
 * construction paths). Unlike {@link payoutMismatch}, an exact
 * settlement is still a result (`remaining: 0`), not `undefined` —
 * a zero balance is information a caller displays, not the absence
 * of a mismatch.
 *
 * Pure: reads the task, never mutates or dispatches. Fail-fast, before
 * any field is read (backlog #1341): a task that is not a task-shaped
 * object throws `invalid remainingOwed: task must be a TaskLifecycle`
 * — the same guard {@link payoutMismatch} uses.
 */
export function remainingOwed(task: TaskLifecycle): RemainingOwed | undefined {
  assertTask(task, "remainingOwed");
  let quoted: number | undefined;
  for (const entry of task.history) {
    if (entry.event === "ACCEPT") {
      quoted = entry.quotedAmount;
    }
  }
  // Cumulative settled amount (backlog #1635): every PARTIAL_PAYOUT
  // installment plus the final PAYOUT_COMPLETE amount. Without
  // installments this is exactly the completion entry's amount — and
  // because the check is presence-based, a PAYOUT_PENDING task that
  // has already received installments reports its shrinking balance
  // here, before any completion entry exists.
  const paidMinorUnits = cumulativePaidMinorUnits(task.history);
  if (quoted === undefined || paidMinorUnits === undefined) return undefined;
  const quotedMinorUnits = toMinorUnits(quoted);
  return {
    quoted: quotedMinorUnits,
    paid: paidMinorUnits,
    remaining: quotedMinorUnits - paidMinorUnits,
  };
}

/**
 * Reconciliation helper: sum the outstanding balances across a batch
 * of tasks — the batch form of {@link remainingOwed}, completing the
 * batch trio with {@link totalQuoted} and {@link totalPaidOut}
 * (backlog #1669). Each task is delegated to {@link remainingOwed}
 * and its `remaining` figure accumulated in integer minor units, so
 * the result is in minor units (unlike the major-unit
 * {@link totalQuoted} / {@link totalPaidOut} pair) and the identity
 * `totalRemainingOwed(tasks) === sum of (remainingOwed(t)?.remaining
 * ?? 0)` holds by construction.
 *
 * Honest accounting rules, all deliberate:
 *  - presence-based, not state-based, exactly like
 *    {@link remainingOwed}: a task mid-installments in
 *    `PAYOUT_PENDING` contributes its shrinking balance, while a
 *    task with no recorded quote or no recorded payment contributes
 *    0 — the library cannot report a balance it cannot observe;
 *  - an overpaid task contributes its negative balance, so
 *    overpayments offset underpayments in the batch total rather
 *    than being clamped away;
 *  - empty input returns 0.
 *
 * Overflow is fail-fast, not silent, with the same shape as
 * {@link totalPaidOut}: a legacy giant amount whose minor-unit
 * conversion overflows inside {@link remainingOwed} is translated
 * into `total remaining owed computation overflowed: inputs too
 * large`, and a batch whose individually safe balances sum past
 * `Number.MAX_SAFE_INTEGER` minor units throws the same message
 * instead of returning a rounded total. The check runs after every
 * addition, so no partial total is ever returned.
 *
 * Fail-fast, before any figure is summed: the same
 * {@link assertTaskBatch} guard as {@link totalPaidOut} — a
 * non-array batch throws `invalid totalRemainingOwed: tasks must be
 * an array`, and a non-task entry throws naming its index. A task
 * id appearing twice in the batch also throws
 * `invalid totalRemainingOwed: duplicate task "<id>"` before any
 * figure is summed — the same task counted twice would double its
 * outstanding balance; the check covers every task regardless of
 * state, mirroring {@link totalPaidOut} (backlog #1459).
 *
 * Pure: reads the tasks, never mutates or dispatches.
 */
export function totalRemainingOwed(
  tasks: readonly TaskLifecycle[],
): number {
  assertTaskBatch(tasks, "totalRemainingOwed");
  const seenTaskIds = new Set<string>();
  for (const task of tasks) {
    if (seenTaskIds.has(task.id)) {
      throw new Error(
        `invalid totalRemainingOwed: duplicate task ${JSON.stringify(task.id)}`,
      );
    }
    seenTaskIds.add(task.id);
  }
  let totalMinorUnits = 0;
  for (const task of tasks) {
    let owed: RemainingOwed | undefined;
    try {
      owed = remainingOwed(task);
    } catch {
      // The converter fails fast on a legacy giant (backlog #844); a
      // balance conversion failure is this function's own overflow
      // error, mirroring totalPaidOut's read-side contract.
      throw new Error(
        "total remaining owed computation overflowed: inputs too large",
      );
    }
    if (owed !== undefined) {
      totalMinorUnits += owed.remaining;
      if (!Number.isSafeInteger(totalMinorUnits)) {
        throw new Error(
          "total remaining owed computation overflowed: inputs too large",
        );
      }
    }
  }
  return totalMinorUnits;
}

/**
 * One task's settlement position, as returned by
 * {@link buildTaskSettlementReport}: the single-task counterpart to the
 * batch {@link summarizeTaskSettlements} — everything finance needs to
 * display or chase one task's settlement, in one call, without
 * hand-scanning the audit history.
 */
export interface TaskSettlementReport {
  /** The task's id. */
  taskId: string;
  /** The task's current state. */
  state: TaskState;
  /**
   * Quoted (owed) amount from the last `ACCEPT` entry, in integer
   * minor units — present whenever a quote was recorded, even when
   * nothing has settled yet.
   */
  quoted?: number;
  /**
   * Actually settled amount — every `PARTIAL_PAYOUT` installment plus
   * the final `PAYOUT_COMPLETE` amount (backlog #1635) — in integer
   * minor units, present whenever a settlement was recorded, even
   * when no quote was ever agreed.
   */
  paid?: number;
  /**
   * `quoted - paid`, in integer minor units: positive means still
   * owed, zero settled exactly as quoted, negative overpaid. Present
   * only when both amounts were recorded — a balance needs both
   * sides, so a quoteless settlement or an unsettled quote carries no
   * balance at all.
   */
  remaining?: number;
  /**
   * External payment reference from the last `PAYOUT_COMPLETE` entry
   * — which transfer settled the task — present whenever the
   * completion entry carries one. A reference on `REQUEST_PAYOUT`
   * alone never counts: only the completion entry evidences the
   * settlement itself.
   */
  payoutRef?: string;
  /**
   * The quote-vs-settled discrepancy, exactly as
   * {@link payoutMismatch} reports it — present only when the task
   * is `PAID`, both amounts were recorded, and they differ in integer
   * minor units. An exactly-settled task carries no mismatch.
   */
  mismatch?: PayoutMismatch;
  /**
   * Whether the settlement is complete, exactly as
   * {@link isSettlementComplete} with its default options reports it:
   * `PAID` and the last `PAYOUT_COMPLETE` entry carries both a
   * `payoutRef` and a `payoutAmount`. This is the presence-only
   * reading — an under- or overpayment is still "complete" here.
   * Callers that need exactness ask
   * `isSettlementComplete(task, { exact: true })` themselves; the
   * exact variant is deliberately NOT folded into this report.
   */
  complete: boolean;
}

/**
 * Reconciliation helper: one task's settlement report — the single-task
 * form of the batch {@link summarizeTaskSettlements}.
 *
 * The composite answers come from the three settlement readers, so
 * this report can never disagree with them: `quoted` / `paid` /
 * `remaining` are {@link remainingOwed}'s triple whenever both
 * amounts were recorded, `mismatch` is {@link payoutMismatch}'s
 * return verbatim, and `complete` is {@link isSettlementComplete}'s
 * default (presence-only) verdict. The only reading the helpers do
 * not answer on their own is presence of a single-sided amount and
 * the payout reference — a quote with no settlement yet, a settlement
 * with no quote, the transfer that settled the task — so those three
 * facts are read from the same entries the helpers read (last
 * `ACCEPT`, every `PARTIAL_PAYOUT` installment, last
 * `PAYOUT_COMPLETE`), converted with the same {@link toMinorUnits}
 * rule. No comparison logic is re-implemented here: the minor-unit
 * conversion, the exact-settlement rule, and the entry selection are
 * the helpers' own.
 *
 * Presence is per field, never padded: a quoteless `PAID` task
 * reports `paid` and `payoutRef` but no `quoted`, no `remaining`,
 * and no `mismatch`; an unsettled quoted task reports `quoted` but
 * no `paid`, no `remaining`, no `payoutRef`, and no `mismatch`. An
 * amount of 0 still counts as recorded (a zero-value settlement is
 * still a settlement, the same rule the `requirePayoutAmount` gate
 * uses); only `undefined` is missing. A legacy amount whose
 * minor-unit conversion overflows (e.g. `1e308`) throws
 * `minor units conversion overflowed: …` fail-fast, the same
 * converter contract the three helpers rely on.
 *
 * Pure: reads the task, never mutates or dispatches, and returns a
 * fresh object on every call — mutating the report cannot touch the
 * task, and the `mismatch` it carries is the fresh object
 * {@link payoutMismatch} builds. Fail-fast, before any field is
 * read (backlog #1341, same-family sibling of the three guarded
 * readers): a task that is not a task-shaped object throws
 * `invalid buildTaskSettlementReport: task must be a TaskLifecycle`
 * — the shared guard {@link assertTask}. A history entry that is not
 * an object throws the `invalid isSettlementComplete: entry[N]: …`
 * error from the completeness check, which runs first, instead of
 * dying as a bare `TypeError`.
 */
export function buildTaskSettlementReport(
  task: TaskLifecycle,
): TaskSettlementReport {
  assertTask(task, "buildTaskSettlementReport");
  // Runs first: it is the reader that names a non-object history
  // entry, so a malformed history reports that error instead of dying
  // as a bare TypeError inside the readers below.
  const complete = isSettlementComplete(task);
  const owed = remainingOwed(task);
  const mismatch = payoutMismatch(task);
  // Single-sided presence only: when `owed` is defined its triple is
  // used verbatim below, so these reads only ever supply a side the
  // helpers could not report on their own.
  let quoted: number | undefined;
  let paidMinorUnits: number | undefined;
  let payoutRef: string | undefined;
  for (const entry of task.history) {
    if (entry.event === "ACCEPT") {
      quoted = entry.quotedAmount;
    }
    if (
      entry.event === "PARTIAL_PAYOUT" ||
      entry.event === "PAYOUT_COMPLETE"
    ) {
      // Cumulative (backlog #1635): installments add to the settled
      // amount, summed in minor units so the total stays exact; the
      // reference still comes from the completion entry only — only
      // it evidences the settlement itself.
      if (entry.payoutAmount !== undefined) {
        paidMinorUnits =
          (paidMinorUnits ?? 0) + toMinorUnits(entry.payoutAmount);
      }
    }
    if (entry.event === "PAYOUT_COMPLETE") {
      payoutRef = entry.payoutRef;
    }
  }
  return {
    taskId: task.id,
    state: task.state,
    ...(owed !== undefined
      ? { quoted: owed.quoted, paid: owed.paid, remaining: owed.remaining }
      : {
          ...(quoted !== undefined
            ? { quoted: toMinorUnits(quoted) }
            : {}),
          ...(paidMinorUnits !== undefined ? { paid: paidMinorUnits } : {}),
        }),
    ...(payoutRef !== undefined ? { payoutRef } : {}),
    ...(mismatch !== undefined ? { mismatch } : {}),
    complete,
  };
}

/**
 * Reconciliation helper: from a batch of tasks, return the ones whose
 * settled payout differs from the quoted amount — the batch form of
 * {@link payoutMismatch}, mirroring {@link unreconciledPayouts}' pure
 * screening style:
 *
 *   for (const task of mismatchedPayouts(allTasks)) {
 *     const { quoted, paid, delta } = payoutMismatch(task)!;
 *     alertFinance(task.id, `quoted ${quoted}, paid ${paid} (delta ${delta})`);
 *   }
 *
 * Tasks that are not `PAID`, lack either recorded amount, or settled
 * exactly as quoted are never selected. Pure: reads the tasks, never
 * mutates or dispatches. An empty input returns an empty array.
 * Fail-fast (backlog #1341, same-family sibling of the three guarded
 * readers): the batch itself is checked by {@link assertTaskBatch}
 * before filtering, so a non-array batch throws
 * `invalid mismatchedPayouts: tasks must be an array` instead of
 * dying as a bare `filter` TypeError, and a malformed entry throws
 * naming its index.
 */
export function mismatchedPayouts(
  tasks: readonly TaskLifecycle[],
): TaskLifecycle[] {
  // Same-family sibling of the #1341 guards: without this, a
  // non-array batch died as a bare `filter` TypeError here while its
  // entries were already guarded one level down, inside
  // payoutMismatch.
  assertTaskBatch(tasks, "mismatchedPayouts");
  return tasks.filter((task) => payoutMismatch(task) !== undefined);
}

/**
 * One row of an external payout ledger, as handed to
 * {@link reconcilePayouts}. The shape is deliberately minimal: the
 * reference that pairs a ledger row with a task, and the amount the
 * ledger says was paid, in the same major-unit, at-most-2-decimal
 * convention as the `PAYOUT_COMPLETE` entry's `payoutAmount`.
 * {@link reconcilePayouts} rejects a ledger row whose amount carries
 * sub-cent precision — the same minor-unit bar `dispatch()` applies
 * to task-side amounts — so a rounded ledger row can never match a
 * batch total it never equalled. Extra fields on a caller-supplied
 * row are ignored, never compared.
 */
export interface LedgerPayout {
  /** External payment reference, pairing with a task's `payoutRef`. */
  payoutRef: string;
  /** Amount the ledger records for this reference, if recorded. */
  payoutAmount?: number;
}

/**
 * One amount disagreement found by {@link reconcilePayouts}: the task
 * and the ledger row agree on the reference but not on the amount.
 * Either side's amount is `undefined` only when it was never recorded,
 * which is not a disagreement (see {@link reconcilePayouts}).
 */
export interface ReconcileAmountMismatch {
  /** The task whose settled amount disagrees with the ledger. */
  task: TaskLifecycle;
  /** The ledger row carrying the same reference. */
  ledger: LedgerPayout;
  /** Settled amount from the task's `PAYOUT_COMPLETE` entry. */
  taskAmount: number;
  /** Amount recorded on the ledger row. */
  ledgerAmount: number;
  /**
   * Summed settled amount of every task sharing this reference that
   * reached pairing, in major units — present only when the reference
   * was shared by more than one such task. The comparison that
   * produced this mismatch was `groupAmount` against
   * `ledgerAmount`, not `taskAmount` against `ledgerAmount`: a
   * ledger row records one transfer, so a shared transfer is
   * checked as a batch total (see {@link reconcilePayouts}).
   * Absent on a single-task mismatch, where the compared amount is
   * the task's own.
   */
  groupAmount?: number;
}

/**
 * The five-way result of {@link reconcilePayouts}. Every group keeps
 * input order; task groups hold the same task objects, and
 * `ledgerOnly` holds the same ledger objects, so callers can act on
 * them directly.
 */
export interface ReconcilePayoutsResult {
  /** PAID tasks whose reference and (where both recorded) amount agree with a ledger row. */
  matched: TaskLifecycle[];
  /** PAID tasks with a reference no ledger row carries. */
  taskOnly: TaskLifecycle[];
  /** Ledger rows whose reference no PAID task carries. */
  ledgerOnly: LedgerPayout[];
  /** PAID tasks paired by reference but disagreeing on amount. On a
   * reference shared by several tasks the disagreement is a group
   * one: every task in the group gets an entry, each carrying the
   * group's summed amount as `groupAmount` (see
   * {@link ReconcileAmountMismatch}). */
  amountMismatch: ReconcileAmountMismatch[];
  /**
   * PAID tasks with no reference or no settled amount on their
   * `PAYOUT_COMPLETE` entry — the same population
   * {@link unreconciledPayouts} returns. They enter no pairing at
   * all: without a reference there is nothing to pair them against,
   * and without an amount the pairing could not check the money at
   * all — silently matching them to a ledger row would invent
   * evidence the audit log does not contain.
   */
  unreconciled: TaskLifecycle[];
}

/**
 * Reconciliation helper: pair a batch of tasks against an external
 * payout ledger, by `payoutRef`.
 *
 * This is the half of reconciliation the task-side screens cannot do:
 * {@link unreconciledPayouts} finds PAID tasks with no reference or
 * no settled amount, and {@link mismatchedPayouts} compares a task
 * against its own quote, but neither can see whether the money
 * actually left the external account. Pairing against the ledger
 * closes that gap in both directions — a task the ledger never paid,
 * and a ledger payment no task accounts for:
 *
 *   const { matched, taskOnly, ledgerOnly, amountMismatch, unreconciled } =
 *     reconcilePayouts(allTasks, ledgerRows);
 *
 * Pairing rules, all following the same evidence rule
 * {@link tasksByPayoutRef} uses:
 *  - only `PAID` tasks enter pairing, and only their `PAYOUT_COMPLETE`
 *    entry counts: a reference on `REQUEST_PAYOUT` or any other event
 *    is not settlement evidence, and a non-PAID task has not settled;
 *  - the task side's reference and amount are read from the last
 *    `PAYOUT_COMPLETE` entry, the same entry {@link totalPaidOut}
 *    reads (a PAID task with no such entry at all is defensive-only
 *    through the validated paths, and lands in `unreconciled`, as in
 *    {@link unreconciledPayouts});
 *  - several tasks may share one reference (one transfer settling a
 *    batch): the group is compared as a batch, not task by task. A
 *    ledger row records one transfer, so the row's amount is checked
 *    against the SUM of the sharing tasks' settled amounts, summed
 *    in integer minor units ({@link toMinorUnits}, the same cents
 *    convention {@link totalPaidOut} uses — so `0.1 + 0.2` compares
 *    as `0.30`, never as binary-float `0.30000000000000004`). A
 *    task in the group that recorded no amount never reaches
 *    pairing at all (it lands in `unreconciled`, as above) and
 *    contributes nothing to the sum. When the sum equals the row,
 *    every task in the group lands in `matched`; when it differs,
 *    every task in the group lands in `amountMismatch`, each entry
 *    carrying its own `taskAmount` and the group's sum as
 *    `groupAmount`. A reference carried by exactly one pairing task
 *    keeps the per-task comparison, in integer minor units like the
 *    shared path — a single-task batch total is the task's own
 *    amount, so no `groupAmount` is attached.
 *    Comparing per task under a shared reference would be wrong in
 *    both directions: a row recording the batch total would flag
 *    every task as mismatched (a false positive), while a row
 *    recording one task's amount would match every task and hide
 *    the money the ledger never recorded (a double payment the
 *    library failed to catch);
 *  - an amount disagreement is reported only when both sides recorded
 *    an amount and they differ. When the ledger row recorded no
 *    amount, the library cannot compare what it cannot observe
 *    (the same rule {@link payoutMismatch} uses), so the task — or
 *    the whole sharing group — lands in `matched` on the reference
 *    alone — the missing amount is still visible to the caller,
 *    because `matched` holds the task itself, not a claim that
 *    amounts were verified. When the task side recorded no amount,
 *    the task never reaches pairing at all:
 *    it lands in `unreconciled`, the same population
 *    {@link unreconciledPayouts} returns, because a settlement with
 *    no recorded amount cannot be checked against a ledger by
 *    amount.
 *
 * Fail-fast, before any pairing: the batch itself must be an array,
 * and every entry must be a task object carrying a string `id`, a
 * string `state`, and an array `history` — anything else throws
 * `tasks[<i>] must be a task object with a string id, string state,
 * and array history`, naming the first offending index. The guard
 * checks the shape the function actually reads, not the class: the
 * codebase deliberately passes defensive stand-ins shaped like a
 * task (a PAID task with no `PAYOUT_COMPLETE` entry at all, backlog
 * #893), so an `instanceof TaskLifecycle` check would reject a
 * tested contract. A shape narrower than this would not be enough
 * either: an id-only object would never pair and land in no group,
 * so without the `state`/`history` legs it would slip through
 * silently, letting the batch report "nothing to reconcile". The
 * task-side shape check runs before any ledger validation, so the
 * task error is the one the caller sees even when the ledger is also
 * malformed — the same precedence the duplicate-task check below
 * already had. A task id appearing twice in the batch throws
 * `duplicate task` — the same task object passed twice, or two
 * objects sharing one id, would otherwise be counted as two tasks
 * sharing a reference and double the batch sum (a ledger row
 * recording exactly the doubled sum would then "match" money that
 * was paid once). The ledger must likewise be an array
 * (`ledger must be an array`), and a ledger row that is not an
 * object, carries an empty, non-string, or overlong (longer than
 * {@link MAX_PAYOUT_REF_LENGTH} characters) `payoutRef`, or carries
 * a non-finite, negative, or sub-cent (more than 2 decimal places)
 * `payoutAmount` throws, and a reference appearing twice in the
 * ledger throws `duplicate ledger payoutRef` — a duplicated ledger
 * row would otherwise make "matched" ambiguous (which row did the
 * task pair with?). Duplicate references across distinct tasks stay
 * legitimate batch settlements, as above. One more fail-fast lives
 * in the pairing itself: summing a shared reference's amounts in
 * minor units can overflow on legacy giant amounts (the same
 * {@link totalPaidOut} overflow contract), and that throws instead
 * of silently wrapping the sum — a single-task reference never sums,
 * so it never throws here.
 *
 * Pure: reads the tasks and the ledger rows, never mutates,
 * dispatches, or copies them. An empty task batch and an empty ledger
 * return five empty groups.
 */
export function reconcilePayouts(
  tasks: readonly TaskLifecycle[],
  ledger: readonly LedgerPayout[],
): ReconcilePayoutsResult {
  if (!Array.isArray(tasks)) {
    throw new Error("invalid reconcilePayouts: tasks must be an array");
  }
  // A task entry must be a task-shaped object: the duplicate-id scan
  // below reads task.id and the pairing loop reads task.state and
  // task.history, so a null, a primitive, or an object missing any of
  // those legs would either die as a bare TypeError or — worse — slip
  // through silently (a non-PAID-looking entry never pairs and never
  // lands in any group, so the batch reports "nothing to
  // reconcile"). The check is a shape check, not instanceof: the
  // codebase deliberately passes defensive stand-ins shaped like a
  // task (backlog #893), and those must keep passing. Checked in
  // input order, before the duplicate-id scan and before any ledger
  // validation, so the first malformed entry is the error the caller
  // sees even when the ledger is also malformed.
  const seenTaskIds = new Set<string>();
  for (let i = 0; i < tasks.length; i++) {
    const task = tasks[i];
    if (
      task === null ||
      typeof task !== "object" ||
      typeof task.id !== "string" ||
      typeof task.state !== "string" ||
      !Array.isArray(task.history)
    ) {
      throw new Error(
        `invalid reconcilePayouts: tasks[${i}] must be a task object with a string id, string state, and array history, got ${JSON.stringify(task)}`,
      );
    }
    if (seenTaskIds.has(task.id)) {
      throw new Error(
        `invalid reconcilePayouts: duplicate task ${JSON.stringify(task.id)}`,
      );
    }
    seenTaskIds.add(task.id);
  }
  if (!Array.isArray(ledger)) {
    throw new Error("invalid reconcilePayouts: ledger must be an array");
  }

  const ledgerByRef = new Map<string, LedgerPayout>();
  for (const row of ledger) {
    if (row === null || typeof row !== "object") {
      throw new Error(
        `invalid reconcilePayouts: ledger entry must be an object, got ${JSON.stringify(row)}`,
      );
    }
    if (typeof row.payoutRef !== "string" || row.payoutRef.length === 0) {
      throw new Error(
        `invalid reconcilePayouts: ledger payoutRef must be a non-empty string, got ${JSON.stringify(row.payoutRef)}`,
      );
    }
    if (row.payoutRef.length > MAX_PAYOUT_REF_LENGTH) {
      throw new Error(
        `invalid reconcilePayouts: ledger payoutRef must be at most ${MAX_PAYOUT_REF_LENGTH} characters, got ${row.payoutRef.length}`,
      );
    }
    if (
      row.payoutAmount !== undefined &&
      (typeof row.payoutAmount !== "number" ||
        !Number.isFinite(row.payoutAmount) ||
        row.payoutAmount < 0)
    ) {
      throw new Error(
        `invalid reconcilePayouts: ledger payoutAmount must be a non-negative finite number, got ${String(row.payoutAmount)}`,
      );
    }
    // Minor-unit denomination (backlog #1260): a ledger amount must
    // also be exactly representable in integer minor units — the
    // same round-trip gate dispatch() applies to task-side amounts
    // (backlog #558). Without it the two pairing paths disagree on
    // a sub-cent row: the shared-ref path rounds it with
    // toMinorUnits and can match a batch total it never equalled
    // (199.996 rounds to 20000 cents), while the single-task path
    // compared raw floats and called the same row a mismatch.
    // Checked before the duplicate-ref check below, so the
    // sub-cent error is the one the caller sees.
    if (
      row.payoutAmount !== undefined &&
      toMinorUnits(row.payoutAmount) / 100 !== row.payoutAmount
    ) {
      throw new Error(
        `invalid reconcilePayouts: ledger payoutAmount must be a minor-unit amount (at most 2 decimal places)`,
      );
    }
    if (ledgerByRef.has(row.payoutRef)) {
      throw new Error(
        `invalid reconcilePayouts: duplicate ledger payoutRef: ${JSON.stringify(row.payoutRef)}`,
      );
    }
    ledgerByRef.set(row.payoutRef, row);
  }

  const result: ReconcilePayoutsResult = {
    matched: [],
    taskOnly: [],
    ledgerOnly: [],
    amountMismatch: [],
    unreconciled: [],
  };
  const seenRefs = new Set<string>();
  // First pass: collect the tasks that reach pairing (PAID, with a
  // PAYOUT_COMPLETE entry carrying both a reference and an amount),
  // grouped by reference — a shared reference is compared as a batch
  // total, so the group and its sum must be known before any task is
  // placed. Tasks that cannot pair land in `unreconciled` here, in
  // input order, exactly as before; their reference is not marked
  // seen, so a ledger row for it stays `ledgerOnly`.
  interface PairingCandidate {
    task: TaskLifecycle;
    ref: string;
    amount: number;
  }
  const candidates: PairingCandidate[] = [];
  const groupsByRef = new Map<string, PairingCandidate[]>();
  for (const task of tasks) {
    if (task.state !== "PAID") continue;
    // The settlement-complete screen lives in isSettlementComplete;
    // this loop re-reads the completion entry only for the
    // candidate's reference and amount, which the predicate has
    // already established are both present.
    if (!isSettlementComplete(task)) {
      result.unreconciled.push(task);
      continue;
    }
    let complete: TaskHistoryEntry | undefined;
    for (const entry of task.history) {
      if (entry.event === "PAYOUT_COMPLETE") complete = entry;
    }
    const candidate: PairingCandidate = {
      task,
      ref: complete!.payoutRef!,
      amount: complete!.payoutAmount!,
    };
    candidates.push(candidate);
    seenRefs.add(candidate.ref);
    const group = groupsByRef.get(candidate.ref);
    if (group === undefined) {
      groupsByRef.set(candidate.ref, [candidate]);
    } else {
      group.push(candidate);
    }
  }
  // Shared references are summed in integer minor units (the
  // totalPaidOut cents convention), so the batch total is exact to
  // the cent and a legacy giant overflows fail-fast instead of
  // wrapping. Single-task groups are never summed — they keep the
  // exact per-task comparison below. Since backlog #1423 the
  // per-addition check is `Number.isSafeInteger`, not just finite:
  // two individually safe amounts can sum past `MAX_SAFE_INTEGER`
  // minor units into a wrong-but-finite group total, and that
  // accumulation-only overflow throws here too.
  const groupMinorUnitsByRef = new Map<string, number>();
  for (const [ref, group] of groupsByRef) {
    if (group.length < 2) continue;
    let sumMinorUnits = 0;
    for (const candidate of group) {
      sumMinorUnits += toMinorUnits(candidate.amount);
      if (!Number.isSafeInteger(sumMinorUnits)) {
        throw new Error(
          `invalid reconcilePayouts: shared payoutRef ${JSON.stringify(ref)} amounts overflow minor-unit representation`,
        );
      }
    }
    groupMinorUnitsByRef.set(ref, sumMinorUnits);
  }
  // Second pass: place each candidate in input order, so every
  // group keeps input order even when references interleave.
  for (const candidate of candidates) {
    const row = ledgerByRef.get(candidate.ref);
    if (row === undefined) {
      result.taskOnly.push(candidate.task);
      continue;
    }
    if (row.payoutAmount === undefined) {
      // No ledger amount to compare against: pair on the reference
      // alone, whether the reference is shared or not.
      result.matched.push(candidate.task);
      continue;
    }
    const group = groupsByRef.get(candidate.ref)!;
    if (group.length === 1) {
      // Minor-unit comparison (backlog #1260): the same integer-cents
      // equality the shared-ref path uses, so one input cannot be a
      // match on one path and a mismatch on the other.
      if (
        toMinorUnits(candidate.amount) !== toMinorUnits(row.payoutAmount)
      ) {
        result.amountMismatch.push({
          task: candidate.task,
          ledger: row,
          taskAmount: candidate.amount,
          ledgerAmount: row.payoutAmount,
        });
        continue;
      }
      result.matched.push(candidate.task);
      continue;
    }
    // Shared reference: compare the batch total against the row.
    const groupMinorUnits = groupMinorUnitsByRef.get(candidate.ref)!;
    const groupAmount = groupMinorUnits / 100;
    if (groupMinorUnits !== toMinorUnits(row.payoutAmount)) {
      result.amountMismatch.push({
        task: candidate.task,
        ledger: row,
        taskAmount: candidate.amount,
        ledgerAmount: row.payoutAmount,
        groupAmount,
      });
      continue;
    }
    result.matched.push(candidate.task);
  }
  for (const row of ledger) {
    if (!seenRefs.has(row.payoutRef)) result.ledgerOnly.push(row);
  }
  return result;
}

/**
 * Arbitrated division of the still-payable quote (backlog #1541, port of
 * escrow-state-machine-ts #1449): how an `ARBITRATE_SPLIT` dispatch
 * divides the task's quoted amount between the worker and the refund,
 * in whole integer cents.
 *
 * - `workerCents`: the worker's share of the quote.
 * - `refundCents`: the refunded share, returned in full.
 *
 * The two shares must sum exactly to the remaining payable amount at
 * dispatch time — the quote on the last `ACCEPT` entry, in minor units
 * (see {@link toMinorUnits}): a split divides the whole quote, so
 * after a split nothing stays payable and the task is terminal
 * (`SPLIT_SETTLED`). Either share may be zero (100/0 pays the worker
 * in full, 0/100 refunds everything, both still recorded as a split
 * so the arbitration's intent stays in the audit trail), but a
 * negative or non-integer share is rejected, as is a sum that does
 * not match the quote — including overflow: the sum is compared in
 * `BigInt`, so two safe-integer shares whose sum exceeds
 * `Number.MAX_SAFE_INTEGER` are rejected as a mismatch instead of
 * silently rounding to a wrong total.
 *
 * Honest limit: the quorum backs the `"split"` outcome, not the
 * amounts — the shares are caller-asserted and recorded verbatim,
 * and the dispatch only checks that they sum to the quote. A caller
 * with dispatch rights can rule any division of the quote; the
 * split entry is evidence of what was ruled, not proof that the
 * division is fair (see README "Arbitration quorum").
 */
export interface ArbitrationSplitCents {
  workerCents: number;
  refundCents: number;
}

export interface TaskHistoryEntry {
  seq: number;
  event: TaskEvent;
  from: TaskState;
  to: TaskState;
  at: string; // ISO timestamp
  /**
   * Who performed the dispatch (a role name, a username, `system`).
   * At most {@link MAX_ACTOR_LENGTH} characters: dispatch() and
   * parseHistory() both reject longer actors, so an unbounded actor
   * can neither be written nor smuggled back in through an untrusted
   * log. A rolePolicy name is deliberately NOT capped — a policy is
   * configuration, never audit data (see {@link RolePolicy}).
   */
  actor?: string; // contributor | reviewer | moderator | system
  note?: string;
  /**
   * External payment reference (payout batch id, transfer id, …) for
   * settlement reconciliation. Conventionally attached to
   * `REQUEST_PAYOUT` / `PAYOUT_COMPLETE` entries via
   * `dispatch(event, { payoutRef })`; unlike `note`, it is a typed,
   * queryable field instead of free text. A `PAYOUT_COMPLETE` entry
   * without one is allowed but discouraged (see dispatch) — the library
   * cannot know whether an external payment really happened. At most
   * {@link MAX_PAYOUT_REF_LENGTH} characters: dispatch() and
   * parseHistory() both reject longer refs, so an unbounded ref can
   * neither be written nor smuggled back in through an untrusted log.
   */
  payoutRef?: string;
  /**
   * Actual settled payout amount (in the currency the external payment
   * used) for settlement reconciliation. Conventionally attached to the
   * `PAYOUT_COMPLETE` entry via `dispatch(event, { payoutAmount })`:
   * `payoutRef` says *which transfer*, this says *how much*. A
   * `PAYOUT_COMPLETE` entry without one is legal — the library cannot
   * observe the external payment — and counts as 0 in
   * {@link totalPaidOut} (documented as "sums only what was recorded").
   *
   * Stored verbatim on the audit entry once `dispatch()` has validated
   * it as a minor-unit amount (at most 2 decimal places, see
   * {@link DispatchOptions}); the {@link totalPaidOut} helper
   * accumulates such amounts in integer minor units. A legacy entry
   * read from an old snapshot may still carry sub-cent precision —
   * `parseHistory` deliberately does not reject it, so old audit logs
   * stay readable; only new `dispatch()` writes are gated.
   */
  payoutAmount?: number;
  /**
   * Quoted (owed) payout amount — what the task was agreed to pay,
   * as opposed to {@link payoutAmount}, which records what actually
   * settled. Conventionally attached to the `ACCEPT` entry via
   * `dispatch("ACCEPT", { quotedAmount })`: acceptance is the moment
   * the price is agreed. A task without one simply has no recorded
   * quote — the library cannot invent what was owed.
   *
   * Stored verbatim on the audit entry once `dispatch()` has validated
   * it as a minor-unit amount (at most 2 decimal places), exactly like
   * `payoutAmount` — and, like `payoutAmount`, a legacy entry read from
   * an old snapshot may still carry sub-cent precision without being
   * rejected. The {@link payoutMismatch} helper compares the last
   * `ACCEPT` quote against the `PAYOUT_COMPLETE` settled amount for
   * settlement reconciliation.
   */
  quotedAmount?: number;
  /**
   * Reference to the evidence behind an arbitration decision — a
   * dispute case id, a ticket URL, an attestation hash — recorded on
   * `ARBITRATE_APPROVE` / `ARBITRATE_REJECT` / `ARBITRATE_SPLIT` entries via
   * `dispatch(event, { evidence })`. Evidence is a reference, not a
   * verdict: the library cannot verify that the referenced evidence is
   * real or that it supports the decision; it only guarantees the
   * audit trail records what the moderator cited, so a later review
   * can tell an evidenced ruling from an unevidenced one. Only
   * arbitration entries may carry it — `dispatch()` and
   * `parseHistory()` both reject `evidence` on any other event, so a
   * stray reference can neither be written nor smuggled back in
   * through an untrusted log. At most
   * {@link MAX_EVIDENCE_LENGTH} characters (see
   * {@link DispatchOptions}). When the task was constructed with
   * {@link TaskLifecycleOptions.requireArbitrationEvidence}, an
   * arbitration dispatch without one is refused outright.
   */
  evidence?: string;
  /**
   * Arbitrated split of the still-payable quote — see
   * {@link ArbitrationSplitCents}. Only present on ARBITRATE_SPLIT
   * entries (dispatch requires it there and rejects it on any other
   * event). Recorded verbatim and covered by the hash chain, so a
   * persisted entry whose split is rewritten breaks
   * {@link verifyHistoryChain}.
   */
  splitCents?: ArbitrationSplitCents;
  /**
   * Hash-chain link to the previous audit entry (see the "Audit-history
   * hash chain" section). `dispatch()` writes both fields on every
   * entry: `prevHash` is the previous entry's `hash` (the genesis
   * entry's `prevHash` is the {@link GENESIS_PREV_HASH} constant), and
   * `hash = sha256(canonical(entry sans hash) + prevHash)` — or, when
   * the task was constructed with
   * {@link TaskLifecycleOptions.auditSecret},
   * `hash = hmac_sha256(secret, canonical(entry sans hash) + prevHash)`
   * (keyed mode; the canonical bytes are identical either way).
   *
   * Entries produced before this feature existed carry neither field —
   * they are legacy and still accepted everywhere (see
   * {@link parseHistory} and {@link verifyHistoryChain}); the two fields
   * are all-or-nothing per entry and per history. The `| undefined` is
   * deliberate: adversarial shapes handed to {@link verifyHistoryChain}
   * may set either field explicitly to `undefined` (a hash deleted on
   * one entry), and verification must answer `false`, never throw.
   */
  prevHash?: string | undefined;
  /**
   * Content hash of this entry within the audit-history hash chain.
   * Recomputed by {@link verifyHistoryChain} (and enforced by
   * {@link parseHistory}); rewriting any field of a chained entry
   * invalidates it. See `prevHash` for the chaining rule.
   */
  hash?: string | undefined;
}

/**
 * Event-level RBAC policy: which actor names may dispatch which events.
 *
 * The map is partial — an event absent from the policy is unrestricted
 * (any caller, with or without an actor). An event present in the policy
 * requires `dispatch` to carry an `actor` that exactly matches one of the
 * listed names (exact string equality, case-sensitive); anything else
 * throws `actor not authorized for …`.
 *
 * This is a caller-supplied allowlist, not identity: the library cannot
 * verify who "senior-moderator" really is. It only guarantees the audit
 * trail records the actor string it was given, and that dispatches
 * violating the declared policy never happen. Like `maxResubmits`, the
 * policy is task configuration: it survives `toJSON()`/`fromJSON()`
 * round-trips and can be re-attached on `fromHistory()`.
 *
 * Policy names are deliberately NOT length-capped (see
 * {@link MAX_ACTOR_LENGTH}): a policy name is never written into the
 * audit history, so it carries no volume risk, and capping it would
 * break restoring snapshots that already carry an overlong name. An
 * overlong policy name is only dead configuration — dispatch() rejects
 * any actor longer than the cap before the RBAC check, so the name can
 * never match a legal dispatch.
 */
export type RolePolicy = Partial<Record<TaskEvent, string[]>>;

/**
 * Constructor options for TaskLifecycle.
 *
 * `maxResubmits` caps how many times `dispatch("RESUBMIT")` may run on
 * this task — a retry budget, defaulting to `Infinity` (unlimited, exactly
 * the pre-budget behavior). Must be a non-negative integer or `Infinity`;
 * anything else throws `invalid option: …` at construction. The count of
 * used resubmits is derived from the append-only history (the entries are
 * the audit truth), so it survives `toJSON()`/`fromJSON()` round-trips
 * automatically: only the budget itself is stored in the snapshot
 * envelope.
 *
 * `maxDisputes` caps how many appeal rounds — `dispatch("DISPUTE")`
 * (REJECTED → DISPUTED → arbitration → back to REJECTED, on to
 * APPROVED, or split-settled into SPLIT_SETTLED) — a task may run. Same rules as `maxResubmits`: non-negative
 * integer or `Infinity` (default unlimited, exactly the pre-budget
 * behavior), used count derived from the history, only the finite budget
 * stored in the snapshot envelope. This is the task-level answer to the
 * "bound appeals" production habit.
 *
 * `maxVisitsByState` caps how many times the task may ENTER each listed
 * state — a per-state visit budget, for the "a task bouncing between
 * CAPTURING and REJECTED forever" shape that the event budgets cannot
 * express: `maxResubmits` counts RESUBMIT actions, but one resubmit can
 * carry the task through several states, and a task can re-enter a state
 * without any budgeted event at all. A visit is counted as 1 for the
 * task's initial state (the first history entry's `from`, or the current
 * state when the history is still empty) plus 1 per history entry whose
 * `to` is that state — so the count is derived from the append-only
 * history, exactly like the event budgets, and survives `toJSON()` /
 * `fromJSON()` round-trips without resetting. States absent from the map
 * are unlimited, and omitting the map disables the check entirely (the
 * pre-budget behavior). Each budget must be a positive integer — 0
 * would already be spent by the initial visit itself, so it is a
 * construction error, not a usable budget; anything else throws
 * `invalid option: …` at construction. Only a non-empty map is stored
 * in the snapshot envelope (an empty map is omitted, keeping legacy
 * snapshots byte-identical), and `fromHistory()` re-attaches it via
 * opts like the other budgets.
 *
 * `rolePolicy` is an optional {@link RolePolicy}: event → allowed actor
 * names. Events not listed are unrestricted; omitting the policy disables
 * the check entirely (the pre-policy behavior). Invalid policies throw
 * `invalid option: …` at construction.
 *
 * `idempotencyKeys` is an optional list of already-consumed dispatch
 * idempotency keys to seed the task with — the re-attachment path for
 * `fromHistory()`, whose audit log cannot carry the key set (keys are
 * dispatch configuration, not audit data). Each key must be a non-empty
 * string of at most {@link MAX_IDEMPOTENCY_KEY_LENGTH} characters;
 * duplicates are deduped. Keys restored this way (or via
 * `fromJSON()`, which reads them from the snapshot envelope) keep their
 * exactly-once effect: dispatching with one is a no-op. Seeded keys
 * carry no fingerprint (see {@link IdempotencyFingerprint}), so a
 * seeded key keeps the legacy any-event no-op — a legacy key is a
 * bare key, and the binding is never invented after the fact.
 * Invalid values throw `invalid option: …` at construction.
 *
 * `idempotencyKeyFingerprints` is an optional record that re-attaches
 * the fingerprint a seeded key was consumed with (see
 * {@link IdempotencyFingerprint} for the shape): the counterpart to
 * `idempotencyKeys` for `fromHistory()` restores that need the binding
 * preserved, not just the bare key. Every record key must already be
 * present in `idempotencyKeys` — a fingerprint for a key the task
 * never consumed is rejected at construction, fail-closed. Keys left
 * out of the record stay legacy bare keys. Invalid values throw
 * `invalid option: …` at construction.
 *
 * `requirePayoutRef` is an optional boolean (default `false`): when
 * `true`, `dispatch("PAYOUT_COMPLETE")` without a `payoutRef` throws
 * `payout reference required: …` and appends nothing. This is the
 * opt-in up-front counterpart to the advisory default and the
 * `unreconciledPayouts()` post-hoc reconciliation helper — for payout
 * flows where an external transfer reference always exists. The switch
 * is task configuration, not audit data, but it IS written into the
 * `toJSON()` snapshot envelope when enabled (`requirePayoutRef: true`
 * only; a gate-off task's snapshot keeps its legacy shape), so
 * `fromJSON()` restores it — an explicit `opts.requirePayoutRef`
 * overrides the snapshot's value, and a legacy snapshot without the
 * field restores gate-off. `fromHistory(id, history,
 * { requirePayoutRef: true })` still re-enables it on a history-only
 * rebuild. Invalid values throw `invalid option: …` at construction.
 *
 * `requirePayoutAmount` is an optional boolean (default `false`): when
 * `true`, `dispatch("PAYOUT_COMPLETE")` without a `payoutAmount` throws
 * `payout amount required: …` and appends nothing. This is the
 * opt-in up-front counterpart to the advisory default and the
 * `unreconciledPayouts()` post-hoc reconciliation helper — for payout
 * flows where a settled amount is always known. The gate only checks
 * presence: a present amount still goes through the usual dispatch
 * validation (finite, non-negative, at most 2 decimal places), so
 * `NaN`/negative/sub-cent amounts are rejected with the same
 * `invalid dispatch options: …` error whether the switch is on or off,
 * and `0` is a legal amount (a zero-value settlement is still a
 * settlement). The switch is task configuration, not audit data, but
 * it IS written into the `toJSON()` snapshot envelope when enabled,
 * so `fromJSON()` restores it — an explicit `opts.requirePayoutAmount`
 * overrides the snapshot's value, and a legacy snapshot without the
 * field restores gate-off. `fromHistory(id, history,
 * { requirePayoutAmount: true })` still re-enables it on a
 * history-only rebuild. Invalid values throw `invalid option: …` at
 * construction.
 *
 * `requireExactPayout` is an optional boolean (default `false`): when
 * `true`, `dispatch("PAYOUT_COMPLETE")` whose `payoutAmount` differs
 * from the `quotedAmount` on the last `ACCEPT` entry throws
 * `payout amount mismatch: …` and appends nothing. This is the opt-in
 * up-front counterpart to the advisory {@link payoutMismatch} helper,
 * which only reports the difference after the fact — for payout flows
 * where the settled amount must equal the agreed quote to the cent.
 * The comparison is in integer minor units ({@link toMinorUnits}), so
 * a legacy sub-cent pair that rounds to the same cent is not a
 * mismatch, exactly the rule `payoutMismatch` uses. With installments
 * (backlog #1635) the compared amount is cumulative — every
 * `PARTIAL_PAYOUT` installment plus the closing `PAYOUT_COMPLETE`
 * amount — so a task that paid 60 in installments closes with a 40
 * final payment, and an installment that would take the cumulative
 * total past the quote is refused outright (the exact settlement
 * would become unreachable). The gate only compares when both amounts
 * exist: a task whose last `ACCEPT` entry carries no `quotedAmount`
 * has nothing to compare against, so the dispatch passes (the same
 * "no quote, no mismatch" rule `payoutMismatch` returns `undefined`
 * under), and a missing `payoutAmount` is the `requirePayoutAmount`
 * gate's job, not this one's — the two switches stay orthogonal, and
 * enabling only this one never turns a missing amount into an error.
 * The switch is task configuration, not audit data, but it IS written
 * into the `toJSON()` snapshot envelope when enabled, so `fromJSON()`
 * restores it — an explicit `opts.requireExactPayout` overrides the
 * snapshot's value, and a legacy snapshot without the field restores
 * gate-off. `fromHistory(id, history, { requireExactPayout: true })`
 * still re-enables it on a history-only rebuild. Invalid values throw
 * `invalid option: …` at construction.
 *
 * `maxPayoutAmount` is an optional cap on the settled amount a
 * `PAYOUT_COMPLETE` dispatch may carry — the task-level answer to
 * the "a $200 quote settled for $2,000,000" shape: when set,
 * `dispatch("PAYOUT_COMPLETE")` whose `payoutAmount` exceeds the
 * cap throws `payout amount exceeds maxPayoutAmount: …` and
 * appends nothing. Exactly at the cap passes. With installments
 * (backlog #1635) the capped amount is cumulative — every
 * `PARTIAL_PAYOUT` installment plus the closing `PAYOUT_COMPLETE`
 * amount — so splitting a payment across installments cannot smuggle
 * it past the cap, and an installment that would take the cumulative
 * total past the cap is refused outright. The cap must be a
 * positive finite number with at most 2 decimal places — the same
 * minor-unit bar dispatch applies to `payoutAmount` itself — so
 * the comparison runs in integer minor units ({@link toMinorUnits})
 * and the cap can never silently round to a different cent than
 * the caller wrote; anything else throws `invalid option: …` at
 * construction. The gate only fires when an amount is present: a
 * missing `payoutAmount` is the `requirePayoutAmount` gate's job,
 * not this one's, and the cap never constrains the `quotedAmount`
 * on `ACCEPT` — only the settled amount. With `requireExactPayout`
 * also on, both gates must pass: the amount must equal the quote
 * AND stay under the cap. The cap is task configuration, not audit
 * data, but it IS written into the `toJSON()` snapshot envelope
 * when set, so `fromJSON()` restores it, and a legacy snapshot
 * without the field restores uncapped. `fromHistory(id, history,
 * { maxPayoutAmount: N })` re-enables it on a history-only
 * rebuild. Like `maxDisputes`, it is a budget for future
 * dispatches: a snapshot whose history already holds a payout
 * above the cap is still a valid record — rehydration does not
 * throw; the next over-cap dispatch will.
 *
 * `requireActor` is an optional boolean (default `false`): when `true`,
 * every `dispatch()` without an `actor` throws
 * `actor required: …` and appends nothing. This is the opt-in up-front
 * counterpart to the advisory default, under which an anonymous dispatch
 * is legal and the entry simply omits the actor — for audit regimes
 * where every state change must be attributable to a named actor. It
 * complements, rather than replaces, `rolePolicy`: a policy only
 * constrains the events it lists, while `requireActor` constrains all
 * of them (a listed event still needs a matching actor, not just any
 * actor). Like `requirePayoutRef`, the switch is task configuration,
 * not audit data, but it IS written into the `toJSON()` snapshot
 * envelope when enabled, so `fromJSON()` restores it — an explicit
 * `opts.requireActor` overrides the snapshot's value, and a legacy
 * snapshot without the field restores gate-off.
 * `fromHistory(id, history, { requireActor: true })` still re-enables
 * it on a history-only rebuild. Invalid values throw
 * `invalid option: …` at construction.
 *
 * `requireArbitrationEvidence` is an optional boolean (default
 * `false`): when `true`, `dispatch("ARBITRATE_APPROVE")`,
 * `dispatch("ARBITRATE_REJECT")`, and `dispatch("ARBITRATE_SPLIT")`
 * without an `evidence` reference throw
 * `arbitration evidence required: …` and append nothing. This is the
 * opt-in up-front counterpart to the advisory default, under which an
 * unevidenced ruling is legal and the entry simply omits the evidence
 * — for audit regimes where a moderator's ruling must cite its basis,
 * so a later review can tell an evidenced ruling from an unevidenced
 * one. Requiring evidence cannot verify the evidence is real or
 * supports the ruling — arbitration is a moderator trust decision,
 * and the library cannot check the cited case — it only guarantees
 * the audit trail records what was cited. Unlike `requirePayoutRef`,
 * the switch is pure instance configuration: it is NEVER written into
 * the `toJSON()` snapshot, so a rehydrated task restores gate-off and
 * must be re-enabled explicitly (`fromJSON(snapshot,
 * { requireArbitrationEvidence: true })` or `fromHistory(id, history,
 * { requireArbitrationEvidence: true })`). Mirrors
 * escrow-state-machine-ts's `EscrowOptions.requireVerifyEvidence`
 * (backlog #78) for the `VERIFY_PASS` gate. Invalid values throw
 * `invalid option: …` at construction.
 *
 * `auditSecret` is an optional secret (string or Buffer) that upgrades
 * the audit-history hash chain from plain SHA-256 to HMAC-SHA256
 * (keyed mode): every entry's `hash` becomes
 * `hmac_sha256(secret, canonical(entry) + prevHash)`, with the
 * canonical byte format unchanged. Rewriting a persisted log then
 * requires the secret as well as the data, so a full-log rewrite with
 * recomputed hashes is detected without it. Verification is
 * fail-closed across modes: a keyed chain does not verify without the
 * secret or with the wrong one, and an unkeyed chain does not verify
 * when a secret is supplied. Must be non-empty when set (an empty
 * secret is a construction error — it would silently provide no MAC
 * security). Default: `undefined` (unkeyed chain, exactly the legacy
 * behavior). Like `requirePayoutRef`, the secret is task
 * configuration, not audit data: it is NEVER written into the
 * `toJSON()` snapshot, so a rehydrated task must be given it again —
 * `fromJSON(snapshot, { auditSecret })` or
 * `fromHistory(id, history, { auditSecret })` — and a keyed snapshot
 * restored without it (or with the wrong secret) is rejected as a
 * broken hash chain. Key generation, storage, and distribution are
 * the caller's responsibility.
 */
export interface TaskLifecycleOptions {
  maxResubmits?: number;
  maxDisputes?: number;
  maxVisitsByState?: Partial<Record<TaskState, number>>;
  rolePolicy?: RolePolicy;
  requirePayoutRef?: boolean;
  requirePayoutAmount?: boolean;
  requireExactPayout?: boolean;
  maxPayoutAmount?: number;
  requireActor?: boolean;
  requireArbitrationEvidence?: boolean;
  idempotencyKeys?: string[];
  idempotencyKeyFingerprints?: Record<string, IdempotencyFingerprint>;
  auditSecret?: AuditSecret;
  /**
   * Per-state advisory SLA deadlines, attached at construction. Keys
   * are states, values are `Date` or parseable date strings, stored
   * canonical-ISO exactly like `setSlaDeadline` stores them. This is
   * the only way to carry deadlines across a history-only rebuild:
   * `fromHistory(id, history, { slaDeadlines })` passes this option
   * through the constructor, because the audit log itself carries no
   * deadlines. Deadlines stay advisory (see `setSlaDeadline`): they
   * never move the task, and expiry still requires an explicit
   * `EXPIRE` dispatch. Like the other options, deadlines are task
   * configuration, not audit data — but unlike `auditSecret` they
   * ARE written into the `toJSON()` snapshot, so a snapshot restore
   * recovers them without this option.
   */
  slaDeadlines?: Partial<Record<TaskState, Date | string>>;
}

/**
 * Whitelist of `TaskLifecycleOptions` field names. A field outside this
 * set is rejected, never silently dropped: a typo'd `maxResubmits`
 * (e.g. `maxResubmit`) would otherwise parse as "no budget" and
 * quietly disable the resubmit retry control. Mirrors the escrow
 * state machine's `ESCROW_OPTION_FIELDS` guard (backlog #548) on the
 * same principle — constructor options are live risk controls
 * (budgets, RBAC, payout evidence, audit key), so a misspelled key is
 * worse here than in a snapshot. `TaskLifecycle.fromHistory` funnels
 * its `opts` through the same constructor, so the rebuild path gets
 * the same protection; `fromJSON` builds its own options object from
 * the parsed snapshot, so it can never carry an unknown field.
 */
const TASK_OPTION_FIELDS = new Set([
  "maxResubmits",
  "maxDisputes",
  "maxVisitsByState",
  "rolePolicy",
  "requirePayoutRef",
  "requirePayoutAmount",
  "requireExactPayout",
  "maxPayoutAmount",
  "requireActor",
  "requireArbitrationEvidence",
  "idempotencyKeys",
  "idempotencyKeyFingerprints",
  "auditSecret",
  "slaDeadlines",
]);

/**
 * Whitelist of `DispatchOptions` field names, enforced by
 * {@link TaskLifecycle.dispatch} (backlog #1255, the paired counterpart
 * of escrow-state-machine-ts's `DISPATCH_OPTION_FIELDS`, backlog #1254).
 * A field outside this set is rejected, never silently dropped: a
 * typo'd `payoutRef` (e.g. `payoutref`) would otherwise parse as "no
 * reference" and quietly drop the settlement-reconciliation anchor, and
 * a typo'd `quotedAmount` would drop the quote the payout is reconciled
 * against — the same silent-config-loss class the constructor-side
 * `TASK_OPTION_FIELDS` guard already closes, moved from construction
 * time to every dispatch. The set must stay in lockstep with the
 * `DispatchOptions` interface; adding a field there without adding it
 * here makes the new option unusable.
 */
const DISPATCH_OPTION_FIELDS = new Set([
  "actor",
  "note",
  "at",
  "payoutRef",
  "payoutAmount",
  "quotedAmount",
  "evidence",
  "splitCents",
  "idempotencyKey",
  "expectedSeq",
]);

function assertRequirePayoutRef(value: unknown, tag: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new Error(
      `${tag}: requirePayoutRef must be a boolean, got ${String(value)}`,
    );
  }
  return value;
}

function assertRequirePayoutAmount(value: unknown, tag: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new Error(
      `${tag}: requirePayoutAmount must be a boolean, got ${String(value)}`,
    );
  }
  return value;
}

function assertRequireExactPayout(value: unknown, tag: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new Error(
      `${tag}: requireExactPayout must be a boolean, got ${String(value)}`,
    );
  }
  return value;
}

function assertRequireActor(value: unknown, tag: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new Error(
      `${tag}: requireActor must be a boolean, got ${String(value)}`,
    );
  }
  return value;
}

function assertRequireArbitrationEvidence(
  value: unknown,
  tag: string,
): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new Error(
      `${tag}: requireArbitrationEvidence must be a boolean, got ${String(value)}`,
    );
  }
  return value;
}

/**
 * Validate a list of idempotency keys into a deduped set.
 *
 * `undefined` means "no keys" (the default). Otherwise the value must be
 * an array of non-empty strings, each at most
 * {@link MAX_IDEMPOTENCY_KEY_LENGTH} characters — the same bar
 * dispatch() applies to a single key. Duplicates are harmless and
 * deduped (first occurrence wins, preserving insertion order for
 * snapshot round-trips). Anything else throws
 * `<tag>: idempotencyKeys …`.
 */
function assertIdempotencyKeys(
  value: unknown,
  tag: string,
): Set<string> {
  const keys = new Set<string>();
  if (value === undefined) return keys;
  if (!Array.isArray(value)) {
    throw new Error(
      `${tag}: idempotencyKeys must be an array of non-empty strings, got ${typeof value}`,
    );
  }
  for (const key of value) {
    if (typeof key !== "string" || key.length === 0) {
      throw new Error(
        `${tag}: idempotencyKeys entries must be non-empty strings, got ${JSON.stringify(key)}`,
      );
    }
    if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      throw new Error(
        `${tag}: idempotencyKeys entries must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters, got ${key.length}`,
      );
    }
    keys.add(key);
  }
  return keys;
}

/**
 * The dispatch a consumed idempotency key is bound to (backlog #1424):
 * the event it first executed, plus the payload fields that identify
 * that execution — `actor`, `payoutRef`, `payoutAmount`,
 * `quotedAmount`, `evidence`, `splitCents`, each recorded only when the dispatch
 * carried it. `evidence` belongs here for the same reason `payoutRef`
 * does: the cited basis identifies the arbitration decision, so a
 * retry citing different evidence is a different dispatch, not a
 * redelivery of the first ruling. `splitCents` belongs here for the
 * same reason: the split amounts ARE the ARBITRATE_SPLIT event, so
 * a retry dividing the quote differently is a different arbitration,
 * not a redelivery of the first ruling.
 * `at` and `expectedSeq` are deliberately NOT part of the fingerprint:
 * a legitimate retry may legitimately carry a fresh timestamp or a
 * fresh seq, and binding those would turn a retry into a conflict.
 * `note` is excluded for the same reason a fingerprint is about the
 * payment identity of the dispatch, not its annotation: two retries of
 * one payout that differ only in their note are the same dispatch.
 *
 * A key with no fingerprint is a legacy key: it was seeded through
 * `TaskLifecycleOptions.idempotencyKeys` (or restored from a snapshot
 * written before fingerprints existed), and it keeps the pre-#1424
 * any-event no-op — the binding only exists where the fingerprint
 * was recorded, never invented after the fact.
 */
export interface IdempotencyFingerprint {
  event: TaskEvent;
  actor?: string;
  payoutRef?: string;
  payoutAmount?: number;
  quotedAmount?: number;
  evidence?: string;
  splitCents?: ArbitrationSplitCents;
}

/** Whitelist of {@link IdempotencyFingerprint} field names. */
const IDEMPOTENCY_FINGERPRINT_FIELDS = new Set([
  "event",
  "actor",
  "payoutRef",
  "payoutAmount",
  "quotedAmount",
  "evidence",
  "splitCents",
]);

/**
 * Build the fingerprint a dispatch records when its idempotency key is
 * consumed: the event plus exactly the payload fields the dispatch
 * carried (see {@link IdempotencyFingerprint} for what is excluded and
 * why). Called at the dedupe check and again at the consume point, so
 * the stored fingerprint is always the one the check compared against.
 */
function buildIdempotencyFingerprint(
  event: TaskEvent,
  opts?: DispatchOptions,
): IdempotencyFingerprint {
  const fingerprint: IdempotencyFingerprint = { event };
  if (opts?.actor !== undefined) fingerprint.actor = opts.actor;
  if (opts?.payoutRef !== undefined) fingerprint.payoutRef = opts.payoutRef;
  if (opts?.payoutAmount !== undefined)
    fingerprint.payoutAmount = opts.payoutAmount;
  if (opts?.quotedAmount !== undefined)
    fingerprint.quotedAmount = opts.quotedAmount;
  if (opts?.evidence !== undefined) fingerprint.evidence = opts.evidence;
  if (opts?.splitCents !== undefined)
    fingerprint.splitCents = { ...opts.splitCents };
  return fingerprint;
}

/**
 * Two fingerprints are the same dispatch when every recorded field
 * matches: `undefined` (field absent) compares equal to `undefined`,
 * so a retry that omits a field the first call omitted still matches,
 * while a retry that adds or changes any recorded field does not.
 * Amounts compare by numeric value — `100` and `100.0` are the same
 * double, so they are the same fingerprint.
 */
function sameIdempotencyFingerprint(
  a: IdempotencyFingerprint,
  b: IdempotencyFingerprint,
): boolean {
  return (
    a.event === b.event &&
    a.actor === b.actor &&
    a.payoutRef === b.payoutRef &&
    a.payoutAmount === b.payoutAmount &&
    a.quotedAmount === b.quotedAmount &&
    a.evidence === b.evidence &&
    sameSplitCents(a.splitCents, b.splitCents)
  );
}

/** Split comparison for {@link sameIdempotencyFingerprint}. */
function sameSplitCents(
  a: ArbitrationSplitCents | undefined,
  b: ArbitrationSplitCents | undefined,
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a.workerCents === b.workerCents && a.refundCents === b.refundCents
  );
}

/**
 * Validate a per-key fingerprint record into a map.
 *
 * `undefined` means "no fingerprints" (the default — every key is a
 * legacy bare key). Otherwise the value must be a plain record mapping
 * consumed-key strings to {@link IdempotencyFingerprint} objects, and
 * every record key must already be present in `keys` (the consumed-key
 * list validated by {@link assertIdempotencyKeys}): a fingerprint for
 * a key the task never consumed is inconsistent data, rejected
 * fail-closed rather than silently stored. Each fingerprint's `event`
 * must be a known {@link TaskEvent} — a fingerprint naming an event
 * the machine does not know can never match a real dispatch, so it is
 * rejected here instead of persisting as dead data. The payload fields
 * take the same bar the history-entry parser applies to the same
 * fields (non-empty strings within their length caps, finite
 * non-negative amounts); an unknown fingerprint field is rejected,
 * never silently dropped. Anything else throws
 * `<tag>: idempotencyKeyFingerprints …`.
 */
function assertIdempotencyKeyFingerprints(
  value: unknown,
  tag: string,
  keys: Set<string>,
): Map<string, IdempotencyFingerprint> {
  const fingerprints = new Map<string, IdempotencyFingerprint>();
  if (value === undefined) return fingerprints;
  if (!isRecord(value)) {
    throw new Error(
      `${tag}: idempotencyKeyFingerprints must be an object mapping idempotency keys to fingerprints, got ${typeof value}`,
    );
  }
  for (const [key, raw] of Object.entries(value)) {
    if (typeof key !== "string" || key.length === 0) {
      throw new Error(
        `${tag}: idempotencyKeyFingerprints keys must be non-empty strings, got ${JSON.stringify(key)}`,
      );
    }
    if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      throw new Error(
        `${tag}: idempotencyKeyFingerprints keys must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters, got ${key.length}`,
      );
    }
    if (!keys.has(key)) {
      throw new Error(
        `${tag}: idempotencyKeyFingerprints key ${JSON.stringify(key)} has no matching idempotencyKeys entry`,
      );
    }
    if (!isRecord(raw)) {
      throw new Error(
        `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] must be an object`,
      );
    }
    for (const field of Object.keys(raw)) {
      if (!IDEMPOTENCY_FINGERPRINT_FIELDS.has(field)) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] has unknown field "${field}"`,
        );
      }
    }
    if (!EVENTS.has(raw.event as TaskEvent)) {
      throw new Error(
        `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] has unknown event ${String(raw.event)}`,
      );
    }
    const fingerprint: IdempotencyFingerprint = {
      event: raw.event as TaskEvent,
    };
    if (raw.actor !== undefined) {
      if (typeof raw.actor !== "string" || raw.actor.length === 0) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] actor must be a non-empty string, got ${JSON.stringify(raw.actor)}`,
        );
      }
      if (raw.actor.length > MAX_ACTOR_LENGTH) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] actor must be at most ${MAX_ACTOR_LENGTH} characters, got ${raw.actor.length}`,
        );
      }
      fingerprint.actor = raw.actor;
    }
    if (raw.payoutRef !== undefined) {
      if (typeof raw.payoutRef !== "string" || raw.payoutRef.length === 0) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] payoutRef must be a non-empty string, got ${JSON.stringify(raw.payoutRef)}`,
        );
      }
      if (raw.payoutRef.length > MAX_PAYOUT_REF_LENGTH) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] payoutRef must be at most ${MAX_PAYOUT_REF_LENGTH} characters, got ${raw.payoutRef.length}`,
        );
      }
      fingerprint.payoutRef = raw.payoutRef;
    }
    if (raw.payoutAmount !== undefined) {
      if (
        typeof raw.payoutAmount !== "number" ||
        !Number.isFinite(raw.payoutAmount) ||
        raw.payoutAmount < 0
      ) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] payoutAmount must be a non-negative finite number, got ${String(raw.payoutAmount)}`,
        );
      }
      fingerprint.payoutAmount = raw.payoutAmount;
    }
    if (raw.quotedAmount !== undefined) {
      if (
        typeof raw.quotedAmount !== "number" ||
        !Number.isFinite(raw.quotedAmount) ||
        raw.quotedAmount < 0
      ) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] quotedAmount must be a non-negative finite number, got ${String(raw.quotedAmount)}`,
        );
      }
      fingerprint.quotedAmount = raw.quotedAmount;
    }
    if (raw.evidence !== undefined) {
      if (typeof raw.evidence !== "string" || raw.evidence.length === 0) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] evidence must be a non-empty string, got ${JSON.stringify(raw.evidence)}`,
        );
      }
      if (raw.evidence.length > MAX_EVIDENCE_LENGTH) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${raw.evidence.length}`,
        );
      }
      fingerprint.evidence = raw.evidence;
    }
    if (raw.splitCents !== undefined) {
      const split = raw.splitCents;
      if (!isRecord(split)) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] splitCents must be an object { workerCents, refundCents }, got ${Array.isArray(split) ? "array" : typeof split}`,
        );
      }
      for (const field of Object.keys(split)) {
        if (field !== "workerCents" && field !== "refundCents") {
          throw new Error(
            `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] splitCents has unknown field "${field}"`,
          );
        }
      }
      const { workerCents, refundCents } = split as {
        workerCents?: unknown;
        refundCents?: unknown;
      };
      if (
        typeof workerCents !== "number" ||
        !Number.isSafeInteger(workerCents) ||
        workerCents < 0
      ) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] splitCents workerCents must be a non-negative safe integer number of cents, got ${JSON.stringify(workerCents)}`,
        );
      }
      if (
        typeof refundCents !== "number" ||
        !Number.isSafeInteger(refundCents) ||
        refundCents < 0
      ) {
        throw new Error(
          `${tag}: idempotencyKeyFingerprints[${JSON.stringify(key)}] splitCents refundCents must be a non-negative safe integer number of cents, got ${JSON.stringify(refundCents)}`,
        );
      }
      fingerprint.splitCents = { workerCents, refundCents };
    }
    fingerprints.set(key, fingerprint);
  }
  return fingerprints;
}

/**
 * Validate a per-state SLA deadline map into normalized ISO strings.
 *
 * `undefined` means "no deadlines" (the default). Otherwise the value
 * must be a plain record whose keys are known states and whose values
 * are `Date` objects or parseable date strings — the same bar
 * `setSlaDeadline` applies to a single deadline, with the same
 * canonical-ISO normalization. Anything else throws
 * `<tag>: slaDeadlines …`, fail-fast at construction, so a bad map
 * can never produce a task that looks configured but is not.
 */
function assertSlaDeadlines(
  value: unknown,
  tag: string,
): Map<TaskState, string> {
  const deadlines = new Map<TaskState, string>();
  if (value === undefined) return deadlines;
  if (!isRecord(value)) {
    throw new Error(
      `${tag}: slaDeadlines must be an object, got ${typeof value}`,
    );
  }
  for (const [state, deadline] of Object.entries(value)) {
    if (!STATES.has(state as TaskState)) {
      throw new Error(`${tag}: slaDeadlines has unknown state ${state}`);
    }
    if (!(deadline instanceof Date) && typeof deadline !== "string") {
      throw new Error(
        `${tag}: slaDeadlines[${state}] must be a Date or string, got ${typeof deadline}`,
      );
    }
    const ms =
      deadline instanceof Date ? deadline.getTime() : Date.parse(deadline);
    if (Number.isNaN(ms)) {
      throw new Error(
        `${tag}: slaDeadlines[${state}] is not a parseable date: ${String(deadline)}`,
      );
    }
    deadlines.set(state as TaskState, new Date(ms).toISOString());
  }
  return deadlines;
}

function assertMaxResubmits(value: unknown, tag: string): number {
  if (value === undefined) return Infinity;
  if (
    typeof value !== "number" ||
    Number.isNaN(value) ||
    !(value === Infinity || (Number.isInteger(value) && value >= 0))
  ) {
    throw new Error(
      `${tag}: maxResubmits must be a non-negative integer or Infinity, got ${String(value)}`,
    );
  }
  return value;
}

function assertMaxDisputes(value: unknown, tag: string): number {
  if (value === undefined) return Infinity;
  if (
    typeof value !== "number" ||
    Number.isNaN(value) ||
    !(value === Infinity || (Number.isInteger(value) && value >= 0))
  ) {
    throw new Error(
      `${tag}: maxDisputes must be a non-negative integer or Infinity, got ${String(value)}`,
    );
  }
  return value;
}

/**
 * Validate a payout-amount cap into the stored cap, or `undefined`
 * for "no cap".
 *
 * `undefined` means "no cap" (the default: any validated payout
 * amount settles, exactly the pre-cap behavior). Otherwise the value
 * must be a positive finite number that is exactly representable in
 * integer minor units (at most 2 decimal places) — the same money
 * bar dispatch applies to `payoutAmount` itself, so the gate
 * compares two amounts on the same cent grid and the cap can never
 * silently round to a different cent than the caller wrote. A cap
 * of 0 would reject every positive settlement, so it is a
 * construction error, not a usable cap. Anything else throws
 * `<tag>: maxPayoutAmount …`, fail-fast at construction, so a bad
 * cap can never produce a task that looks capped but is not.
 * `toMinorUnits` throws on amounts too large for the minor-unit
 * range; that is the same rejection, reported under this option's
 * name.
 */
function assertMaxPayoutAmount(
  value: unknown,
  tag: string,
): number | undefined {
  if (value === undefined) return undefined;
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    throw new Error(
      `${tag}: maxPayoutAmount must be a positive finite number, got ${String(value)}`,
    );
  }
  let roundTrips = false;
  try {
    roundTrips = toMinorUnits(value) / 100 === value;
  } catch {
    roundTrips = false;
  }
  if (!roundTrips) {
    throw new Error(
      `${tag}: maxPayoutAmount must be a minor-unit amount (at most 2 decimal places), got ${String(value)}`,
    );
  }
  return value;
}

/**
 * Validate a per-state visit-budget map into a normalized lookup map.
 *
 * `undefined` means "no budgets" (the default: every state unlimited).
 * Otherwise the value must be a plain record whose keys are known states
 * and whose values are positive integers — 0 is rejected, not just
 * non-integers: the task's initial state already counts as one visit,
 * so a 0 budget could never admit even the state the task starts in.
 * Anything else throws `<tag>: maxVisitsByState …`, fail-fast at
 * construction, so a bad map can never produce a task that looks
 * budgeted but is not. An empty map is legal and means "no budgets".
 */
function assertMaxVisitsByState(
  value: unknown,
  tag: string,
): Map<TaskState, number> {
  const budgets = new Map<TaskState, number>();
  if (value === undefined) return budgets;
  if (!isRecord(value)) {
    throw new Error(
      `${tag}: maxVisitsByState must be an object, got ${typeof value}`,
    );
  }
  for (const [state, budget] of Object.entries(value)) {
    if (!STATES.has(state as TaskState)) {
      throw new Error(
        `${tag}: maxVisitsByState has unknown state ${state}`,
      );
    }
    if (
      typeof budget !== "number" ||
      !Number.isInteger(budget) ||
      budget < 1
    ) {
      throw new Error(
        `${tag}: maxVisitsByState[${state}] must be a positive integer, got ${String(budget)}`,
      );
    }
    budgets.set(state as TaskState, budget);
  }
  return budgets;
}

/**
 * Validate an event-level RBAC policy into a normalized lookup map.
 *
 * `undefined` means "no policy" (the default: every event unrestricted).
 * Otherwise the value must be a plain record whose keys are known events
 * and whose values are non-empty arrays of non-empty role/actor strings.
 * Anything else throws `<tag>: rolePolicy …`. Duplicate role names are
 * harmless (deduped). The check order mirrors assertMaxResubmits — config
 * errors are fail-fast, never silent.
 */
function assertRolePolicy(
  value: unknown,
  tag: string,
): Map<TaskEvent, string[]> {
  const policy = new Map<TaskEvent, string[]>();
  if (value === undefined) return policy;
  if (!isRecord(value)) {
    throw new Error(`${tag}: rolePolicy must be an object, got ${typeof value}`);
  }
  for (const [event, roles] of Object.entries(value)) {
    if (!EVENTS.has(event as TaskEvent)) {
      throw new Error(`${tag}: rolePolicy has unknown event ${event}`);
    }
    if (!Array.isArray(roles) || roles.length === 0) {
      throw new Error(
        `${tag}: rolePolicy[${event}] must be a non-empty array of role names`,
      );
    }
    const seen: string[] = [];
    for (const role of roles) {
      if (typeof role !== "string" || role.length === 0) {
        throw new Error(
          `${tag}: rolePolicy[${event}] roles must be non-empty strings, got ${JSON.stringify(role)}`,
        );
      }
      if (!seen.includes(role)) seen.push(role);
    }
    policy.set(event as TaskEvent, seen);
  }
  return policy;
}

/**
 * Options for {@link TaskLifecycle.dispatch}.
 *
 * `idempotencyKey` is a retry-safety valve for payment-flavored flows:
 * the task remembers every key it has successfully consumed, and a
 * dispatch that repeats a known key with the same dispatch — the same
 * event and the same payload (`actor`, `payoutRef`, `payoutAmount`,
 * `quotedAmount`) — returns the current state as a no-op: no audit
 * entry is appended, no listeners are notified, and the transition is
 * not even validated (a retried webhook that arrives after the task
 * already moved on is safe to replay: it will not throw
 * `invalid transition`). The key is bound to the dispatch it first
 * executed (see {@link IdempotencyFingerprint}): reusing the same key
 * for a different event, a different actor, or a different payout
 * amount or reference throws
 * `dispatch conflict: idempotency key "<key>" was already used for
 * <event>, got <event>` instead of silently reporting success — a
 * redelivered payout webhook and a fresh payout that accidentally
 * reused the key are different dispatches, and the second one must
 * fail loudly rather than vanish into a no-op. Only `at` and
 * `expectedSeq` are excluded from the binding (a legitimate retry may
 * carry a fresh timestamp or seq), as is `note` (an annotation, not
 * payment identity).
 *
 * Legacy keys — seeded through `TaskLifecycleOptions.idempotencyKeys`
 * or restored from a snapshot written before fingerprints existed —
 * carry no fingerprint and keep the pre-#1424 any-event no-op: a
 * seeded key dedupes whatever event it is replayed under. The binding
 * is recorded where the dispatch happened, never invented afterwards.
 *
 * Fail-fast ordering: the key's own shape (a non-empty string of at
 * most {@link MAX_IDEMPOTENCY_KEY_LENGTH} characters) is validated up
 * front, like actor/note/at/payoutRef. The dedupe check
 * runs after option validation but BEFORE the transition, RBAC, and
 * budget checks. A dispatch that fails any check consumes nothing — the
 * key is recorded only when the dispatch actually succeeds, so fixing a
 * bad call and retrying with the same key works. Omitting the key
 * preserves the exact pre-idempotency behavior.
 *
 * Persistence: the consumed-key set IS part of the `toJSON()` snapshot
 * (written only when non-empty, so keyless tasks keep the legacy
 * snapshot shape), and `fromJSON()` restores it — a retry with a known
 * key after a snapshot restore is still a no-op. `fromHistory()` cannot
 * recover keys from the audit log (they are not audit data), so callers
 * re-attach them via `fromHistory(id, history, { idempotencyKeys })`.
 *
 * Honest limit: this preserves exactly-once across restarts that go
 * through the snapshot, within one process/store. It is not a
 * distributed lock: two processes restoring the same snapshot in
 * parallel can both execute the same key. For cross-process
 * exactly-once semantics, pair this with a durable store (e.g. a
 * UNIQUE constraint on the key column).
 *
 * `expectedSeq` is an optimistic-concurrency guard: the caller asserts
 * the sequence number it based its decision on — the current history
 * length, which is also the last entry's `seq` (`0` for a task with no
 * history yet). The guard is checked before every other dispatch
 * validation and before the idempotency dedupe, so a writer holding a
 * stale snapshot fails loudly with `dispatch conflict: …` instead of
 * silently advancing a state it never saw — or silently no-oping a
 * retry it expected to conflict. A mismatch changes nothing: no state
 * move, no history entry, no idempotency key consumed, no listener
 * notified, so re-reading the task and retrying with the fresh seq
 * works. A non-integer or negative value is a caller configuration
 * error and throws `invalid dispatch options: …`. Omitting
 * `expectedSeq` preserves the exact pre-guard behavior.
 *
 * Honest limit: this is a single-process optimistic lock — the
 * comparison is against the in-memory history. Two processes that each
 * restored the same snapshot can still race; cross-process writers
 * need compare-and-swap in the durable store itself (e.g. a
 * conditional update keyed on a version column). The sibling
 * escrow-state-machine-ts repo carries the paired guard with identical
 * semantics.
 *
 * Unknown keys fail closed: dispatch throws
 * `invalid dispatch options: unknown option "<key>"` before any field
 * is read (see `DISPATCH_OPTION_FIELDS` in `src/taskLifecycle.ts`), so
 * a typo'd key can never silently drop a guard it was meant to set —
 * a typo'd `payoutRef` would otherwise drop the settlement anchor, a
 * typo'd `idempotencyKey` the exactly-once dedupe.
 */
export interface DispatchOptions {
  actor?: string;
  note?: string;
  at?: string;
  payoutRef?: string;
  /**
   * Actual settled amount recorded on the audit entry
   * ({@link TaskHistoryEntry.payoutAmount}). Must be a finite number ≥ 0
   * with at most 2 decimal places — exactly representable in integer
   * minor units (see {@link toMinorUnits}) — when provided; an invalid
   * value throws `invalid dispatch options: …` up front, before
   * anything mutates. On `PARTIAL_PAYOUT` (backlog #1635) it is
   * mandatory and must be greater than 0 — an installment without an
   * amount, or of 0, throws instead — and the settlement readers
   * (`remainingOwed`, `totalPaidOut`, `payoutMismatch`,
   * `isSettlementComplete`) sum every installment plus the final
   * `PAYOUT_COMPLETE` amount as the cumulative settled amount.
   */
  payoutAmount?: number;
  /**
   * Quoted (owed) amount recorded on the audit entry
   * ({@link TaskHistoryEntry.quotedAmount}). Must be a finite number ≥ 0
   * with at most 2 decimal places — exactly representable in integer
   * minor units (see {@link toMinorUnits}) — when provided; an invalid
   * value throws `invalid dispatch options: …` up front, before
   * anything mutates.
   * Conventionally attached to `ACCEPT`, the moment the price is agreed.
   */
  quotedAmount?: number;
  /**
   * Reference to the evidence behind an arbitration decision
   * ({@link TaskHistoryEntry.evidence}). Only accepted on
   * `ARBITRATE_APPROVE` / `ARBITRATE_REJECT` / `ARBITRATE_SPLIT` — any other event carrying
   * it throws `invalid dispatch options: …` up front, before anything
   * mutates. Must be a non-empty string of at most
   * {@link MAX_EVIDENCE_LENGTH} characters when provided; an empty,
   * non-string, or overlong value throws the same way. When the task
   * was constructed with
   * {@link TaskLifecycleOptions.requireArbitrationEvidence}, an
   * arbitration dispatch without one is refused outright (see
   * {@link TaskLifecycleOptions}).
   */
  evidence?: string;
  /**
   * Arbitrated split of the still-payable quote
   * ({@link TaskHistoryEntry.splitCents}). Only accepted on
   * `ARBITRATE_SPLIT` — any other event carrying it throws
   * `invalid dispatch options: …` up front, before anything
   * mutates — and required there: a split without amounts is
   * accounting noise, not a ruling. Both shares must be safe
   * non-negative integer cents; their sum must equal the quote on
   * the last `ACCEPT` entry, compared in `BigInt` (see
   * {@link ArbitrationSplitCents}). An unknown field inside the
   * object, a fractional or negative share, or a mismatched sum
   * throws the same way. The object is copied on dispatch, so a
   * caller mutating it afterwards cannot rewrite the audit entry.
   */
  splitCents?: ArbitrationSplitCents;
  idempotencyKey?: string;
  /**
   * Optimistic-concurrency guard: the history length (last entry's
   * `seq`; `0` when the history is empty) the caller expects the task
   * to be at. When set, dispatch throws
   * `dispatch conflict: expected seq <n> but task is at seq <m>` if the
   * task has moved on, before any other check runs. Must be a
   * non-negative integer when provided; anything else throws
   * `invalid dispatch options: …`. See the {@link DispatchOptions}
   * remarks for the ordering and the single-process limit.
   */
  expectedSeq?: number;
}

/**
 * Listener for dispatch notifications: called with the event, the from/to
 * states, and the exact audit entry that was appended.
 *
 * The entry is a frozen, detached copy — mutating it never affects the
 * task's audit trail.
 */
export type TaskEventListener = (
  event: TaskEvent,
  from: TaskState,
  to: TaskState,
  entry: TaskHistoryEntry,
) => void;

/**
 * Context handed to a `subscribe()` `onError` hook when a listener throws:
 * the dispatch that was being notified.
 */
export interface ListenerErrorContext {
  event: TaskEvent;
  from: TaskState;
  to: TaskState;
}

/**
 * Options for `subscribe()`.
 */
export interface SubscribeOptions {
  /**
   * Called when the listener throws, with the caught error and the
   * dispatch context. Isolation semantics are unchanged: the error is
   * still swallowed after `onError` runs, and a throwing `onError`
   * itself is swallowed too — no error hook can ever break dispatch
   * or corrupt the audit trail.
   */
  onError?: (err: unknown, context: ListenerErrorContext) => void;
}

/**
 * Serializable snapshot of a task: live state + append-only history +
 * per-state SLA deadlines. Plain JSON (no class instances, no Maps), safe
 * to store in any document store and feed back into fromJSON().
 *
 * `maxResubmits` is present only when the budget is finite (JSON cannot
 * represent `Infinity`; an absent field rehydrates to the unlimited
 * default). The count of already-used resubmits is NOT stored separately —
 * it is derived from the history on rehydration, so it can never drift
 * from the audit trail.
 *
 * `maxDisputes` follows the same convention for the DISPUTE appeal
 * budget (finite budgets only; used appeal rounds derived from history).
 *
 * `maxPayoutAmount` follows the same convention for the payout-amount
 * cap (present only when the task carries one; a legacy snapshot
 * without the field restores uncapped).
 *
 * `maxVisitsByState` is present only when the task carries at least one
 * per-state visit budget (an empty map is omitted, keeping legacy
 * snapshots byte-identical). The used visit counts are NOT stored
 * separately — they are derived from the history on rehydration, so
 * they can never drift from the audit trail.
 *
 * `rolePolicy` is present only when the task carries an RBAC policy; it
 * rehydrates through the same strict validation as the constructor, so a
 * tampered policy in a stored snapshot is rejected, not silently applied.
 *
 * `idempotencyKeys` is present only when the task has consumed at least
 * one dispatch idempotency key (an empty set is omitted, keeping legacy
 * snapshots byte-identical). It rehydrates through strict validation
 * (non-array / non-string / empty-string entries are rejected) with
 * duplicates deduped, so a consumed key keeps its no-op effect after a
 * snapshot restore.
 *
 * `idempotencyKeyFingerprints` is present only when at least one
 * consumed key carries a fingerprint (see
 * {@link IdempotencyFingerprint}): a record from key to the dispatch
 * that key first executed. Keys without an entry are legacy bare keys
 * (seeded, or restored from a pre-fingerprint snapshot) and keep the
 * any-event no-op. The record rehydrates through strict validation —
 * every record key must name a consumed key, every fingerprint's
 * `event` must be a known event, unknown fingerprint fields are
 * rejected — so a snapshot restore keeps the binding a retry relies
 * on, and a tampered binding is rejected instead of silently
 * re-interpreted.
 *
 * `requirePayoutRef` / `requirePayoutAmount` / `requireExactPayout` /
 * `requireActor` are
 * present only when the corresponding gate is enabled. `toJSON()`
 * writes each field ONLY when its gate is on, so a gate-off task's
 * snapshot keeps its exact legacy shape; `fromJSON()` restores them
 * (strict boolean validation; an explicit `opts` value overrides the
 * snapshot's), and a legacy snapshot without a field restores with
 * that gate off — the pre-#1257 shape, in which a restored task
 * silently lost the gate and accepted a reference-free, amount-free,
 * or anonymous `PAYOUT_COMPLETE` it would previously have rejected.
 * `requireArbitrationEvidence` is the deliberate exception: it is
 * NEVER written into the snapshot (see
 * {@link TaskLifecycleOptions.requireArbitrationEvidence}), so a
 * restored task always starts gate-off and the gate must be re-enabled
 * explicitly — the evidence requirement is an instance policy, not
 * persisted configuration.
 * The same convention as the sibling escrow-state-machine-ts repo's
 * `requireSettlementRef` / `requireRefundRef` persistence (backlog
 * #1256).
 *
 * The parser is fail-closed about fields outside this shape: any
 * top-level field other than the ones listed here (and any history-entry
 * field outside {@link TaskHistoryEntry}) is rejected as an unknown
 * field instead of being silently dropped — see {@link parseSnapshot}.
 */
/**
 * Current snapshot schema version, written by `toJSON()` as the `v`
 * field. Snapshots produced before versioning existed carry no `v` and
 * are accepted as legacy; a snapshot carrying any other version is
 * rejected by the parser (see {@link TaskSnapshot.v}). The same
 * convention is used by the sibling escrow-state-machine-ts repo.
 */
export const SNAPSHOT_VERSION = 1;

export interface TaskSnapshot {
  /**
   * Snapshot schema version. `toJSON()` always writes the current
   * version ({@link SNAPSHOT_VERSION}). Optional in the type so legacy
   * (pre-versioning) snapshots stay representable: the parser accepts a
   * missing `v` as legacy, but a present `v` that is not exactly the
   * current version throws `unsupported snapshot version` — that is how
   * a future format evolution stays distinguishable from corruption.
   */
  v?: number;
  /**
   * Task identifier. At most {@link MAX_TASK_ID_LENGTH} characters —
   * the constructor, the snapshot parser, and
   * `TaskLifecycle.fromHistory` all reject longer ids outright, never
   * truncating them (truncation would change which task a log belongs
   * to).
   */
  id: string;
  state: TaskState;
  history: TaskHistoryEntry[];
  slaDeadlines: Partial<Record<TaskState, string>>;
  maxResubmits?: number;
  maxDisputes?: number;
  /**
   * Payout-amount cap (see {@link TaskLifecycleOptions.maxPayoutAmount}),
   * present only when the task carries one. `toJSON()` writes it ONLY
   * when set, so a cap-free task's snapshot keeps its exact legacy
   * shape. `fromJSON()` restores it (strict validation; a legacy
   * snapshot without the field restores uncapped). The schema version
   * stays 1: the field is an optional cap, not a format change.
   */
  maxPayoutAmount?: number;
  maxVisitsByState?: Partial<Record<TaskState, number>>;
  rolePolicy?: RolePolicy;
  idempotencyKeys?: string[];
  /**
   * Per-key dispatch fingerprint (see {@link IdempotencyFingerprint}),
   * present only when at least one consumed key carries one. A key
   * absent from this record is a legacy bare key: it dedupes any event
   * after restore, exactly as a seeded key does. `toJSON()` writes
   * this field ONLY when the record is non-empty, so a task whose keys
   * are all legacy keeps its exact legacy snapshot shape.
   * `fromJSON()` restores it (strict validation; every record key must
   * name a consumed key, every fingerprint's `event` must be known).
   * A legacy snapshot without the field restores all keys as bare.
   * The schema version stays 1: the field is an optional binding
   * record, not a format change.
   */
  idempotencyKeyFingerprints?: Record<string, IdempotencyFingerprint>;
  /**
   * Payout-reference gate (see {@link TaskLifecycleOptions.requirePayoutRef}),
   * present only when the gate is enabled. `toJSON()` writes this
   * field ONLY when true, so a gate-off task's snapshot keeps its
   * exact legacy shape. `fromJSON()` restores it (strict boolean
   * validation; an explicit `opts.requirePayoutRef` overrides the
   * snapshot's value). A legacy snapshot without the field restores
   * with the gate off. The schema version stays 1: the field is an
   * optional gate flag, not a format change.
   */
  requirePayoutRef?: boolean;
  /**
   * Payout-amount gate (see {@link TaskLifecycleOptions.requirePayoutAmount}),
   * present only when the gate is enabled. Same write/restore rules
   * as `requirePayoutRef`: `toJSON()` writes it ONLY when true,
   * `fromJSON()` restores it unless an explicit
   * `opts.requirePayoutAmount` overrides it, and a legacy snapshot
   * without the field restores with the gate off.
   */
  requirePayoutAmount?: boolean;
  /**
   * Exact-payout gate (see {@link TaskLifecycleOptions.requireExactPayout}),
   * present only when the gate is enabled. Same write/restore rules
   * as `requirePayoutRef`: `toJSON()` writes it ONLY when true,
   * `fromJSON()` restores it unless an explicit
   * `opts.requireExactPayout` overrides it, and a legacy snapshot
   * without the field restores with the gate off.
   */
  requireExactPayout?: boolean;
  /**
   * Audit-attribution gate (see {@link TaskLifecycleOptions.requireActor}),
   * present only when the gate is enabled. Same write/restore rules
   * as `requirePayoutRef`: `toJSON()` writes it ONLY when true,
   * `fromJSON()` restores it unless an explicit `opts.requireActor`
   * overrides it, and a legacy snapshot without the field restores
   * with the gate off.
   */
  requireActor?: boolean;
}

/**
 * Snapshot field whitelists for {@link parseSnapshot} / {@link parseHistory}
 * (fail-closed strict parsing). A field outside these sets is rejected,
 * never silently dropped: a typo'd `slaDeadlines` (e.g. `deadlline`) would
 * otherwise parse as "no deadlines" and the SLA configuration would vanish
 * without a trace, and a typo'd entry `payoutAmount` (`payoutAmout`) would
 * parse as a payout entry carrying no amount. The top-level set is exactly
 * the fields `toJSON()` can write (including the `v` schema version), and
 * the entry set is exactly the fields `parseHistory` recognizes, so
 * self-produced snapshots and histories always pass. The same convention
 * is used by the sibling escrow-state-machine-ts repo.
 */
const SNAPSHOT_FIELDS = new Set([
  "v",
  "id",
  "state",
  "history",
  "slaDeadlines",
  "maxResubmits",
  "maxDisputes",
  "maxVisitsByState",
  "rolePolicy",
  "idempotencyKeys",
  "idempotencyKeyFingerprints",
  "requirePayoutRef",
  "requirePayoutAmount",
  "requireExactPayout",
  "maxPayoutAmount",
  "requireActor",
]);

const HISTORY_ENTRY_FIELDS = new Set([
  "seq",
  "event",
  "from",
  "to",
  "at",
  "actor",
  "note",
  "payoutRef",
  "payoutAmount",
  "quotedAmount",
  "evidence",
  "splitCents",
  "prevHash",
  "hash",
]);

/**
 * Integrity-protected form of a {@link TaskSnapshot}, produced by
 * `TaskLifecycle.exportSignedSnapshot(secret)` and consumed by
 * `TaskLifecycle.restoreSignedSnapshot(envelope, secret, opts?)` (see those
 * methods for the exact contract). Same envelope shape as the sibling
 * escrow-state-machine-ts `Escrow` signed snapshot
 * (`EscrowSignedSnapshotEnvelope`, backlog #1017) and this repo's
 * `PayoutEventDedupe` signed snapshot
 * (`PayoutEventDedupeSignedSnapshotEnvelope`, backlog #1011).
 *
 * - `v`: envelope format version. Only `1` exists; restore rejects
 *   any other value (including a missing `v`) instead of guessing.
 * - `snapshot`: the wrapped {@link TaskSnapshot}, exactly as
 *   `toJSON()` produces it.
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
 * Why this exists: the audit hash chain covers the history entries
 * only — the snapshot-level fields (`state`, `slaDeadlines`,
 * `maxResubmits`, `maxDisputes`, `maxPayoutAmount`, `maxVisitsByState`, `rolePolicy`,
 * `idempotencyKeys`, `idempotencyKeyFingerprints`,
 * `requirePayoutRef`, `requirePayoutAmount`, `requireExactPayout`,
 * `requireActor`) sit outside the chain, so a rewritten persisted
 * snapshot could push an SLA deadline back, loosen a budget or a
 * policy, drop a payout/actor gate, or clear consumed idempotency
 * keys without breaking any history link. The envelope MAC covers
 * the whole snapshot, so any such rewrite fails closed at restore.
 *
 * The envelope carries no secret: the secret is caller configuration,
 * never persisted in the envelope, and the same secret must be
 * supplied at restore time. An envelope with any other field is
 * rejected, so a caller cannot smuggle extra data (including a
 * secret) past restore. The MAC is integrity protection only — it
 * proves the snapshot was not rewritten by anyone without the
 * secret — not confidentiality: the snapshot contents are plain
 * JSON, and the envelope itself is plain JSON. A caller that needs
 * the snapshot kept private must encrypt it separately; this
 * envelope does not. The envelope secret need not equal the task's
 * `auditSecret` (they protect different things — the chain and the
 * snapshot envelope — and are managed independently);
 * `opts.auditSecret` is still handed to `fromJSON` on restore so a
 * keyed history chain re-verifies.
 */
export interface TaskLifecycleSignedSnapshotEnvelope {
  v: 1;
  snapshot: TaskSnapshot;
  expiresAt?: string;
  mac: string;
}

/**
 * Options for `TaskLifecycle.exportSignedSnapshot(secret, opts?)`
 * (backlog #1076): an optional expiry for the envelope. Exactly one
 * of `expiresAt` / `maxAgeMs` may be set; `now` is only used with
 * `maxAgeMs`. The resolved timestamp is written into the envelope
 * and covered by its MAC, so it cannot be extended without the
 * secret. An envelope exported with neither option never expires.
 */
export interface TaskLifecycleExportSignedSnapshotOptions {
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
 * Options for `TaskLifecycle.restoreSignedSnapshot(envelope, secret,
 * opts?)`: the {@link TaskLifecycleOptions} passed straight through
 * to `fromJSON` (including `opts.auditSecret`), plus the clock used
 * for the envelope-expiry check.
 */
export interface TaskLifecycleRestoreSignedSnapshotOptions
  extends TaskLifecycleOptions {
  /**
   * Clock override (milliseconds since the epoch) for the
   * `expiresAt` check; defaults to `Date.now()`. An envelope is
   * expired only when `now > Date.parse(expiresAt)` — restoring at
   * exactly `expiresAt` still succeeds, the same inclusive
   * boundary the payout webhook freshness window uses
   * (`now - at > maxAgeMs` fails).
   */
  now?: number;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isCanonicalIso(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const ms = Date.parse(s);
  return !Number.isNaN(ms) && new Date(ms).toISOString() === s;
}

/**
 * Canonical JSON for snapshot-diff comparison: object keys sorted,
 * `undefined` values omitted, array order preserved. Used only by
 * {@link diffTaskSnapshots}; it is not a serializer — values that JSON
 * cannot represent keep JSON's answer. Key order in a snapshot object
 * (notably `slaDeadlines`, a plain record built from a Map) is not a
 * change, so the comparison must not depend on it.
 */
function canonicalDiffJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalDiffJson(item)).join(",")}]`;
  }
  if (isRecord(value)) {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalDiffJson(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Order-insensitive key for a consumed idempotency-key set, used only
 * by {@link diffTaskSnapshots}: duplicates collapse and the remaining
 * keys sort, so two snapshots carrying the same set in a different
 * order compare equal. A snapshot without the field (legacy, or no
 * key consumed yet) is the empty set, so "no field" and an empty
 * array are the same state. This mirrors the sibling
 * `escrow-state-machine-ts` repo's `idempotencyKeysKey` helper.
 */
function idempotencyKeysKey(keys: readonly string[] | undefined): string {
  if (keys === undefined) return "[]";
  return JSON.stringify([...new Set(keys)].sort());
}

/**
 * Settled payout amount recorded in a snapshot: the `payoutAmount` on
 * the last `PAYOUT_COMPLETE` history entry, or `undefined` when the
 * snapshot has no such entry (or that entry carries no amount). This
 * is the same evidence {@link totalPaidOut} and
 * {@link unreconciledPayouts} read — a `REQUEST_PAYOUT` entry alone is
 * not a payout — except that a missing amount stays `undefined` here
 * rather than counting as 0, so "no settled amount recorded" and
 * "settled for 0" remain distinguishable in a diff.
 */
function snapshotPayoutAmount(snapshot: TaskSnapshot): number | undefined {
  let paid: number | undefined;
  for (const entry of snapshot.history) {
    if (entry.event === "PAYOUT_COMPLETE") paid = entry.payoutAmount;
  }
  return paid;
}

/**
 * Quoted (owed) amount recorded in a snapshot: the `quotedAmount` on
 * the last `ACCEPT` entry, or `undefined` when the snapshot has no
 * such entry (or that entry carries no amount). This is the same
 * evidence {@link payoutMismatch} and {@link totalQuoted} read — a
 * task that was never accepted, or accepted without a quote, has no
 * quoted amount — except that a missing amount stays `undefined`
 * here rather than counting as 0, so "no quote recorded" and
 * "quoted 0" remain distinguishable in a diff. The live machine
 * permits only one `ACCEPT` per task, so a quote can only appear
 * (absent to present), never move: `last` is by construction, not a
 * re-quote rule.
 */
/**
 * Quoted (owed) amount recorded in a snapshot: the `quotedAmount` on
 * the last `ACCEPT` entry, or `undefined` when the snapshot has no
 * such entry (or that entry carries no amount). This is the same
 * evidence {@link payoutMismatch} and {@link totalQuoted} read — a
 * task that was never accepted, or accepted without a quote, has no
 * quoted amount — except that a missing amount stays `undefined`
 * here rather than counting as 0, so "no quote recorded" and
 * "quoted 0" remain distinguishable in a diff. The live machine
 * permits only one `ACCEPT` per task, so a quote can only appear
 * (absent to present), never move: `last` is by construction, not a
 * re-quote rule.
 */
function snapshotQuotedAmount(snapshot: TaskSnapshot): number | undefined {
  let quoted: number | undefined;
  for (const entry of snapshot.history) {
    if (entry.event === "ACCEPT") quoted = entry.quotedAmount;
  }
  return quoted;
}

/**
 * Shape-only validation of a snapshot, used by
 * {@link diffTaskSnapshots} (backlog #1294): every check
 * `parseSnapshot` applies to a snapshot's FORM, and nothing it
 * applies to the snapshot's TRUTH. It rejects a non-object, an
 * unsupported schema version, unknown top-level fields, a bad id,
 * an unknown state, a non-array history, and malformed history
 * entries (unknown entry fields, a non-integer seq, an unknown event
 * or from/to state, a non-canonical `at`, or a malformed
 * actor/note/payoutRef/payoutAmount/quotedAmount/prevHash/hash
 * field), plus malformed `slaDeadlines`, budgets, role policy,
 * idempotency keys, and payout/actor gates — the same bars
 * `parseSnapshot` and `parseHistory` apply, reusing the `assert*`
 * config helpers where they already take a tag. It deliberately
 * does NOT check what makes a snapshot a true record of one task:
 * transition legality, from/to continuity, non-decreasing
 * timestamps, the chain starting at DRAFT, history ending at the
 * snapshot state, an empty history implying DRAFT, seq numbering
 * beyond "a positive integer", or the hash chain — those stay
 * `fromJSON`'s job, so a diff of two snapshots that are each merely
 * well-formed still compares them exactly as before. Every failure
 * throws `<tag>: …` with the caller's prefix, so the diff reports
 * `invalid snapshot diff: …` while `parseSnapshot` keeps reporting
 * `invalid snapshot: …`.
 */

/**
 * Shape validation for an arbitrated split
 * ({@link ArbitrationSplitCents}): a plain object carrying exactly
 * `workerCents` and `refundCents`, each a safe non-negative integer
 * number of cents. Shared by the dispatch shape check, the snapshot
 * shape check, and `parseHistory` — the sum-against-the-quote check
 * lives only in dispatch (only it knows the live quote); the
 * parsers validate shape only, mirroring how `payoutAmount` is
 * shape-checked on parse but minor-unit-gated only on dispatch.
 * Anything else throws `<tag>: splitCents …`.
 */
function assertSplitCents(
  value: unknown,
  tag: string,
): ArbitrationSplitCents {
  if (!isRecord(value)) {
    throw new Error(
      `${tag}: splitCents must be an object { workerCents, refundCents }, got ${Array.isArray(value) ? "array" : typeof value}`,
    );
  }
  for (const field of Object.keys(value)) {
    if (field !== "workerCents" && field !== "refundCents") {
      throw new Error(`${tag}: splitCents has unknown field "${field}"`);
    }
  }
  const { workerCents, refundCents } = value as {
    workerCents?: unknown;
    refundCents?: unknown;
  };
  if (
    typeof workerCents !== "number" ||
    !Number.isSafeInteger(workerCents) ||
    workerCents < 0
  ) {
    throw new Error(
      `${tag}: splitCents workerCents must be a non-negative safe integer number of cents, got ${JSON.stringify(workerCents)}`,
    );
  }
  if (
    typeof refundCents !== "number" ||
    !Number.isSafeInteger(refundCents) ||
    refundCents < 0
  ) {
    throw new Error(
      `${tag}: splitCents refundCents must be a non-negative safe integer number of cents, got ${JSON.stringify(refundCents)}`,
    );
  }
  return { workerCents, refundCents };
}

function assertTaskSnapshotShape(snapshot: unknown, tag: string): void {
  if (!isRecord(snapshot)) {
    throw new Error(`${tag}: expected a JSON object`);
  }
  if (snapshot.v !== undefined && snapshot.v !== SNAPSHOT_VERSION) {
    throw new Error(
      `${tag}: unsupported snapshot version ${String(snapshot.v)}`,
    );
  }
  for (const key of Object.keys(snapshot)) {
    if (!SNAPSHOT_FIELDS.has(key)) {
      throw new Error(`${tag}: unknown field "${key}"`);
    }
  }
  if (typeof snapshot.id !== "string" || snapshot.id.length === 0) {
    throw new Error(`${tag}: id must be a non-empty string`);
  }
  if (snapshot.id.length > MAX_TASK_ID_LENGTH) {
    throw new Error(
      `${tag}: id must be at most ${MAX_TASK_ID_LENGTH} characters, got ${snapshot.id.length}`,
    );
  }
  if (!STATES.has(snapshot.state as TaskState)) {
    throw new Error(`${tag}: unknown state ${String(snapshot.state)}`);
  }
  if (!Array.isArray(snapshot.history)) {
    throw new Error(`${tag}: history must be an array`);
  }
  for (let i = 0; i < snapshot.history.length; i++) {
    const raw = snapshot.history[i];
    const entryTag = `${tag}: entry[${i}]`;
    if (!isRecord(raw)) {
      throw new Error(`${entryTag}: entry must be an object`);
    }
    for (const key of Object.keys(raw)) {
      if (!HISTORY_ENTRY_FIELDS.has(key)) {
        throw new Error(`${entryTag}: unknown field "${key}"`);
      }
    }
    if (
      typeof raw.seq !== "number" ||
      !Number.isInteger(raw.seq) ||
      raw.seq < 1
    ) {
      throw new Error(
        `${entryTag}: seq must be a positive integer, got ${String(raw.seq)}`,
      );
    }
    if (!EVENTS.has(raw.event as TaskEvent)) {
      throw new Error(`${entryTag}: unknown event ${String(raw.event)}`);
    }
    if (!STATES.has(raw.from as TaskState)) {
      throw new Error(`${entryTag}: unknown from-state ${String(raw.from)}`);
    }
    if (!STATES.has(raw.to as TaskState)) {
      throw new Error(`${entryTag}: unknown to-state ${String(raw.to)}`);
    }
    if (!isCanonicalIso(raw.at)) {
      throw new Error(
        `${entryTag}: at must be canonical ISO-8601, got ${String(raw.at)}`,
      );
    }
    if (raw.actor !== undefined) {
      if (typeof raw.actor !== "string" || raw.actor.length === 0) {
        throw new Error(
          `${entryTag}: actor must be a non-empty string, got ${JSON.stringify(raw.actor)}`,
        );
      }
      if (raw.actor.length > MAX_ACTOR_LENGTH) {
        throw new Error(
          `${entryTag}: actor must be at most ${MAX_ACTOR_LENGTH} characters, got ${raw.actor.length}`,
        );
      }
    }
    if (raw.note !== undefined) {
      if (typeof raw.note !== "string") {
        throw new Error(`${entryTag}: note must be a string`);
      }
      if (raw.note.length > MAX_NOTE_LENGTH) {
        throw new Error(
          `${entryTag}: note must be at most ${MAX_NOTE_LENGTH} characters, got ${raw.note.length}`,
        );
      }
    }
    if (raw.payoutRef !== undefined) {
      if (typeof raw.payoutRef !== "string" || raw.payoutRef.length === 0) {
        throw new Error(
          `${entryTag}: payoutRef must be a non-empty string, got ${JSON.stringify(raw.payoutRef)}`,
        );
      }
      if (raw.payoutRef.length > MAX_PAYOUT_REF_LENGTH) {
        throw new Error(
          `${entryTag}: payoutRef must be at most ${MAX_PAYOUT_REF_LENGTH} characters, got ${raw.payoutRef.length}`,
        );
      }
    }
    if (raw.payoutAmount !== undefined) {
      if (
        typeof raw.payoutAmount !== "number" ||
        !Number.isFinite(raw.payoutAmount) ||
        raw.payoutAmount < 0
      ) {
        throw new Error(
          `${entryTag}: payoutAmount must be a non-negative finite number, got ${String(raw.payoutAmount)}`,
        );
      }
    }
    if (raw.quotedAmount !== undefined) {
      if (
        typeof raw.quotedAmount !== "number" ||
        !Number.isFinite(raw.quotedAmount) ||
        raw.quotedAmount < 0
      ) {
        throw new Error(
          `${entryTag}: quotedAmount must be a non-negative finite number, got ${String(raw.quotedAmount)}`,
        );
      }
    }
    if (raw.evidence !== undefined) {
      // Same bar as parseHistory: evidence is an arbitration-only
      // reference, so a reference on any other event in a stored
      // snapshot is malformed — it never came from this library.
      if (
        raw.event !== "ARBITRATE_APPROVE" &&
        raw.event !== "ARBITRATE_REJECT" &&
        raw.event !== "ARBITRATE_SPLIT"
      ) {
        throw new Error(
          `${entryTag}: evidence only allowed on ARBITRATE_APPROVE/ARBITRATE_REJECT/ARBITRATE_SPLIT entries`,
        );
      }
      if (typeof raw.evidence !== "string" || raw.evidence.length === 0) {
        throw new Error(
          `${entryTag}: evidence must be a non-empty string, got ${JSON.stringify(raw.evidence)}`,
        );
      }
      if (raw.evidence.length > MAX_EVIDENCE_LENGTH) {
        throw new Error(
          `${entryTag}: evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${raw.evidence.length}`,
        );
      }
    }
    if (raw.splitCents !== undefined) {
      // Same bar as parseHistory: a split is an arbitration-only
      // record, so one on any other event in a stored snapshot is
      // malformed — it never came from this library. Shape only
      // (the sum-against-the-quote check lives in dispatch).
      if (raw.event !== "ARBITRATE_SPLIT") {
        throw new Error(
          `${entryTag}: splitCents only allowed on ARBITRATE_SPLIT entries`,
        );
      }
      assertSplitCents(raw.splitCents, entryTag);
    }
    // Hash-chain fields are all-or-nothing per entry, exactly as
    // parseHistory requires — but the chain CONTENT is not
    // re-verified here: a well-formed chained entry whose hash is
    // wrong is still a shape-valid entry, and the diff reports what
    // changed rather than crying tampering.
    if (raw.prevHash !== undefined || raw.hash !== undefined) {
      if (typeof raw.prevHash !== "string" || raw.prevHash.length === 0) {
        throw new Error(`${entryTag}: prevHash must be a non-empty string`);
      }
      if (typeof raw.hash !== "string" || raw.hash.length === 0) {
        throw new Error(`${entryTag}: hash must be a non-empty string`);
      }
    }
  }
  // Same bar as parseSnapshot's inline check (not assertSlaDeadlines,
  // whose messages differ): a record whose keys are known states and
  // whose values parse as dates.
  if (snapshot.slaDeadlines !== undefined) {
    if (!isRecord(snapshot.slaDeadlines)) {
      throw new Error(`${tag}: slaDeadlines must be an object`);
    }
    for (const [key, value] of Object.entries(snapshot.slaDeadlines)) {
      if (!STATES.has(key as TaskState)) {
        throw new Error(`${tag}: unknown SLA state ${key}`);
      }
      const ms =
        value instanceof Date ? value.getTime() : Date.parse(String(value));
      if (Number.isNaN(ms)) {
        throw new Error(`${tag}: unparseable SLA deadline for ${key}`);
      }
    }
  }
  assertMaxResubmits(snapshot.maxResubmits, tag);
  assertMaxDisputes(snapshot.maxDisputes, tag);
  assertMaxPayoutAmount(snapshot.maxPayoutAmount, tag);
  assertMaxVisitsByState(snapshot.maxVisitsByState, tag);
  assertRolePolicy(snapshot.rolePolicy, tag);
  assertIdempotencyKeyFingerprints(
    snapshot.idempotencyKeyFingerprints,
    tag,
    assertIdempotencyKeys(snapshot.idempotencyKeys, tag),
  );
  if (snapshot.requirePayoutRef !== undefined) {
    if (typeof snapshot.requirePayoutRef !== "boolean") {
      throw new Error(
        `${tag}: requirePayoutRef must be a boolean, got ${JSON.stringify(snapshot.requirePayoutRef)}`,
      );
    }
  }
  if (snapshot.requirePayoutAmount !== undefined) {
    if (typeof snapshot.requirePayoutAmount !== "boolean") {
      throw new Error(
        `${tag}: requirePayoutAmount must be a boolean, got ${JSON.stringify(snapshot.requirePayoutAmount)}`,
      );
    }
  }
  if (snapshot.requireExactPayout !== undefined) {
    if (typeof snapshot.requireExactPayout !== "boolean") {
      throw new Error(
        `${tag}: requireExactPayout must be a boolean, got ${JSON.stringify(snapshot.requireExactPayout)}`,
      );
    }
  }
  if (snapshot.requireActor !== undefined) {
    if (typeof snapshot.requireActor !== "boolean") {
      throw new Error(
        `${tag}: requireActor must be a boolean, got ${JSON.stringify(snapshot.requireActor)}`,
      );
    }
  }
}

/**
 * Structured difference between two snapshots of the same task, as
 * reported by {@link diffTaskSnapshots}. Only keys that actually
 * changed are present; two equal snapshots diff to `{}`.
 */
export interface TaskSnapshotDiff {
  /** Live state moved (e.g. `OPEN` to `ACCEPTED`). */
  stateChanged?: { from: TaskState; to: TaskState };
  /**
   * Settled payout amount moved, per {@link snapshotPayoutAmount}:
   * `undefined` means no settled amount recorded in that snapshot.
   */
  payoutChanged?: { from: number | undefined; to: number | undefined };
  /**
   * Quoted (owed) amount moved, per {@link snapshotQuotedAmount}:
   * `undefined` means no quote recorded in that snapshot. In live
   * use this only ever reports absent to present — the quote lands
   * on the single `ACCEPT` entry — never a re-price.
   */
  quoteChanged?: { from: number | undefined; to: number | undefined };
  /**
   * History entries appended in `b` beyond `a`'s history, with the
   * seq range they cover. `fromSeq` is the first appended entry's
   * seq, `toSeq` the last.
   */
  historyAppended?: {
    fromSeq: number;
    toSeq: number;
    entries: TaskHistoryEntry[];
  };
  /**
   * Advisory SLA deadline map moved, compared as a whole (key order
   * is not a change). Setting, changing, or clearing any deadline
   * reports the full before/after maps, not a per-state delta.
   */
  slaChanged?: {
    from: Partial<Record<TaskState, string>>;
    to: Partial<Record<TaskState, string>>;
  };
  /**
   * Consumed idempotency-key set moved (a key consumed, or a key
   * dropped on restore) — or the binding moved: a key that gained,
   * lost, or changed its fingerprint (see
   * {@link IdempotencyFingerprint}) is a change worth reporting even
   * when the key set itself is identical, because it changes which
   * retries the restored task will accept. Reported as a plain
   * boolean: the set is compared order-insensitively, the fingerprint
   * record key-insensitively, and a snapshot without either field
   * (legacy, or no key consumed yet) compares as the empty set with
   * no bindings, so "no field" and an empty array / empty record are
   * the same state.
   */
  idempotencyKeysChanged?: boolean;
  /**
   * Payout-reference gate flipped. Reported as plain booleans: an
   * absent field and an explicit `false` are the same state (gate
   * off), so only a true off->on or on->off flip is a change.
   */
  payoutRefGateChanged?: { from: boolean; to: boolean };
  /**
   * Payout-amount gate flipped. Same reporting as
   * `payoutRefGateChanged`: an absent field and an explicit `false`
   * are the same state (gate off), so only a true off->on or
   * on->off flip is a change.
   */
  payoutAmountGateChanged?: { from: boolean; to: boolean };
  /**
   * Exact-payout gate flipped. Same reporting as
   * `payoutRefGateChanged`: an absent field and an explicit `false`
   * are the same state (gate off), so only a true off->on or
   * on->off flip is a change.
   */
  exactPayoutGateChanged?: { from: boolean; to: boolean };
  /**
   * Audit-attribution gate flipped. Same reporting as
   * `payoutRefGateChanged`: an absent field and an explicit `false`
   * are the same state (gate off), so only a true off->on or
   * on->off flip is a change.
   */
  actorGateChanged?: { from: boolean; to: boolean };
}

/**
 * Compare two snapshots of the same task and report what changed
 * between them — the audit/change-review question ("what moved since
 * the last snapshot I stored?") without hand-written field compares
 * that disagree about what counts as a history change. This is the
 * task-snapshot counterpart to the escrow repo's
 * `diffEscrowSnapshots`; the dimensions differ because a task
 * snapshot carries a settled payout and a per-state SLA map instead
 * of a single deadline and a role policy.
 *
 * Dimensions compared, and only these: live `state`, quoted amount
 * (see {@link snapshotQuotedAmount} — only ever absent to present,
 * since the live machine permits a single `ACCEPT` per task and
 * there is no re-price path), settled payout
 * amount (see {@link snapshotPayoutAmount}), the `slaDeadlines` map
 * as a whole (setting or clearing a deadline is a change even though
 * it appends no history entry — `setSlaDeadline` /
 * `clearSlaDeadline` touch no audit log), the consumed
 * idempotency-key set as a whole (compared order-insensitively; a
 * snapshot without the field is the empty set), the fingerprint
 * record as a whole (compared key-insensitively; a snapshot without
 * the field carries no bindings), the four
 * payout/actor gates `requirePayoutRef` / `requirePayoutAmount` /
 * `requireExactPayout` / `requireActor` (only an off->on or on->off flip counts — an absent
 * field and an explicit `false` are the same gate-off state), and
 * history appends.
 * `v` and the configuration fields (`maxResubmits`, `maxDisputes`,
 * `maxVisitsByState`, `rolePolicy`) are deliberately not reported:
 * the version is schema metadata, and the rest is task
 * configuration, not task state. The idempotency-key set and its
 * fingerprint record, and the three gates, are the exceptions to that
 * exclusion: unlike the budgets and the role policy, the key set grows
 * with every keyed dispatch, so it is task state, and a key consumed
 * (or dropped on restore) between two stored snapshots is a change worth
 * reporting — as is a binding gained, lost, or changed between two
 * snapshots of the same key set; likewise a gate flipped between two
 * stored snapshots changes which dispatches the restored task will accept,
 * so it is audit-relevant too. This mirrors the sibling
 * `escrow-state-machine-ts` repo's `diffEscrowSnapshots`, which
 * reports the same dimensions for the same reasons.
 *
 * History is append-only, so `b`'s history must be an extension of
 * `a`'s: same entries in the same order, then zero or more new ones
 * whose seq continues from `a`'s last entry without gaps. A shorter
 * `b`, a rewritten entry, or an appended entry that breaks seq
 * continuity throws `snapshot diff failed: history … diverged …`
 * instead of being silently reported as an append — a rewritten audit
 * entry is tampering (or a restore from a different lineage), not
 * progress. Snapshots of different tasks throw the same way: diffing
 * across ids would report nonsense as if it were one task's
 * evolution.
 *
 * Pure: reads both snapshots, never mutates them, and the returned
 * `historyAppended.entries` and `slaChanged` maps are detached
 * copies. Shape is checked first — both inputs must be well-formed
 * snapshots (field whitelist, known state/event, well-shaped history
 * entries, budgets, policy, keys, and gates) via
 * {@link assertTaskSnapshotShape} — but this is still a comparison,
 * not a validation: it does not re-check transition legality, from/to
 * continuity, timestamp order, seq numbering inside `a` itself,
 * history/state consistency, or the hash chain; run a snapshot
 * through `fromJSON` (or its history through
 * {@link verifyHistoryChain}) when the input itself is untrusted.
 *
 *   const before = task.toJSON();
 *   task.dispatch("PUBLISH", { actor: "researcher" });
 *   diffTaskSnapshots(before, task.toJSON());
 *   // { stateChanged: { from: "DRAFT", to: "OPEN" },
 *   //   historyAppended: { fromSeq: 1, toSeq: 1, entries: [...] } }
 */
export function diffTaskSnapshots(
  a: TaskSnapshot,
  b: TaskSnapshot,
): TaskSnapshotDiff {
  if (!isRecord(a) || !isRecord(b)) {
    throw new Error(
      "invalid snapshot diff: both snapshots must be objects",
    );
  }
  // Shape first (backlog #1294): a malformed input fails here with
  // `invalid snapshot diff: …` instead of being reported as a phantom
  // change (an unknown `state` read as a real transition, an unknown
  // SLA key compared as a real deadline move) or throwing a bare
  // `TypeError` from a field compare (a string `idempotencyKeys`
  // silently spread into a character set). Comparison, not
  // validation, still holds for everything past shape — see the
  // JSDoc above.
  assertTaskSnapshotShape(a, "invalid snapshot diff");
  assertTaskSnapshotShape(b, "invalid snapshot diff");
  if (a.id !== b.id) {
    throw new Error(
      `snapshot diff failed: cannot diff snapshots of different tasks (${JSON.stringify(a.id)} vs ${JSON.stringify(b.id)})`,
    );
  }
  for (let i = 0; i < a.history.length; i++) {
    if (
      i >= b.history.length ||
      canonicalDiffJson(a.history[i]!) !== canonicalDiffJson(b.history[i])
    ) {
      throw new Error(
        `snapshot diff failed: history of task ${JSON.stringify(a.id)} diverged at entry ${i + 1} (b is not an append-only extension of a)`,
      );
    }
  }
  const appended = b.history.slice(a.history.length);
  let expectedSeq =
    a.history.length > 0 ? a.history[a.history.length - 1]!.seq : 0;
  for (const entry of appended) {
    expectedSeq += 1;
    if (entry.seq !== expectedSeq) {
      throw new Error(
        `snapshot diff failed: history of task ${JSON.stringify(a.id)} diverged at appended entry seq ${String(entry.seq)} (expected ${expectedSeq}; b is not an append-only extension of a)`,
      );
    }
  }
  const diff: TaskSnapshotDiff = {};
  if (a.state !== b.state) {
    diff.stateChanged = { from: a.state, to: b.state };
  }
  const payoutFrom = snapshotPayoutAmount(a);
  const payoutTo = snapshotPayoutAmount(b);
  if (payoutFrom !== payoutTo) {
    diff.payoutChanged = { from: payoutFrom, to: payoutTo };
  }
  const quoteFrom = snapshotQuotedAmount(a);
  const quoteTo = snapshotQuotedAmount(b);
  if (quoteFrom !== quoteTo) {
    diff.quoteChanged = { from: quoteFrom, to: quoteTo };
  }
  if (appended.length > 0) {
    diff.historyAppended = {
      fromSeq: appended[0]!.seq,
      toSeq: appended[appended.length - 1]!.seq,
      entries: appended.map((entry) => ({ ...entry })),
    };
  }
  const slaFrom: Partial<Record<TaskState, string>> = {
    ...(a.slaDeadlines ?? {}),
  };
  const slaTo: Partial<Record<TaskState, string>> = {
    ...(b.slaDeadlines ?? {}),
  };
  if (canonicalDiffJson(slaFrom) !== canonicalDiffJson(slaTo)) {
    diff.slaChanged = { from: slaFrom, to: slaTo };
  }
  if (
    idempotencyKeysKey(a.idempotencyKeys) !== idempotencyKeysKey(b.idempotencyKeys) ||
    canonicalDiffJson(a.idempotencyKeyFingerprints ?? {}) !==
      canonicalDiffJson(b.idempotencyKeyFingerprints ?? {})
  ) {
    diff.idempotencyKeysChanged = true;
  }
  if ((a.requirePayoutRef === true) !== (b.requirePayoutRef === true)) {
    diff.payoutRefGateChanged = {
      from: a.requirePayoutRef === true,
      to: b.requirePayoutRef === true,
    };
  }
  if (
    (a.requirePayoutAmount === true) !== (b.requirePayoutAmount === true)
  ) {
    diff.payoutAmountGateChanged = {
      from: a.requirePayoutAmount === true,
      to: b.requirePayoutAmount === true,
    };
  }
  if (
    (a.requireExactPayout === true) !== (b.requireExactPayout === true)
  ) {
    diff.exactPayoutGateChanged = {
      from: a.requireExactPayout === true,
      to: b.requireExactPayout === true,
    };
  }
  if ((a.requireActor === true) !== (b.requireActor === true)) {
    diff.actorGateChanged = {
      from: a.requireActor === true,
      to: b.requireActor === true,
    };
  }
  return diff;
}

// ------------------------------------------------------------------
// Audit-history hash chain (tamper evidence for persisted logs).
//
// The runtime-frozen `history` getter stops in-process tampering, but a
// persisted snapshot (toJSON) or NDJSON export (historyToNdjson) could be
// rewritten on disk / in transit and rehydrated without anyone noticing.
// Every chained entry commits to the full content of its predecessor:
// `hash = sha256(canonical(entry sans hash) + prevHash)`, with the
// genesis entry's `prevHash` set to GENESIS_PREV_HASH. Rewriting any field
// of any entry (or deleting / reordering entries) breaks the chain, and
// parseHistory / verifyHistoryChain report it. The same convention is
// used by the sibling escrow-state-machine-ts repo (cross-repo
// consistency).
//
// Honest limits: by default this is an UNKEYED chain. It detects edits
// by anyone who rewrites entries without recomputing the chain (manual
// edits, log-shipper corruption, partial restores). It does NOT stop an
// attacker who rewrites the whole JSON and recomputes the hashes.
//
// Optional keyed mode: when the task is constructed with
// `TaskLifecycleOptions.auditSecret`, each link is HMAC-SHA256 over the
// same canonical input instead of plain SHA-256 (the canonical byte
// format is unchanged, so legacy hashless entries serialize exactly as
// before). Rewriting the log then requires the secret as well as the
// data, which turns the chain from tamper evidence into a MAC — at the
// price of key management, which stays the caller's problem: the
// secret is per-instance configuration, is never written into
// snapshots, and must be re-supplied to `verifyHistoryChain` /
// `parseHistory` / `TaskLifecycle.fromJSON` / `fromHistory` to check a
// keyed chain. The two modes are fail-closed against each other: a
// keyed chain does not verify without (or with the wrong) secret, and
// an unkeyed chain does not verify when a secret is supplied. The same
// convention is used by the sibling escrow-state-machine-ts repo
// (there the option is named `auditKey`).
// ------------------------------------------------------------------

/** `prevHash` of the first (genesis) audit entry. */
export const GENESIS_PREV_HASH = "GENESIS";

/** Secret for the optional keyed (HMAC) audit hash chain. */
export type AuditSecret = string | Buffer;

/**
 * Options carrying an {@link AuditSecret} for the hash-chain functions
 * ({@link verifyHistoryChain}, {@link parseHistory}, {@link replay},
 * and the NDJSON import/export helpers).
 */
export interface AuditChainOptions {
  auditSecret?: AuditSecret;
}

/**
 * Validate an audit secret: it must be a non-empty string or Buffer
 * (mirrors the settlement-webhook `assertSecret` fail-fast style — an
 * empty secret would silently provide no MAC security at all, so it is
 * a caller configuration error, never a verification result).
 */
function assertAuditSecret(
  secret: unknown,
  tag: string,
): asserts secret is AuditSecret {
  if (typeof secret !== "string" && !Buffer.isBuffer(secret)) {
    throw new Error(
      `${tag}: auditSecret must be a non-empty string or Buffer, got ${typeof secret}`,
    );
  }
  if (secret.length === 0) {
    throw new Error(
      `${tag}: auditSecret must not be empty (an empty secret provides no MAC security)`,
    );
  }
}

/**
 * Canonical serialization of a history entry for hashing: fixed key order
 * (seq, event, from, to, at, then the optional fields in declaration
 * order: actor, note, payoutRef, payoutAmount, quotedAmount, evidence,
 * prevHash), `undefined`
 * values omitted.
 * `hash` itself is never part of the hashed content (it is what we are
 * computing). Deterministic: the same entry always serializes to the
 * same string, regardless of the key order the entry object was built
 * with.
 */
function canonicalHistoryEntry(
  entry: Omit<TaskHistoryEntry, "hash">,
): string {
  const obj: Record<string, unknown> = {
    seq: entry.seq,
    event: entry.event,
    from: entry.from,
    to: entry.to,
    at: entry.at,
  };
  if (entry.actor !== undefined) obj.actor = entry.actor;
  if (entry.note !== undefined) obj.note = entry.note;
  if (entry.payoutRef !== undefined) obj.payoutRef = entry.payoutRef;
  if (entry.payoutAmount !== undefined) obj.payoutAmount = entry.payoutAmount;
  if (entry.quotedAmount !== undefined) obj.quotedAmount = entry.quotedAmount;
  if (entry.evidence !== undefined) obj.evidence = entry.evidence;
  if (entry.splitCents !== undefined) obj.splitCents = entry.splitCents;
  if (entry.prevHash !== undefined) obj.prevHash = entry.prevHash;
  return JSON.stringify(obj);
}

/**
 * Compare a keyed (HMAC-SHA256) audit-chain link in constant time.
 *
 * `timingSafeEqual` throws on length mismatch, and `parseHistory` only
 * requires `hash` to be a non-empty string — so guard the decoded length
 * first: a forged or truncated digest is a mismatch, never a throw.
 * Mirrors the comparison discipline in `verifyPayoutWebhook`
 * (src/settlementWebhook.ts).
 */
function constantTimeHexEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(actual, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function hashHistoryEntry(
  canonical: string,
  prevHash: string,
  secret?: AuditSecret,
): string {
  const input = canonical + prevHash;
  return secret === undefined
    ? createHash("sha256").update(input, "utf8").digest("hex")
    : createHmac("sha256", secret).update(input, "utf8").digest("hex");
}

/**
 * Locate the first entry where the hash chain breaks, so a caller can
 * name it instead of reporting only "the chain is broken". Returns the
 * 0-based index of the first entry whose `prevHash` does not link to
 * the previous entry's `hash` (genesis links to
 * {@link GENESIS_PREV_HASH}), whose stored `hash` does not recompute
 * from the entry content, or — in a mixed log — whose chained-ness
 * differs from the first entry's. Returns `null` when the chain is
 * intact, which includes an empty history and a fully hashless legacy
 * history (there is no chain to break there).
 *
 * This is the single walk {@link verifyHistoryChain} and
 * {@link parseHistory} share, so the boolean verdict and the located
 * break can never disagree about where the chain fails.
 */
function findFirstChainBreak(
  history: readonly TaskHistoryEntry[],
  secret?: AuditSecret,
): number | null {
  if (history.length === 0) return null;
  const carried = history.map(
    (e) => e.hash !== undefined || e.prevHash !== undefined,
  );
  if (carried.every((c) => !c)) return null; // legacy: nothing to verify
  if (carried.some((c) => !c)) {
    // Mixed: the first entry that breaks the first entry's pattern.
    for (let i = 1; i < carried.length; i++) {
      if (carried[i] !== carried[0]) return i;
    }
    return null; // unreachable: some() above already found a differing entry
  }
  let expectedPrev = GENESIS_PREV_HASH;
  for (let i = 0; i < history.length; i++) {
    const entry = history[i]!;
    if (entry.prevHash !== expectedPrev) return i;
    const canonical = canonicalHistoryEntry(entry);
    const recomputed = hashHistoryEntry(canonical, entry.prevHash!, secret);
    if (typeof entry.hash !== "string") return i;
    // Keyed links are MACs: compare in constant time so an online
    // verifier gives no per-byte timing oracle. The unkeyed chain is
    // tamper-evidence only (its digests are not keyed secrets), so its
    // comparison stays a plain equality — semantics unchanged.
    const intact =
      secret === undefined
        ? recomputed === entry.hash
        : constantTimeHexEqual(recomputed, entry.hash);
    if (!intact) {
      return i;
    }
    expectedPrev = entry.hash;
  }
  return null;
}

/**
 * Verify the hash chain of an audit history. Returns `true` when the
 * chain is intact: every entry's `prevHash` matches the previous entry's
 * `hash` (genesis links to {@link GENESIS_PREV_HASH}) and every `hash`
 * recomputes from the entry content.
 *
 * Semantics for histories without a chain:
 *  - empty history -> `true` (vacuous);
 *  - no entry carries hash fields (legacy histories, e.g. produced
 *    before this feature) -> `true`: there is no chain to verify,
 *    mirroring parseHistory's legacy pass-through;
 *  - a mix of chained and hashless entries -> `false` (fail closed).
 *
 * Keyed chains: when the history was produced by a task constructed
 * with {@link TaskLifecycleOptions.auditSecret}, pass the same secret
 * as `opts.auditSecret` — the links are HMAC-SHA256, so verification
 * without the secret (or with the wrong secret) returns `false`, and
 * conversely an unkeyed chain returns `false` when a secret is
 * supplied (fail-closed both ways). An invalid secret value itself
 * (empty, or not a string/Buffer) is a caller configuration error and
 * throws, mirroring the constructor.
 *
 * On the keyed path the recomputed MAC is compared with the stored
 * digest in constant time (`timingSafeEqual` after a length guard), so
 * an online verifier exposes no per-byte timing oracle; the unkeyed
 * chain compares digests with plain equality (its digests are not
 * keyed secrets, so there is no oracle to protect).
 *
 * Shape failures are caller bugs and throw, in the same words as
 * {@link parseHistory}: a non-array history throws
 * `invalid history: history must be an array`, and a non-object entry
 * throws `invalid history: entry[N]: entry must be an object` naming
 * the first offending index. The checks run in the same order as
 * `parseHistory` — the `auditSecret` configuration error first, then
 * the shape guards — so a bad secret is the error the caller sees
 * even when the history is also malformed. A history that is
 * well-shaped but whose chain is broken still returns `false`, never
 * throws: throwing is reserved for input the function cannot even
 * walk, not for a verdict.
 *
 * Note: beyond the array/object shape above, this checks integrity
 * only, not structure. A re-sequenced or structurally invalid history
 * still needs parseHistory (via
 * {@link TaskLifecycle.fromJSON} / {@link replay}) for the seq/edge/
 * timestamp rules. It answers only whether the chain holds; when the
 * answer is `false`, {@link parseHistory} names the first entry where
 * the chain breaks (`invalid history: entry[N]: … at entry seq <n>`).
 */
export function verifyHistoryChain(
  history: readonly TaskHistoryEntry[],
  opts?: AuditChainOptions,
): boolean {
  const secret = opts?.auditSecret;
  if (secret !== undefined) assertAuditSecret(secret, "invalid audit secret");
  if (!Array.isArray(history)) {
    throw new Error("invalid history: history must be an array");
  }
  for (let i = 0; i < history.length; i++) {
    if (!isRecord(history[i])) {
      throw new Error(`invalid history: entry[${i}]: entry must be an object`);
    }
  }
  return findFirstChainBreak(history, secret) === null;
}

/**
 * Chain a parsed history: entries that already carry a chain pass
 * through untouched (the parser verified them); a fully hashless legacy
 * history gets its chain computed deterministically from the genesis
 * constant. Mixed input never reaches here — parseHistory rejects it.
 * The audit content is never altered: the hash is a pure function of
 * the entry fields.
 */
function chainHistoryEntries(
  history: TaskHistoryEntry[],
  secret?: AuditSecret,
): TaskHistoryEntry[] {
  if (history.length === 0) return history;
  if (history[0]!.hash !== undefined) return history; // already chained
  let prevHash = GENESIS_PREV_HASH;
  return history.map((entry) => {
    const chained: TaskHistoryEntry = { ...entry, prevHash };
    chained.hash = hashHistoryEntry(
      canonicalHistoryEntry(chained),
      prevHash,
      secret,
    );
    prevHash = chained.hash;
    return chained;
  });
}

/**
 * Parse and strictly validate an untrusted value into a sanitized audit
 * history — the append-only event log every TaskLifecycle carries.
 *
 * Throws `invalid history: …` on the first problem found:
 *  - history is not an array, or an entry is not an object
 *  - unknown fields are rejected (fail-closed), never silently dropped:
 *    an entry allows only `seq`/`event`/`from`/`to`/`at`/`actor`/`note`/
 *    `payoutRef`/`payoutAmount`/`quotedAmount`/`prevHash`/`hash`
 *    (`entry[i]: unknown field "<name>"`), checked before any field is
 *    consumed so a typo is reported as itself
 *  - entry shape violations (seq, event, from, to, at, actor, note,
 *    payoutRef, prevHash, hash)
 *  - `actor` longer than {@link MAX_ACTOR_LENGTH} characters is
 *    rejected (dispatch enforces the same cap, so a corrupted snapshot
 *    cannot smuggle an unbounded actor back in)
 *  - `payoutRef` longer than {@link MAX_PAYOUT_REF_LENGTH} characters is
 *    rejected (dispatch enforces the same cap, so a corrupted snapshot
 *    cannot smuggle an unbounded ref back in)
 *  - seq must restart at 1 and increment by 1 with no gaps
 *  - the from/to chain must be continuous and start at DRAFT
 *  - every (from, event) -> to edge must be a legal transition edge
 *  - timestamps must be canonical ISO-8601 and non-decreasing
 *  - hash-chain rule: entries carrying hash fields must carry both
 *    (prevHash and hash); a history mixing chained and hashless entries
 *    is rejected, naming the first entry that breaks the first
 *    entry's pattern (`invalid history: entry[N]: … at entry seq <n>`);
 *    a fully chained history must re-verify end to end, and a break
 *    is reported the same way, at the first entry whose link or hash
 *    fails (`invalid history: entry[N]: history hash chain is broken
 *    (…) at entry seq <n>`) — the `entry[N]` form is what lets
 *    `historyFromNdjson` retag the failure with its NDJSON line
 *    number; a fully hashless history is legacy and passes through
 *
 * `opts.auditSecret` selects the keyed (HMAC) chain mode for that
 * re-verification — see {@link verifyHistoryChain}: a keyed history
 * parsed without the secret (or with the wrong one) is rejected as a
 * broken chain, and an unkeyed history parsed with a secret is
 * rejected the same way (fail-closed both ways).
 *
 * The returned entries are fresh, sanitized copies: mutating the input
 * afterwards never affects them.
 */
export function parseHistory(
  history: unknown,
  opts?: AuditChainOptions,
): TaskHistoryEntry[] {
  const secret = opts?.auditSecret;
  if (secret !== undefined) assertAuditSecret(secret, "invalid history");
  if (!Array.isArray(history)) {
    throw new Error("invalid history: history must be an array");
  }
  const entries: TaskHistoryEntry[] = [];
  for (let i = 0; i < history.length; i++) {
    const raw = history[i];
    const tag = `invalid history: entry[${i}]`;
    if (!isRecord(raw)) throw new Error(`${tag}: entry must be an object`);
    // Unknown entry fields fail closed (see HISTORY_ENTRY_FIELDS),
    // checked before any field is consumed so a typo is reported as
    // itself, not as a missing-field or chain error.
    for (const key of Object.keys(raw)) {
      if (!HISTORY_ENTRY_FIELDS.has(key)) {
        throw new Error(`${tag}: unknown field "${key}"`);
      }
    }
    if (raw.seq !== i + 1) {
      throw new Error(`${tag}: seq must be ${i + 1}, got ${String(raw.seq)}`);
    }
    if (!EVENTS.has(raw.event as TaskEvent)) {
      throw new Error(`${tag}: unknown event ${String(raw.event)}`);
    }
    if (!STATES.has(raw.from as TaskState)) {
      throw new Error(`${tag}: unknown from-state ${String(raw.from)}`);
    }
    if (!STATES.has(raw.to as TaskState)) {
      throw new Error(`${tag}: unknown to-state ${String(raw.to)}`);
    }
    if (!isCanonicalIso(raw.at)) {
      throw new Error(`${tag}: at must be canonical ISO-8601, got ${String(raw.at)}`);
    }
    const event = raw.event as TaskEvent;
    const from = raw.from as TaskState;
    const to = raw.to as TaskState;
    if (i === 0 && from !== "DRAFT") {
      throw new Error(`${tag}: chain must start at DRAFT, got ${from}`);
    }
    if (i > 0) {
      const prev = entries[i - 1]!;
      if (from !== prev.to) {
        throw new Error(
          `${tag}: from ${from} does not continue previous to ${prev.to}`,
        );
      }
      if (Date.parse(raw.at) < Date.parse(prev.at)) {
        throw new Error(`${tag}: timestamps must be non-decreasing`);
      }
    }
    const legal = (TRANSITIONS[from] as Partial<Record<TaskEvent, TaskState>>)[
      event
    ];
    if (legal !== to) {
      throw new Error(`${tag}: ${event} from ${from} cannot lead to ${to}`);
    }
    const entry: TaskHistoryEntry = {
      seq: i + 1,
      event,
      from,
      to,
      at: raw.at,
    };
    if (raw.actor !== undefined) {
      // Same bar as dispatch(): an empty actor in an untrusted log is
      // malformed — audit entries must say WHO or omit the field. An
      // overlong actor is malformed the same way: dispatch() caps
      // actors at MAX_ACTOR_LENGTH, so a longer one in a log never
      // came from this library.
      if (typeof raw.actor !== "string" || raw.actor.length === 0) {
        throw new Error(
          `${tag}: actor must be a non-empty string, got ${JSON.stringify(raw.actor)}`,
        );
      }
      if (raw.actor.length > MAX_ACTOR_LENGTH) {
        throw new Error(
          `${tag}: actor must be at most ${MAX_ACTOR_LENGTH} characters, got ${raw.actor.length}`,
        );
      }
      entry.actor = raw.actor;
    }
    if (raw.note !== undefined) {
      // Same bar as dispatch(): oversized notes in an untrusted log are
      // malformed, so a corrupted snapshot cannot blow up rehydration.
      if (typeof raw.note !== "string") {
        throw new Error(`${tag}: note must be a string`);
      }
      if (raw.note.length > MAX_NOTE_LENGTH) {
        throw new Error(
          `${tag}: note must be at most ${MAX_NOTE_LENGTH} characters, got ${raw.note.length}`,
        );
      }
      entry.note = raw.note;
    }
    if (raw.payoutRef !== undefined) {
      // dispatch() only ever writes non-empty strings, so an empty or
      // non-string payoutRef in an untrusted log is malformed. An
      // overlong ref is malformed the same way: dispatch() caps refs at
      // MAX_PAYOUT_REF_LENGTH, so a longer one in a log never came from
      // this library.
      if (typeof raw.payoutRef !== "string" || raw.payoutRef.length === 0) {
        throw new Error(
          `${tag}: payoutRef must be a non-empty string, got ${JSON.stringify(raw.payoutRef)}`,
        );
      }
      if (raw.payoutRef.length > MAX_PAYOUT_REF_LENGTH) {
        throw new Error(
          `${tag}: payoutRef must be at most ${MAX_PAYOUT_REF_LENGTH} characters, got ${raw.payoutRef.length}`,
        );
      }
      entry.payoutRef = raw.payoutRef;
    }
    if (raw.payoutAmount !== undefined) {
      // dispatch() only ever writes finite, non-negative, minor-unit
      // amounts, but the parse side deliberately does NOT enforce the
      // minor-unit gate: a legacy log may carry sub-cent precision and
      // must stay readable (backlog #558). Only a negative, NaN/Infinity,
      // or non-number payoutAmount in an untrusted log is malformed
      // (an unrecorded amount simply omits the field).
      if (
        typeof raw.payoutAmount !== "number" ||
        !Number.isFinite(raw.payoutAmount) ||
        raw.payoutAmount < 0
      ) {
        throw new Error(
          `${tag}: payoutAmount must be a non-negative finite number, got ${String(raw.payoutAmount)}`,
        );
      }
      entry.payoutAmount = raw.payoutAmount;
    }
    if (raw.quotedAmount !== undefined) {
      // Same bar as payoutAmount: dispatch() only ever writes finite,
      // non-negative, minor-unit amounts, but the parse side likewise
      // does not enforce the minor-unit gate for legacy readability, so
      // a negative, NaN/Infinity, or non-number quotedAmount in an
      // untrusted log is malformed (an unrecorded quote simply omits
      // the field).
      if (
        typeof raw.quotedAmount !== "number" ||
        !Number.isFinite(raw.quotedAmount) ||
        raw.quotedAmount < 0
      ) {
        throw new Error(
          `${tag}: quotedAmount must be a non-negative finite number, got ${String(raw.quotedAmount)}`,
        );
      }
      entry.quotedAmount = raw.quotedAmount;
    }
    if (raw.evidence !== undefined) {
      // Same bar as dispatch(): evidence is an arbitration-only
      // reference, so a reference on any other event in an untrusted
      // log is malformed — it never came from this library. An empty,
      // non-string, or overlong reference is malformed the same way:
      // dispatch() caps evidence at MAX_EVIDENCE_LENGTH.
      if (
        event !== "ARBITRATE_APPROVE" &&
        event !== "ARBITRATE_REJECT" &&
        event !== "ARBITRATE_SPLIT"
      ) {
        throw new Error(
          `${tag}: evidence only allowed on ARBITRATE_APPROVE/ARBITRATE_REJECT/ARBITRATE_SPLIT entries`,
        );
      }
      if (typeof raw.evidence !== "string" || raw.evidence.length === 0) {
        throw new Error(
          `${tag}: evidence must be a non-empty string, got ${JSON.stringify(raw.evidence)}`,
        );
      }
      if (raw.evidence.length > MAX_EVIDENCE_LENGTH) {
        throw new Error(
          `${tag}: evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${raw.evidence.length}`,
        );
      }
      entry.evidence = raw.evidence;
    }
    if (raw.splitCents !== undefined) {
      // Same bar as dispatch(): a split is an arbitration-only
      // record, so one on any other event in an untrusted log is
      // malformed — it never came from this library. Shape only
      // (the sum-against-the-quote check lives in dispatch).
      if (event !== "ARBITRATE_SPLIT") {
        throw new Error(
          `${tag}: splitCents only allowed on ARBITRATE_SPLIT entries`,
        );
      }
      entry.splitCents = assertSplitCents(raw.splitCents, tag);
    }
    // Hash-chain fields are all-or-nothing per entry: one without the
    // other is malformed. Chain CONTENT verification happens after the
    // structural loop, once every entry is known to be chained or not.
    if (raw.prevHash !== undefined || raw.hash !== undefined) {
      if (typeof raw.prevHash !== "string" || raw.prevHash.length === 0) {
        throw new Error(`${tag}: prevHash must be a non-empty string`);
      }
      if (typeof raw.hash !== "string" || raw.hash.length === 0) {
        throw new Error(`${tag}: hash must be a non-empty string`);
      }
      entry.prevHash = raw.prevHash;
      entry.hash = raw.hash;
    }
    entries.push(entry);
  }
  // Hash-chain rule (tamper evidence for persisted logs): a history that
  // mixes chained and hashless entries is rejected — a partially chained
  // log is the classic signature of a rewritten-middle attack. A fully
  // chained history must re-verify end to end; a fully hashless history
  // is legacy and passes through (fromJSON()/fromHistory() chain it
  // deterministically on rehydration).
  const chainedFlags = entries.map((e) => e.hash !== undefined);
  if (chainedFlags.some(Boolean) && chainedFlags.some((c) => !c)) {
    // Name the first entry that breaks the first entry's pattern:
    // the first hashless entry in a chained log, or the first chained
    // entry in a hashless-first log. The `entry[N]` form is what lets
    // historyFromNdjson retag this failure with its NDJSON line number.
    const firstOdd = chainedFlags.findIndex((c) => c !== chainedFlags[0]);
    throw new Error(
      `invalid history: entry[${firstOdd}]: hash-chain entries must not be mixed with hashless entries at entry seq ${firstOdd + 1}`,
    );
  }
  if (chainedFlags.length > 0 && chainedFlags.every(Boolean)) {
    if (!verifyHistoryChain(entries, {
      ...(secret !== undefined ? { auditSecret: secret } : {}),
    })) {
      // Re-walk the chain to name the first entry whose link or hash
      // fails, so a 200-entry log points at the tampered entry instead
      // of only saying the chain is broken. The `entry[N]` form is
      // what lets historyFromNdjson retag this failure with its NDJSON
      // line number; the null fallback keeps the old generic message
      // and is unreachable in practice (verifyHistoryChain just
      // failed, so the walk must find a break).
      const breakIndex = findFirstChainBreak(entries, secret);
      throw new Error(
        breakIndex === null
          ? "invalid history: history hash chain is broken (an entry was tampered with, deleted, or reordered)"
          : `invalid history: entry[${breakIndex}]: history hash chain is broken (an entry was tampered with, deleted, or reordered) at entry seq ${entries[breakIndex]!.seq}`,
      );
    }
  }
  return entries;
}

/**
 * Event-sourced replay: derive the final state from a pure audit history
 * log — no snapshot envelope, no state field to trust. The history is the
 * only source of truth; every entry must survive the same integrity
 * checks as the audit tests enforce (see parseHistory). An empty history
 * replays to DRAFT, the state of a task with no events yet.
 */
export function replay(history: unknown, opts?: AuditChainOptions): TaskState {
  const entries = parseHistory(history, opts);
  return entries.length === 0 ? "DRAFT" : entries[entries.length - 1]!.to;
}

/**
 * Resolve a `stateAt` query time to epoch milliseconds. Accepts a Date
 * or a canonical ISO-8601 string — the same bar `parseHistory`
 * applies to stored entry timestamps and `resolveWatchdogAt` applies
 * to a watchdog pin (`isCanonicalIso`: parses, and round-trips through
 * `toISOString()` byte-for-byte). A `Date` is already an instant, so
 * it is accepted as-is; a string in any other spelling — a date-only
 * string, a missing-milliseconds or missing-`Z` form, an offset form,
 * a locale spelling — is rejected even though `Date.parse` would
 * accept it: a query time that does not name exactly one instant in
 * exactly one spelling is a caller error, not a guess. Anything else,
 * or an unparseable value, is a caller error, thrown before any
 * history is read (mirroring how `parseHistory` validates its secret
 * before touching the log).
 */
function resolveStateAtTime(time: Date | string): number {
  if (time instanceof Date) {
    const ms = time.getTime();
    if (Number.isFinite(ms)) return ms;
  } else if (typeof time === "string" && isCanonicalIso(time)) {
    return Date.parse(time);
  }
  throw new Error(
    `invalid stateAt time: expected a canonical ISO-8601 string or a valid Date, got ${String(time)}`,
  );
}

/**
 * State at a moment, from already-validated entries: the `to` of the
 * last entry whose `at` is at or before the query time. The boundary is
 * inclusive — a query exactly on an entry's timestamp sees that entry's
 * effect, the same boundary `isOverdue` uses (`now >= deadline`). No
 * entry at or before the time means the task had not moved yet, so the
 * answer is the initial state, "DRAFT". Entries are non-decreasing in
 * `at` (`parseHistory` enforces it; `dispatch` writes canonical ISO),
 * so the scan stops at the first entry past the query time.
 */
function stateAtFromEntries(
  entries: readonly TaskHistoryEntry[],
  timeMs: number,
): TaskState {
  let state: TaskState = "DRAFT";
  for (const entry of entries) {
    if (Date.parse(entry.at) > timeMs) break;
    state = entry.to;
  }
  return state;
}

/**
 * Time travel over a raw audit log: the state the task was in at a
 * moment, without rebuilding the task. The log is validated with the
 * same `parseHistory` checklist `replay`/`fromHistory` apply — a broken
 * chain throws `invalid history: …` instead of returning a guessed
 * state — and a keyed chain needs the same `opts.auditSecret` a
 * rehydration would. The query time follows the same canonical-ISO
 * bar as the instance method (see {@link TaskLifecycle.stateAt}).
 * Pure: reads the log, never mutates it.
 *
 *   stateAtFromHistory(log, "2026-03-01T15:00:00.000Z"); // => "ACCEPTED"
 */
export function stateAtFromHistory(
  history: unknown,
  time: Date | string,
  opts?: AuditChainOptions,
): TaskState {
  const timeMs = resolveStateAtTime(time);
  const entries = parseHistory(history, opts);
  return stateAtFromEntries(entries, timeMs);
}

/**
 * Canonical JSON for snapshot MACing: object keys sorted
 * recursively (so a JSON round-trip that reorders keys still
 * verifies), array order preserved (reordering history entries would
 * change the audit trail, so it must change the MAC), and
 * primitives via `JSON.stringify`. A non-JSON value (notably
 * `undefined`, which `JSON.stringify` would silently drop) throws
 * instead of being silently normalized — a MAC computed over a
 * silently altered document would be worse than no MAC.
 * Same semantics as the sibling `PayoutEventDedupe` signed
 * snapshot's canonical form (`src/settlementWebhook.ts`).
 */
function canonicalJsonForSignedSnapshot(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new Error(
        "TaskLifecycle: cannot canonicalize a non-finite number for snapshot signing",
      );
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((entry) => canonicalJsonForSignedSnapshot(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalJsonForSignedSnapshot(record[key])}`,
      )
      .join(",")}}`;
  }
  throw new Error(
    `TaskLifecycle: cannot canonicalize a non-JSON value of type ${typeof value} for snapshot signing`,
  );
}

/**
 * Validate a signed-snapshot secret and return its bytes. A secret
 * is a non-empty string (UTF-8) or a non-empty `Buffer` — the same
 * input shapes as the sibling `PayoutEventDedupe` helper, and
 * deliberately without a length floor: this MAC is integrity
 * protection for a persisted snapshot, and the backlog contract
 * for this helper rejects only an empty secret, so a shorter caller
 * secret is the caller's risk to take (use a long random secret;
 * the envelope never records how long it was). An empty or
 * wrongly typed secret is a caller-configuration error, thrown
 * before any task state is touched.
 */
function signedSnapshotSecretBytes(secret: unknown): Buffer {
  if (typeof secret === "string") {
    if (secret.length === 0)
      throw new Error(
        "TaskLifecycle: signed snapshot secret must not be empty",
      );
    return Buffer.from(secret, "utf8");
  }
  if (Buffer.isBuffer(secret)) {
    if (secret.length === 0)
      throw new Error(
        "TaskLifecycle: signed snapshot secret must not be empty",
      );
    return secret;
  }
  throw new Error(
    `TaskLifecycle: signed snapshot secret must be a non-empty string or Buffer, got ${typeof secret}`,
  );
}

/**
 * Resolve the `expiresAt` for a signed snapshot export from
 * `TaskLifecycleExportSignedSnapshotOptions` (backlog #1076):
 * `expiresAt` must already be a canonical ISO-8601 UTC string,
 * `maxAgeMs` must be a positive finite number and is resolved
 * against `now` (default `Date.now()`), the two are mutually
 * exclusive, and `now` without `maxAgeMs` is a configuration error.
 * Returns `undefined` when the caller set neither (no expiry).
 */
function resolveSignedSnapshotExpiresAt(
  opts: TaskLifecycleExportSignedSnapshotOptions | undefined,
): string | undefined {
  if (opts === undefined) return undefined;
  if (typeof opts !== "object" || opts === null || Array.isArray(opts))
    throw new Error(
      "TaskLifecycle: exportSignedSnapshot options must be an object",
    );
  const { expiresAt, maxAgeMs, now } = opts;
  if (expiresAt !== undefined && maxAgeMs !== undefined)
    throw new Error(
      "TaskLifecycle: exportSignedSnapshot options must not combine expiresAt and maxAgeMs",
    );
  if (now !== undefined && maxAgeMs === undefined)
    throw new Error(
      "TaskLifecycle: exportSignedSnapshot option now is only used with maxAgeMs",
    );
  if (
    now !== undefined &&
    (typeof now !== "number" || !Number.isFinite(now))
  )
    throw new Error(
      "TaskLifecycle: exportSignedSnapshot option now must be a finite number of milliseconds since the epoch",
    );
  if (expiresAt !== undefined) {
    if (!isCanonicalIso(expiresAt))
      throw new Error(
        "TaskLifecycle: exportSignedSnapshot option expiresAt must be a canonical ISO-8601 UTC timestamp string",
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
        "TaskLifecycle: exportSignedSnapshot option maxAgeMs must be a positive finite number",
      );
    return new Date((now ?? Date.now()) + maxAgeMs).toISOString();
  }
  return undefined;
}

/**
 * HMAC-SHA256 (hex) over the canonical JSON of a snapshot — or,
 * when `expiresAt` is present, over the canonical JSON of
 * `{ expiresAt, snapshot }`, so the expiry timestamp is inside the
 * MAC coverage and cannot be extended without the secret. Envelopes
 * without `expiresAt` MAC exactly as before, so envelopes exported
 * before this field existed still verify.
 */
function computeSignedSnapshotMac(
  snapshot: TaskSnapshot,
  secretBytes: Buffer,
  expiresAt?: string,
): string {
  const macInput =
    expiresAt === undefined ? snapshot : { expiresAt, snapshot };
  return createHmac("sha256", secretBytes)
    .update(canonicalJsonForSignedSnapshot(macInput), "utf8")
    .digest("hex");
}

/**
 * Parse and strictly validate an untrusted value into a TaskSnapshot.
 *
 * Throws with a specific message on the first problem found:
 *  - not an object / missing id / unknown state
 *  - `v`, when present, must be exactly {@link SNAPSHOT_VERSION}; a
 *    missing `v` is a legacy (pre-versioning) snapshot and passes, but
 *    any other value throws `unsupported snapshot version`. The version
 *    check runs before the history/hash-chain checks, so a snapshot
 *    from an unknown future format reports its version problem rather
 *    than a misleading structural or chain error.
 *  - unknown top-level fields are rejected (fail-closed), never silently
 *    dropped: only `v`/`id`/`state`/`history`/`slaDeadlines`/
 *    `maxResubmits`/`maxDisputes`/`maxVisitsByState`/`rolePolicy`/
 *    `idempotencyKeys`/`idempotencyKeyFingerprints`/
 *    `requirePayoutRef`/`requirePayoutAmount`/`requireExactPayout`/
 *    `requireActor` are allowed (`unknown field "<name>"`), checked
 *    right after the version gate and before any field is consumed, so a
 *    typo like `deadlline` fails loudly instead of quietly losing the
 *    SLA deadlines it was meant to carry
 *  - history entry violations — see parseHistory for the full checklist
 *  - the history's replayed state must land on the snapshot's state
 *  - SLA deadlines must name real states with parseable dates (values
 *    are normalized to canonical ISO, exactly like setSlaDeadline does)
 *  - maxResubmits, when present, must be a non-negative integer or
 *    Infinity (absent means the unlimited default; a history that already
 *    exceeds the budget does NOT fail rehydration — the budget only
 *    governs future dispatches)
 *  - maxDisputes, when present, follows the exact same rule for the
 *    DISPUTE appeal budget
 *  - maxVisitsByState, when present, must be an object mapping known
 *    states to positive integers (absent means no visit budgets; a
 *    history that already exceeds a budget does NOT fail rehydration —
 *    the budget only governs future dispatches into that state)
 *  - idempotencyKeys, when present, must be an array of non-empty
 *    strings (duplicates are deduped on rehydration)
 *  - idempotencyKeyFingerprints, when present, must be a record from
 *    consumed keys to fingerprints (see {@link IdempotencyFingerprint}):
 *    every record key must name a key in `idempotencyKeys`, every
 *    fingerprint's `event` must be a known event, and unknown
 *    fingerprint fields are rejected. Keys without an entry restore
 *    as legacy bare keys.
 *  - requirePayoutRef / requirePayoutAmount / requireExactPayout /
 *    requireActor, when
 *    present, must each be a boolean (absent means that gate is off,
 *    the legacy shape; a history that already lacks the gated evidence
 *    does NOT fail rehydration — the gates only govern future
 *    dispatches)
 *
 * Anything produced by toJSON() passes; anything else must earn its way.
 */
function parseSnapshot(snapshot: unknown, auditSecret?: AuditSecret): {
  id: string;
  state: TaskState;
  history: TaskHistoryEntry[];
  slaDeadlines: Partial<Record<TaskState, string>>;
  maxResubmits: number;
  maxDisputes: number;
  maxPayoutAmount: number | undefined;
  maxVisitsByState: Map<TaskState, number>;
  rolePolicy: Map<TaskEvent, string[]>;
  idempotencyKeys: Map<string, IdempotencyFingerprint | undefined>;
  requirePayoutRef: boolean | undefined;
  requirePayoutAmount: boolean | undefined;
  requireExactPayout: boolean | undefined;
  requireActor: boolean | undefined;
} {
  if (!isRecord(snapshot)) {
    throw new Error("invalid snapshot: expected a JSON object");
  }
  // Schema version gate, deliberately first (right after the shape
  // check): missing `v` = legacy snapshot, accepted for backward
  // compatibility (the same pass-through treatment as hashless chains);
  // present-but-not-current = a format this parser does not understand,
  // rejected before any structural or hash-chain check can misreport
  // it as corruption.
  if (snapshot.v !== undefined && snapshot.v !== SNAPSHOT_VERSION) {
    throw new Error(
      `invalid snapshot: unsupported snapshot version ${String(snapshot.v)}`,
    );
  }
  // Unknown top-level fields fail closed (see SNAPSHOT_FIELDS): after
  // the version gate, so an unknown future format still reports its
  // version first, but before any field is consumed.
  for (const key of Object.keys(snapshot)) {
    if (!SNAPSHOT_FIELDS.has(key)) {
      throw new Error(`invalid snapshot: unknown field "${key}"`);
    }
  }
  if (typeof snapshot.id !== "string" || snapshot.id.length === 0) {
    throw new Error("invalid snapshot: id must be a non-empty string");
  }
  if (snapshot.id.length > MAX_TASK_ID_LENGTH) {
    throw new Error(
      `invalid snapshot: id must be at most ${MAX_TASK_ID_LENGTH} characters, got ${snapshot.id.length}`,
    );
  }
  if (!STATES.has(snapshot.state as TaskState)) {
    throw new Error(`invalid snapshot: unknown state ${String(snapshot.state)}`);
  }
  const state = snapshot.state as TaskState;

  const history = parseHistory(snapshot.history, {
    ...(auditSecret !== undefined ? { auditSecret } : {}),
  });

  if (history.length > 0) {
    const last = history[history.length - 1]!;
    if (last.to !== state) {
      throw new Error(
        `invalid snapshot: history ends at ${last.to} but state is ${state}`,
      );
    }
  } else if (state !== "DRAFT") {
    throw new Error(
      `invalid snapshot: empty history but state is ${state} (expected DRAFT)`,
    );
  }

  const slaDeadlines: Partial<Record<TaskState, string>> = {};
  if (snapshot.slaDeadlines !== undefined) {
    if (!isRecord(snapshot.slaDeadlines)) {
      throw new Error("invalid snapshot: slaDeadlines must be an object");
    }
    for (const [key, value] of Object.entries(snapshot.slaDeadlines)) {
      if (!STATES.has(key as TaskState)) {
        throw new Error(`invalid snapshot: unknown SLA state ${key}`);
      }
      const ms = value instanceof Date ? value.getTime() : Date.parse(String(value));
      if (Number.isNaN(ms)) {
        throw new Error(`invalid snapshot: unparseable SLA deadline for ${key}`);
      }
      slaDeadlines[key as TaskState] = new Date(ms).toISOString();
    }
  }

  // The budget is policy for FUTURE dispatches, not part of the audit
  // truth, so a snapshot whose history already exceeds its budget is
  // still a valid record — rehydration does not throw; the next
  // dispatch("RESUBMIT") will. (assertMaxResubmits rejects null/NaN/
  // negatives/strings; absent means unlimited, exactly the default.)
  const maxResubmits = assertMaxResubmits(
    snapshot.maxResubmits,
    "invalid snapshot",
  );

  // The DISPUTE appeal budget is configuration for future dispatches,
  // exactly like the RESUBMIT retry budget: a snapshot whose history
  // already exceeds it is still a valid record — rehydration does not
  // throw; the next dispatch("DISPUTE") will.
  const maxDisputes = assertMaxDisputes(
    snapshot.maxDisputes,
    "invalid snapshot",
  );

  // The payout-amount cap is configuration for future dispatches,
  // exactly like the event budgets: a snapshot whose history already
  // holds a payout above the cap is still a valid record —
  // rehydration does not throw; the next over-cap
  // dispatch("PAYOUT_COMPLETE") will.
  const maxPayoutAmount = assertMaxPayoutAmount(
    snapshot.maxPayoutAmount,
    "invalid snapshot",
  );

  // The per-state visit budget is configuration for future dispatches,
  // exactly like the event budgets: a snapshot whose history already
  // exceeds a state's budget is still a valid record — rehydration does
  // not throw; the next dispatch into that state will.
  const maxVisitsByState = assertMaxVisitsByState(
    snapshot.maxVisitsByState,
    "invalid snapshot",
  );

  // Same for the RBAC policy: configuration for future dispatches, so it
  // is validated strictly but never consulted against the stored history.
  const rolePolicy = assertRolePolicy(snapshot.rolePolicy, "invalid snapshot");

  // Same for the consumed idempotency keys: dispatch configuration for
  // future dispatches, validated strictly (a tampered key list is
  // rejected, not silently trusted) but never consulted against the
  // stored history. The fingerprint record rides alongside: every
  // record key must name a consumed key, every fingerprint's event
  // must be known — a snapshot whose binding names an event the
  // machine does not know is rejected, not restored as dead data.
  // Keys without a fingerprint restore as legacy bare keys.
  const idempotencyKeySet = assertIdempotencyKeys(
    snapshot.idempotencyKeys,
    "invalid snapshot",
  );
  const idempotencyKeyFingerprints = assertIdempotencyKeyFingerprints(
    snapshot.idempotencyKeyFingerprints,
    "invalid snapshot",
    idempotencyKeySet,
  );
  const idempotencyKeys = new Map<string, IdempotencyFingerprint | undefined>();
  for (const key of idempotencyKeySet) {
    idempotencyKeys.set(key, idempotencyKeyFingerprints.get(key));
  }

  // Same for the four payout/actor gates: configuration for future
  // dispatches, validated strictly but never consulted against the
  // stored history — a snapshot carrying `requirePayoutRef: true`
  // restores gate-on, a snapshot without the field restores gate-off
  // (the legacy shape), and a non-boolean value is rejected, not
  // silently treated as off. The same per-field shape as the sibling
  // escrow-state-machine-ts parser (backlog #1256).
  let requirePayoutRef: boolean | undefined;
  if (snapshot.requirePayoutRef !== undefined) {
    if (typeof snapshot.requirePayoutRef !== "boolean") {
      throw new Error(
        `invalid snapshot: requirePayoutRef must be a boolean, got ${JSON.stringify(snapshot.requirePayoutRef)}`,
      );
    }
    requirePayoutRef = snapshot.requirePayoutRef;
  }
  let requirePayoutAmount: boolean | undefined;
  if (snapshot.requirePayoutAmount !== undefined) {
    if (typeof snapshot.requirePayoutAmount !== "boolean") {
      throw new Error(
        `invalid snapshot: requirePayoutAmount must be a boolean, got ${JSON.stringify(snapshot.requirePayoutAmount)}`,
      );
    }
    requirePayoutAmount = snapshot.requirePayoutAmount;
  }
  let requireExactPayout: boolean | undefined;
  if (snapshot.requireExactPayout !== undefined) {
    if (typeof snapshot.requireExactPayout !== "boolean") {
      throw new Error(
        `invalid snapshot: requireExactPayout must be a boolean, got ${JSON.stringify(snapshot.requireExactPayout)}`,
      );
    }
    requireExactPayout = snapshot.requireExactPayout;
  }
  let requireActor: boolean | undefined;
  if (snapshot.requireActor !== undefined) {
    if (typeof snapshot.requireActor !== "boolean") {
      throw new Error(
        `invalid snapshot: requireActor must be a boolean, got ${JSON.stringify(snapshot.requireActor)}`,
      );
    }
    requireActor = snapshot.requireActor;
  }

  return { id: snapshot.id, state, history, slaDeadlines, maxResubmits, maxDisputes, maxPayoutAmount, maxVisitsByState, rolePolicy, idempotencyKeys, requirePayoutRef, requirePayoutAmount, requireExactPayout, requireActor };
}

/** Stateful task with an append-only audit history. */
export class TaskLifecycle {
  readonly id: string;
  private _state: TaskState = "DRAFT";
  private _history: TaskHistoryEntry[] = [];
  private _maxResubmits: number;
  private _maxDisputes: number;
  /**
   * Optional cap on the settled amount of a `PAYOUT_COMPLETE`
   * dispatch (see {@link TaskLifecycleOptions.maxPayoutAmount}).
   * Task configuration: written into the JSON snapshot when set
   * (see toJSON), so a rehydrated task restores it via fromJSON; a
   * history-only rebuild re-enables it via fromHistory(id, history,
   * { maxPayoutAmount }).
   */
  private _maxPayoutAmount: number | undefined;
  private _maxVisitsByState: Map<TaskState, number>;
  private _rolePolicy: Map<TaskEvent, string[]>;
  /**
   * Up-front enforcement for PAYOUT_COMPLETE evidence. Task configuration:
   * written into the JSON snapshot when enabled (see toJSON), so a
   * rehydrated task restores it via fromJSON; a history-only rebuild
   * re-enables it via fromHistory(id, history, { requirePayoutRef }).
   */
  private _requirePayoutRef: boolean;
  /**
   * Up-front enforcement for PAYOUT_COMPLETE evidence. Task configuration:
   * written into the JSON snapshot when enabled (see toJSON), so a
   * rehydrated task restores it via fromJSON; a history-only rebuild
   * re-enables it via fromHistory(id, history, { requirePayoutAmount }).
   */
  private _requirePayoutAmount: boolean;
  /**
   * Up-front enforcement that a PAYOUT_COMPLETE settles exactly the
   * quoted amount. Task configuration: written into the JSON snapshot
   * when enabled (see toJSON), so a rehydrated task restores it via
   * fromJSON; a history-only rebuild re-enables it via
   * fromHistory(id, history, { requireExactPayout }).
   */
  private _requireExactPayout: boolean;
  /**
   * Up-front enforcement for audit attribution. Task configuration:
   * written into the JSON snapshot when enabled (see toJSON), so a
   * rehydrated task restores it via fromJSON; a history-only rebuild
   * re-enables it via fromHistory(id, history, { requireActor }).
   */
  private _requireActor: boolean;
  /**
   * Up-front enforcement that an arbitration ruling cites its evidence.
   * Task configuration: NEVER written into the JSON snapshot (see
   * {@link TaskLifecycleOptions.requireArbitrationEvidence}), so a
   * rehydrated task restores gate-off; a history-only rebuild
   * re-enables it via fromHistory(id, history,
   * { requireArbitrationEvidence }).
   */
  private _requireArbitrationEvidence: boolean;
  /**
   * Idempotency keys consumed by successful dispatches, each bound to
   * the dispatch it first executed — or `undefined` for a legacy bare
   * key (seeded, or restored from a pre-fingerprint snapshot), which
   * keeps the any-event no-op. Persisted in the JSON snapshot when
   * non-empty (see DispatchOptions for the documented semantics), and
   * re-attachable on fromHistory() via
   * `TaskLifecycleOptions.idempotencyKeys` (bare keys) plus
   * `TaskLifecycleOptions.idempotencyKeyFingerprints` (their bindings).
   */
  private _idempotencyKeys: Map<string, IdempotencyFingerprint | undefined>;
  /**
   * Secret for the keyed (HMAC) audit hash chain, or undefined for the
   * default unkeyed chain. Task configuration: never written into the
   * JSON snapshot (see {@link TaskLifecycleOptions.auditSecret}).
   */
  private readonly _auditSecret: AuditSecret | undefined;

  constructor(id: string, opts?: TaskLifecycleOptions) {
    // fromJSON validates the same rule; a live task must never hold an
    // id its own snapshot validation would reject.
    if (typeof id !== "string" || id.length === 0) {
      throw new Error("invalid task: id must be a non-empty string");
    }
    if (id.length > MAX_TASK_ID_LENGTH) {
      throw new Error(
        `invalid task: id must be at most ${MAX_TASK_ID_LENGTH} characters, got ${id.length}`,
      );
    }
    if (opts !== undefined) {
      if (typeof opts !== "object" || opts === null || Array.isArray(opts)) {
        throw new Error("invalid task options: opts must be an object");
      }
      // Unknown option fields fail closed (see TASK_OPTION_FIELDS),
      // checked before any field is consumed so a typo is reported as
      // itself, not as a missing-field default.
      for (const key of Object.keys(opts)) {
        if (!TASK_OPTION_FIELDS.has(key)) {
          throw new Error(`invalid task options: unknown option "${key}"`);
        }
      }
    }
    this.id = id;
    this._maxResubmits = assertMaxResubmits(opts?.maxResubmits, "invalid option");
    this._maxDisputes = assertMaxDisputes(opts?.maxDisputes, "invalid option");
    this._maxPayoutAmount = assertMaxPayoutAmount(
      opts?.maxPayoutAmount,
      "invalid option",
    );
    this._maxVisitsByState = assertMaxVisitsByState(opts?.maxVisitsByState, "invalid option");
    this._rolePolicy = assertRolePolicy(opts?.rolePolicy, "invalid option");
    this._requirePayoutRef = assertRequirePayoutRef(
      opts?.requirePayoutRef,
      "invalid option",
    );
    this._requirePayoutAmount = assertRequirePayoutAmount(
      opts?.requirePayoutAmount,
      "invalid option",
    );
    this._requireExactPayout = assertRequireExactPayout(
      opts?.requireExactPayout,
      "invalid option",
    );
    this._requireActor = assertRequireActor(
      opts?.requireActor,
      "invalid option",
    );
    this._requireArbitrationEvidence = assertRequireArbitrationEvidence(
      opts?.requireArbitrationEvidence,
      "invalid option",
    );
    // Seeded keys are legacy bare keys (no fingerprint recorded — the
    // binding is never invented after the fact); a fingerprint record
    // re-attaches the binding for the seeded keys it names, and a
    // record key without a matching seeded key is rejected above.
    const seededKeys = assertIdempotencyKeys(
      opts?.idempotencyKeys,
      "invalid option",
    );
    const seededFingerprints = assertIdempotencyKeyFingerprints(
      opts?.idempotencyKeyFingerprints,
      "invalid option",
      seededKeys,
    );
    this._idempotencyKeys = new Map<
      string,
      IdempotencyFingerprint | undefined
    >();
    for (const key of seededKeys) {
      this._idempotencyKeys.set(key, seededFingerprints.get(key));
    }
    if (opts?.auditSecret !== undefined) {
      assertAuditSecret(opts.auditSecret, "invalid option");
    }
    // Defensive copy for Buffer secrets: the caller must not be able to
    // mutate the secret material after construction and silently change
    // what future dispatches MAC with.
    this._auditSecret =
      opts?.auditSecret === undefined
        ? undefined
        : Buffer.isBuffer(opts.auditSecret)
          ? Buffer.from(opts.auditSecret)
          : opts.auditSecret;
    // Per-state SLA deadlines, attached up front (validated + normalized
    // by assertSlaDeadlines, the same bar setSlaDeadline applies singly).
    // A throwing map aborts construction, so no half-configured task
    // ever escapes; fromHistory() passes its opts through here, which
    // is how a history-only rebuild re-attaches deadlines.
    this._slaDeadlines = assertSlaDeadlines(opts?.slaDeadlines, "invalid option");
  }

  get state(): TaskState {
    return this._state;
  }

  /**
   * Append-only audit history. Returns a frozen snapshot: the array and
   * every entry are Object.freeze'd copies, so the audit trail cannot be
   * rewritten at runtime — push/splice/entry-field writes all fail —
   * even by an accidental caller. dispatch() remains the only way to
   * append.
   */
  get history(): readonly TaskHistoryEntry[] {
    return Object.freeze(this._history.map((e) => Object.freeze({ ...e })));
  }

  /**
   * The state this task was in at a moment — a read-only "time travel"
   * query over the append-only audit history, for audit and support
   * questions ("what state was this task in yesterday at 15:00?") that
   * do not need a full rebuild. Takes the `to` of the last entry whose
   * `at` is at or before `time` (inclusive: a query exactly on an
   * entry's timestamp sees that entry's effect); a time before the
   * first entry returns the initial state, "DRAFT". Accepts a Date or
   * a canonical ISO-8601 string (the `toISOString()` form); any other
   * string spelling throws `invalid stateAt time: …` even when
   * `Date.parse` would accept it. Pure read: the task's state and history
   * are untouched, and dispatching afterwards continues at the next
   * seq. The module-level {@link stateAtFromHistory} is the same query
   * over a raw log, with no instance at all.
   */
  stateAt(time: Date | string): TaskState {
    return stateAtFromEntries(this._history, resolveStateAtTime(time));
  }

  get isTerminal(): boolean {
    return isTerminal(this._state);
  }

  // ------------------------------------------------------------------
  // SLA deadlines — advisory only.
  //
  // A state may carry an optional ISO-8601 deadline. The deadline is
  // informational: it NEVER moves the task by itself. There is no timer,
  // no auto-EXPIRE — a watchdog (or a human) reads isOverdue() and
  // dispatches EXPIRE explicitly, which keeps expiry auditable in the
  // append-only history.
  // ------------------------------------------------------------------

  private _slaDeadlines: Map<TaskState, string> = new Map();

  /**
   * Attach an SLA deadline to a state (defaults to the task's current
   * state). Overwrites any existing deadline for that state.
   * Throws on an unknown state, a non-Date/non-string value, or
   * unparseable input; stores the normalized ISO string. The
   * constructor's `slaDeadlines` option applies this same bar to
   * every entry up front.
   */
  setSlaDeadline(deadline: Date | string, forState: TaskState = this._state): void {
    if (!STATES.has(forState)) {
      throw new Error(`invalid SLA deadline: unknown state ${String(forState)}`);
    }
    if (!(deadline instanceof Date) && typeof deadline !== "string") {
      throw new Error(`invalid SLA deadline: ${String(deadline)}`);
    }
    const ms = deadline instanceof Date ? deadline.getTime() : Date.parse(deadline);
    if (Number.isNaN(ms)) {
      throw new Error(`invalid SLA deadline: ${String(deadline)}`);
    }
    this._slaDeadlines.set(forState, new Date(ms).toISOString());
  }

  /**
   * SLA deadline attached to a state, or undefined if none set.
   * Throws on an unknown state, with the same `invalid SLA deadline:
   * unknown state …` error `setSlaDeadline` raises — a misspelled
   * state is a caller bug, not a missing deadline.
   */
  getSlaDeadline(state: TaskState = this._state): string | undefined {
    if (!STATES.has(state)) {
      throw new Error(`invalid SLA deadline: unknown state ${String(state)}`);
    }
    return this._slaDeadlines.get(state);
  }

  /**
   * Clear the SLA deadline for one state, or for all states when called
   * without an argument. A named state must be known: an unknown state
   * throws the same `invalid SLA deadline: unknown state …` error
   * `setSlaDeadline` raises, so `clearSlaDeadline("OPNE")` can never
   * look like a successful clear.
   */
  clearSlaDeadline(state?: TaskState): void {
    if (state === undefined) this._slaDeadlines.clear();
    else {
      if (!STATES.has(state)) {
        throw new Error(`invalid SLA deadline: unknown state ${String(state)}`);
      }
      this._slaDeadlines.delete(state);
    }
  }

  /**
   * How many RESUBMITs have been used so far (derived from the
   * append-only history — the audit entries are the source of truth,
   * so the count can never drift from what actually happened).
   */
  private get _resubmitCount(): number {
    let n = 0;
    for (const e of this._history) {
      if (e.event === "RESUBMIT") n++;
    }
    return n;
  }

  /**
   * How many DISPUTE appeal rounds have been used so far (derived from
   * the append-only history, exactly like `_resubmitCount` — the audit
   * entries are the source of truth, so the count survives persistence
   * and can never drift from what actually happened).
   */
  private get _disputeCount(): number {
    let n = 0;
    for (const e of this._history) {
      if (e.event === "DISPUTE") n++;
    }
    return n;
  }

  /**
   * How many times the task has visited a state so far (derived from the
   * append-only history, exactly like `_resubmitCount`): 1 for the
   * task's initial state — the first history entry's `from`, or the
   * current state when the history is still empty — plus 1 per history
   * entry whose `to` is that state. A state the task never entered
   * counts 0. The dispatch-time budget check compares this count
   * against the budget for the TARGET state before appending, so a
   * count already at the budget blocks the next entry into that state.
   */
  private _stateVisitCount(state: TaskState): number {
    if (this._history.length === 0) {
      return this._state === state ? 1 : 0;
    }
    let n = this._history[0]!.from === state ? 1 : 0;
    for (const e of this._history) {
      if (e.to === state) n++;
    }
    return n;
  }

  /**
   * How many RESUBMITs have been used so far — read-only, derived from
   * the append-only history (the exact count the `maxResubmits` budget
   * check reads), so a watchdog or dashboard can ask "how many are
   * left" before dispatching instead of waiting for
   * `resubmit budget exhausted: …` to be thrown. Readable with or
   * without a budget configured: unlimited is not uncounted.
   */
  get resubmitCount(): number {
    return this._resubmitCount;
  }

  /**
   * How many DISPUTE appeal rounds have been used so far — read-only,
   * derived from the append-only history (the exact count the
   * `maxDisputes` budget check reads). Same read-before-dispatch
   * purpose as {@link resubmitCount}, and readable with or without a
   * budget configured.
   */
  get disputeCount(): number {
    return this._disputeCount;
  }

  /**
   * How many times the task has visited a state so far — read-only,
   * derived from the append-only history (the exact count the
   * `maxVisitsByState` budget check reads): 1 for the initial state
   * plus 1 per history entry landing in that state, exactly as
   * documented on the per-state visit budget. A state the task never
   * entered counts 0. Throws on an unknown state, with the same
   * `… unknown state …` bar `setSlaDeadline` applies — a misspelled
   * state is a caller bug, not a zero count.
   */
  visitCount(state: TaskState): number {
    if (!STATES.has(state)) {
      throw new Error(`invalid visit count: unknown state ${String(state)}`);
    }
    return this._stateVisitCount(state);
  }

  /**
   * How many RESUBMITs are left before the `maxResubmits` budget is
   * spent — read-only, derived from the same history-derived count
   * the budget check reads (`_maxResubmits - _resubmitCount`,
   * clamped at 0), so it can never disagree with the
   * `resubmit budget exhausted: …` error: when this reads 0 the next
   * RESUBMIT is rejected, and the error text names the same used and
   * budget numbers. With no budget configured the answer is
   * `Infinity` (unlimited is not uncounted — `resubmitCount` still
   * steps). A 0 budget reads 0 from the start. Pure read, like
   * {@link resubmitCount}.
   */
  get remainingResubmits(): number {
    return Math.max(0, this._maxResubmits - this._resubmitCount);
  }

  /**
   * How many DISPUTE appeal rounds are left before the `maxDisputes`
   * budget is spent — the dispute-side mirror of
   * {@link remainingResubmits}: `Math.max(0, _maxDisputes -
   * _disputeCount)`, `Infinity` with no budget configured, 0 when the
   * budget is spent (and the `dispute budget exhausted: …` error
   * names the same numbers). Pure read, like {@link disputeCount}.
   */
  get remainingDisputes(): number {
    return Math.max(0, this._maxDisputes - this._disputeCount);
  }

  /**
   * How many more times the task may enter a state before the
   * `maxVisitsByState` budget for it is spent — read-only, derived
   * from the same history-derived count the visit-budget check reads:
   * `Math.max(0, budget - _stateVisitCount(state))`, so it reaches 0
   * exactly when dispatch would throw
   * `state visit budget exhausted: …` naming the same numbers. A
   * state with no budget configured reads `Infinity` (unlimited is
   * not uncounted — {@link visitCount} still steps). Note the
   * initial visit already counts: a budget of 1 for a state the task
   * already passed through — including its starting state — reads 0.
   * Throws `invalid remaining visits: unknown state …` on an unknown
   * state, with the same fail-fast bar {@link visitCount} applies —
   * a misspelled state is a caller bug, not an infinite budget.
   * Pure read, and needs no new snapshot field: the budget and the
   * count both derive from the snapshot envelope and the history, so
   * `toJSON()` / `fromJSON()` and `fromHistory()` preserve it
   * automatically.
   */
  remainingVisits(state: TaskState): number {
    if (!STATES.has(state)) {
      throw new Error(
        `invalid remaining visits: unknown state ${String(state)}`,
      );
    }
    const budget = this._maxVisitsByState.get(state);
    if (budget === undefined) return Infinity;
    return Math.max(0, budget - this._stateVisitCount(state));
  }

  /**
   * Move the task to the next state via an event, appending the audit entry.
   *
   * `opts.actor` / `opts.note` are written into the entry verbatim, so they
   * are validated up front: a non-string actor/note, an empty-string
   * actor (zero audit value — `undefined` is the anonymous form), or a
   * note longer than {@link MAX_NOTE_LENGTH} (append-only history is
   * serialized verbatim by every export) throws
   * `invalid dispatch options: …` before anything mutates. This mirrors
   * the strict actor/note checks `fromJSON()` / `fromHistory()` apply to
   * untrusted snapshots — the audit trail stays well-formed on both the
   * live and the rehydrated path. Invalid events still throw
   * `invalid transition: …` (checked after the options).
   *
   * `opts.at` is optional and exists for deterministic audit tests: when
   * given it must be a canonical ISO-8601 timestamp (exactly what
   * `new Date(ms).toISOString()` produces) and must not be earlier than
   * the previous entry's `at` (non-decreasing — the same rule
   * `parseHistory()` enforces), so an injected timestamp always lands
   * verbatim and stays replay-safe. Invalid values throw
   * `invalid dispatch options: …` up front, like actor/note. When
   * omitted, the wall clock is used as before.
   *
   * `opts.payoutRef` is an optional external payment reference (payout
   * batch id, bank/ledger transfer id, …) recorded verbatim into the
   * audit entry for settlement reconciliation. It is intended for
   * `REQUEST_PAYOUT` / `PAYOUT_COMPLETE` entries, but it is accepted on
   * any event — like actor/note, it is generic audit metadata. It must be
   * a non-empty string of at most {@link MAX_PAYOUT_REF_LENGTH}
   * characters; an empty, non-string, or overlong value throws
   * `invalid dispatch options: …` up front, before anything mutates.
   *
   * Advisory (deliberately not enforced by default): a `PAYOUT_COMPLETE`
   * dispatch with no `payoutRef` is legal. The library cannot verify
   * whether an external payment actually happened — requiring the field
   * would be a guess, not a guarantee. If your payout flow always
   * produces a reference, either pass it or opt in to up-front
   * enforcement: a task constructed with `requirePayoutRef: true` rejects
   * `dispatch("PAYOUT_COMPLETE")` without a `payoutRef` with
   * `payout reference required: …` (checked after the transition/budget
   * checks, before anything is appended — a rejected dispatch leaves no
   * trace). The `unreconciledPayouts()` reconciliation helper flags `PAID`
   * tasks whose `PAYOUT_COMPLETE` entry lacks one.
   *
   * `opts.payoutAmount` is the actual settled amount (in the currency the
   * external payment used), recorded verbatim into the audit entry — the
   * `payoutRef` companion for money. It must be a finite number ≥ 0; an
   * invalid value throws `invalid dispatch options: …` up front, before
   * anything mutates. The {@link totalPaidOut} reconciliation helper sums
   * it across `PAID` tasks; a task without one contributes 0 (sums only
   * what was recorded, not what was owed). Like `payoutRef`, it is accepted
   * on any event but intended for `PAYOUT_COMPLETE` — and for
   * `PARTIAL_PAYOUT` (backlog #1635), where it is mandatory and must be
   * greater than 0: an installment records part of the quote being paid
   * while the task stays `PAYOUT_PENDING`, and the settlement readers
   * sum every installment plus the final `PAYOUT_COMPLETE` amount as the
   * cumulative settled amount. The {@link unreconciledPayouts}
   * reconciliation helper flags a `PAID` task whose completion entry
   * lacks either field, so a reference without a recorded amount is
   * still unreconciled.
   *
   * `opts.quotedAmount` is the quoted (owed) counterpart: the amount the
   * task was agreed to pay, recorded verbatim into the audit entry. It
   * must be a finite number ≥ 0; an invalid value throws
   * `invalid dispatch options: …` up front, before anything mutates. Like
   * `payoutAmount`, it is generic audit metadata accepted on any event,
   * but conventionally attached to `ACCEPT` — the moment the price is
   * agreed. The {@link payoutMismatch} / {@link mismatchedPayouts}
   * reconciliation helpers compare it against the settled
   * `PAYOUT_COMPLETE` amount.
   *
   * Optimistic concurrency: when `opts.expectedSeq` is set, it must equal
   * the task's current history length (the last entry's `seq`; `0` for an
   * empty history), or dispatch throws
   * `dispatch conflict: expected seq <n> but task is at seq <m>`. The
   * guard runs before every other check in this method — option
   * validation, the idempotency dedupe, transition legality, RBAC, and
   * the budgets — and a conflict changes nothing (no key consumed, no
   * listener notified), so a caller that re-reads the task can retry with
   * the fresh seq. A non-integer or negative `expectedSeq` throws
   * `invalid dispatch options: …` instead. Right after the guard, inside
   * the option validation, the unknown-option scan runs (see
   * `DISPATCH_OPTION_FIELDS`): an unknown `opts` key throws
   * `invalid dispatch options: unknown option "<key>"` before any field
   * is read — a stale `expectedSeq` still reports the conflict first, a
   * typo'd key is never silently dropped. This is a single-process
   * optimistic lock only — see {@link DispatchOptions}.
   *
   * Idempotency: when `opts.idempotencyKey` carries a key the task has
   * already consumed, dispatch returns the current state immediately as a
   * no-op — but only when the replay matches the dispatch the key was
   * consumed by (same event, same actor, same payout reference and
   * amounts; see {@link IdempotencyFingerprint}). A known key replayed
   * under a different event or payload throws
   * `dispatch conflict: idempotency key "<key>" was already used for
   * <event>, got <event>` instead — no history entry, no listener
   * notification, no key re-consumed. A legacy bare key (seeded, or
   * restored from a pre-fingerprint snapshot) still dedupes any event.
   * Failed dispatches never consume a key (the key is recorded
   * only alongside a successful append), so a corrected retry with the same
   * key still executes. The key set survives `toJSON()`/`fromJSON()`
   * round-trips — fingerprints included — and is re-attached on
   * `fromHistory()` via options — see
   * {@link DispatchOptions}.
   *
   * Retry budget: when this task was constructed with a finite
   * `maxResubmits` and the history already holds that many RESUBMIT
   * entries, `dispatch("RESUBMIT")` throws `resubmit budget exhausted: …`
   * (checked after the transition legality check). This is checked before
   * appending, so a rejected dispatch leaves no trace in the history.
   *
   * Dispute budget: the same rule for appeal rounds — when this task was
   * constructed with a finite `maxDisputes` and the history already holds
   * that many DISPUTE entries, `dispatch("DISPUTE")` throws
   * `dispute budget exhausted: …` (checked after the RESUBMIT budget
   * check; the two budgets govern disjoint events, so the order is
   * unobservable). This is checked before appending, so a rejected
   * dispatch leaves no trace in the history.
   *
   * State visit budget: when this task was constructed with a
   * `maxVisitsByState` budget for the TARGET state and the history
   * already records that many visits to it (initial visit plus one per
   * entry landing there — see `_stateVisitCount`), dispatch throws
   * `state visit budget exhausted: …` (checked after the transition
   * legality, RBAC, and event-budget checks, so an event budget that
   * also blocks the dispatch reports first). This is checked before
   * appending, so a rejected dispatch leaves no trace in the history.
   * Unlike the event budgets, this one governs states, not events: it
   * blocks re-entry into a state the task has already visited too
   * often, whatever event would take it there.
   *
   * Event-level RBAC: when the task carries a `rolePolicy` that lists this
   * event, `opts.actor` must be present and exactly match one of the
   * allowed role names, or dispatch throws `actor not authorized for …`
   * (checked after the transition legality check, before the retry budget).
   * Events the policy does not cover are unrestricted, and a task built
   * without a policy skips the check entirely.
   *
   * Actor-required enforcement: when the task was constructed with
   * `requireActor: true`, every dispatch without an `actor` throws
   * `actor required: …` (checked after the transition/RBAC/budget
   * checks, before the idempotency key is consumed — a rejected dispatch
   * leaves no trace and consumes nothing). Unlike the policy, it covers
   * all events, not just the listed ones; a listed event still needs a
   * matching actor, not just any actor. The default is anonymous
   * dispatches stay legal.
   *
   * Exact-payout enforcement: when the task was constructed with
   * `requireExactPayout: true`, a `PAYOUT_COMPLETE` whose
   * `payoutAmount` differs from the `quotedAmount` on the last
   * `ACCEPT` entry throws `payout amount mismatch: …` (checked after
   * the transition/RBAC/budget checks and the presence gates, before
   * the idempotency key is consumed — a rejected dispatch leaves no
   * trace and consumes nothing). The comparison is in integer minor
   * units, so a legacy sub-cent pair that rounds to the same cent is
   * not a mismatch, the same rule {@link payoutMismatch} reports by.
   * The gate only compares when both amounts exist: a task with no
   * quote on its last `ACCEPT` passes (nothing to compare against),
   * and a missing `payoutAmount` is the `requirePayoutAmount` gate's
   * job. With installments (backlog #1635) the compared amount is
   * cumulative — every `PARTIAL_PAYOUT` installment plus the closing
   * payment — so a task that paid 60 in installments closes with a
   * 40 final payment, and an installment that would take the
   * cumulative total past the quote is refused outright. The default
   * stays advisory: without the switch, an under- or overpayment
   * still lands in `PAID` and is only visible to the
   * {@link payoutMismatch} / {@link remainingOwed} readers.
   *
   * After the audit entry is appended, registered `subscribe()` listeners
   * are notified (event, from, to, entry) in subscription order; a listener
   * that throws is isolated — the dispatch still returns normally and the
   * history stays intact.
   */
  dispatch(event: TaskEvent, opts?: DispatchOptions): TaskState {
    // Optimistic-concurrency guard — checked before EVERYTHING else in
    // dispatch (option shape, idempotency dedupe, transition, RBAC,
    // budgets): a caller that pinned the seq it read must learn that the
    // task moved on, loudly, instead of advancing a state it never saw
    // (or silently no-oping through the dedupe). A conflict is a pure
    // rejection: no mutation, no key consumed, no listener notified.
    // The seq of a task is its history length (entries are numbered
    // from 1, so the length IS the last entry's seq; empty history = 0).
    if (opts?.expectedSeq !== undefined) {
      if (
        typeof opts.expectedSeq !== "number" ||
        !Number.isInteger(opts.expectedSeq) ||
        opts.expectedSeq < 0
      ) {
        throw new Error(
          `invalid dispatch options: expectedSeq must be a non-negative integer, got ${String(opts.expectedSeq)}`,
        );
      }
      if (opts.expectedSeq !== this._history.length) {
        throw new Error(
          `dispatch conflict: expected seq ${opts.expectedSeq} but task is at seq ${this._history.length}`,
        );
      }
    }
    if (opts !== undefined) {
      if (typeof opts !== "object" || opts === null || Array.isArray(opts)) {
        throw new Error("invalid dispatch options: opts must be an object");
      }
      // Unknown option keys fail closed (#1255, see
      // DISPATCH_OPTION_FIELDS), checked before any field is read so a
      // typo is reported as itself, not as a missing-field default: a
      // typo'd `payoutref` would otherwise silently drop the
      // settlement-reconciliation anchor, and a typo'd `quotedamount`
      // would drop the quote the payout is reconciled against. Runs
      // after the `expectedSeq` guard above (the guard stays first of
      // all) and after the must-be-object check, before the actor shape
      // validation and the idempotency dedupe.
      for (const key of Object.keys(opts)) {
        if (!DISPATCH_OPTION_FIELDS.has(key)) {
          throw new Error(
            `invalid dispatch options: unknown option "${key}"`
          );
        }
      }
    }
    // An empty actor has zero audit value: the field exists to say WHO
    // did the dispatch, and "" says nothing (assertRolePolicy already
    // rejects empty role names — the producer side matches that bar).
    // undefined remains legal = anonymous, and the field is omitted.
    if (opts?.actor !== undefined) {
      if (typeof opts.actor !== "string" || opts.actor.length === 0) {
        throw new Error(
          `invalid dispatch options: actor must be a non-empty string, got ${JSON.stringify(opts.actor)}`,
        );
      }
      // An actor is written verbatim into the append-only audit
      // history and serialized on every toJSON()/historyToNdjson()
      // export, so an unbounded actor permanently inflates the
      // persisted log — cap it. Checked here, beside the shape
      // check and before the idempotency dedupe and the RBAC
      // check, so an overlong actor reports the length error (and
      // consumes no key) even on a policy-listed event.
      if (opts.actor.length > MAX_ACTOR_LENGTH) {
        throw new Error(
          `invalid dispatch options: actor must be at most ${MAX_ACTOR_LENGTH} characters, got ${opts.actor.length}`,
        );
      }
    }
    // Notes are written verbatim into the append-only audit history and
    // serialized on every toJSON()/historyToNdjson() export, so an
    // oversized note permanently inflates the persisted log — cap it.
    if (opts?.note !== undefined) {
      if (typeof opts.note !== "string") {
        throw new Error(
          `invalid dispatch options: note must be a string, got ${typeof opts.note}`,
        );
      }
      if (opts.note.length > MAX_NOTE_LENGTH) {
        throw new Error(
          `invalid dispatch options: note must be at most ${MAX_NOTE_LENGTH} characters, got ${opts.note.length}`,
        );
      }
    }
    if (opts?.evidence !== undefined) {
      // An evidence reference is written verbatim into the append-only
      // audit history and serialized on every toJSON()/historyToNdjson()
      // export, so an unbounded reference permanently inflates the
      // persisted log — cap it at MAX_EVIDENCE_LENGTH (rejected, never
      // truncated: truncating would change which case it cites).
      // The event-scope check (arbitration only) runs with the gates
      // below, after the transition check, so an unknown event still
      // reports its own transition error first.
      if (typeof opts.evidence !== "string" || opts.evidence.length === 0) {
        throw new Error(
          `invalid dispatch options: evidence must be a non-empty string, got ${JSON.stringify(opts.evidence)}`,
        );
      }
      if (opts.evidence.length > MAX_EVIDENCE_LENGTH) {
        throw new Error(
          `invalid dispatch options: evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${opts.evidence.length}`,
        );
      }
    }
    if (opts?.splitCents !== undefined) {
      // Shape only here — the event-scope check (split only on
      // ARBITRATE_SPLIT) and the sum-against-the-quote check run
      // with the gates below, after the transition check, so a
      // malformed split still reports its shape error first (before
      // the transition error, like the other option shapes) while
      // an unknown event still reports its own transition error.
      // The event-scope error below must never see a malformed
      // split, and the sum check must never see a fractional one.
      assertSplitCents(opts.splitCents, "invalid dispatch options");
    }
    if (opts?.payoutRef !== undefined) {
      if (typeof opts.payoutRef !== "string" || opts.payoutRef.length === 0) {
        throw new Error(
          `invalid dispatch options: payoutRef must be a non-empty string, got ${JSON.stringify(opts.payoutRef)}`,
        );
      }
      // A ref is written verbatim into the append-only audit history and
      // fanned out in webhook payloads and NDJSON exports, so an
      // unbounded ref permanently inflates every export — cap it at
      // MAX_PAYOUT_REF_LENGTH (rejected, never truncated: truncating
      // would change which transfer the ref names).
      if (opts.payoutRef.length > MAX_PAYOUT_REF_LENGTH) {
        throw new Error(
          `invalid dispatch options: payoutRef must be at most ${MAX_PAYOUT_REF_LENGTH} characters, got ${opts.payoutRef.length}`,
        );
      }
    }
    if (opts?.payoutAmount !== undefined) {
      // A payout amount must be a real, non-negative number: NaN, ±Infinity
      // and negatives are caller errors (a bad amount in the audit trail
      // would poison totalPaidOut), so fail fast up front, before
      // anything mutates.
      if (
        typeof opts.payoutAmount !== "number" ||
        !Number.isFinite(opts.payoutAmount) ||
        opts.payoutAmount < 0
      ) {
        throw new Error(
          `invalid dispatch options: payoutAmount must be a non-negative finite number, got ${String(opts.payoutAmount)}`,
        );
      }
      // Minor-unit denomination (backlog #558): the amount must also be
      // exactly representable in integer minor units — more than 2
      // decimals cannot be stored as integer cents, and silently keeping
      // sub-cent precision is how binary-float drift accumulates in
      // batch totals. The round-trip through toMinorUnits is the check:
      // an amount that does not survive it carries sub-cent precision.
      // Stored verbatim once it passes; no rounding is applied here.
      if (toMinorUnits(opts.payoutAmount) / 100 !== opts.payoutAmount) {
        throw new Error(
          `invalid dispatch options: payoutAmount must be a minor-unit amount (at most 2 decimal places), got ${String(opts.payoutAmount)}`,
        );
      }
    }
    if (opts?.quotedAmount !== undefined) {
      // Same bar as payoutAmount: a quoted amount must be a real,
      // non-negative number — a bad quote in the audit trail would
      // poison payoutMismatch reconciliation — so fail fast up front,
      // before anything mutates. Same minor-unit gate as payoutAmount:
      // sub-cent quotes are rejected, never silently stored.
      if (
        typeof opts.quotedAmount !== "number" ||
        !Number.isFinite(opts.quotedAmount) ||
        opts.quotedAmount < 0
      ) {
        throw new Error(
          `invalid dispatch options: quotedAmount must be a non-negative finite number, got ${String(opts.quotedAmount)}`,
        );
      }
      if (toMinorUnits(opts.quotedAmount) / 100 !== opts.quotedAmount) {
        throw new Error(
          `invalid dispatch options: quotedAmount must be a minor-unit amount (at most 2 decimal places), got ${String(opts.quotedAmount)}`,
        );
      }
    }
    if (opts?.idempotencyKey !== undefined) {
      if (
        typeof opts.idempotencyKey !== "string" ||
        opts.idempotencyKey.length === 0
      ) {
        throw new Error(
          `invalid dispatch options: idempotencyKey must be a non-empty string, got ${JSON.stringify(opts.idempotencyKey)}`,
        );
      }
      // Same ceiling as the seed/snapshot paths: an overlong key is
      // rejected up front, before the dedupe lookup, so it consumes
      // nothing and leaves no residue.
      if (opts.idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
        throw new Error(
          `invalid dispatch options: idempotencyKey must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters, got ${opts.idempotencyKey.length}`,
        );
      }
      // Retry: a known key is a complete no-op — but only for the same
      // dispatch it was consumed by (backlog #1424). The key is bound
      // to the event and payload it first executed; a different event,
      // actor, payout reference, or payout/quoted amount under the
      // same key is a different dispatch that must fail loudly with a
      // `dispatch conflict` instead of silently reporting success —
      // a redelivered payout webhook and a fresh payout that
      // accidentally reused the key are not the same call. A legacy
      // bare key (seeded, or restored without a fingerprint) keeps the
      // old any-event no-op. Failed dispatches consume nothing, so this
      // point is only reached when the key was fully consumed by an
      // earlier successful dispatch.
      if (this._idempotencyKeys.has(opts.idempotencyKey)) {
        const stored = this._idempotencyKeys.get(opts.idempotencyKey);
        if (stored !== undefined) {
          const fingerprint = buildIdempotencyFingerprint(event, opts);
          if (!sameIdempotencyFingerprint(stored, fingerprint)) {
            throw new Error(
              `dispatch conflict: idempotency key ${JSON.stringify(opts.idempotencyKey)} was already used for ${stored.event}, got ${event}`,
            );
          }
        }
        return this._state;
      }
    }
    if (opts?.at !== undefined) {
      if (typeof opts.at !== "string" || !isCanonicalIso(opts.at)) {
        throw new Error(
          `invalid dispatch options: at must be canonical ISO-8601, got ${String(opts.at)}`,
        );
      }
      const prev = this._history[this._history.length - 1];
      if (prev !== undefined && Date.parse(opts.at) < Date.parse(prev.at)) {
        throw new Error(
          `invalid dispatch options: at ${opts.at} is earlier than the previous entry's at ${prev.at}`,
        );
      }
    }
    const from = this._state;
    const to = transition(from, event); // throws on invalid transition
    const allowedRoles = this._rolePolicy.get(event);
    if (allowedRoles !== undefined) {
      const actor = opts?.actor;
      const list = allowedRoles.join(", ");
      if (actor === undefined) {
        throw new Error(
          `actor not authorized for ${event}: policy requires an actor in [${list}]`,
        );
      }
      if (!allowedRoles.includes(actor)) {
        throw new Error(
          `actor not authorized for ${event}: "${actor}" is not in [${list}]`,
        );
      }
    }
    if (event === "RESUBMIT" && this._resubmitCount >= this._maxResubmits) {
      throw new Error(
        `resubmit budget exhausted: ${this._resubmitCount} of ${this._maxResubmits} RESUBMITs already used`,
      );
    }
    if (event === "DISPUTE" && this._disputeCount >= this._maxDisputes) {
      throw new Error(
        `dispute budget exhausted: ${this._disputeCount} of ${this._maxDisputes} DISPUTEs already used`,
      );
    }
    const visitBudget = this._maxVisitsByState.get(to);
    if (visitBudget !== undefined) {
      const visits = this._stateVisitCount(to);
      if (visits >= visitBudget) {
        throw new Error(
          `state visit budget exhausted: ${to} already visited ${visits} of ${visitBudget} times`,
        );
      }
    }
    if (this._requireActor && opts?.actor === undefined) {
      // Up-front enforcement is opt-in configuration: the advisory
      // default stays legal, and requiring an actor cannot verify who
      // the actor really is — it only guarantees the audit trail names
      // one. Checked alongside requirePayoutRef, after the transition /
      // RBAC / budget checks and before the idempotency key is consumed,
      // so a rejected dispatch consumes nothing.
      throw new Error(
        "actor required: dispatch must carry a non-empty actor when requireActor is enabled",
      );
    }
    if (
      event === "PAYOUT_COMPLETE" &&
      this._requirePayoutRef &&
      opts?.payoutRef === undefined
    ) {
      // Up-front enforcement is opt-in configuration: the advisory default
      // stays legal, and requiring the reference cannot guarantee the
      // external payment happened — it only guarantees the audit trail
      // says which transfer it was. Checked before the idempotency key is
      // consumed, so a rejected dispatch consumes nothing.
      throw new Error(
        "payout reference required: PAYOUT_COMPLETE must carry a non-empty payoutRef when requirePayoutRef is enabled",
      );
    }
    if (
      event === "PAYOUT_COMPLETE" &&
      this._requirePayoutAmount &&
      opts?.payoutAmount === undefined
    ) {
      // Same shape as the requirePayoutRef gate directly above: opt-in
      // configuration, advisory default stays legal, and requiring the
      // amount cannot prove the external payment happened — it only
      // guarantees the audit trail records how much settled. Only
      // presence is checked here: a present amount already passed the
      // dispatch shape validation (finite, non-negative, at most 2
      // decimal places), so NaN/negative/sub-cent amounts never reach
      // this gate. Checked before the idempotency key is consumed, so a
      // rejected dispatch consumes nothing.
      throw new Error(
        "payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled",
      );
    }
    if (event === "PARTIAL_PAYOUT" && opts?.payoutAmount === undefined) {
      // An installment without an amount is accounting noise: the event
      // exists to record that part of the quote was paid (backlog
      // #1635), so the amount is mandatory here, not optional the way
      // it is on PAYOUT_COMPLETE (where the advisory default stays
      // legal). Unlike requirePayoutAmount this is not opt-in
      // configuration — it is the event's own semantics — so it fires
      // regardless of the task's gate switches. Checked before the
      // idempotency key is consumed, so a rejected dispatch consumes
      // nothing.
      throw new Error(
        "payout amount required: PARTIAL_PAYOUT must carry a payoutAmount",
      );
    }
    if (
      event === "PARTIAL_PAYOUT" &&
      opts?.payoutAmount !== undefined &&
      opts.payoutAmount <= 0
    ) {
      // A zero installment settles nothing and would let a caller pad
      // the history with empty payments; a zero-value settlement is
      // still a settlement on PAYOUT_COMPLETE, but a zero installment
      // is not a payment. Negatives never reach here — the shape
      // validation up front already rejects them — so this gate only
      // ever fires on exactly 0. Checked before the idempotency key
      // is consumed, so a rejected dispatch consumes nothing.
      throw new Error(
        `payout amount must be positive: PARTIAL_PAYOUT payoutAmount ${opts.payoutAmount} must be greater than 0`,
      );
    }
    if (
      (event === "PAYOUT_COMPLETE" || event === "PARTIAL_PAYOUT") &&
      this._requireExactPayout &&
      opts?.payoutAmount !== undefined
    ) {
      // Exact-payout gate (backlog #1425): the settled amount must
      // equal the quote on the last ACCEPT entry, compared in integer
      // minor units (the same comparison `payoutMismatch` reports
      // after the fact — this one blocks the dispatch instead). Only
      // fires when both amounts exist: a task whose last ACCEPT
      // carries no quote has nothing to compare against, and a
      // missing payoutAmount is the requirePayoutAmount gate's job,
      // so neither case is rejected here. The quote is read from the
      // audit history, never from the dispatch options, so a caller
      // cannot smuggle a matching quote in alongside the payment.
      // Checked before the idempotency key is consumed, so a rejected
      // dispatch consumes nothing and leaves no trace.
      //
      // With installments (backlog #1635) the "settled amount" is
      // cumulative — every PARTIAL_PAYOUT installment plus this
      // dispatch's amount. On PAYOUT_COMPLETE the cumulative total
      // must equal the quote (a task that paid 60 in installments
      // closes with a 40 final payment, not another 100); on
      // PARTIAL_PAYOUT the installment must not take the cumulative
      // total past the quote, or the exact settlement becomes
      // unreachable — the closing payment would need a negative
      // amount. Without installments the cumulative total is exactly
      // this dispatch's amount, so the no-installment behavior and
      // error text are unchanged.
      let quoted: number | undefined;
      let priorPartialMinorUnits = 0;
      for (const entry of this._history) {
        if (entry.event === "ACCEPT") {
          quoted = entry.quotedAmount;
        }
        if (
          entry.event === "PARTIAL_PAYOUT" &&
          entry.payoutAmount !== undefined
        ) {
          priorPartialMinorUnits += toMinorUnits(entry.payoutAmount);
        }
      }
      if (quoted !== undefined) {
        const cumulativeMinorUnits =
          priorPartialMinorUnits + toMinorUnits(opts.payoutAmount);
        const quotedMinorUnits = toMinorUnits(quoted);
        if (event === "PAYOUT_COMPLETE") {
          if (cumulativeMinorUnits !== quotedMinorUnits) {
            if (priorPartialMinorUnits === 0) {
              throw new Error(
                `payout amount mismatch: PAYOUT_COMPLETE payoutAmount ${opts.payoutAmount} does not match quotedAmount ${quoted} from the last ACCEPT entry when requireExactPayout is enabled`,
              );
            }
            throw new Error(
              `payout amount mismatch: cumulative payout ${cumulativeMinorUnits / 100} (PARTIAL_PAYOUT ${priorPartialMinorUnits / 100} + PAYOUT_COMPLETE ${opts.payoutAmount}) does not match quotedAmount ${quoted} from the last ACCEPT entry when requireExactPayout is enabled`,
            );
          }
        } else if (cumulativeMinorUnits > quotedMinorUnits) {
          throw new Error(
            `payout amount mismatch: PARTIAL_PAYOUT payoutAmount ${opts.payoutAmount} would take the cumulative payout to ${cumulativeMinorUnits / 100}, exceeding quotedAmount ${quoted} from the last ACCEPT entry when requireExactPayout is enabled`,
          );
        }
      }
    }
    if (
      (event === "PAYOUT_COMPLETE" || event === "PARTIAL_PAYOUT") &&
      this._maxPayoutAmount !== undefined &&
      opts?.payoutAmount !== undefined
    ) {
      // Payout-amount cap (backlog #1512): the settled amount must not
      // exceed the cap, compared in integer minor units (the same
      // comparison the requireExactPayout gate above uses — and a
      // sub-cent payoutAmount can never reach this gate, because the
      // dispatch shape validation up front already rejects it). Only
      // fires when an amount is present: a missing payoutAmount is
      // the requirePayoutAmount gate's job, so enabling only this
      // switch never turns a missing amount into an error. The cap
      // never constrains the quotedAmount on ACCEPT, only the settled
      // amount. Checked after the exact-payout gate and before the
      // idempotency key is consumed, so a rejected dispatch consumes
      // nothing and leaves no trace. With requireExactPayout also
      // on, both gates must pass: the amount must equal the quote
      // AND stay under the cap.
      //
      // With installments (backlog #1635) the "settled amount" is
      // cumulative — every PARTIAL_PAYOUT installment plus this
      // dispatch's amount — so splitting a payment across
      // installments cannot smuggle it past the cap. Without
      // installments the cumulative total is exactly this dispatch's
      // amount, so the no-installment behavior and error text are
      // unchanged.
      let priorPartialMinorUnits = 0;
      for (const entry of this._history) {
        if (
          entry.event === "PARTIAL_PAYOUT" &&
          entry.payoutAmount !== undefined
        ) {
          priorPartialMinorUnits += toMinorUnits(entry.payoutAmount);
        }
      }
      const cumulativeMinorUnits =
        priorPartialMinorUnits + toMinorUnits(opts.payoutAmount);
      if (
        cumulativeMinorUnits > toMinorUnits(this._maxPayoutAmount)
      ) {
        if (event === "PAYOUT_COMPLETE" && priorPartialMinorUnits === 0) {
          throw new Error(
            `payout amount exceeds maxPayoutAmount: PAYOUT_COMPLETE payoutAmount ${opts.payoutAmount} exceeds maxPayoutAmount ${this._maxPayoutAmount}`,
          );
        }
        throw new Error(
          `payout amount exceeds maxPayoutAmount: cumulative payout ${cumulativeMinorUnits / 100} (${event} ${opts.payoutAmount} on top of ${priorPartialMinorUnits / 100} already paid in PARTIAL_PAYOUT installments) exceeds maxPayoutAmount ${this._maxPayoutAmount}`,
        );
      }
    }
    if (opts?.evidence !== undefined) {
      // Evidence is an arbitration-only reference: a reference on any
      // other event is a caller error, not an annotation — the audit
      // trail must never record a "basis" for a decision that is not
      // an arbitration ruling. Checked here, after the transition /
      // RBAC / budget checks and before the idempotency key is
      // consumed, so a rejected dispatch consumes nothing. The shape
      // (non-empty, within the length cap) was already validated up
      // front with the other option shapes.
      if (
        event !== "ARBITRATE_APPROVE" &&
        event !== "ARBITRATE_REJECT" &&
        event !== "ARBITRATE_SPLIT"
      ) {
        throw new Error(
          `invalid dispatch options: evidence only allowed on ARBITRATE_APPROVE/ARBITRATE_REJECT/ARBITRATE_SPLIT events, got ${event}`,
        );
      }
    }
    if (
      (event === "ARBITRATE_APPROVE" ||
        event === "ARBITRATE_REJECT" ||
        event === "ARBITRATE_SPLIT") &&
      this._requireArbitrationEvidence &&
      opts?.evidence === undefined
    ) {
      // Up-front enforcement is opt-in configuration: the advisory
      // default stays legal, and requiring the reference cannot prove
      // the cited evidence is real or supports the ruling — arbitration
      // is a moderator trust decision — it only guarantees the audit
      // trail records what the moderator cited, so a later review can
      // tell an evidenced ruling from an unevidenced one. Checked
      // before the idempotency key is consumed, so a rejected dispatch
      // consumes nothing.
      throw new Error(
        `arbitration evidence required: dispatch("${event}") requires a non-empty evidence reference when requireArbitrationEvidence is enabled`,
      );
    }
    if (opts?.splitCents !== undefined && event !== "ARBITRATE_SPLIT") {
      // A split is an arbitration-only record, like evidence: amounts
      // on any other event are a caller error, not an annotation —
      // the audit trail must never record a division for a ruling
      // that is not a split. Checked here, after the transition /
      // RBAC / budget checks and before the idempotency key is
      // consumed, so a rejected dispatch consumes nothing. The shape
      // was already validated up front with the other option shapes.
      throw new Error(
        `invalid dispatch options: splitCents only allowed on ARBITRATE_SPLIT events, got ${event}`,
      );
    }
    if (event === "ARBITRATE_SPLIT") {
      // Arbitrated split (backlog #1541): the split amounts are the
      // event — a split without them is accounting noise, so they are
      // mandatory, not optional like the evidence reference. The two
      // shares must sum exactly to the remaining payable amount —
      // the quote on the last ACCEPT entry, in minor units (the same
      // quote `payoutMismatch` reconciles against): a split divides
      // the whole quote, so after a split nothing stays payable and
      // the task is terminal. The quote is read from the audit
      // history, never from the dispatch options, so a caller cannot
      // smuggle a matching quote in alongside the split. A task whose
      // last ACCEPT carries no quote has no defined remainder, so the
      // split fails closed instead of dividing an unknown amount.
      // The sum is compared in BigInt, so two safe-integer shares
      // whose sum overflows Number.MAX_SAFE_INTEGER are rejected as
      // a mismatch instead of silently rounding to a wrong total.
      // Checked after the transition and RBAC checks like the
      // evidence gate above, before anything is appended, so a
      // rejected split leaves no history residue and consumes no
      // idempotency key.
      if (opts?.splitCents === undefined) {
        throw new Error(
          "split is required on ARBITRATE_SPLIT: the split amounts are the event",
        );
      }
      let quoted: number | undefined;
      for (const entry of this._history) {
        if (entry.event === "ACCEPT") {
          quoted = entry.quotedAmount;
        }
      }
      if (quoted === undefined) {
        throw new Error(
          "split requires a quote: ARBITRATE_SPLIT needs a quotedAmount on the last ACCEPT entry, got none",
        );
      }
      const quotedCents = toMinorUnits(quoted);
      const splitTotal =
        BigInt(opts.splitCents.workerCents) +
        BigInt(opts.splitCents.refundCents);
      if (splitTotal !== BigInt(quotedCents)) {
        throw new Error(
          `split amounts must equal the quoted amount: worker ${opts.splitCents.workerCents} + refund ${opts.splitCents.refundCents} = ${splitTotal} cents but the quote is ${quotedCents} cents`,
        );
      }
    }
    // All checks passed: consume the idempotency key exactly once, with the
    // successful append, bound to this dispatch (see the dedupe check
    // above). Keys are never recorded for failed dispatches,
    // so retrying a bad call with the same key stays possible.
    if (opts?.idempotencyKey !== undefined) {
      this._idempotencyKeys.set(
        opts.idempotencyKey,
        buildIdempotencyFingerprint(event, opts),
      );
    }
    this._state = to;
    // Hash-chain the audit trail: the new entry commits to the previous
    // entry's hash (genesis links to GENESIS_PREV_HASH), so any later
    // rewrite of a persisted entry — or of a persisted NDJSON line — is
    // detectable via verifyHistoryChain / parseHistory. The live history
    // is always fully chained (fromJSON()/fromHistory() chain legacy
    // hashless histories on rehydration), so the fallback is defensive
    // only.
    const prevHash: string =
      this._history[this._history.length - 1]?.hash ?? GENESIS_PREV_HASH;
    const entry: TaskHistoryEntry = {
      seq: this._history.length + 1,
      event,
      from,
      to,
      at: opts?.at ?? new Date().toISOString(),
      prevHash,
    };
    if (opts?.actor !== undefined) entry.actor = opts.actor;
    if (opts?.note !== undefined) entry.note = opts.note;
    if (opts?.payoutRef !== undefined) entry.payoutRef = opts.payoutRef;
    if (opts?.payoutAmount !== undefined) entry.payoutAmount = opts.payoutAmount;
    if (opts?.quotedAmount !== undefined) entry.quotedAmount = opts.quotedAmount;
    if (opts?.evidence !== undefined) entry.evidence = opts.evidence;
    if (opts?.splitCents !== undefined)
      entry.splitCents = { ...opts.splitCents };
    entry.hash = hashHistoryEntry(
      canonicalHistoryEntry(entry),
      prevHash,
      this._auditSecret,
    );
    this._history.push(entry);
    this._notifyListeners(event, from, to, entry);
    return to;
  }

  // ------------------------------------------------------------------
  // Dispatch subscriptions — the notification fan-out seam.
  //
  // `dispatch` currently has no external notification point beyond the
  // audit history. subscribe() fills that seam with in-process hooks:
  // listeners run AFTER the audit entry is appended, in subscription
  // order, and can never roll it back.
  //
  // Error isolation is a deliberate, documented tradeoff: each listener's
  // throw is caught and swallowed so a bad fan-out consumer can never
  // break dispatch, corrupt the audit trail, or starve later listeners.
  // For failure visibility without wrapping every listener in try/catch,
  // subscribe(listener, { onError }) routes each caught error to onError
  // with the dispatch context; a throwing onError is swallowed as well.
  // The entry handed to listeners is a frozen, detached copy,
  // so a listener cannot rewrite the audit trail either.
  //
  // Honest limits: subscriptions are in-memory only. They are NOT part of
  // the JSON snapshot (toJSON()/fromJSON()/fromHistory() rehydrate with
  // zero listeners), and there is no durable fan-out (queues, webhooks,
  // retries) — that stays the caller's infrastructure.
  // ------------------------------------------------------------------

  private _listeners: Array<{
    listener: TaskEventListener;
    onError?: SubscribeOptions["onError"];
  }> = [];

  /**
   * Register a listener called with (event, from, to, entry) after every
   * successful dispatch. Returns an unsubscribe function (idempotent:
   * calling it twice is a no-op).
   *
   * Listeners are called in subscription order over a snapshot of the
   * listener list, so a listener that subscribes/unsubscribes during
   * notification affects only later dispatches. A listener that throws is
   * isolated: the error is swallowed, the remaining listeners still run,
   * and dispatch returns normally with the audit entry intact. Pass
   * `{ onError }` to observe those failures instead of losing them to
   * the documented silence.
   */
  subscribe(
    listener: TaskEventListener,
    opts?: SubscribeOptions,
  ): () => void {
    if (typeof listener !== "function") {
      throw new Error(
        `invalid subscribe: listener must be a function, got ${typeof listener}`,
      );
    }
    if (
      opts !== undefined &&
      (typeof opts !== "object" || opts === null || Array.isArray(opts))
    ) {
      throw new Error(
        `invalid subscribe: options must be an object, got ${Array.isArray(opts) ? "array" : typeof opts}`,
      );
    }
    const onError = opts?.onError;
    if (onError !== undefined && typeof onError !== "function") {
      throw new Error(
        `invalid subscribe: onError must be a function, got ${typeof onError}`,
      );
    }
    this._listeners.push({ listener, onError });
    return () => {
      const i = this._listeners.findIndex((e) => e.listener === listener);
      if (i >= 0) this._listeners.splice(i, 1);
    };
  }

  /** How many listeners are currently subscribed (debug/observability aid). */
  get listenerCount(): number {
    return this._listeners.length;
  }

  private _notifyListeners(
    event: TaskEvent,
    from: TaskState,
    to: TaskState,
    entry: TaskHistoryEntry,
  ): void {
    if (this._listeners.length === 0) return;
    const notification = Object.freeze({ ...entry });
    for (const { listener, onError } of [...this._listeners]) {
      try {
        listener(event, from, to, notification);
      } catch (err) {
        // Swallowed on purpose: isolation is the contract (see subscribe).
        if (onError !== undefined) {
          try {
            onError(err, { event, from, to });
          } catch {
            // A broken error hook is isolated the same way.
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // JSON persistence — snapshot export / import.
  //
  // The history is the audit trail, so a snapshot carries the live state,
  // the full append-only history, and the advisory SLA deadlines — all as
  // plain JSON, safe for any document store. Rehydrating runs the same
  // integrity checks the audit tests enforce: seq continuity, from/to
  // chain, legal transition edges, canonical ISO timestamps.
  // ------------------------------------------------------------------

  /**
   * Export this task as a plain-JSON snapshot. The returned object is
   * detached: mutating it never affects the live task.
   *
   * The snapshot always carries `v: SNAPSHOT_VERSION` (currently 1) as
   * its first field. Snapshots written before versioning existed have
   * no `v`; `fromJSON()` still accepts those as legacy (see
   * {@link TaskSnapshot.v}).
   *
   * When the retry budget is finite, `maxResubmits` is included in the
   * envelope (the unlimited default is omitted — JSON cannot represent
   * `Infinity`). The used count is not stored; it is derived from the
   * history on rehydration, so a round-trip keeps the budget AND the
   * used count without either being able to drift from the audit trail.
   *
   * The same convention applies to the DISPUTE appeal budget:
   * `maxDisputes` is stored only when finite, and the used appeal count
   * is derived from the history on rehydration.
   *
   * The same convention applies to the payout-amount cap:
   * `maxPayoutAmount` is stored only when set, and a legacy snapshot
   * without it restores uncapped.
   *
   * The same convention applies to the per-state visit budget:
   * `maxVisitsByState` is stored only when the map is non-empty, and
   * the used visit counts are derived from the history on rehydration.
   *
   * A task-level RBAC policy is included as a plain record when set
   * (absent means unrestricted, exactly the constructor default).
   *
   * The consumed idempotency key set IS included, but only when
   * non-empty: an empty set is omitted so keyless tasks keep the exact
   * legacy snapshot shape. A rehydrated task therefore keeps the
   * exactly-once effect of every consumed key (see DispatchOptions).
   *
   * `requirePayoutRef` is likewise NOT included: it is caller
   * configuration, not audit data (same class as the idempotency set,
   * deliberately different from `maxDisputes`/`maxResubmits`/`rolePolicy`,
   * which are task-level rules the audit trail must keep). A rehydrated
   * task re-enables up-front payout-reference enforcement via
   * `fromHistory(id, history, { requirePayoutRef: true })`; until then
   * `PAYOUT_COMPLETE` without a `payoutRef` is legal again.
   *
   * `requirePayoutAmount` is likewise NOT included, for the same reason:
   * a rehydrated task re-enables up-front payout-amount enforcement via
   * `fromHistory(id, history, { requirePayoutAmount: true })`; until then
   * `PAYOUT_COMPLETE` without a `payoutAmount` is legal again.
   *
   * `requireActor` is likewise NOT included, for the same reason: a
   * rehydrated task re-enables up-front actor-required enforcement via
   * `fromHistory(id, history, { requireActor: true })`; until then
   * anonymous dispatches are legal again.
   *
   * The `auditSecret` is NOT included either — a snapshot must never
   * carry the secret that MACs its own history. A keyed task's
   * snapshot therefore only rehydrates when the caller re-supplies
   * the secret: `fromJSON(snapshot, { auditSecret })`.
   */
  toJSON(): TaskSnapshot {
    const deadlines: Partial<Record<TaskState, string>> = {};
    for (const [state, deadline] of this._slaDeadlines) {
      deadlines[state] = deadline;
    }
    const snapshot: TaskSnapshot = {
      v: SNAPSHOT_VERSION,
      id: this.id,
      state: this._state,
      history: this._history.map((e) => ({ ...e })),
      slaDeadlines: deadlines,
    };
    if (Number.isFinite(this._maxResubmits)) {
      snapshot.maxResubmits = this._maxResubmits;
    }
    if (Number.isFinite(this._maxDisputes)) {
      snapshot.maxDisputes = this._maxDisputes;
    }
    if (this._maxPayoutAmount !== undefined) {
      snapshot.maxPayoutAmount = this._maxPayoutAmount;
    }
    if (this._maxVisitsByState.size > 0) {
      snapshot.maxVisitsByState = Object.fromEntries(this._maxVisitsByState);
    }
    if (this._rolePolicy.size > 0) {
      snapshot.rolePolicy = Object.fromEntries(this._rolePolicy);
    }
    if (this._idempotencyKeys.size > 0) {
      snapshot.idempotencyKeys = [...this._idempotencyKeys.keys()];
      // The binding record rides alongside the key list, only for the
      // keys that carry one: legacy bare keys stay bare, and a task
      // whose keys are all legacy keeps the exact legacy snapshot
      // shape (no empty record written).
      const fingerprints: Record<string, IdempotencyFingerprint> = {};
      for (const [key, fingerprint] of this._idempotencyKeys) {
        if (fingerprint !== undefined) {
          // Detached copy — the nested splitCents is copied too, so a
          // caller mutating the returned snapshot cannot rewrite the
          // binding the live task enforces.
          fingerprints[key] = {
            ...fingerprint,
            ...(fingerprint.splitCents !== undefined
              ? { splitCents: { ...fingerprint.splitCents } }
              : {}),
          };
        }
      }
      if (Object.keys(fingerprints).length > 0) {
        snapshot.idempotencyKeyFingerprints = fingerprints;
      }
    }
    if (this._requirePayoutRef) {
      snapshot.requirePayoutRef = true;
    }
    if (this._requirePayoutAmount) {
      snapshot.requirePayoutAmount = true;
    }
    if (this._requireExactPayout) {
      snapshot.requireExactPayout = true;
    }
    if (this._requireActor) {
      snapshot.requireActor = true;
    }
    return snapshot;
  }

  /**
   * Export the current snapshot wrapped in an HMAC-signed envelope
   * (see {@link TaskLifecycleSignedSnapshotEnvelope}):
   * `{ v: 1, snapshot, mac }` where `mac` is HMAC-SHA256 over the
   * canonical JSON of the snapshot under `secret`. Persist the
   * envelope (plain JSON) before a restart and restore it with
   * {@link TaskLifecycle.restoreSignedSnapshot} — a process that
   * restarts keeps its state, SLA deadlines, budgets, policy, and
   * consumed idempotency keys, and anyone who rewrites the persisted
   * file without the secret is caught at restore instead of silently
   * pushing a deadline back, loosening a budget or a policy, or
   * clearing consumed keys.
   *
   * The secret is never written into the envelope, and the envelope
   * is integrity protection only, not encryption: the snapshot
   * contents are plain JSON, so the secret must be kept where the
   * snapshot writer keeps its other signing-side secrets. An empty
   * secret is a caller-configuration error. The unsigned `toJSON()`
   * path is unchanged: this envelope is opt-in, and a caller that
   * never signs keeps the old trusted-configuration semantics.
   * The envelope secret need not equal the task's `auditSecret`;
   * on restore, `opts.auditSecret` is still handed to `fromJSON` so a
   * keyed history chain re-verifies under its own key.
   *
   * `opts` optionally bounds the envelope's life
   * (see {@link TaskLifecycleExportSignedSnapshotOptions}):
   * `expiresAt` (an absolute canonical ISO-8601 UTC timestamp) or
   * `maxAgeMs` (relative to `opts.now`, default `Date.now()`). The
   * timestamp is written into the envelope and covered by the MAC,
   * so it cannot be extended without the secret; an envelope
   * exported with neither option never expires, exactly as before.
   */
  exportSignedSnapshot(
    secret: string | Buffer,
    opts?: TaskLifecycleExportSignedSnapshotOptions,
  ): TaskLifecycleSignedSnapshotEnvelope {
    const secretBytes = signedSnapshotSecretBytes(secret);
    const snapshot = this.toJSON();
    const expiresAt = resolveSignedSnapshotExpiresAt(opts);
    const mac = computeSignedSnapshotMac(snapshot, secretBytes, expiresAt);
    return expiresAt === undefined
      ? { v: 1, snapshot, mac }
      : { v: 1, snapshot, expiresAt, mac };
  }

  /**
   * Rebuild a TaskLifecycle from an untrusted snapshot (e.g. one read
   * back from a store). Throws a specific error on any malformed or
   * inconsistent input — see parseSnapshot for the full checklist.
   *
   * `opts.auditSecret` re-attaches the keyed hash-chain secret (the
   * snapshot never stores it — see {@link TaskLifecycleOptions}):
   * a snapshot chained in keyed mode only restores when the same
   * secret is supplied here — without it, or with the wrong secret,
   * the chain check fails and the snapshot is rejected as broken
   * (fail-closed; the same applies in reverse to an unkeyed snapshot
   * restored with a secret). A legacy hashless snapshot restored with
   * a secret is chained in keyed mode on rehydration, so its live
   * history verifies with that secret from then on.
   *
   * The payout/actor gates (`requirePayoutRef`,
   * `requirePayoutAmount`, `requireExactPayout`, `requireActor`) are snapshot state with
   * override semantics, mirroring the sibling
   * escrow-state-machine-ts `fromJSON` merge table (backlog #1256):
   * an explicit (non-undefined) `opts` value wins, otherwise the
   * snapshot's value is installed through the constructor. An
   * explicit `undefined` counts as omitted. A legacy snapshot
   * without a gate field restores with that gate off, exactly like a
   * default-constructed task.
   */
  static fromJSON(
    snapshot: unknown,
    opts?: TaskLifecycleOptions,
  ): TaskLifecycle {
    const parsed = parseSnapshot(snapshot, opts?.auditSecret);
    // Gate merge table (see JSDoc): snapshot values first, explicit
    // opts override them. Only the three gate keys are merged — every
    // other opts field keeps its existing fromJSON treatment (only
    // auditSecret is read from opts; the budgets come from the
    // snapshot), so a caller cannot silently re-budget a restore.
    const snapshotGates: TaskLifecycleOptions = {
      ...(parsed.requirePayoutRef !== undefined
        ? { requirePayoutRef: parsed.requirePayoutRef }
        : {}),
      ...(parsed.requirePayoutAmount !== undefined
        ? { requirePayoutAmount: parsed.requirePayoutAmount }
        : {}),
      ...(parsed.requireExactPayout !== undefined
        ? { requireExactPayout: parsed.requireExactPayout }
        : {}),
      ...(parsed.requireActor !== undefined
        ? { requireActor: parsed.requireActor }
        : {}),
    };
    const gateOverrides: TaskLifecycleOptions =
      opts !== undefined &&
      typeof opts === "object" &&
      opts !== null &&
      !Array.isArray(opts)
        ? {
            ...(opts.requirePayoutRef !== undefined
              ? { requirePayoutRef: opts.requirePayoutRef }
              : {}),
            ...(opts.requirePayoutAmount !== undefined
              ? { requirePayoutAmount: opts.requirePayoutAmount }
              : {}),
            ...(opts.requireExactPayout !== undefined
              ? { requireExactPayout: opts.requireExactPayout }
              : {}),
            ...(opts.requireActor !== undefined
              ? { requireActor: opts.requireActor }
              : {}),
          }
        : {};
    const task = new TaskLifecycle(parsed.id, {
      maxResubmits: parsed.maxResubmits,
      maxDisputes: parsed.maxDisputes,
      ...(parsed.maxPayoutAmount !== undefined
        ? { maxPayoutAmount: parsed.maxPayoutAmount }
        : {}),
      ...snapshotGates,
      ...gateOverrides,
      ...(opts?.auditSecret !== undefined
        ? { auditSecret: opts.auditSecret }
        : {}),
    });
    task._state = parsed.state;
    task._idempotencyKeys = parsed.idempotencyKeys;
    // A fully hashless legacy history is chained deterministically here
    // (the audit content is unchanged — the hash is a pure function of
    // the entry fields), so the live history is always fully chained and
    // later dispatches keep linking to it.
    task._history = chainHistoryEntries(parsed.history, opts?.auditSecret);
    task._maxVisitsByState = parsed.maxVisitsByState;
    task._rolePolicy = parsed.rolePolicy;
    for (const [state, deadline] of Object.entries(parsed.slaDeadlines)) {
      task.setSlaDeadline(deadline, state as TaskState);
    }
    return task;
  }

  /**
   * Rebuild a TaskLifecycle from a signed envelope produced by
   * {@link TaskLifecycle.exportSignedSnapshot} (typically after a
   * `JSON.parse` of the persisted form). `opts` is passed straight
   * through to {@link TaskLifecycle.fromJSON} — including
   * `opts.auditSecret`, which feeds the snapshot's hash-chain
   * re-verification, so a keyed chain restores only under its own key
   * (and a keyed chain restored without the key, or with the wrong
   * key, is rejected as broken, exactly as on the unsigned path).
   *
   * Restore is fail-closed in the same order as the unsigned path,
   * with authenticity checked first: an envelope with an unknown
   * field (including a smuggled `secret`), a version other than
   * `1`, a malformed `mac`, or a MAC that does not match the
   * snapshot under `secret` throws a descriptive configuration
   * `Error` and no task is produced — a tampered `state`,
   * `slaDeadlines`, `maxResubmits`, `maxDisputes`,
   * `maxPayoutAmount`, `maxVisitsByState`, `rolePolicy`, `idempotencyKeys`,
   * `idempotencyKeyFingerprints`,
   * `requirePayoutRef`, `requirePayoutAmount`, `requireExactPayout`, or `requireActor`, a
   * tampered history entry, or a wrong secret all fail here, before
   * any snapshot parsing, so a tampered envelope can never partially
   * install. A MAC-valid envelope whose snapshot is itself malformed
   * then fails through the same strict snapshot validation as
   * {@link TaskLifecycle.fromJSON}, again with no task produced. The
   * MAC comparison is constant-time over equal-length hex digests; a
   * wrong-length `mac` is rejected as malformed before comparison.
   *
   * When the envelope carries `expiresAt`, restore additionally
   * checks it after the MAC — so a tampered timestamp fails as a
   * MAC mismatch first, never as an expiry — and before any
   * snapshot parsing: the envelope is expired only when
   * `now > Date.parse(expiresAt)`, so restoring at exactly
   * `expiresAt` still succeeds, and an expired envelope throws a
   * descriptive `Error` with no task produced. `opts.now`
   * (milliseconds since the epoch, default `Date.now()`) injects
   * the clock for deterministic tests. An envelope without
   * `expiresAt` never expires.
   *
   * The unsigned `fromJSON()` and this signed restore do not accept
   * each other's input: an unsigned snapshot has no `mac` (and
   * fields where the envelope expects `snapshot`), and a signed
   * envelope has fields the unsigned path rejects — so a caller
   * cannot silently downgrade a signed restore to the
   * trusted-configuration path.
   */
  static restoreSignedSnapshot(
    envelope: unknown,
    secret: string | Buffer,
    opts?: TaskLifecycleRestoreSignedSnapshotOptions,
  ): TaskLifecycle {
    const secretBytes = signedSnapshotSecretBytes(secret);
    const fail = (detail: string): never => {
      throw new Error(
        `TaskLifecycle: invalid signed snapshot envelope: ${detail}`,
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
    const expiresAtRaw = record.expiresAt;
    let expiresAt: string | undefined;
    if (expiresAtRaw !== undefined) {
      if (typeof expiresAtRaw === "string" && isCanonicalIso(expiresAtRaw)) {
        expiresAt = expiresAtRaw;
      } else {
        fail("expiresAt must be a canonical ISO-8601 UTC timestamp string");
      }
    }
    const mac = record.mac;
    if (typeof mac !== "string" || !/^[0-9a-f]{64}$/.test(mac))
      throw new Error(
        "TaskLifecycle: invalid signed snapshot envelope: mac must be a 64-character lowercase hex HMAC-SHA256 digest",
      );
    const snapshot = record.snapshot;
    if (
      typeof snapshot !== "object" ||
      snapshot === null ||
      Array.isArray(snapshot)
    )
      fail('"snapshot" must be an object');
    const expectedMac = computeSignedSnapshotMac(
      snapshot as TaskSnapshot,
      secretBytes,
      expiresAt,
    );
    if (!constantTimeHexEqual(expectedMac, mac))
      throw new Error(
        "TaskLifecycle: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong",
      );
    if (expiresAt !== undefined) {
      const now = opts?.now ?? Date.now();
      if (typeof now !== "number" || !Number.isFinite(now))
        throw new Error(
          "TaskLifecycle: invalid signed snapshot envelope: restore option now must be a finite number of milliseconds since the epoch",
        );
      if (now > Date.parse(expiresAt))
        throw new Error(
          `TaskLifecycle: signed snapshot envelope expired at ${expiresAt}`,
        );
    }
    // MAC verified (and expiry checked) — now the same strict
    // structural validation as fromJSON(). `now` is a restore-only
    // clock and is not handed to fromJSON.
    const { now: _restoreNow, ...fromJsonOpts } = opts ?? {};
    return TaskLifecycle.fromJSON(snapshot, fromJsonOpts);
  }

  /** Alias of {@link TaskLifecycle.restoreSignedSnapshot} (snapshot naming). */
  static fromSignedSnapshot(
    envelope: unknown,
    secret: string | Buffer,
    opts?: TaskLifecycleRestoreSignedSnapshotOptions,
  ): TaskLifecycle {
    return TaskLifecycle.restoreSignedSnapshot(envelope, secret, opts);
  }

  /**
   * Rebuild a TaskLifecycle from a pure audit history log, making the
   * history the only source of truth: the final state is derived by
   * replaying the entries, not read from a state field.
   *
   * The task id is not recoverable from the log (history entries carry
   * no id), so it is passed explicitly rather than invented; an empty
   * or non-string id throws
   * `invalid history: id must be a non-empty string`, and an id
   * longer than {@link MAX_TASK_ID_LENGTH} characters throws
   * `invalid history: id must be at most 256 characters, got N` —
   * the same ceiling the constructor and the snapshot parser enforce,
   * so a bare log can never rebuild a task its own snapshot
   * validation would reject. Advisory
   * SLA deadlines are not part of the audit log and are therefore not
   * restored from the log — re-attach them with
   * `opts.slaDeadlines` (see `TaskLifecycleOptions`), or use
   * fromJSON() when the snapshot envelope is available.
   * Throws a specific `invalid history: …` error on any malformed or
   * inconsistent input — see parseHistory for the full checklist.
   *
   * `opts.maxResubmits` re-attaches a retry budget to the rehydrated
   * task; the used count is derived from the replayed history (the same
   * rule as fromJSON()). Omit it for the unlimited default.
   * `opts.maxDisputes` re-attaches a DISPUTE appeal budget the same way;
   * omit it and the rehydrated task disputes without limit.
   * `opts.maxVisitsByState` re-attaches a per-state visit budget the
   * same way; the used visit counts derive from the replayed log, so a
   * state the log already visited to its budget blocks the next entry
   * into it. Omit it and the rehydrated task re-enters states without
   * limit.
   * `opts.rolePolicy`
   * re-attaches an event-level RBAC policy the same way; omit it and the
   * rehydrated task is unrestricted (policy is caller configuration, not
   * audit data, so the log cannot restore it on its own).
   * `opts.requirePayoutRef` re-attaches up-front payout-reference
   * enforcement the same way; omit it and the rehydrated task falls back
   * to the advisory default (the switch is not part of the audit log, so
   * it cannot be restored on its own).
   * `opts.requirePayoutAmount` re-attaches up-front payout-amount
   * enforcement the same way; omit it and the rehydrated task falls back
   * to the advisory default (the switch is not part of the audit log, so
   * it cannot be restored on its own).
   * `opts.requireActor` re-attaches up-front actor-required enforcement
   * the same way; omit it and the rehydrated task falls back to the
   * advisory default (the switch is not part of the audit log, so it
   * cannot be restored on its own).
   * `opts.idempotencyKeys` re-attaches the consumed dispatch idempotency
   * keys the same way; each key must be a non-empty string of at most
   * {@link MAX_IDEMPOTENCY_KEY_LENGTH} characters, and an overlong key
   * throws `invalid option: …` at construction. Omit it and the
   * rehydrated task starts with an empty key set, so a retried key would
   * re-execute (the keys are not part of the audit log, so they cannot
   * be restored on their own). Re-attached keys are legacy bare keys:
   * they dedupe any event, exactly as before fingerprints existed —
   * the binding is only recorded where a dispatch consumed the key.
   * `opts.idempotencyKeyFingerprints` re-attaches the binding alongside
   * the bare keys (see {@link IdempotencyFingerprint}): every record
   * key must name a key in `idempotencyKeys`, and a fingerprint for a
   * key the task never consumed throws `invalid option: …` at
   * construction; keys left out of the record stay bare.
   * `opts.auditSecret` re-attaches the keyed hash-chain secret the same
   * way; a keyed log restored without it (or with the wrong secret) is
   * rejected as a broken hash chain, and a legacy hashless log restored
   * with a secret is chained in keyed mode on rehydration.
   * `opts.slaDeadlines` re-attaches per-state advisory SLA deadlines
   * the same way; omit it and the rehydrated task has no deadlines
   * (the log carries none, so they cannot be restored on their own).
   */
  static fromHistory(
    id: string,
    history: unknown,
    opts?: TaskLifecycleOptions,
  ): TaskLifecycle {
    if (typeof id !== "string" || id.length === 0) {
      throw new Error("invalid history: id must be a non-empty string");
    }
    if (id.length > MAX_TASK_ID_LENGTH) {
      throw new Error(
        `invalid history: id must be at most ${MAX_TASK_ID_LENGTH} characters, got ${id.length}`,
      );
    }
    // Constructing first validates opts (auditSecret/rolePolicy/…) before
    // any history is consumed, mirroring fromJSON.
    const task = new TaskLifecycle(id, opts);
    task._state = replay(history, {
      ...(opts?.auditSecret !== undefined
        ? { auditSecret: opts.auditSecret }
        : {}),
    });
    // See fromJSON(): a legacy hashless log is chained deterministically
    // on rehydration, so the live history is always fully chained.
    task._history = chainHistoryEntries(
      parseHistory(history, {
        ...(opts?.auditSecret !== undefined
          ? { auditSecret: opts.auditSecret }
          : {}),
      }),
      opts?.auditSecret,
    );
    return task;
  }
}
