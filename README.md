# dataquest-task-lifecycle

Task lifecycle state machine for a two-sided human-data marketplace,
reproduced from the **DataQuest** portfolio case study (human-action data
marketplace for embodied AI). Covers the full path from task creation to
payout, plus the edge cases the case study calls out: **abandonment**,
**expiration**, and **dispute resolution**.

TypeScript, zero runtime dependencies.

## Install

Node.js ≥ 20.

```bash
npm install
npm run build
npm test   # 2932 tests, all local
```

Prefer the demo: `npm run demo` builds, then runs `dist/src/demo.js` — one task
through the full `DRAFT → PAID` chain, including a first submission that is
rejected in QA and resubmitted (the demo sets `maxResubmits: 2` and uses 1 of
the 2; the library default is unlimited) before passing on re-review, with
the append-only audit history printed to stdout (every timestamp and event
id in the demo is a fixed literal, so two runs print byte-identical output), an audit hash-chain
segment that runs `verifyHistoryChain` on that history — the intact
12-entry chain passes, a detached copy whose `PAYOUT_COMPLETE`
entry's `payoutAmount` is altered by 1 is detected (`false`: the
stored hash no longer recomputes), and the original history
re-verifies untouched — the verify-before-replay check an auditor
runs before trusting a persisted history, then a second task running
the SLA watchdog branch (its ACCEPTED-state deadline is already past at a
fixed screening instant, `expiredTasks()` finds it while it is still
ACCEPTED — the deadline alone never expires a task — and a watchdog
explicitly dispatches `EXPIRE` into the EXPIRED terminal state; every
branch timestamp is a fixed literal or the injected screening `now`), then
a third task running the DISPUTE appeal branch (rejected in QA, the
contributor DISPUTEs the rejection into DISPUTED, and a moderator's
ARBITRATE_REJECT lands it back in REJECTED — not a terminal state; the demo
sets `maxDisputes: 1` and uses 1 of the 1, while the library default is
unlimited; every branch timestamp is a fixed literal), and finally the
signed payout webhook for the settled task built from that history and
verified with the demo secret, its complete `PayoutWebhookPayload`
JSON printed as the exact signed body (the six-field set in canonical
key order — `quotedAmount` omitted, the main task's ACCEPT entry
carries no quote — with the signature-coverage line stating the
HMAC-SHA256 signs those JSON bytes and nothing else, and a one-byte
tamper of the amount inside the JSON failing verification), a public-key variant of the same webhook
signed with Ed25519 under a fixed demo-only key (only the keyId is
printed, never key material; the receiver verifies with the public key,
a one-byte-tampered copy fails, and an unknown keyId fails closed
through a keyResolver), a receiver-side dedupe segment that
feeds the webhook's `eventId` through a `PayoutEventDedupe` under an
injected fixed clock (the first delivery is booked, a redelivery of
the same `eventId` is skipped as a duplicate, and the same id is
accepted again once the demo TTL — 60 seconds, against the library
default of one hour — lapses at exactly its boundary), a read-only
probe segment that asks `has(eventId)` on a fixed probe id before any
recording (unseen), records it once, and shows both probes leaving
`stats()` unmoved and the id unseen again once the demo TTL lapses at
exactly its boundary, a batch
segment that runs `buildPayoutWebhooks` over all three demo tasks
under one shared fixed `now` and a deterministic `eventId` factory (the PAID task builds and
verifies; each non-PAID task lands as `{ taskId, error }` only and
never blocks the tasks after it), a fan-out delivery segment
that delivers the main task's payout event with
`deliverPayoutWebhookToMany` to three fixed endpoints through an
injected fake fetch (zero real network) under one shared fixed
`eventId` and `now`, each endpoint signed with its own demo
secret — the endpoint scripted to answer 500 exhausts its
retries and fails without blocking the other two, and the
per-endpoint results print in input order — a Retry-After parsing
segment that runs `parsePayoutRetryAfter` over a fixed 6-value
corpus under the fan-out segment's shared fixed instant reused
as `nowMs` (delay-seconds `"2"` → 2000 ms and `"  30 "` → 30000 ms,
a future HTTP-date → 5000 ms, a past HTTP-date → 0 ms, and
`"banana"` / absent values → `undefined`, the fallback to
exponential backoff — the hint a 429 response, unlike the risk
endpoint's 500, would have used to set the next retry delay) —
and a final reconciliation
screening branch that drives three more tasks to PAID under
fixed-literal timestamps — one settled with no `payoutRef` on its
`PAYOUT_COMPLETE` entry, one settled for less than its `ACCEPT`
quote, one settled under a `payoutRef` but with no `payoutAmount`
recorded — and screens all six demo tasks with
`unreconciledPayouts()` / `mismatchedPayouts()` / `totalPaidOut()`:
each flawed task is flagged by exactly one screen and the paid-out
total is the hand-computed 16349 — a settlement-complete verdict
branch then runs `isSettlementComplete()` over the same six tasks,
pinning all four verdicts (complete PAID, PAID missing a
`payoutRef`, PAID missing a `payoutAmount`, not PAID) and
cross-checking them against `unreconciledPayouts()` — then a quoted-total branch sums
the owed half of the same batch with `totalQuoted()`, plus one more
task ACCEPTed with a quote of 9999 and then REJECTed, pinning the
owed total 6500 and the quoted-vs-settled gap -9849 — a minor-unit display branch that
runs the settlement amounts through `formatMinorUnits` — eleven fixed
vectors (positive, zero, negative, large, up to MAX_SAFE_INTEGER)
plus the finance-pass total itself, 1634900 minor units rendered
"16349.00", so a statement prints one pinned format — a minor-unit
conversion branch that turns the finance-pass total 16349 major units
into 1634900 integer cents with `toMinorUnits` and back with
`fromMinorUnits`, and shows a fractional minor unit (1634900.5)
rejected fail-fast — a minor-unit parsing branch that turns
reconciliation strings into integer cents with `parseMinorUnits` —
nine fixed vectors (positive, zero, negative, whitespace-trimmed,
`-0.00` without a minus sign) plus the finance-pass total itself as
a string and the quoted total itself as a string ("6500.00" →
650000, cross-checked against `toMinorUnits(totalQuotedValue)`),
and three illegal shapes pinned to their exact fail-fast
wording — a settlement summary diff + rendering branch that
summarizes the screened batch twice with
`summarizeTaskSettlements` (as recorded: 6 tasks, 4 PAID, quoted
650000, paid 1634900, gap -984900; then recomputed after DEMO-087
re-drives DEMO-001's chain with the payout corrected from 10098.5
to 100.00: paid 635050, gap 14950), diffs the two with
`diffTaskSettlementsSummaries` (exactly three fields move —
paidTotal, gap, unquotedPaidTotal — gap as its own entry), and
prints both summaries with `renderTaskSettlements` (the first
reads -9849.00 (overpaid), the second 149.50 (underpaid)) — a settlement summary CSV/JSON export + import branch that exports the recorded summary with `renderTaskSettlementsCsv`/`renderTaskSettlementsJson`, parses it back with `parseTaskSettlementsCsv`/`parseTaskSettlementsJson` (deep-equal, re-rendered byte-identical), and shows a header-tampered CSV rejected fail-fast — a dispatch subscription branch
that subscribes a collecting listener to a sixth task under
fixed-literal timestamps — the listener receives the first three
dispatches in order, each `(event, from, to)` matching the audit
history entry with the same seq, and receives nothing for a
fourth dispatch after unsubscribe, a stale-task dwell screening
branch that drives three more tasks under fixed-literal timestamps
to one fixed screening `now` — one sat in OPEN for 21 days, past
its 7-day dwell budget, but its SLA deadline is still ahead; one
sat in IN_REVIEW for 1 day, within its 5-day dwell budget, but its
SLA deadline has passed; and one sat in OPEN for 1 day with no SLA
deadline at all — and prints each task's dwell beside its budget
plus the two screens' subsets side by side: `staleTasks()` selects
only the first task and `expiredTasks()` only the second, so the
same batch reads differently under the dwell lens than under the
deadline lens (both screens are pure; no task is dispatched or
mutated), an approaching-deadline screening branch that drives
four more tasks under the same fixed screening `now` with a
24-hour warning window — one deadline 12 hours out, one exactly
24 hours out, one exactly at `now`, and one a day past — and
prints the half-open window `(now, now + 24h]` semantics beside
the two screens' subsets: `tasksApproachingDeadline()` selects
only the first two (the upper bound is inclusive) while
`expiredTasks()` selects only the last two (the lower bound is
exclusive, so a deadline exactly at `now` is already overdue;
both screens are pure; no task is dispatched or mutated), a
next-SLA-deadline scheduler branch that drives seven more tasks
under the same fixed screening `now` — one OPEN task with a
deadline 12 hours out, one ACCEPTED task whose earlier deadline
sits on OPEN (a state already left), one terminal ABANDONED task
with the earliest deadline of all, one overdue OPEN task, one
OPEN task with no deadline, and two OPEN tasks sharing the same
deadline — and prints `nextSlaDeadline()`'s pick (the 12-hour-out
task, not the earliest timestamp in the batch) plus the tie-break
(input order wins; both calls are pure, no task is dispatched or
mutated), a whole-map next-deadline scheduler branch that re-screens
the same five tasks at the same fixed `now` with `nextTaskDeadline()`
and prints its pick (the ACCEPTED task's 3-hour-out deadline on OPEN,
a state already left — counted in the whole map, ignored by the
current-state lens) beside `nextSlaDeadline()`'s pick, so the two
lenses disagree on the same batch on purpose while the terminal
task's 1-hour-out deadline counts in neither (the call is pure, no
task is dispatched or mutated), an actor-filter branch that drives four more tasks under
fixed-literal timestamps and slices the same batch two ways —
`tasksByActor()` selects every task a given actor touched
(DEMO-050, DEMO-051, DEMO-053 for "moderator"; DEMO-051 alone
for "contributor", matched once despite two moderator entries on
DEMO-053, and never the anonymous DEMO-052) while
`tasksByState()` selects only the OPEN pair (DEMO-050,
DEMO-052) — so the actor slice and the state slice are
orthogonal, and both filters are pure; no task is dispatched or
mutated), an event-filter branch that drives four more tasks under
fixed-literal timestamps and slices the same batch three ways —
`tasksByEvent()` selects the task whose history carries DISPUTE
(DEMO-086), the twice-resubmitted task (DEMO-087, matched once
despite two RESUBMIT entries), and the expired task (DEMO-088),
while the fresh DEMO-089 matches no event — so the event slice
cuts across states, and all three filters are pure; no task is
dispatched or mutated), a payout-reference reverse-lookup branch that drives six
more tasks under fixed-literal timestamps and lists every task
settled under one transfer — `tasksByPayoutRef()` selects the two
PAID tasks settled under "xfer-88f2" (DEMO-077, DEMO-078) and the
one settled under "xfer-99g3" (DEMO-079), while the ref-less
settlement (DEMO-080), the task that only requested under
"xfer-88f2" (DEMO-081), and the fresh task with no history
(DEMO-082) match neither lookup — only a `PAYOUT_COMPLETE` entry
counts as settlement evidence, and both lookups are pure; no task
is dispatched or mutated), a combined-filter branch that drives six
more tasks under fixed-literal timestamps and asks all three
questions at once — `tasksByFilters()` with `{ state: "IN_REVIEW",
actor: "reviewer", event: "REJECT" }` selects only DEMO-092 (the
task that went through a full dispute round and came back to
review), while dropping the event condition widens the slice to
DEMO-090 and DEMO-092 — each condition narrows, and both calls are
pure; no task is dispatched or mutated), a state visit budget branch that drives
two more tasks under fixed-literal timestamps — DEMO-083 carries
`maxVisitsByState: { CAPTURING: 2 }` and is driven to REJECTED
(CAPTURING visited 1 of 2), takes one RESUBMIT round back through
CAPTURING (2 of 2), then has its second RESUBMIT rejected with the
pinned `state visit budget exhausted: CAPTURING already visited 2 of
2 times` error, state and history untouched, while the unbudgeted
DEMO-084 runs the same two RESUBMIT rounds and both pass (the
library default is unlimited; the cap is a demo policy choice, not
a built-in limit), a
stale-task batch execution branch that runs
`actOnStaleTasks()` over four more tasks at the same fixed `now`
under 7-day dwell budgets for ACCEPTED / CAPTURING / SUBMITTED —
the stale task stuck in SUBMITTED (a state with no ABANDON edge)
is placed first and fails in isolation, left untouched, while the
stale ACCEPTED and CAPTURING tasks after it are still abandoned
and a fresh ACCEPTED task is never attempted (3 attempted,
2 acted, 1 failed), an SLA watchdog batch execution branch that
rebuilds the SLA screening batch fresh from the same fixed
literals under the very same fixed screening `now` (the executor
mutates its inputs and the original SLA tasks are already
settled) and runs `expireOverdueTasks()` over the rebuilt batch —
the ACCEPTED mirror of the SLA branch's task and an OPEN task are
both overdue and both expired, a third ACCEPTED task whose
deadline is still ahead produces no result entry and is never
attempted, and the printed screening subset equals the
execution's acted set (2 attempted, 2 expired, 0 failed; the
executor's EXPIRE audit entries are pinned to the same fixed
screening `now` via its `at` argument, and the segment prints
each successful result's entry citation — seq/event/from/to/at,
with a "no entry" line for any failed dispatch — so its printed
lines are byte-identical across runs, like the rest of the demo),
a stuck-task screening branch that screens three more tasks at
the very same fixed screening `now` with `expiredTasks()` and
`stuckTasks()`: an overdue REJECTED task with no EXPIRE edge is
the only stuck one, an overdue OPEN task is the expirable
remainder, and a not-yet-overdue ACCEPTED task is selected by
neither — stuck + expirable partition the overdue set with no
overlap and no omission, so the operator routes the stuck task to
a human decision and the expirable one to the watchdog's next
expiry round — and a closing event-sourcing
segment that exports the main task's audit history with
`historyToNdjson()`, prints all 12 NDJSON lines, parses them back
with `historyFromNdjson()`, and replays them with
`TaskLifecycle.fromHistory()`: the replayed task lands in the same
PAID state with the same 12-entry history, last entry included (the
segment adds no new nondeterminism — it only serializes the main
task's existing history), then derives the terminal state a second
way with the pure `replay()` function over the same round-tripped
entries (no instance, no snapshot envelope), cross-checking the
derivation against the live task's state and the fromHistory task's
state, and pins the empty-history `DRAFT` sentinel — and a closing
time-travel segment that runs `stateAt()` over a dedicated task's
PUBLISH → ACCEPT → START_CAPTURE chain at fixed 10:00 / 11:00 /
12:00, querying before the first entry (DRAFT), exactly on the
PUBLISH timestamp (OPEN — the boundary is inclusive), between
ACCEPT and START_CAPTURE (ACCEPTED), exactly on and after the
START_CAPTURE timestamp (CAPTURING), cross-checking with
`stateAtFromHistory()` over the raw log, and rejecting an
unparseable query time with the pinned error — and a closing allowed-events listing
segment that runs `allowedEvents()` over all 14 states in
transition-table order and prints one line per state — the query
a task-list UI or a watchdog consults to decide what a task can
do next — with the four terminal states (PAID / SPLIT_SETTLED /
ABANDONED / EXPIRED) returning the empty list, and the main task's own PAID
state called out on its own line as that same empty set — and a
closing standalone history parsing segment that parses a fixed
JSON text with `parseHistory()` alone (no `TaskLifecycle`
instance involved): the text carries the same five-entry
PUBLISH..BEGIN_REVIEW chain that opens the main task, in
hashless legacy form with fixed timestamps, the parsed entries
print one line each, a comparison line confirms the parsed
seq/event/from/to chain equals the main task history's first
five entries, and a detached copy whose third entry's `from`
is rewritten is rejected with the chain-break error on one
closing line (asserted outside the printed parse) — and a
closing transition-table JSON export segment that runs
`transitionTableJson()` and prints an export summary for
front-end / docs tooling: the 22-edge total plus the first
edge (DRAFT --PUBLISH--> OPEN), the payout edge at index 16
(PAYOUT_PENDING --PAYOUT_COMPLETE--> PAID), and the last edge
(DISPUTED --ARBITRATE_REJECT--> REJECTED) parsed back from
the canonical JSON, with the per-edge `from, event, to` key
order confirmed on every edge (the demo tests cross-check the
full parsed edge list against the committed transition-table
snapshot) — and a closing state diagram generation segment
that runs `stateDiagram()` and prints a generation summary:
the 27-line total and 22-edge count plus the first, second,
initial, first-edge, last-edge, and last lines (the demo tests
cross-check the full generated block line by line against
hand-written expectations and the copy embedded above) — and
a closing README diagram sync check segment that runs
`readmeDiagramInSync()` (imported directly from
`src/diagram.ts`, as the benchmark does) and prints its
verdict: `true`, the README embeds the exact generated block
with no diagram drift, asserted outside the printed verdict
against the hand-pinned expectation and cross-checked
against the diagram tests (the only file read is this
README; no network, no randomness, and no wall clock) — and
a closing JSON snapshot round-trip segment that exports the
main task with `toJSON()`, prints the serialized byte count
of the `JSON.stringify` snapshot text, restores the task
with `TaskLifecycle.fromJSON()`, and confirms the
persistence round-trip: state and the full 12-entry history
match the original entry for entry, the used RESUBMIT count
reads 1 of the stored budget of 2 on both sides (the count
is derived from the history, never stored), and
re-exporting the restored task yields the identical
snapshot content at the same serialized length (the
round-trip is a fixed point; `fromJSON` normalizes
history-entry key order, values and hashes unchanged), all
asserted outside the printed lines — and a closing
single-task payout reconciliation detail segment that calls
`payoutMismatch()` on the reconciliation branch's two
settled tasks one at a time: the mismatched task prints its
full detail `{ quoted: 4000, paid: 3750.5, delta: -249.5 }`
(underpaid by 249.5), and the task that settled exactly as
quoted (2500 against 2500) prints the no-mismatch form,
`undefined` — the per-task follow-up finance runs after the
batch `mismatchedPayouts()` screen flags a task, asserted
outside the printed lines against the hand-pinned amounts —
and a closing snapshot version envelope segment that prints
the main task snapshot's `v` field and asserts it equals the
imported `SNAPSHOT_VERSION` (1), retags a detached copy to
`v: 2` and prints the `TaskLifecycle.fromJSON()` rejection
(`invalid snapshot: unsupported snapshot version 2` — a
future format is refused, not silently misread), and reads
the original snapshot back to show it still restores
DEMO-001 in PAID — the version gate a document store relies
on when a snapshot format evolves, asserted outside the
printed lines against the hand-pinned version and error —
and a closing note length limit segment that drives a
dedicated task (DEMO-017) under fixed timestamps: a dispatch
whose note is exactly `MAX_NOTE_LENGTH` (32768) characters
succeeds and stores a note of that length (only the length
is printed, never the note itself), and a following dispatch
whose note is one character over (32769) is rejected with
`invalid dispatch options: note must be at most 32768
characters, got 32769`, leaving the task still in OPEN with
its single history entry untouched — the audit-history
anti-bloat guard a reader would otherwise never see,
asserted outside the printed lines against the hand-pinned
limit and error text (cross-checked against the dispatch
source and the actor/note hardening tests) — and a closing
standalone overdue judgement segment that calls
`isOverdue(task, now)` on three dedicated tasks
(DEMO-018 with an ACCEPTED-state deadline, DEMO-019 with
no deadline, and DEMO-020 ABANDONED with an ABANDONED-state
deadline) at fixed instants and prints its five boundary
verdicts: before the deadline `false`, exactly at the
deadline `true` (the boundary is inclusive), after the
deadline `true`, the no-deadline task `false`, and the
terminal task past its deadline `false` — the advisory
SLA judgement itself, asserted outside the printed lines
against the hand-pinned verdicts (cross-checked against
the `isOverdue` source and the SLA tests) — and a closing
terminal-state judgement segment that calls the standalone
`isTerminal(state)` over all 14 states in transition-table
order and prints every verdict with that state's
outgoing-edge count: only PAID / SPLIT_SETTLED / ABANDONED /
EXPIRED are terminal (4 of 14), and the segment cross-checks the
printed set against the transition table itself — it is
exactly the set of states with no outgoing edges in
`transitionTable()` — with the main task's PAID state
called out as terminal under both the standalone function
and the instance getter, all asserted outside the printed
lines against the hand-pinned verdicts (cross-checked
against the `TERMINAL` set in the source and the
`isTerminal` tests; the branches above only ever showed
the getter as a `(terminal: …)` aside) — and a closing
SLA deadline clearing segment that drives a dedicated
task (DEMO-021) in ACCEPTED carrying fixed deadlines for
ACCEPTED, CAPTURING, and SUBMITTED, overdue at a fixed
instant: `clearSlaDeadline("ACCEPTED")` clears only that
state (its read-back is `undefined` and the overdue
verdict turns `false`, the other states untouched), and
`clearSlaDeadline()` with no argument then clears every
remaining deadline — the renegotiated / cancelled
deadline revocation, asserted outside the printed lines
against the hand-pinned deadlines and verdicts
(cross-checked against the `clearSlaDeadline` source and
the SLA tests). — and a
single-target payout webhook delivery segment that
delivers the main task's signed webhook with
`deliverPayoutWebhook` to one fixed endpoint through an
injected fake fetch scripted to answer 500 then 200
(backoffMs 0 with a no-op sleep — no network, no real
waiting), prints the result (`ok`, 2 attempts, status
200; a 429 `Retry-After` hint would have set the retry's
delay, clamped to `maxRetryDelayMs`, while the 500 fell
back to exponential backoff), and asserts outside the
printed lines that both captured wire calls carry the
byte-identical signed body and that the captured
signature verifies over that body — the single-endpoint
delivery path, shown instead of only asserted by the
delivery tests. — and a closing subscribe
onError error routing segment that subscribes a listener
that throws on every notification with a collecting
`onError` hook on a dedicated task (DEMO-022), runs a
short fixed-timestamp dispatch chain (PUBLISH / ACCEPT /
START_CAPTURE), prints how many errors the hook received
(3) and the first report's dispatch context
(PUBLISH DRAFT -> OPEN), and asserts outside the printed
lines that every dispatch still returned normally, the
audit history is complete, every routed context matches
the hand-pinned chain, and — on a separate probe task
(DEMO-023) — that an `onError` hook that itself throws is
swallowed too — the listener-failure observability path,
shown instead of only asserted by the subscribe onError
tests. — and a payout dedupe snapshot
persistence segment that records two fixed payout
`eventId`s on a fresh `PayoutEventDedupe` under an
injected fixed clock (each new on first sight, a
duplicate on immediate redelivery), exports them with
`exportSnapshot()` (only the snapshot version and entry
count are printed), round-trips the snapshot through
JSON text, and restores it with
`PayoutEventDedupe.restore()`: the restored store's
observability counters start at zero, yet both ids still
read as duplicates and an unseen id reads as new, and a
detached copy of the snapshot with its version rewritten
to 2 is rejected with the exact invalid-snapshot error —
the receiver-restart persistence path, shown instead of
only asserted by the dedupe snapshot tests. — and a payout dedupe signed
snapshot segment that seals the same two fixed `eventId`s with
`exportSignedSnapshot()` under a fixed demo-only secret (only the
envelope version, the first 16 hex chars of the MAC, and the entry
count are printed), refuses a detached copy with one byte changed
in the first entry's `seenAtMs` with the exact MAC-mismatch error,
and restores the untampered envelope with
`restoreSignedSnapshot()`: the restored store's counters start at
zero, the read-only `has` probe reads both ids as seen and an
unseen id as new without recording anything, and a final
`checkAndRecord` pass confirms the probes consumed nothing — the
tamper-evident receiver-restart persistence path, shown instead of
only asserted by the dedupe signed snapshot tests. — and a payout dedupe stats
observability segment that runs a fresh
`PayoutEventDedupe` under an injected fixed clock with a
small `maxEntries` (3) through a pinned script — a new
`eventId`, its immediate redelivery, two more new ids that
fill the store, and a fourth new id that evicts the least
recently seen one — printing `stats()` (`size` / `hits` /
`misses` / `evictions`) after every step (the duplicate is
the only hit, every first sighting is a miss, exactly one
eviction), and then mutates a returned stats object (hits
set to 999) to show the store's own counters stay at
`{ size: 3, hits: 1, misses: 4, evictions: 1 }` — the
snapshot is a detached copy, not a live view — the
receiver-operations observability surface, shown instead
of only asserted by the dedupe stats tests. — and a payout dedupe clear
reset segment that records one fixed payout `eventId` on
a fresh `PayoutEventDedupe` under an injected fixed clock
(new on first sight, a duplicate on immediate redelivery,
stats pinned at `{ size: 1, hits: 1, misses: 1, evictions: 0 }`),
then calls `clear()` — printing size and stats back at
all zero — and records the same `eventId` again, which
reads as a new event with the counters re-accumulating
from zero (`{ size: 1, hits: 0, misses: 1, evictions: 0 }`) —
the explicit reset surface for key rotation, test
isolation, or a deliberate window reset, shown instead of
only asserted by the dedupe clear test. — and a payout webhook 429
Retry-After delivery segment that delivers the main
task's signed webhook with `deliverPayoutWebhook` to one
fixed endpoint through an injected fake fetch scripted to
answer 429 with a pinned `Retry-After: 30` header on the
first attempt and 200 on the retry, with a recording fake
sleep in place of a real wait: the recorded sleep is
exactly `[5000]` — the parsed hint (30 s = 30000 ms)
clamped to the segment's `maxRetryDelayMs` (5000), never
the exponential backoff (`backoffMs` 100) — and both wire
calls carry the byte-identical signed body, whose
signature verifies under the demo secret — the actual
end-to-end wait, shown instead of only parsed in
isolation or asserted by the delivery tests. — and a payout webhook secret
rotation segment that builds two fixed notifications
from the main task — one signed with a new secret, one
with the old, both under a fixed signing time — and
verifies both under `{ secrets: [new, old] }`, then
shows the window's edges failing closed (the new-signed
notification under the old secret alone, and both under
an unrelated secret list) and the configuration error
thrown when the positional secret and `secrets` are
passed together — the rotation window, shown instead of
only asserted by the secret rotation tests. — and a payout webhook AbortSignal
segment that delivers the main task's signed webhook
with `deliverPayoutWebhook` under an external
`AbortSignal` in two pinned forms: a signal aborted
before the call (zero fetch calls, the abort reported
as `{ ok: false, attempts: 0, error: "payout webhook delivery aborted" }`)
and a signal aborted inside the backoff sleep after a
first 500 answer (the pending 30000 ms wait is cut
short, no second attempt is started, and the result
reports the one attempt actually made, with its 500
status and the same pinned error) — the caller
cancellation path, shown instead of only asserted by
the payout webhook abort-signal tests. — and a payout webhook freshness
window segment that builds one fixed notification from
the main task at a pinned signing time and verifies the
same body and signature with `verifyPayoutWebhook`
under injected receiver clocks: inside the `maxAgeMs`
window (3600000 ms) it verifies, exactly at the window
boundary it still verifies (the boundary is inclusive —
only `now - at > maxAgeMs` fails), past the window it
fails closed even though the signature alone still
verifies, and a payload lying further ahead of the
receiver than `maxFutureSkewMs` (3600000 ms) allows
also fails closed — the replay bound, shown instead of
only asserted by the payout webhook freshness and
future-skew tests. — and a payout webhook event-id gate
segment that builds two fixed notifications from the
main task at a pinned signing time — one carrying a
fixed `eventId`, one the same payload with `eventId`
dropped and re-signed over its own bytes — and verifies
both with `verifyPayoutWebhook`: the keyed notification
verifies with and without the opt-in `requireEventId`
gate, the keyless one fails closed under the gate and
still verifies without it (the legacy default) — the
dedupe-key guard, shown instead of only asserted by the
requireEventId tests. — and a payout webhook strict verification
segment that runs one fixed notification from the main task at
a pinned signing time through `verifyPayoutWebhookStrict`
under injected receiver clocks: fresh (1 minute after signing)
it verifies, exactly `STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS` after
signing it still verifies (the max-age boundary is inclusive)
while 1 ms past that boundary it fails closed, with the
payload 30 seconds ahead of the receiver it verifies and
exactly `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS` ahead it
still verifies (the future-skew boundary is inclusive) while
1 ms further ahead it fails closed, 10 minutes
after signing it fails closed even
though the signature alone still verifies, and the same
payload with `eventId` dropped and re-signed over its own
bytes fails closed at the fresh clock — the three-gates-on
recommended receiver path, shown instead of only asserted by
the verifyPayoutWebhookStrict tests. — and a closing payout reference enforcement
segment that drives a dedicated task constructed with
`requirePayoutRef: true` to PAYOUT_PENDING under fixed
timestamps: its `PAYOUT_COMPLETE` without a `payoutRef`
is rejected with the pinned `payout reference required: …`
error and leaves state and history untouched, the same
dispatch with the pinned `payoutRef`
`xfer-demo-require-ref` then settles it and the
history's last entry carries that reference verbatim,
and a second dedicated task under the default (the
option unset) still settles without a reference — the
fail-fast settlement gate, shown instead of only
asserted by the requirePayoutRef tests. — and a closing payout amount
enforcement segment that drives a dedicated task under the default
(the option unset) still settling without an amount, while a second
dedicated task constructed with `requirePayoutAmount: true` is driven
to PAYOUT_PENDING and its amount-less `PAYOUT_COMPLETE` is rejected
with the pinned `payout amount required: …` error leaving state and
history untouched; a snapshot round-trip keeps the gate (the restored
task rejects an amount-less completion the same way) and the restored
task then settles with the pinned `payoutAmount` 250 — the fail-fast
settlement gate, shown instead of only asserted by the
requirePayoutAmount tests. — and a closing actor attribution
enforcement segment that drives a dedicated task under the default
(the option unset) still publishing without an actor, while a second
dedicated task constructed with `requireActor: true` rejects an
actor-less PUBLISH with the pinned `actor required: …` error leaving
state and history untouched; the same dispatch with actor "researcher"
then succeeds, and a snapshot round-trip keeps the gate (the restored
task rejects an actor-less ACCEPT the same way) before accepting one
with actor "contributor" — the fail-fast audit-attribution gate, shown
instead of only asserted by the requireActor tests. — and a closing dispatch
idempotency key segment that dispatches a dedicated
task under fixed timestamps with pinned
`idempotencyKey`s: the same key sent twice for the
same event appends a single history entry and
notifies its listener once, after the task moves on
a retry under the old key still dedupes for the stale
original event, returning the current state without
throwing `invalid transition`, while the same key
under a different event is rejected with the pinned
`dispatch conflict: idempotency key … was already used
for …` error — the key is bound to the dispatch it
first executed — a second dedicated task first fails
a dispatch under a pinned key (an illegal transition),
which consumes nothing, so the corrected dispatch under
the same key then succeeds, and a final dispatch with
no key at all appends normally — the retry-safety valve,
shown instead of only asserted by the idempotency key
tests.

The package entry point is declared in `package.json` via an `exports` map
(`.` → `dist/src/index.js`, types `dist/src/index.d.ts`); `main`/`types` are
kept pointing at the same files for older resolvers.

## Quickstart

```ts
import { TaskLifecycle } from "./dist/src/index.js";

const task = new TaskLifecycle("task-042");
task.dispatch("PUBLISH", { actor: "researcher" });
task.dispatch("ACCEPT", { actor: "contributor" });
task.dispatch("START_CAPTURE", { actor: "contributor" });
task.dispatch("SUBMIT", { actor: "contributor" });
task.dispatch("BEGIN_REVIEW", { actor: "reviewer" });
task.dispatch("APPROVE", { actor: "reviewer", note: "meets rubric" });
task.dispatch("REQUEST_PAYOUT", { actor: "contributor" });
task.dispatch("PAYOUT_COMPLETE", { actor: "system" });
console.log(task.state); // PAID
```

## State machine

The diagram below is generated from the `transitionTable()` single source of
truth — regenerate it any time with `npm run diagram` (prints the block to
stdout; `node dist/src/diagram.js --check` exits 1 if the README copy
drifts; `--write <file>` writes bare mermaid source for standalone `.mmd`
use). `test/stateDiagram.test.ts` and `test/diagram.test.ts` fail the build
if the README copy or any rendered edge ever drifts from `transition()`
behavior.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> DRAFT
    DRAFT --> OPEN : PUBLISH
    OPEN --> ACCEPTED : ACCEPT
    OPEN --> EXPIRED : EXPIRE
    ACCEPTED --> CAPTURING : START_CAPTURE
    ACCEPTED --> ABANDONED : ABANDON
    ACCEPTED --> EXPIRED : EXPIRE
    CAPTURING --> SUBMITTED : SUBMIT
    CAPTURING --> ABANDONED : ABANDON
    CAPTURING --> EXPIRED : EXPIRE
    SUBMITTED --> IN_REVIEW : BEGIN_REVIEW
    SUBMITTED --> EXPIRED : EXPIRE
    IN_REVIEW --> APPROVED : APPROVE
    IN_REVIEW --> REJECTED : REJECT
    IN_REVIEW --> EXPIRED : EXPIRE
    APPROVED --> PAYOUT_PENDING : REQUEST_PAYOUT
    APPROVED --> EXPIRED : EXPIRE
    PAYOUT_PENDING --> PAID : PAYOUT_COMPLETE
    PAYOUT_PENDING --> PAYOUT_PENDING : PARTIAL_PAYOUT
    PAYOUT_PENDING --> EXPIRED : EXPIRE
    REJECTED --> DISPUTED : DISPUTE
    REJECTED --> CAPTURING : RESUBMIT
    DISPUTED --> APPROVED : ARBITRATE_APPROVE
    DISPUTED --> REJECTED : ARBITRATE_REJECT
    DISPUTED --> SPLIT_SETTLED : ARBITRATE_SPLIT
```

### Transition table

Callers building their own diagram, audit view, or UI gating should read
the table from code instead of copying the diagram above:
`transitionTable()` returns every legal edge as a `TransitionEdge[]`
(24 edges today), and `TransitionEdge` is the plain-data shape of one
edge:

| Field | Type | Meaning |
| --- | --- | --- |
| `from` | `TaskState` | State before the dispatch. |
| `event` | `TaskEvent` | The event that takes the task along this edge. |
| `to` | `TaskState` | State after the dispatch: `transition(from, event)` returns exactly this value, and `event` appears in `allowedEvents(from)`. |

All three fields are always present; an edge carries no optional fields
and no methods. Self-loops are ordinary edges with `from === to` (today
exactly one: `PARTIAL_PAYOUT` from `PAYOUT_PENDING`, one installment out
while the task stays open for the next). An edge existing means the
state/event pair is legal — dispatch-level payload rules (amounts,
budgets, evidence, role policy) can still reject a particular dispatch
along a legal edge, so the table answers "may this event fire from this
state", not "will this exact call succeed".

Ordering is declaration order, and it is part of the contract: states
appear in the order they are declared in the table (`DRAFT`, `OPEN`,
`ACCEPTED`, `CAPTURING`, `SUBMITTED`, `IN_REVIEW`, `APPROVED`,
`PAYOUT_PENDING`, then `REJECTED` and `DISPUTED`; the four terminal
states `PAID`, `SPLIT_SETTLED`, `ABANDONED`, and `EXPIRED` contribute
no edges), and within a state its events appear in declaration order.
`allowedEvents(state)` returns exactly the events of the edges with
that `from`, in the same order. Each call builds a fresh array of fresh
edge objects, so mutating a returned table cannot affect the machine —
the underlying table itself is module-private and is not exported.

One table drives everything, which is what keeps the diagram honest:
`transition()`, `allowedEvents()`, `transitionTable()`, and
`stateDiagram()` all read the same declaration, so the rendered diagram
cannot drift from dispatch legality. `stateDiagram()` emits a
`direction LR` header, opens with the first declared state as the start
state (`[*] --> DRAFT`), and then one line per edge
(`from --> to : event`), all in declaration order; terminal states get
no closing lines — they simply never appear as a `from`.

For tooling that wants the table as data, `transitionTableJson()`
serializes the same edges as canonical JSON (2-space indent, keys in
`from`/`event`/`to` order, trailing newline). The committed snapshot at
`test/__snapshots__/transitionTable.snapshot.json` pins that output, so
any table change shows up as a snapshot diff in review
(`test/transitionSnapshot.test.ts` fails until the snapshot is
regenerated).

```ts
import { transitionTable } from "dataquest-task-lifecycle";

// Every event that can fire from PAYOUT_PENDING, in declaration order:
const payoutEvents = transitionTable()
  .filter((edge) => edge.from === "PAYOUT_PENDING")
  .map((edge) => edge.event);
// ["PAYOUT_COMPLETE", "PARTIAL_PAYOUT", "EXPIRE"]
```

### Core types

The three exported core types in `src/taskLifecycle.ts` (re-exported from
the package entry) are the vocabulary every other API speaks. TypeScript
callers should not need to read the source to learn their shapes:

| Type | Shape | Notes |
| --- | --- | --- |
| `TaskState` | String union: `"DRAFT" \| "OPEN" \| "ACCEPTED" \| "CAPTURING" \| "SUBMITTED" \| "IN_REVIEW" \| "APPROVED" \| "PAYOUT_PENDING" \| "PAID" \| "REJECTED" \| "DISPUTED" \| "SPLIT_SETTLED" \| "ABANDONED" \| "EXPIRED"` | The task's lifecycle position. `PAID`, `SPLIT_SETTLED`, `ABANDONED`, and `EXPIRED` are terminal (no outgoing edges; see `isTerminal(state)`). A new task starts at `DRAFT`. One self-loop exists: `PARTIAL_PAYOUT` from `PAYOUT_PENDING` (one installment out, the task stays open for the next). |
| `TaskLifecycleOptions` | Object interface, every field optional (field table below) | Constructor configuration: `new TaskLifecycle(id, options?)`. Unknown keys fail closed (`invalid option: unknown field "<name>"`), so a typo'd budget or gate can never silently parse as "off". The same options re-attach on `fromJSON()` / `fromHistory()` restores. |
| `DispatchOptions` | Object interface, every field optional (field table below) | Per-dispatch payload: `dispatch(event, options?)`. Unknown keys fail closed (`invalid dispatch options: unknown option "<key>"`) before any field is read, so a typo'd key can never silently drop a guard it was meant to set. |

`TaskLifecycleOptions` fields, in declaration order. Every field is
optional; an invalid value throws `invalid option: …` at construction:

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `maxResubmits` | `number` | `Infinity` (unlimited) | Cap on `RESUBMIT` dispatches — a retry budget. Must be a non-negative integer or `Infinity`. The used count is derived from the history, so it survives snapshot round-trips; only a finite budget is stored in the snapshot envelope. |
| `maxDisputes` | `number` | `Infinity` (unlimited) | Cap on `DISPUTE` appeal rounds, under the same rules as `maxResubmits`. |
| `maxVisitsByState` | `Partial<Record<TaskState, number>>` | Omitted (check disabled) | Per-state visit budget: caps how many times the task may ENTER each listed state (the initial state counts as one visit, plus one per history entry landing in it). Each budget must be a positive integer; states absent from the map are unlimited. |
| `rolePolicy` | `RolePolicy` (`Partial<Record<TaskEvent, string[]>>`) | Omitted (check disabled) | Event-level RBAC: an event listed here requires a dispatch `actor` exactly matching one of its names; unlisted events are unrestricted. A caller-supplied allowlist, not identity verification. |
| `requirePayoutRef` | `boolean` | `false` | When `true`, `PAYOUT_COMPLETE` without a `payoutRef` throws `payout reference required: …` and appends nothing. Written into the snapshot envelope only when enabled. |
| `requirePayoutAmount` | `boolean` | `false` | When `true`, `PAYOUT_COMPLETE` without a `payoutAmount` throws `payout amount required: …`. Presence only — a present amount still passes the usual amount validation, and `0` is a legal amount. |
| `requireExactPayout` | `boolean` | `false` | When `true`, a `PAYOUT_COMPLETE` whose settled amount differs from the last `ACCEPT` quote throws `payout amount mismatch: …`, compared in integer minor units. With installments the compared amount is cumulative, and an installment that would overshoot the quote is refused. No quote on record means nothing to compare, so the dispatch passes. |
| `maxPayoutAmount` | `number` | Unset (uncapped) | Cap on the settled amount a `PAYOUT_COMPLETE` may carry; exactly at the cap passes, and installments count cumulatively so splitting cannot smuggle past it. Must be a positive finite number with at most 2 decimal places. Constrains only the settled amount, never the quote. |
| `requireActor` | `boolean` | `false` | When `true`, every dispatch without an `actor` throws `actor required: …`. Complements `rolePolicy`: the policy constrains the events it lists, this gate constrains all of them. |
| `requireArbitrationEvidence` | `boolean` | `false` | When `true`, `ARBITRATE_APPROVE` / `ARBITRATE_REJECT` / `ARBITRATE_SPLIT` without an `evidence` reference throw `arbitration evidence required: …`. Pure instance configuration: never written into the snapshot, so a restored task must re-enable it explicitly. |
| `idempotencyKeys` | `string[]` | Omitted (none seeded) | Already-consumed dispatch idempotency keys to seed the task with — the re-attachment path for `fromHistory()`, whose audit log cannot carry the key set. Each key must be a non-empty string of at most `MAX_IDEMPOTENCY_KEY_LENGTH` (256) characters; duplicates are deduped. Seeded keys keep the legacy any-event no-op. |
| `idempotencyKeyFingerprints` | `Record<string, IdempotencyFingerprint>` | Omitted | The fingerprint each seeded key was consumed with (`{ event, actor?, payoutRef?, payoutAmount?, quotedAmount?, evidence?, splitCents? }`), preserving the key-to-dispatch binding across a history-only rebuild. Every record key must already be present in `idempotencyKeys`; a fingerprint for a never-consumed key is rejected, fail-closed. |
| `auditSecret` | `AuditSecret` (`string \| Buffer`) | `undefined` (unkeyed chain) | Upgrades the audit-history hash chain from plain SHA-256 to HMAC-SHA256. Must be non-empty when set. Never written into the snapshot, so a restored keyed task must be given it again. |
| `slaDeadlines` | `Partial<Record<TaskState, Date \| string>>` | Omitted (no deadlines) | Per-state advisory SLA deadlines attached at construction, stored canonical-ISO exactly like `setSlaDeadline`. Unlike `auditSecret` they ARE written into the `toJSON()` snapshot, so a snapshot restore recovers them without this option; a history-only rebuild needs them passed here. Deadlines never move the task — expiry still requires an explicit `EXPIRE` dispatch. |

`DispatchOptions` fields, in declaration order. Every field is optional;
an invalid value throws `invalid dispatch options: …` up front, before
anything mutates:

| Field | Type | Meaning |
| --- | --- | --- |
| `actor` | `string` | Who performed the dispatch (a role name, a username, `system`), at most `MAX_ACTOR_LENGTH` (256) characters, recorded on the audit entry. Required when the task has `requireActor` on, or when `rolePolicy` lists the event (then it must match a listed name). |
| `note` | `string` | Human-readable annotation recorded on the entry, at most `MAX_NOTE_LENGTH` (32,768) characters. An annotation, not payment identity: excluded from the idempotency fingerprint. |
| `at` | `string` | Canonical ISO-8601 timestamp for the entry; must not be earlier than the previous entry's `at`. Defaults to the current time. Exists for deterministic audit tests; excluded from the idempotency fingerprint, so a legitimate retry may carry a fresh timestamp. |
| `payoutRef` | `string` | External payment reference (payout batch id, transfer id) for settlement reconciliation, at most `MAX_PAYOUT_REF_LENGTH` (256) characters. Conventionally attached to `REQUEST_PAYOUT` / `PAYOUT_COMPLETE` entries. |
| `payoutAmount` | `number` | Actual settled amount recorded on the entry. Must be a finite number ≥ 0 with at most 2 decimal places (exactly representable in integer minor units). On `PARTIAL_PAYOUT` it is mandatory and must be greater than 0; the settlement readers sum every installment plus the final `PAYOUT_COMPLETE` amount as the cumulative settled amount. |
| `quotedAmount` | `number` | Quoted (owed) amount recorded on the entry, under the same validation as `payoutAmount`. Conventionally attached to `ACCEPT`, the moment the price is agreed. |
| `evidence` | `string` | Reference to the evidence behind an arbitration decision. Accepted only on `ARBITRATE_APPROVE` / `ARBITRATE_REJECT` / `ARBITRATE_SPLIT` — any other event carrying it throws. Must be a non-empty string of at most `MAX_EVIDENCE_LENGTH` (32,768) characters. |
| `splitCents` | `ArbitrationSplitCents` (`{ workerCents: number, refundCents: number }`) | Arbitrated split of the still-payable quote, in whole integer cents. Accepted only on `ARBITRATE_SPLIT`, and required there. Both shares must be safe non-negative integers summing exactly to the last `ACCEPT` quote, compared in `BigInt`; either share may be zero. The object is copied on dispatch. |
| `idempotencyKey` | `string` | Exactly-once dedupe key: a non-empty string of at most `MAX_IDEMPOTENCY_KEY_LENGTH` (256) characters. The dedupe check runs after option validation but before the transition, RBAC, and budget checks, and the key is recorded only when the dispatch actually succeeds — a failed dispatch consumes nothing, so fixing the call and retrying with the same key works. |
| `expectedSeq` | `number` | Optimistic-concurrency guard: the history length (last entry's `seq`; `0` when empty) the caller expects. Checked before every other dispatch validation, including the idempotency dedupe; a mismatch throws `dispatch conflict: expected seq <n> but task is at seq <m>` and changes nothing. Must be a non-negative integer. A single-process guard — cross-process writers still need compare-and-swap in the durable store. |

- `transition(state, event)` is a pure function; invalid transitions throw.
- `TaskLifecycle` wraps it with an append-only history: each entry has
  (seq, event, from → to, ISO timestamp), optional (actor, note,
  payoutRef, payoutAmount), and a `prevHash`/`hash` SHA-256 audit chain.
- `allowedEvents(state)` / `isTerminal(state)` helpers for UI gating.
  All three state helpers fail fast on an unknown state
  (`invalid transition:` / `invalid allowedEvents:` /
  `invalid isTerminal: unknown state …`); a mistyped state never
  silently reads as "no transition" / "no events" / "not terminal".
- Terminal states: `PAID`, `SPLIT_SETTLED`, `ABANDONED`, `EXPIRED`.
- `transitionTableJson()` exports the whole transition table as canonical
  JSON; `test/__snapshots__/transitionTable.snapshot.json` is the committed
  snapshot (`test/transitionSnapshot.test.ts` fails if the table ever
  changes without regenerating it).

## SLA deadlines

A state may carry an optional SLA deadline (`TaskLifecycle.setSlaDeadline`,
per-state, stored as normalized ISO). `isOverdue(task, now)` answers
"is the task past its deadline right now" — `false` when no deadline is
set, `false` in terminal states, and true at/after the deadline. An
invalid `now` (not a Date, or an invalid Date) throws
`invalid now: expected a valid Date` instead of silently answering
`false`: a broken watchdog clock must fail loudly, never report
"nothing overdue" (backlog #1334; the same guard covers
`expiredTasks`, the `overdue` axis of `tasksByFilters`, and
`expireOverdueTasks`).

Relationship to `EXPIRE`: the deadline is **advisory only** and never moves
the task by itself — there is no timer, no background scheduler. Expiry
stays an explicit `EXPIRE` event so it lands in the append-only history. The
intended wiring is a watchdog (cron, queue consumer) that polls
`isOverdue()` and dispatches `EXPIRE` itself, which is exactly what
`test/sla.test.ts` demonstrates in its last case.

Deadlines can also be attached at construction instead of one
`setSlaDeadline` call at a time:
`new TaskLifecycle(id, { slaDeadlines: { OPEN: "…", ACCEPTED: "…" } })`.
The option applies the same validation and canonical-ISO normalization
as `setSlaDeadline` — an unknown state or unparseable date throws at
construction and no task is created. `getSlaDeadline` and
`clearSlaDeadline` apply the same unknown-state gate: a misspelled
state throws `invalid SLA deadline: unknown state …` instead of
returning `undefined` or silently doing nothing (only the no-argument
`clearSlaDeadline()` clears every state). It is also how a history-only
rebuild re-attaches deadlines: the audit log itself carries none, so
`fromHistory(id, history, { slaDeadlines })` passes the option through
the constructor (see "Replay" below); a snapshot restore does not need
it, because `toJSON()` already carries `slaDeadlines`.

For batch polling there is a dedicated helper — `expiredTasks(tasks, now)`
returns the "non-terminal and past deadline" subset of a task list. It is a
pure filter (it never mutates or dispatches); the watchdog executor
`expireOverdueTasks(tasks, now)` does the dispatch for you, one line:

The "warn before it is too late" counterpart is
`tasksApproachingDeadline(tasks, withinMs, now)` — it returns the
non-terminal tasks whose current-state SLA deadline falls inside the
half-open window `(now, now + withinMs]`. A task already past its
deadline is never reported here (that is `expiredTasks`' job, so no task
is reported twice), and a deadline landing exactly on `now + withinMs`
counts as "within". Tasks with no deadline for their current state and
terminal tasks are never selected; an invalid `withinMs` (negative,
non-finite, non-number) fails fast instead of silently returning an
empty list. Like `expiredTasks`, it is a pure filter — a watchdog uses
it to nudge or reassign before the deadline passes, not to expire.

The scheduler counterpart is `nextSlaDeadline(tasks, now)` — it returns
the single task whose current-state SLA deadline comes next, as
`{ task, deadline }` (the deadline is the canonical ISO string), or
`undefined` when no task qualifies. Only non-terminal tasks with a
deadline on their current state, strictly after `now`, are candidates:
a deadline exactly at `now` is overdue (that is `expiredTasks`' job),
a terminal task's deadline never counts, and a deadline set for a state
the task has already left is ignored. Ties keep input order, so
repeated polls over an unchanged batch are stable. It is pure — it
never dispatches — so a scheduler uses it to pick the next wake-up
time and still expires through `expireOverdueTasks()` when that time
arrives; an invalid `now` fails fast.

#### Scheduler result type

`nextSlaDeadline` returns `NextSlaDeadline | undefined`. The result
type has exactly two fields:

| Field | Type | Semantics |
| --- | --- | --- |
| `task` | `TaskLifecycle` | The winning task — the same object from the input array, not a copy, so the caller can act on it directly (for example, pass it to `expireOverdueTasks()` when the deadline arrives). |
| `deadline` | `string` | The canonical ISO deadline attached to `task`'s current state, exactly as `getSlaDeadline(task.state)` stores it. There is no `state` field: the state is implicitly `task.state` at scan time (contrast `NextTaskDeadline` below, which names the state because it may differ from the task's current one). |

`undefined` means no task qualifies: the input was empty, no
non-terminal task carries a deadline on its current state, or every
such deadline is at or before `now`. The three exclusions are the
point of the helper — a deadline set for a state the task has already
left does not count, a terminal task's deadline does not count, and
an already-overdue deadline does not count (a deadline exactly at
`now` is overdue). Ties keep input order: when two tasks share the
earliest deadline, the first in the input array wins. The division of
labor across the watchdog family is: `expiredTasks()` answers "past
deadline", `tasksApproachingDeadline()` answers "inside a warning
window", and `nextSlaDeadline()` answers "when do I wake up next".
Fail-fast guards: a non-array batch or a non-`TaskLifecycle` entry
throws `invalid nextSlaDeadline: …` naming the offending index,
before the `now` check; an invalid `now` (not a Date, or an invalid
Date) throws `invalid now: expected a valid Date` instead of
silently returning `undefined`.

The whole-map counterpart is `nextTaskDeadline(tasks, now)` — it
returns the single earliest SLA deadline anywhere in any task's
per-state SLA map, as `{ task, state, deadline }`, or `undefined`
when no task qualifies. It scans every non-terminal state's deadline
in each task's map, so the winning `state` may be the task's current
state, a state it has not reached yet (a planned SLA for a later
step), or a state it already left (the map is caller-managed planning
data, so a stale entry still counts here — clear it with
`clearSlaDeadline` when it no longer applies). A deadline attached
to a terminal state (`PAID`/`ABANDONED`/`EXPIRED`) never counts, and
neither does a deadline at or before `now`. Ties keep input order
across tasks (and transition-table declaration order within one
task). Use `nextSlaDeadline` when you want only the deadline that
binds right now; use `nextTaskDeadline` when you want the earliest
date attached to a task in any state. Like its sibling it is pure
and fails fast on an invalid `now`.

```ts
import { expireOverdueTasks, TaskLifecycle } from "./src/index.js";

const tasks: TaskLifecycle[] = loadTasks(); // your store
const outcomes = expireOverdueTasks(tasks); // [{ task, expired: true, entry }, …]
// { task, expired: false, error } — see below
```

Successful outcomes also carry `entry` — a frozen, detached copy of the
EXPIRE audit entry the dispatch just appended (`event: "EXPIRE"`,
`from`, `to`, `seq`, `at`, …). It is there so an SLA operations report
can cite the outcome per task without re-reading `task.history`
(which task expired, from which state, at which timestamp); failed
dispatches omit the field entirely, so the `{ task, expired: false, error }`
failure shape is unchanged and backward compatible.

The executor takes an optional third argument, `at` — a `Date` or a
canonical ISO-8601 string — that pins the EXPIRE audit entry's
timestamp: `expireOverdueTasks(tasks, now, at)`. A caller replaying a
fixed screening instant gets deterministic watchdog entries instead of
wall-clock stamps. Omitted, the pin stays the screening `now` (the
#552 semantic, mirrored from escrow's `expireOverdueEscrows`): every
EXPIRE entry in the batch carries the same timestamp as the screening
decision, so two runs over the same batch at the same `now` produce
byte-identical histories. An `at` earlier than a task's last history
entry trips dispatch's non-decreasing-timestamp check and lands as a
per-task `{ expired: false, error }` — the batch continues — and the
same applies to an unpinned screening `now` that predates a task's
last entry. An invalid `at`
(a non-Date/non-string value, an invalid Date, a non-canonical
string) throws `invalid at: …` before any task is screened or
dispatched, so a bad pin can never half-stamp a batch. An invalid
`now` (not a Date, or an invalid Date) throws
`invalid now: expected a valid Date` before any task is screened or
dispatched (backlog #1334, overturning #1248's silent-empty decision
to align with escrow #1259): a broken watchdog clock fails loudly
instead of silently screening an empty batch as "nothing overdue".

For rehearsing a batch before expiring it for real, pass
`{ dryRun: true }` as a fourth argument:
`expireOverdueTasks(tasks, now, at, { dryRun: true })`. The executor
screens the same set in the same order but dispatches nothing — no
state change, no history append, no subscription notification — and
each result carries `wouldExpire` (true exactly when the live run
would have expired that task) and, when false, either the same-wording
`error` the live run would have reported (a backdated `at` pin, or a
`rolePolicy` that does not admit `system`) or `unexpirable: true`
when the task's state has no `EXPIRE` edge — the live run classifies
those the same way, with no error;
`expired` is false throughout and `entry` is never present. The
clock check reads the resolved audit timestamp — the `at` pin when
given, else the screening `now` — so the prediction and the live
run agree even when the screening instant predates a task's last
entry. Illegal options throw
`invalid expireOverdueTasks options: …` fail-fast, before any
screening.

`ExpireOverdueTasksOptions` (`src/taskLifecycle.ts`, re-exported
from the package entry) is that optional fourth argument —
`expireOverdueTasks(tasks, now, at, opts)`. It has exactly one
field, and an omitted `opts`, an empty object, `{ dryRun: undefined }`,
and `{ dryRun: false }` all behave identically (the live run):

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `dryRun` | `boolean` | `false` | Rehearse instead of expiring. With `true`, the executor screens the same overdue set in the same batch order but dispatches nothing: no state change, no history append, no subscription notification. Each result carries `wouldExpire` — true exactly when the live run would have expired that task (an `EXPIRE` edge is legal from its current state, the resolved audit timestamp is not earlier than its last history entry, and the `system` actor passes its `rolePolicy` when the policy lists `EXPIRE`) — and, when false, either the same-wording `error` the live run would have reported or `unexpirable: true` when the task's state has no `EXPIRE` edge. `expired` is false throughout a dry run and `entry` is never present. A non-boolean `dryRun` throws `invalid expireOverdueTasks options: dryRun must be a boolean, got …` (the value rendered with `JSON.stringify`, so a `BigInt` or circular `dryRun` value surfaces as that serializer's bare `TypeError` instead of the named error — pass a real boolean). |

Unknown `opts` keys are ignored — this options type has no
unknown-key gate — so a misspelled key such as `dryrun` silently
runs live; check the spelling against the table. The audit-timestamp
pin is deliberately **not** a field of this type: it is the
executor's positional third argument, `at` (a `Date` normalized
with `toISOString()`, or a canonical ISO-8601 string; omitted, the
pin stays the screening `now`). That is the one structural
difference from the sibling escrow executor, whose
`ExpireOverdueEscrowsOptions` carries both `dryRun` and `at` in a
single third argument; the pin semantics themselves — the #552
rule, the no-backward-clock per-task failure, fail-fast validation
in a dry run too — are the same on both sides. An `at` key placed
inside this `opts` object is just another ignored unknown key: the
batch still stamps the screening `now`.

Four reading rules complete the contract. Validation runs in a
fixed order and any throw leaves every task untouched: the `opts`
shape first (a `null`, array, or non-object `opts` throws
`invalid expireOverdueTasks options: opts must be an object`, then
the `dryRun` boolean check), then the `at` pin (`invalid at: …`),
then screening — the batch guard (`invalid expiredTasks: …` for a
non-array batch or a non-`TaskLifecycle` entry) before the clock
check (`invalid now: expected a valid Date`, which fires even for
an empty batch). The escrow counterpart validates its clock before
its pin; here a bad pin is reported before a bad batch, and a bad
batch before a bad clock. The result shapes are disjoint by mode:
a dry-run result always carries `wouldExpire` and never `entry`,
while a live result never carries `wouldExpire` — it reports
`{ task, expired: true, entry }` on success, `{ task, expired:
false, unexpirable: true }` for a task whose state has no `EXPIRE`
edge, and `{ task, expired: false, error }` for an attempted
expiry that failed. The dry run predicts in a fixed check order —
audit clock first, then edge legality, then the `system` actor's
RBAC standing — which agrees with the live outcome on whether the
task expires, with one reporting divergence worth knowing: a
backdated pin on an unexpirable task (say an overdue REJECTED task
whose last entry postdates the pin) predicts `wouldExpire: false`
with the clock `error`, because the predictor's clock check runs
first, while the live run reports the same task as
`unexpirable: true` with no error, because its failure path
classifies by edge presence. Both leave the task untouched and
agree it will not expire; they differ only in which reason is
reported, so a rehearsal that flags a clock error on a stuck task
is telling you to fix the pin before the next live run, not that
the live run would have failed differently. And a dry run
leaves no residue: the same batch can immediately be expired for
real, and an empty batch (or one with nothing overdue) returns
`[]` in both modes.

```ts
import { expireOverdueTasks, TaskLifecycle } from "./src/index.js";
import type { ExpireOverdueTasksOptions } from "./src/index.js";

const tasks: TaskLifecycle[] = loadTasks(); // your store
const now = new Date("2026-06-01T00:00:00.000Z"); // pin the screening clock

// Rehearse first: same selection, nothing dispatched.
const rehearsalOpts: ExpireOverdueTasksOptions = { dryRun: true };
const rehearsal = expireOverdueTasks(tasks, now, undefined, rehearsalOpts);
// rehearsal: [{ task, expired: false, wouldExpire: true }, …]
const stuck = rehearsal.filter((r) => r.unexpirable); // route to a human

// Then expire for real; every EXPIRE entry is stamped with `now`
// (or with the positional `at` pin, when one is given).
const outcomes = expireOverdueTasks(tasks, now);
const expired = outcomes.filter((r) => r.expired).length;
```

Every successful EXPIRE dispatch is signed with the `system` actor —
the same attribution `actOnStaleTasks` uses for its default ABANDON
action — so a watchdog-driven expiry stays distinguishable from a
human one in the append-only history.

Why the executor exists instead of a hand-written loop: `expiredTasks()`
only checks the deadline and the terminal flag, but `EXPIRE` is **not** a
legal event from every non-terminal state — the transition table has
`EXPIRE` edges on every non-terminal state except DRAFT, REJECTED and
DISPUTED (backlog #1428 added them on IN_REVIEW, APPROVED and
PAYOUT_PENDING, which used to be unexpirable). An overdue REJECTED task
(or a deadline set on DISPUTED, or an overdue DRAFT — the other states
without the edge) makes `task.dispatch("EXPIRE")` throw
`invalid transition: EXPIRE from REJECTED`, aborting a naive
`for (const task of expiredTasks(tasks)) task.dispatch("EXPIRE")` loop on
the first such task. `expireOverdueTasks` instead classifies those tasks
as `{ task, expired: false, unexpirable: true }` — no error, no dispatch
attempted, the task untouched — and keeps going, so one unexpirable
task never blocks the rest of the batch. The two outcomes are distinct
on purpose: `error` means the expiry was attempted and failed (a
backdated `at` pin, or a `rolePolicy` that does not admit `system`);
`unexpirable` means the task can never expire from its current state
and belongs with a human, not in a retry queue. The batch selector for
exactly those tasks is `stuckTasks(tasks, now)` — overdue, non-terminal,
no `EXPIRE` edge, read off the transition table — so `stuckTasks` plus
the expirable overdue set partitions `expiredTasks` with no overlap and
no gap. Only overdue (non-terminal, past deadline) tasks are attempted;
nothing auto-migrates, every expiry is an explicit dispatch that lands
in the append-only history.

A related but distinct screening is `staleTasks(tasks, maxAgeByState, now)`
— it finds tasks stuck in their *current* non-terminal state longer than a
per-state budget, measured from the last history entry's timestamp. That is
the watchdog for "nobody picked up this OPEN task in a month" or "this
review has been pending a week", as opposed to "this task passed an absolute
deadline". Terminal states and states with no configured budget are never
selected; the helper is pure (never mutates or dispatches), and invalid
budget configuration fails fast with `invalid maxAgeByState: …`:

```ts
import { staleTasks, TaskLifecycle } from "./src/index.js";

const tasks: TaskLifecycle[] = loadTasks(); // your store
const stale = staleTasks(tasks, {
  IN_REVIEW: 7 * 24 * 3600_000, // a week
  OPEN: 30 * 24 * 3600_000,    // a month
});
```

For acting on that list there is a dedicated executor —
`actOnStaleTasks(tasks, action, maxAgeByState, now)` — which runs an
action per stale task and reports `{ task, acted, error?, entry? }`
per task. A successful outcome carries `entry` — a frozen, detached
copy of the audit entry the action appended — when the action actually
grew the history (the default ABANDON dispatch does); a notify-only
action appends nothing, so its successful outcomes omit `entry`, and
failed actions omit it as well. A stale-patrol report can therefore
cite the entry (task, from/to state, timestamp) without re-reading
`task.history`, mirroring what `expireOverdueTasks` already does for
`ExpireOverdueResult`:

```ts
import { actOnStaleTasks, TaskLifecycle } from "./src/index.js";

const tasks: TaskLifecycle[] = loadTasks(); // your store
const budgets = {
  IN_REVIEW: 7 * 24 * 3600_000, // a week
  OPEN: 30 * 24 * 3600_000,    // a month
};
// action omitted (undefined): the default dispatch("ABANDON", { actor: "system" })
const outcomes = actOnStaleTasks(tasks, undefined, budgets);
// pin the default action's audit timestamp as well — a Date or a
// canonical ISO-8601 string; omitted, the pin stays the screening
// `now` (the #552 semantic, mirrored from `expireOverdueTasks`),
// so a replay at a fixed `now` stays deterministic with no pin at
// all. A custom action manages its own timestamps, so `at` is
// ignored when one is passed (it is still validated fail-fast).
// const outcomes = actOnStaleTasks(tasks, undefined, budgets, now, at);
// or a custom action, e.g. notify-only paging that never transitions:
// const outcomes = actOnStaleTasks(tasks, (t) => pageOnCall(t.id), budgets);
```

For rehearsing a sweep before acting on it for real, pass
`{ dryRun: true }` as a sixth argument:
`actOnStaleTasks(tasks, undefined, budgets, now, at, { dryRun: true })`.
The executor screens the same stale set, in the same order, but calls
the action for none of them — no state change, no history append, no
subscription notification — and returns `{ task, acted: false,
wouldAct: true }` per selected task. `wouldAct` answers only
"selected", never "would succeed": the default ABANDON dispatch is
illegal from SUBMITTED, IN_REVIEW and OPEN, and a custom action can
throw for its own reasons, so a dry run never predicts the outcome
of an action it did not run. The same batch can immediately be acted
on for real. `at` is still validated fail-fast in a dry run, and
illegal options throw `invalid actOnStaleTasks options: …` before any
screening. This mirrors the sibling escrow `actOnStaleEscrows`
dry-run port — same trailing `opts`, same `wouldAct` semantics.

The stale-action types (`src/taskLifecycle.ts`, re-exported from the
package entry) are the callback contract of that executor. The action
type is `StaleTaskAction = (task: TaskLifecycle) => void`: the executor
calls it once per selected task, in batch order, with exactly one
argument — there is no context argument (unlike the escrow counterpart's
`{ at }` context; here the timestamp pin is the executor's own positional
`at`, below).

`StaleTaskAction` has one parameter and no meaningful return:

| Part | Type | Meaning |
| --- | --- | --- |
| `task` parameter | `TaskLifecycle` | The stale task itself — the same object as in the batch, not a copy — in its current state, with its history readable as usual. Only selected tasks are ever passed: non-stale and terminal tasks produce no call and no result entry. |
| Return value | `void` | Ignored. The contract is synchronous (below): the executor reads the outcome off the task's history growth as soon as the call returns, so a returned value — including a promise — changes nothing about the result. |
| Omitted action | `undefined` | Not part of the type, but the executor's other form: passing `undefined` selects the default action, `task.dispatch("ABANDON", { actor: "system", at: <pin> })`. `ABANDON` edges exist only on ACCEPTED and CAPTURING, so the default fails per task on a stale SUBMITTED, IN_REVIEW or OPEN task. Anything else that is not a function — `null` included — throws `invalid action: expected a function (task) => void` before any task is touched. |

The pin the default action stamps is the executor's positional `at`
argument (`actOnStaleTasks(tasks, action, maxAgeByState, now, at,
opts)`) — deliberately not a field of `ActOnStaleTasksOptions`, where
the escrow counterpart keeps its pin. A `Date` is normalized with
`toISOString()`; a string must already be canonical ISO-8601 under the
round-trip rule (`new Date(Date.parse(at)).toISOString() === at`, so
milliseconds and a `Z` suffix are required — a date-only string, a
no-milliseconds string, and an offset form such as `+09:00` are all
rejected). Omitted, the pin stays the screening `now` rendered with
`toISOString()` — the same pin string on every entry in the batch, never
a fresh wall-clock read per dispatch — so a patrol screened at a fixed
`now` stamps that instant even when the run happens later; an explicit
pin wins when one is passed. The pin never affects screening: selection
is decided by `now` and the per-state budgets alone, so a future pin
does not make a fresh task stale, and a pin earlier than a task's last
history entry still selects the task and then lands as that task's
per-task failure (`invalid dispatch options: at … is earlier than the
previous entry's at …`) while the batch continues. A custom action
manages its own timestamps — the executor cannot stamp a dispatch it
does not make — so the pin is ignored when one is passed and a dispatch
the action makes with its own `at` is recorded as-is; the pin is still
validated fail-fast either way, so a bad pin is never silently accepted.

`ActOnStaleTasksOptions` is the optional sixth argument. It has exactly
one field, and an omitted `opts`, an empty object, `{ dryRun: undefined }`,
and `{ dryRun: false }` all behave identically:

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `dryRun` | `boolean` | `false` | Rehearse instead of acting. With `true`, the executor screens the same stale set in the same batch order but calls the action for none of them: no dispatch, no history append, no subscription notification. Each result is exactly `{ task, acted: false, wouldAct: true }` — `error` and `entry` are never present on a dry-run result. `wouldAct` answers only "this task is in the stale selection", never "the action would succeed": a stale SUBMITTED task rehearses as `wouldAct: true` even for the default ABANDON action that the live run then reports as failed, because SUBMITTED has no `ABANDON` edge. A non-boolean `dryRun` throws `invalid actOnStaleTasks options: dryRun must be a boolean, got …` (the value rendered with `JSON.stringify`, so a `BigInt` or circular `dryRun` value surfaces as that serializer's bare `TypeError` instead of the named error — pass a real boolean). |

Unknown `opts` keys are ignored — this options type has no unknown-key
gate — so a misspelled key such as `dryrun` silently runs live; check
the spelling against the table.

Four reading rules complete the contract. Validation runs in a fixed
order and any throw leaves every task untouched: the `opts` shape first
(a `null`, array, or non-object `opts` throws `invalid actOnStaleTasks
options: opts must be an object`), then the action, then the `at` pin
(`invalid at: …`), then screening — the batch, `maxAgeByState`, and
`now` checks of `staleTasks()`, in that order, with screening failures
reported under the `invalid staleTasks: …` / `invalid maxAgeByState: …`
wordings and an invalid `now` as `invalid now: expected a valid Date`,
never a bare `RangeError`. The action contract is synchronous: the
executor does not await a returned promise, so an `async` action is
reported `acted: true` immediately, a dispatch it performs after an
`await` is not captured in the result's `entry`, and a later rejection
surfaces as an unhandled rejection rather than being caught into
`error` — keep the action synchronous. A successful result carries
`entry` exactly when the action grew the task's history — a frozen,
detached copy of the appended audit entry, deep-equal to the task's last
history entry — so the default ABANDON dispatch and a dispatching custom
action report one, while a notify-only action's successes are exactly
`{ task, acted: true }`. And a throwing action is isolated per task: its
result is exactly `{ task, acted: false, error }` with `error` set to
the caught `Error`'s message (a non-`Error` throw is stringified), the
batch continues, and an action that dispatched and then threw keeps its
dispatch (there is no rollback) while its result still leaves `entry`
absent. An empty batch, or a batch with no stale tasks, returns `[]`
and calls nothing.

```ts
import { actOnStaleTasks, TaskLifecycle } from "./src/index.js";
import type { StaleTaskAction } from "./src/index.js";

const allTasks: TaskLifecycle[] = loadTasks(); // your store
const budgets = {
  ACCEPTED: 7 * 24 * 3600_000, // a week
  SUBMITTED: 7 * 24 * 3600_000, // a week
};
const now = new Date("2026-10-06T12:00:00.000Z"); // pin the screening clock

// Rehearse first: same selection, nothing called.
const rehearsal = actOnStaleTasks(allTasks, undefined, budgets, now, undefined, {
  dryRun: true,
});
// rehearsal: [{ task, acted: false, wouldAct: true }, …]

// Then act for real with the default ABANDON action; every ABANDON
// entry is stamped with `now` (or with the `at` pin, when one is given).
const results = actOnStaleTasks(allTasks, undefined, budgets, now);
const abandoned = results.filter((r) => r.acted).length;
const blocked = results.filter((r) => !r.acted); // e.g. SUBMITTED: no ABANDON edge

// Or a notify-only StaleTaskAction that pages instead of transitioning:
// its successes carry no `entry`, because nothing was appended.
const pageStale: StaleTaskAction = (task) => pageOnCall(task.id);
actOnStaleTasks(allTasks, pageStale, budgets, now);
```

Why the executor exists instead of a hand-written loop: `ABANDON` is
**not** a legal event from every non-terminal state — the transition
table only has `ABANDON` edges on ACCEPTED and CAPTURING. A stale
SUBMITTED, IN_REVIEW or OPEN task makes
`task.dispatch("ABANDON", …)` throw
`invalid transition: ABANDON from SUBMITTED`, aborting a naive
`for (const task of stale) task.dispatch("ABANDON", …)` loop on the
first such task and leaving the rest of the batch unprocessed.
`actOnStaleTasks` catches that error per task —
`{ task, acted: false, error: <message> }` — and keeps going.
Configuration (`maxAgeByState`, `now`, a non-function `action`) is
validated fail-fast before any action runs. The hand-written loop
remains the clearest statement of the semantics:

```ts
for (const task of stale) {
  task.dispatch("ABANDON", { actor: "system" }); // or page a human, not expire
}
```

## Persistence

A task can be exported to plain JSON and rebuilt later — no database
built in, you choose the store:

```ts
const task = new TaskLifecycle("task-042");
task.dispatch("PUBLISH", { actor: "researcher" });
task.setSlaDeadline("2026-12-01T00:00:00.000Z"); // advisory SLA deadline

// snapshot: { v, id, state, history, slaDeadlines, [maxResubmits],
//   [maxDisputes], [maxVisitsByState], [rolePolicy], [idempotencyKeys],
//   [requirePayoutRef], [requirePayoutAmount], [requireActor] } — plain JSON, no Maps, no class
//   instances. The bracketed fields appear only when the corresponding
//   option is configured (see TaskSnapshot). Also what
//   JSON.stringify(task) produces.
const snapshot = task.toJSON();
await db.save(snapshot);

// restore later, in another process:
const restored = TaskLifecycle.fromJSON(await db.load("task-042"));
restored.dispatch("ACCEPT"); // history continues at seq 3, no gaps
```

`TaskLifecycle.fromJSON()` is defensive by design: it validates the
untrusted snapshot against the same audit invariants the tests enforce —
seq restarts at 1 with no gaps, the from/to chain is continuous and starts
at `DRAFT`, every `(from, event) → to` edge is a legal transition, and
timestamps are canonical ISO-8601 and non-decreasing. SLA deadline strings
are normalized exactly like `setSlaDeadline` does. Malformed or
inconsistent input throws a specific `invalid snapshot: …` error instead
of producing a task with a broken audit trail. See
`test/serialization.test.ts` for the full checklist. The four
payout/actor gates (`requirePayoutRef`, `requirePayoutAmount`,
`requireExactPayout`, `requireActor`) travel in the snapshot too, but
only when enabled — a gate-off task's snapshot keeps its legacy shape,
a legacy snapshot without a gate field restores with that gate off,
and an explicit `fromJSON(snapshot, { requirePayoutRef: false })`
overrides the stored value in either direction; `diffTaskSnapshots`
reports a gate flip as `payoutRefGateChanged` /
`payoutAmountGateChanged` / `exactPayoutGateChanged` /
`actorGateChanged` (see "Snapshot diff types" below).

Snapshots carry a schema version: `toJSON()` always writes `v: 1` (the
exported `SNAPSHOT_VERSION` constant), and `fromJSON()` checks it before
any structural or hash-chain validation. A snapshot with no `v` is a
legacy pre-versioning snapshot and is still accepted, with state,
history, and SLA deadlines restored exactly as before; a snapshot
carrying any other `v` value (`2`, `"1"`, `null`, …) throws
`invalid snapshot: unsupported snapshot version …`, so a future format
change stays distinguishable from corruption. The parser is also
fail-closed about unknown fields, exactly like the sibling
`escrow-state-machine-ts` parser: a top-level field outside the
`toJSON()` shape throws `invalid snapshot: unknown field "<name>"`, and
a history-entry field outside `TaskHistoryEntry` throws
`invalid history: entry[i]: unknown field "<name>"` — both checked
before any field is consumed (the version gate still runs first), so a
typo like `deadlline` or `payoutAmout` fails loudly instead of quietly
dropping the SLA deadlines or payout amount it was meant to carry.
Snapshots produced by `toJSON()` always pass, and legacy snapshots
without `v` are unaffected.

Signed snapshots close the remaining gap: the hash chain covers
history entries only, so the snapshot-level fields (`state`,
`slaDeadlines`, `maxResubmits`, `maxDisputes`, `maxVisitsByState`,
`rolePolicy`, `idempotencyKeys`, `requirePayoutRef`,
`requirePayoutAmount`, `requireActor`) sit outside it — a rewritten
persisted file could push an SLA deadline back, loosen a budget or a
policy, drop a payout/actor gate, or clear consumed idempotency keys without breaking any
history link. `task.exportSignedSnapshot(secret)` wraps the snapshot
in `{ v: 1, snapshot, mac }` (HMAC-SHA256 over the canonical JSON of
the whole snapshot, same envelope shape as the sibling
escrow-state-machine-ts `Escrow` signed snapshot and this repo's
`PayoutEventDedupe` signed snapshot), and
`TaskLifecycle.restoreSignedSnapshot(envelope, secret, opts?)` (alias
`fromSignedSnapshot`) verifies the MAC in constant time before any
snapshot parsing — a tampered field, a wrong secret, or a smuggled
extra field fails closed with no task produced, and a MAC-valid
envelope whose snapshot is itself malformed still fails strict
snapshot validation. `opts.auditSecret` is handed through to
`fromJSON`, so a keyed history chain still needs its own key on
restore; the envelope secret need not equal the audit secret. The
secret is never written into the envelope, the MAC is integrity
protection only (not encryption), and the unsigned path is
unchanged — the two forms never accept each other, so a signed
restore cannot silently downgrade to trusted configuration. The
envelope can also carry an optional expiry:
`task.exportSignedSnapshot(secret, { expiresAt })` or
`{ maxAgeMs, now? }` writes a canonical ISO-8601 UTC `expiresAt`
into the envelope, covered by the MAC, and `restoreSignedSnapshot`
rejects an expired envelope (`now > Date.parse(expiresAt)`) before
any snapshot parsing — restoring at exactly `expiresAt` still
succeeds — with the restore clock injectable through `opts.now`;
an envelope without `expiresAt` never expires. The task-side
options type is `TaskLifecycleExportSignedSnapshotOptions` — the
twin of the payout stores' `SignedSnapshotExportOptions` (same
three fields and rules, its own resolver; the boundary is spelled
out under "Signing key and signed snapshot types" in the payout
webhooks section).

#### Restore signed snapshot option types

`TaskLifecycle.restoreSignedSnapshot(envelope, secret, opts?)` (alias
`fromSignedSnapshot`, same options) takes
`TaskLifecycleRestoreSignedSnapshotOptions`, which extends
`TaskLifecycleOptions` and adds one restore-only field, `now`. The
extension is wider than the restore path: `restoreSignedSnapshot`
strips `now`, then `fromJSON` builds its own constructor options from
the parsed snapshot, so only the fields below change the restored
task. Every other inherited field keeps the snapshot's value (or its
absence) on this path, however it is spelled in `opts`; the
construction-time meaning of those fields is documented with
`TaskLifecycleOptions` above and is not repeated here.

| Field | Type | Default | Restore reading |
| --- | --- | --- | --- |
| `now` | `number` | `Date.now()` | Clock override, milliseconds since the epoch, read only when the envelope carries `expiresAt`. The boundary is inclusive: `now > Date.parse(expiresAt)` throws `signed snapshot envelope expired at <expiresAt>`, restoring at exactly `expiresAt` succeeds, and a fractional reading half a millisecond past the boundary is already expired. Zero and negative finite readings are ordinary pre-boundary instants. A non-finite or non-number reading — `NaN`, infinities, a numeric string, a `Date`, a `BigInt`, or a clock *function* (the dedupe/outbox restore shape) — throws `invalid signed snapshot envelope: restore option now must be a finite number of milliseconds since the epoch`. A JavaScript caller's `null` coalesces to the real clock like an omitted value. On an envelope without `expiresAt` the clock is never read, so even `NaN` restores plainly. `now` is stripped before `fromJSON`; it is not a constructor option. |
| `auditSecret` | `string \| Buffer` | `undefined` | Re-verifies the history hash chain and re-attaches the keyed-chain secret, so later dispatches keep extending the keyed chain. A keyed chain restored without it, or with the wrong secret, fails as `invalid history: entry[0]: history hash chain is broken …`; an unkeyed chain restored with a secret fails the same way. An explicit `undefined` is an omission. Invalid values are named: a non-string/non-`Buffer` throws `invalid history: auditSecret must be a non-empty string or Buffer, got <typeof>`, and an empty string or empty `Buffer` throws `invalid history: auditSecret must not be empty …`. A `Buffer` secret is copied at restore, so mutating the caller's buffer afterwards cannot change what the restored task MACs with. The envelope secret and the audit secret stay independent. |
| `requirePayoutRef`, `requirePayoutAmount`, `requireExactPayout`, `requireActor` | `boolean` | the snapshot's gate | The four payout/actor gates are the only overridable configuration: an explicit non-`undefined` value wins over the snapshot's gate in either direction (`true` arms a gate the snapshot left off, `false` disarms a stored gate), while an explicit `undefined` counts as omitted and leaves the snapshot's gate standing. The restored task's `toJSON()` reflects the override. A non-boolean value — `null` included — throws the constructor's `invalid option: <field> must be a boolean, got <value>`. |
| `maxResubmits`, `maxDisputes`, `maxPayoutAmount`, `maxVisitsByState`, `rolePolicy`, `slaDeadlines`, `idempotencyKeys`, `idempotencyKeyFingerprints` | — | the snapshot | Inert on restore: budgets, visit caps, the role policy, SLA deadlines, and consumed idempotency keys (with their fingerprint bindings) always come from the snapshot, so a restore cannot silently re-budget, re-policy, move a deadline, or re-seed keys. Restore-side values are never validated either — a negative budget, a malformed policy, or a non-array key list restores exactly like a valid one, and a budgetless snapshot gains no budget from `opts`. |
| `requireArbitrationEvidence` | `boolean` | gate off | Inert, and doubly so: the gate is never written into the snapshot, and the signed restore does not re-attach it, so a restored task always arbitrates gate-off — passing `requireArbitrationEvidence: true` here still lets an evidence-less ruling through, and a non-boolean value is ignored like the other inert fields. Only the history-only rebuild (`fromHistory(id, history, { requireArbitrationEvidence: true })`) re-enables it. |
| any other key | — | ignored | Unknown option keys are silently ignored on this path: the constructor's unknown-option whitelist is never triggered, because `fromJSON` constructs its own options object. A misspelled `noww` therefore falls back to the real clock and a misspelled `maxResubmit` installs nothing — the opposite of the constructor and `fromHistory`, which both throw `invalid task options: unknown option "<key>"` (and reject `now` itself, which is not a constructor option). |

Four reading rules collect the rest of the contract:

- **Validation order is fixed**: the envelope secret first, then the
  envelope shape, then the MAC, then `now` validation and expiry,
  and only then snapshot parsing, the `auditSecret` chain check, and
  gate validation. A tampered snapshot or a tampered `expiresAt`
  therefore fails as a MAC mismatch before any clock complaint, an
  expired envelope throws before an invalid gate override, a wrong
  `auditSecret`, or a malformed snapshot is ever looked at, and at
  the boundary the gate validation is what throws.
- **The options object itself is loosely shaped**: omitted, `{}`,
  `null`, and even non-object values (a string, a number, an array)
  all restore plainly, and a frozen options object works because
  nothing is written back into it. Neither the caller's options nor
  the envelope is mutated, and a failed expired attempt consumes
  nothing — the same envelope still restores at the boundary
  afterwards.
- **The restored task is a fresh instance**: dispatches on it never
  touch the source task, and the snapshot's consumed idempotency
  keys keep their fingerprint bindings (a same-fingerprint replay
  is a no-op, a different event under the key conflicts), while
  keys named only in `opts.idempotencyKeys` were never seeded and
  execute normally.
- **Worked example**: a keyed task exported with
  `{ expiresAt: "2023-11-14T22:14:20.000Z" }` restores at
  `{ now: 1700000060000, auditSecret, requireActor: true }` — the
  boundary instant, the chain re-verified and re-attached, the
  actor gate armed — while `now: 1700000060001` throws the expiry
  error before the chain is ever checked, and the same options
  with `maxResubmits: 99` or `bogus: 1` added restore identically,
  because neither key reaches the task.

See `test/restoreSignedSnapshotOptions.test.ts` for the pinned
contract.

To answer "what moved since the last snapshot I stored" without
hand-written field compares, `diffTaskSnapshots(before, after)`
returns only the keys that actually changed. Two equal snapshots diff
to `{}`. History is append-only: a rewritten, truncated, or
seq-breaking later history throws instead of being reported as
progress, and snapshots of different tasks throw. Both inputs are
shape-checked first (field whitelist, known state and event,
well-shaped history entries, budgets, policy, keys, and gates), so a
malformed snapshot fails with `invalid snapshot diff: …` instead of
being read as a phantom change; the comparison itself is pure and
still does not re-validate transitions, from/to continuity, or the
hash chain. See `test/diffTaskSnapshots.test.ts` and
`test/taskSnapshotDiffShape.test.ts`. The full field tables for this
diff and its two audit siblings — the quorum snapshot diff and the
settlements summary diff — follow.

### Snapshot diff types

Three stored artifacts answer the audit question "what moved since
the last one I stored?" through a structured diff: task snapshots via
`diffTaskSnapshots(a, b)` (`src/taskLifecycle.ts`), quorum snapshots
via `diffQuorumSnapshots(a, b)` (`src/quorum.ts`), and batch
settlements summaries via `diffTaskSettlementsSummaries(a, b)`
(`src/settlementSummary.ts`). Their shapes are documented together
here so a change-review caller does not have to read the source to
interpret a result. The shared reading rule is that **an absent key
means "unchanged"** — with one deliberate exception on the quorum
side, called out below.

`TaskSnapshotDiff` fields, in declaration order. Every field is
optional, and two identical snapshots diff to the empty object `{}`:

| Field | Type | Present when | Meaning |
| --- | --- | --- | --- |
| `stateChanged` | `{ from: TaskState, to: TaskState }` | The live `state` moved | The task's lifecycle position before and after. |
| `payoutChanged` | `{ from: number \| undefined, to: number \| undefined }` | The settled payout amount moved | The `payoutAmount` on the last `PAYOUT_COMPLETE` entry, verbatim. `undefined` means no settled amount is recorded (no such entry, or the entry carries no amount), so "settled for 0" and "nothing settled" stay distinguishable. `PARTIAL_PAYOUT` installments do not move this dimension — with installments the reported figure is the closing entry's amount, not the cumulative settled total (that is the settlement report's `paid`). |
| `quoteChanged` | `{ from: number \| undefined, to: number \| undefined }` | The quoted (owed) amount moved | The `quotedAmount` on the last `ACCEPT` entry. `undefined` means no quote is recorded, and a quoted 0 is distinct from no quote. In live use this only ever reports absent to present — the quote lands on the single `ACCEPT` entry and there is no re-price path. |
| `historyAppended` | `{ fromSeq: number, toSeq: number, entries: TaskHistoryEntry[] }` | `b`'s history is longer than `a`'s | The appended tail: `fromSeq` is the first appended entry's `seq`, `toSeq` the last, and `entries` holds detached copies of those entries in log order. |
| `slaChanged` | `{ from: Partial<Record<TaskState, string>>, to: Partial<Record<TaskState, string>> }` | The advisory SLA deadline map moved | Compared as a whole, key order aside. Setting, changing, or clearing any deadline reports the full before/after maps, not a per-state delta — and setting a deadline is a change even though it appends no history entry. An absent field compares as the empty map. The reported maps are detached copies. |
| `idempotencyKeysChanged` | `boolean` | The consumed idempotency-key set or its fingerprint bindings moved | Always `true` when present (never `false`). The set is compared order-insensitively with duplicates collapsed, and a snapshot without the field — legacy, or no key consumed yet — compares as the empty set. The per-key fingerprint record is folded into this same boolean (unlike the sibling escrow repo, which reports it separately): a binding gained, lost, or changed reports here even when the key set itself is identical, because it changes which retries the restored task will accept. |
| `payoutRefGateChanged` | `{ from: boolean, to: boolean }` | The `requirePayoutRef` gate flipped | Reported as plain booleans. An absent field and an explicit `false` are the same gate-off state, so only a true off→on or on→off flip is a change. |
| `payoutAmountGateChanged` | `{ from: boolean, to: boolean }` | The `requirePayoutAmount` gate flipped | Same flip-only reporting as `payoutRefGateChanged`. |
| `exactPayoutGateChanged` | `{ from: boolean, to: boolean }` | The `requireExactPayout` gate flipped | Same flip-only reporting as `payoutRefGateChanged`. |
| `actorGateChanged` | `{ from: boolean, to: boolean }` | The `requireActor` gate flipped | Same flip-only reporting as `payoutRefGateChanged`. |

Reading rules for `diffTaskSnapshots`:

- Only the dimensions above are compared. The snapshot version `v`
  and the configuration fields (`maxResubmits`, `maxDisputes`,
  `maxVisitsByState`, `maxPayoutAmount`, `rolePolicy`) are
  deliberately not reported: the version is schema metadata and the
  rest is task configuration, not task state. The idempotency keys
  and the four gates are the exceptions — the key set grows with
  every keyed dispatch, and a flipped gate changes which dispatches
  the restored task will accept, so both are audit-relevant state.
- History is append-only, so `b`'s history must be an extension of
  `a`'s — the same entries in the same order (compared by canonical
  JSON, so key order alone is not a rewrite), then zero or more new
  ones whose `seq` continues without gaps. A shorter `b` or a
  rewritten entry throws
  `snapshot diff failed: history of task … diverged at entry N …`,
  and an appended entry breaking seq continuity throws the same way
  at that entry's seq — a rewritten audit entry is tampering (or a
  restore from a different lineage), not progress. Snapshots of
  different tasks throw `cannot diff snapshots of different tasks …`.
- Both inputs are shape-checked first (tagged
  `invalid snapshot diff`), so a non-snapshot fails here rather than
  diffing as "no change". This is a comparison, not a validation:
  transition legality, from/to continuity, timestamp order, seq
  numbering inside `a` itself, history/state consistency, and the
  hash chain are not re-checked — run untrusted input through
  `TaskLifecycle.fromJSON()` (or `verifyHistoryChain`) first.
- The call is pure: neither snapshot is mutated, and
  `historyAppended.entries` and the `slaChanged` maps are detached
  copies.

`QuorumSnapshotDiff` fields, in declaration order:

| Field | Type | Present when | Meaning |
| --- | --- | --- | --- |
| `thresholdChanged` | `{ from: number, to: number }` | The approval threshold moved | For example a 2-of-5 quorum re-chartered to 3-of-5. |
| `signersChanged` | `{ from: string[], to: string[] }` | The signer set moved | Compared as a set: `signers` is config order, not meaning, so a pure reordering is not a change. `from` / `to` each keep their own snapshot's order. |
| `maxApprovalAgeMsChanged` | `{ from: number \| undefined, to: number \| undefined }` | The approval expiry window moved | Absent means "no window", so setting or clearing the window (`undefined` → a number, or the reverse) is a change, not a no-op. |
| `approvalsAdded` | `ApprovalLogEntry[]` | At least one approval is in `b` but not in `a` | Detached copies of the new entries, in snapshot order. Present only when non-empty. |
| `approvalsRemoved` | `ApprovalLogEntry[]` | At least one approval is in `a` but not in `b` | Detached copies of the vanished entries (for example a revoke), in snapshot order. Present only when non-empty. |
| `approvalsModified` | `ApprovalLogEntry[]` | An entry kept its identity but its content moved | The `b` version of each such entry. In practice this is the in-place `verified` upgrade — `approveSigned()` on a still-counting approval flips its flag, keeping the same timestamp and evidence, without appending a new entry. Reporting it as an add plus a remove would double-count one vote's proof arriving late. Present only when non-empty. |
| `approvalsChanged` | `boolean` | Always | The master switch: `true` when any approval was added, removed, or modified. A caller can branch on this one field without probing the three lists. |

Reading rules for `diffQuorumSnapshots`:

- `approvalsChanged` is the one deliberate departure from the
  absent-means-unchanged rule: it is always present, so two identical
  quorum snapshots diff to `{ approvalsChanged: false }`, not to
  `{}`. Every other key follows the shared rule.
- An approval's identity is its signer id plus its timestamp
  (`signerId` + `at`); its content is the whole entry (`evidence` /
  `verified`). That makes the three approval cases fall out exactly
  once each: a fresh approval is one added entry; a revoke removes
  the signer's entries; an expired signer's re-approval appends a
  fresh entry while the old one stays in the trail, so it is one
  added entry, not an add-plus-remove pair; and a same-identity
  content move is one modified entry, never an add-plus-remove pair.
  This port's unsigned restore keeps `verified: true` flags exactly
  as recorded, so a restore never manufactures a modified entry by
  dropping a flag.
- Only `threshold`, the `signers` set, `maxApprovalAgeMs`, and the
  approval set are compared; `v` is not reported. The two snapshots
  may legitimately have been taken under different configurations —
  that is the point of diffing them.
- Both inputs are validated through the same strict shape bar
  `restoreQuorum` applies (minus the config match), so a malformed
  snapshot throws `invalid quorum snapshot: …` instead of being
  silently compared. This is a comparison, not a lineage check: a
  quorum log legitimately shrinks on revoke, so no append-only
  invariant is enforced the way the task diff enforces one.
- The call is pure: neither snapshot is mutated, and the returned
  entries are detached copies.

`TaskSettlementsSummaryDiff` fields, in declaration order. Every
field is optional, and two identical summaries diff to `{}`. Each
entry is a `{ from, to }` pair of the underlying summary figure —
a count pair for the count fields, an integer minor-unit pair for
the money fields:

| Field | Type | Present when | Meaning |
| --- | --- | --- | --- |
| `tasksChanged` | `{ from: number, to: number }` | The batch task count moved | Tasks of every state in the batch, before and after. |
| `paidChanged` | `{ from: number, to: number }` | The `PAID` task count moved | How many tasks in the batch have settled. |
| `quotedTotalChanged` | `{ from: number, to: number }` | The quoted total moved | Sum of the last `ACCEPT` quotes across `PAID` tasks, in integer minor units. |
| `paidTotalChanged` | `{ from: number, to: number }` | The paid total moved | Sum of the recorded settled amounts across `PAID` tasks, in integer minor units. |
| `gapChanged` | `{ from: number, to: number }` | The net gap moved | `quotedTotal - paidTotal`, in minor units; negative means the batch settled more than it was quoted. Reported separately from the two totals: a re-run that moves both totals by the same amount leaves the gap untouched and reports no `gapChanged`, while a move in the gap alone is still visible. |
| `mismatchedChanged` | `{ from: number, to: number }` | The mismatched count moved | `PAID` tasks whose settled amount differs from their quote. |
| `unquotedPaidChanged` | `{ from: number, to: number }` | The unquoted-paid count moved | `PAID` tasks with no recorded quote on their last `ACCEPT` entry (or no `ACCEPT` entry at all). |
| `unquotedPaidTotalChanged` | `{ from: number, to: number }` | The unquoted-paid total moved | The settled amount of the `unquotedPaid` tasks, in minor units — the part of `paidTotal` the gap cannot attribute to a quote. |

Reading rules for `diffTaskSettlementsSummaries`:

- Every comparison is an exact integer comparison — all eight
  summary fields are integer minor units or counts, so there is no
  float tolerance to disagree about and a sub-cent noise entry can
  never appear. Count and money companions report independently:
  `unquotedPaidTotal` can move while `unquotedPaid` stands still,
  and only the moved pair appears.
- The shape check still runs — both inputs must be summaries at all
  (all eight fields present, no unknown fields, every field a
  non-negative safe integer except `gap`) — so `{}` against `{}`
  throws `invalid task settlements summary diff: …` instead of
  reporting a false "no change". Consistency is deliberately not
  checked: neither summary's `gap` identity nor its cross-field
  figures are re-verified, so a gap-only move reports as a plain
  `gapChanged`.
- There is no identity guard. A summary carries no batch id, so
  diffing summaries of two different batches is the caller's
  responsibility — the diff answers "what moved", never "are these
  the same batch".
- The call is pure: neither summary is mutated, and the diff is a
  fresh object.

Worked example — one dispatch on the task side, one fresh vote on
the quorum side, one re-run on the summary side:

```ts
const before = task.toJSON();
task.dispatch("PUBLISH", { actor: "researcher" });
diffTaskSnapshots(before, task.toJSON());
// { stateChanged: { from: "DRAFT", to: "OPEN" },
//   historyAppended: { fromSeq: 1, toSeq: 1, entries: [/* seq 1 */] } }

diffTaskSnapshots(before, before); // {} — identical snapshots

const qBefore = quorum.snapshot();
quorum.approve("mod-3");
diffQuorumSnapshots(qBefore, quorum.snapshot());
// { approvalsAdded: [{ signerId: "mod-3", at: "…" }],
//   approvalsChanged: true }

diffQuorumSnapshots(qBefore, qBefore); // { approvalsChanged: false }

diffTaskSettlementsSummaries(
  { tasks: 6, paid: 3, quotedTotal: 650000, paidTotal: 1634900,
    gap: -984900, mismatched: 1, unquotedPaid: 1, unquotedPaidTotal: 1009850 },
  { tasks: 6, paid: 3, quotedTotal: 650000, paidTotal: 1635000,
    gap: -985000, mismatched: 1, unquotedPaid: 1, unquotedPaidTotal: 1009850 },
);
// { paidTotalChanged: { from: 1634900, to: 1635000 },
//   gapChanged: { from: -984900, to: -985000 } }
```

### Hash-chained audit history

Every entry `dispatch()` appends carries `prevHash` and `hash`:
`prevHash` is the previous entry's `hash` (the genesis entry's is the
exported `GENESIS_PREV_HASH` constant, `"GENESIS"`), and
`hash = sha256(canonical(entry sans hash) + prevHash)` via `node:crypto`
— the same convention the sibling `escrow-state-machine-ts` repo uses.
`parseHistory()` re-verifies the chain whenever entries carry it, so a
persisted snapshot or NDJSON line that was rewritten, deleted from the
middle, or reordered fails rehydration (`invalid history: entry[N]:
history hash chain is broken (…) at entry seq <n>`, naming the first
entry whose link or hash fails) instead of replaying as a clean log; a
history mixing chained and hashless entries is rejected outright, naming
the first entry that breaks the pattern the same way. Histories produced
before this feature (no hash fields) still parse — `fromJSON()` /
`fromHistory()` chain them deterministically on rehydration, so the live
history is always fully chained.

Immutability is not free at read time: `get history()` returns a
frozen array of frozen entry copies, so the runtime guarantee that
the append-only log cannot be rewritten costs an O(n) copy plus one
`Object.freeze` per entry on *every* read — a polling UI or audit
exporter looking at the trail pays this on every poll. The
Benchmarks section times exactly this path (`history getter
(defensive copy, 64 entries)`).

Verify a log without rehydrating:

```ts
import { verifyHistoryChain } from "dataquest-task-lifecycle";

verifyHistoryChain(log); // true when intact; false on tampering, deletion, or reordering
```

Shape failures are caller bugs, not verdicts: a non-array history
throws `invalid history: history must be an array`, and a non-object
entry throws `invalid history: entry[N]: entry must be an object`
naming the first offending index — the same words `parseHistory`
uses, checked in the same order (the `auditSecret` configuration
error first, then the shape guards). A well-shaped history whose
chain is broken still returns `false`, never throws.

Honest limit: by default this is an *unkeyed* chain. It detects edits
by anyone who rewrites entries without recomputing the chain (manual
edits, log-shipper corruption, partial restores). It does not stop an
attacker who rewrites the whole log and recomputes the hashes.

Optional keyed mode closes exactly that gap: construct the task with
an `auditSecret` and every link becomes
`hash = hmac_sha256(secret, canonical(entry) + prevHash)` instead of
plain SHA-256 (the canonical byte format is unchanged):

```ts
const task = new TaskLifecycle("task-042", { auditSecret });
verifyHistoryChain(log, { auditSecret }); // keyed logs need the secret
```

Rewriting the log then requires the secret as well as the data, so a
full-log rewrite recomputed under a wrong (or no) key is detected.
Verification is fail-closed across modes: a keyed chain does not
verify without the secret or with the wrong one, and an unkeyed chain
does not verify when a secret is supplied. The secret is task
configuration, not audit data — it is never written into the snapshot
or the NDJSON export — so rehydration re-supplies it:
`TaskLifecycle.fromJSON(snapshot, { auditSecret })` or
`TaskLifecycle.fromHistory(id, log, { auditSecret })`, and the NDJSON
helpers take it as `historyToNdjson(task, { auditSecret })` /
`historyFromNdjson(text, { auditSecret })`. A legacy hashless snapshot
restored with a secret is chained in keyed mode on rehydration. Key
generation, storage, and distribution stay the caller's
responsibility — a keyed chain is a MAC, not a signature: anyone who
holds the secret can still rewrite the log undetectably.

### Event-sourced replay

When only the raw audit log survives (e.g. an event stream, a forwarded
batch), the history alone is enough to rebuild the task — no snapshot
envelope needed, and no `state` field to trust:

```ts
import { TaskLifecycle, replay } from "dataquest-task-lifecycle";

const log = await eventStore.read("task-042"); // plain JSON entries

replay(log); // => "PAID" (pure: just the final state)

const task = TaskLifecycle.fromHistory("task-042", log);
task.dispatch("ACCEPT"); // history continues at the next seq, no gaps
```

The same log also answers "what state was this task in at a moment?"
without a rebuild — a read-only time-travel query over the audit
history, for audit and support questions:

```ts
task.stateAt("2026-03-01T15:00:00.000Z"); // => "ACCEPTED"
// The pure form works on a raw log, with the same parseHistory checks:
stateAtFromHistory(log, new Date("2026-03-01T15:00:00.000Z"));
```

The answer is the `to` of the last entry at or before the query time
(inclusive: a query exactly on an entry's timestamp sees that entry's
effect, the same boundary `isOverdue` uses); a time before the first
entry returns the initial state, `"DRAFT"`. A broken log throws
`invalid history: …` instead of a guessed state, a keyed chain needs
its `auditSecret`, and an invalid query time throws
`invalid stateAt time: …`. The query never mutates the task — its
state and history are untouched, and dispatching afterwards continues
at the next seq.

### NDJSON history export

When the audit log must travel as a line-delimited stream (log
shippers, batch forwarders, one event per line in a store), export and
re-import it without losing the integrity checks:

```ts
import { historyFromNdjson, historyToNdjson, replay } from "dataquest-task-lifecycle";

const lines = historyToNdjson(task); // "…\n…\n…\n" — canonical key order per line
await stream.write(lines);

const entries = historyFromNdjson(await stream.readAll());
replay(entries); // => "PAID"
```

`historyToNdjson` validates the entries with the same
`parseHistory` checklist before serializing, so a broken history
refuses to export instead of producing a file that could never be
re-imported. `historyFromNdjson` skips blank lines, accepts `\r\n`,
and attributes every failure to its 1-based line number
(`invalid ndjson: line 7: …` — the entry index shifts when blank
lines are present, the line number does not).

Every entry is validated with the same audit invariants as `fromJSON()`
(seq continuity, from/to chain, legal edges, canonical ISO timestamps) —
a broken log throws a specific `invalid history: …` error instead of a
guessed state. Replay restores state + history only: the task id is not
recoverable from the log (entries carry no id), so it is passed
explicitly, and advisory SLA deadlines are not part of the audit log, so
they are not restored from the log — re-attach them with
`fromHistory(id, history, { slaDeadlines })`, or use `fromJSON()` for
the full snapshot.

## Settlement payout references

`dispatch(event, { payoutRef })` records an external payment reference
(payout batch id, transfer id, …) verbatim into the audit entry — a
typed, queryable field for settlement reconciliation, instead of
free-text `note`:

```ts
const task = new TaskLifecycle("task-042");
/* … DRAFT → APPROVED … */
task.dispatch("REQUEST_PAYOUT", { actor: "contributor", payoutRef: "batch-2026-1006" });
task.dispatch("PAYOUT_COMPLETE", { actor: "system", payoutRef: "xfer-88f2" });
task.history[7].payoutRef; // => "xfer-88f2"
```

`payoutRef` must be a non-empty string of at most 256 characters
(`MAX_PAYOUT_REF_LENGTH`, exported); anything else throws
`invalid dispatch options: …` before the entry is appended, like
actor/note. The same cap is enforced when parsing an untrusted
snapshot and when validating ledger rows in `reconcilePayouts()`,
because a ref is written verbatim into the append-only history and
fanned out in webhook payloads and NDJSON exports; the cap is a
rejection, never a truncation, since truncating would change which
transfer the ref names. Read-only lookups (`tasksByPayoutRef` /
`tasksByFilters`) deliberately impose no cap: they only read a ref,
never persist it. The reference survives `toJSON()` / `fromJSON()` and
`fromHistory()` round-trips (an empty, non-string, or overlong `payoutRef` in an
untrusted snapshot is rejected as `invalid history`), and it is
preserved by the NDJSON export.

Honest limit: a `PAYOUT_COMPLETE` without a `payoutRef` is legal —
advisory only, not enforced. The library cannot verify whether an
external payment actually happened, so requiring the field would be a
guess, not a guarantee. Deployments whose payout flow always produces a
reference can opt in to up-front enforcement instead: constructing the
task with `new TaskLifecycle(id, { requirePayoutRef: true })` makes a
`PAYOUT_COMPLETE` dispatch without a `payoutRef` throw
`payout reference required: …` (checked after the transition/budget
checks, before anything is appended — a rejected dispatch leaves no
trace). The switch is task configuration, not audit data, but it IS
written into the `toJSON()` snapshot when enabled, so a restored task
keeps the gate (an explicit `fromJSON` option overrides the stored
value); a history-only rebuild re-enables it via
`fromHistory(id, history, { requirePayoutRef: true })`. The settled
amount has the same opt-in: `new TaskLifecycle(id, { requirePayoutAmount: true })`
makes a `PAYOUT_COMPLETE` dispatch without a `payoutAmount` throw
`payout amount required: …`; a present amount still goes through the
usual validation (finite, non-negative, at most 2 decimal places), and
0 is a legal amount. Same snapshot persistence, re-enabled via
`fromHistory(id, history, { requirePayoutAmount: true })` on a
history-only rebuild. The third opt-in closes the loop the other two
leave open: `new TaskLifecycle(id, { requireExactPayout: true })`
makes a `PAYOUT_COMPLETE` whose `payoutAmount` differs from the
`quotedAmount` on the last `ACCEPT` entry throw
`payout amount mismatch: …` — checked after the transition/budget
checks and the presence gates, before the idempotency key is
consumed, so a rejected dispatch leaves no trace. The comparison
runs in integer minor units, so a legacy sub-cent pair that rounds
to the same cent is not a mismatch, the same rule `payoutMismatch()`
reports by. The gate only compares when both amounts exist: a task
whose last `ACCEPT` carries no quote has nothing to compare against,
and a missing `payoutAmount` stays the `requirePayoutAmount` gate's
job, so enabling only this switch never turns a missing amount into
an error. Same snapshot persistence and `fromHistory` re-enable. A
fourth opt-in caps the settled amount itself: `new TaskLifecycle(id, { maxPayoutAmount: 200 })`
makes a `PAYOUT_COMPLETE` whose `payoutAmount` exceeds 200 throw
`payout amount exceeds maxPayoutAmount: …` — checked after the
exact-payout gate, before the idempotency key is consumed, so a
rejected dispatch leaves no trace; exactly at the cap passes. The
cap must be a positive finite number with at most 2 decimal places,
validated at construction, and the comparison runs in integer minor
units. It never constrains the `quotedAmount` on `ACCEPT`, only the
settled amount, and with `requireExactPayout` also on, both gates
must pass. Same snapshot persistence (a legacy snapshot without the
field restores uncapped) and `fromHistory` re-enable. For the other
half of the loop, the
`unreconciledPayouts()` reconciliation helper flags `PAID` tasks whose
`PAYOUT_COMPLETE` entry lacks one:

```ts
import { unreconciledPayouts } from "dataquest-task-lifecycle";

// PAID tasks whose PAYOUT_COMPLETE entry has no payoutRef or no
// payoutAmount — settlements that still need chasing. Pure: reads
// the tasks, never mutates them.
for (const task of unreconciledPayouts(allTasks)) {
  alertFinance(task.id, "paid without complete settlement evidence");
}
```

A reference on `REQUEST_PAYOUT` alone does not reconcile the task: the
check reads the `PAYOUT_COMPLETE` entry (the one that moved the task to
`PAID`), because that is the entry that evidences the settlement itself.
The same holds for the amount: a reference without a recorded settled
amount cannot be checked against a ledger by amount, so it stays
unreconciled too — an amount of 0 still counts as recorded (a
zero-value settlement is still a settlement, the same rule the
`requirePayoutAmount` gate uses); only a missing amount is flagged.

The screen itself is a named export, `isSettlementComplete(task)`: it
returns true exactly when a task is `PAID` and its last
`PAYOUT_COMPLETE` entry carries both a `payoutRef` and a
`payoutAmount`, false otherwise — including a `PAID` task with no
completion entry at all. Both `unreconciledPayouts()` and
`reconcilePayouts()` call it, so the two helpers can never disagree
about what counts as settled. A `SPLIT_SETTLED` task is not
settlement-complete under this definition: the split is a ruling
about how the quote divides, not evidence that money moved — the
worker and refund legs still need their own payout evidence — and
a split-settled task never carries a `PAYOUT_COMPLETE` entry, so it
never enters the unreconciled population either.

The same population can be aged instead of just listed.
`payoutAging()` buckets the unreconciled tasks by whole days since
that `PAYOUT_COMPLETE` entry, so the oldest unevidenced settlements
get chased first: `under7Days`, `days7To30` (7 up to, not including,
30 days — exactly 7 lands here), `over30Days` (30 days or more —
exactly 30 lands here), and `unknown` for a task with no completion
entry at all, which is aged by nothing and dropped by nothing:

```ts
import { payoutAging } from "dataquest-task-lifecycle";

// Pure: reads the tasks, never mutates them. Reconciled tasks and
// non-PAID tasks appear in no bucket.
const { under7Days, days7To30, over30Days, unknown } = payoutAging(
  allTasks,
  new Date(),
);
// over30Days first: [{ id, ageDays }], unknown last (no age to sort by)
```

The aging result types (`src/taskLifecycle.ts`, re-exported from the
package entry) are three small plain-data shapes. Every unreconciled
task in the batch lands in exactly one of the four buckets, and a
reconciled task or a non-`PAID` task lands in none, so the four
bucket lengths sum to the batch's unreconciled count:

`PayoutAgingResult` (the return of `payoutAging(tasks, now?)`; all
four fields always present, each bucket in input order, never sorted
by age):

| Field | Type | Bucket rule |
| --- | --- | --- |
| `under7Days` | `PayoutAgingEntry[]` | `0 <= ageDays < 7` |
| `days7To30` | `PayoutAgingEntry[]` | `7 <= ageDays < 30` |
| `over30Days` | `PayoutAgingEntry[]` | `ageDays >= 30` (exactly 30 included, despite the name) |
| `unknown` | `UnknownPayoutAgingEntry[]` | No usable completion timestamp (below) |

`PayoutAgingEntry` (one aged payout; exactly these two fields, both
always present, and no state, amount, or task reference — join back
to the batch by `id` for those):

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | `string` | The unreconciled `PAID` task's id. |
| `ageDays` | `number` | Whole days from the last `PAYOUT_COMPLETE` entry's `at` to `now`: the exact age floored to days (6 days 23 hours is 6), never negative — a completion timestamp after `now` (clock skew, not a real age) counts as 0. |

`UnknownPayoutAgingEntry` has a single field, `id: string`, and
deliberately no `ageDays`: a task with no `PAYOUT_COMPLETE` entry
has no age to report, so the type refuses to fabricate one (no `0`,
no `null` placeholder), and a TypeScript caller cannot read an age
off an unknown entry without handling that bucket separately. Both
routes into `unknown` — no completion entry, or a completion entry
whose timestamp does not parse — are defensive: the validated
construction paths (`dispatch` / `fromJSON` / `fromHistory`)
guarantee a `PAID` task carries a canonical-timestamped completion
entry, so in practice only a shape-valid stand-in reaches `unknown`.
The entry carries no reason field either, so the two routes are
indistinguishable from the result alone; inspect the task's history
when the distinction matters.

Three reading rules complete the contract. The age origin is the
last `PAYOUT_COMPLETE` entry only: a `PARTIAL_PAYOUT` installment, a
`REQUEST_PAYOUT` reference, or any earlier entry does not re-age the
payout — money that completed 40 days ago still ages from its
completion, however recent its installments were. Only the
unreconciled population ages: a reconciled `PAID` task (reference
and settled amount both recorded) and every non-`PAID` task —
including `SPLIT_SETTLED`, which never enters the population —
appear in no bucket. And the guards fail fast in a fixed order:
`now` is validated first (an invalid `Date` throws
`invalid now: expected a valid Date`), then the batch (a non-array
batch or a non-task entry throws the inherited
`invalid unreconciledPayouts: …`), so a bad clock is never masked by
a bad batch; an empty batch is not an error and returns four empty
buckets. Each call returns fresh arrays of fresh entry objects, so
mutating a result cannot affect the tasks or a later call.

The reverse lookup uses the same rule. `tasksByPayoutRef()` returns
every task whose `PAYOUT_COMPLETE` entry carries the given reference,
in input order — the batch answer to "which tasks did this transfer
settle":

```ts
import { tasksByPayoutRef } from "dataquest-task-lifecycle";

// Tasks settled under transfer xfer-88f2. Pure: reads the tasks,
// never mutates them. A request-only reference never matches, and
// an empty or non-string reference throws instead of returning [].
const settled = tasksByPayoutRef(allTasks, "xfer-88f2");
```

The event slice is the same shape over history rather than
settlement. `tasksByEvent()` returns every task whose audit history
contains the given event, in input order — the batch answer to
"which tasks were ever disputed" or "which tasks went through a
resubmit round":

```ts
import { tasksByEvent } from "dataquest-task-lifecycle";

// Tasks that were ever disputed. Pure: reads the tasks, never
// mutates them. A task that resubmitted twice appears once, terminal
// tasks match on their history, and an unknown event (including a
// state name such as "DISPUTED") throws instead of returning [].
const disputed = tasksByEvent(allTasks, "DISPUTE");
```

The four selectors above each filter on one axis. `tasksByFilters()`
combines them: give any subset of `state`, `actor`, `event`,
`payoutRef`, and `overdue`, and it returns the tasks matching every condition given,
in input order, in a single pass over the batch — the board query
"tasks the moderator disputed while IN_REVIEW" without chaining
filters and intersecting the results. The `overdue` axis follows
`isOverdue`'s rule (past SLA deadline, non-terminal, boundary
`now >= deadline` inclusive); `false` selects the complement, and
omitting it leaves the deadline out of the match. Its screening
instant is the optional third argument `now` (default: the real
clock).

```ts
import { tasksByFilters } from "dataquest-task-lifecycle";

// Pure: reads the tasks, never mutates them. Each condition uses its
// single-axis selector's rule and validation, an empty condition
// object returns every task, and a typo in any axis throws instead
// of returning [].
const moderatedDisputes = tasksByFilters(allTasks, {
  state: "IN_REVIEW",
  actor: "moderator",
  event: "DISPUTE",
});
```

#### Combined filter types

`TasksByFiltersOptions` (`src/taskLifecycle.ts`, re-exported from
the package entry) is the second argument of
`tasksByFilters(tasks, filters, now?)` — the collected contract
behind the paragraph above. Every field is optional; a field left
out does not filter on that axis, and an empty condition object
selects every task:

| Field | Type | Semantics |
| --- | --- | --- |
| `state` | `TaskState` | The task's current state must equal this value — the same matching rule as `tasksByState()`. Terminal states filter exactly like any other state (there is no terminal exclusion on this axis). A value outside the `TaskState` set — a lowercase spelling such as `"in_review"` included — throws `invalid tasksByFilters: unknown state "…"` instead of silently returning an empty list. |
| `actor` | `string` | At least one audit-history entry must carry this actor — the same matching rule as `tasksByActor()`. The comparison is exact and case-sensitive, a task with several matching entries is still selected once, and anonymous entries (no actor recorded) never match. Must be a non-empty string: an empty or non-string value throws `invalid tasksByFilters: actor must be a non-empty string, got …` with the value rendered by `JSON.stringify`. The filter itself imposes no length cap — dispatch caps recorded actors at `MAX_ACTOR_LENGTH` (256), so an over-long filter actor simply matches nothing. |
| `event` | `TaskEvent` | At least one audit-history entry must carry this event — the same matching rule as `tasksByEvent()`. A task that went through the event twice is still selected once, and terminal tasks match on their history. A value outside the `TaskEvent` set — a state name such as `"DISPUTED"`, or a lowercase spelling — throws `invalid tasksByFilters: unknown event "…"`. |
| `payoutRef` | `string` | The task's `PAYOUT_COMPLETE` entry must carry this payout reference — the same matching rule as `tasksByPayoutRef()`. A reference recorded only on `REQUEST_PAYOUT` never matches: only the completion entry settles. Must be a non-empty string (`invalid tasksByFilters: payoutRef must be a non-empty string, got …`, rendered by `JSON.stringify`); as with `actor`, the filter imposes no length cap, so an over-long reference matches nothing rather than throwing. |
| `overdue` | `boolean` | The overdue axis, judged by `isOverdue(task, now)` against the call's third argument `now` (default: the real clock). `true` keeps only tasks past the SLA deadline of their *current* state: a deadline must be set for that state, the task must be non-terminal, and `now >= deadline` — a deadline exactly at `now` counts as overdue. `false` keeps the complement: no deadline for the current state, a terminal task, or a deadline still ahead. A non-boolean value throws `invalid tasksByFilters: overdue must be a boolean, got …`. |

Reading rules:

- **Conditions combine with AND, in one pass.** A task is selected
  only when it satisfies every condition given; the batch is
  scanned once, each axis is checked per task, and no task appears
  twice however many of its entries match. The result preserves
  input order and holds the same task objects (a fresh array of
  the caller's own tasks, never copies), so callers can act on the
  selection directly. The call is pure: it reads states and
  histories and never mutates, dispatches, or reorders anything.
- **Validation order is fixed, and every configuration error
  throws before any task is selected.** `tasksByFilters` checks:
  (1) the batch — a non-array batch throws `invalid
  tasksByFilters: tasks must be an array, got …`, and an entry
  that is not a `TaskLifecycle` throws `invalid tasksByFilters:
  tasks[<i>] must be a TaskLifecycle, got …` naming the index, so
  a shape-only stand-in is rejected here even though the
  shape-guarded `tasksByActor()` / `tasksByEvent()` /
  `tasksByPayoutRef()` accept one (`tasksByState()` shares this
  instance strength); (2) the `filters` object itself — `null`,
  an array, or a non-object throws `invalid tasksByFilters:
  filters must be an object, got …` naming what was passed;
  (3) the fail-closed unknown-key scan — only `state`, `actor`,
  `event`, `payoutRef`, and `overdue` are accepted, so a
  misspelled `states` throws `invalid tasksByFilters: unknown
  filter "states"` as itself instead of being silently ignored
  and returning the unfiltered batch; (4) the fields in
  declaration order — `state`, `actor`, `event`, `payoutRef`,
  `overdue`; (5) the `now` clock, but only when the `overdue`
  axis is present: a non-`Date` or invalid `now` then throws
  `invalid now: expected a valid Date` (an empty batch included),
  while without the axis `now` is never read and even a broken
  clock cannot fail the call. Because every axis is validated up
  front, a typo in a later axis throws even when an earlier axis
  would have selected nothing.
- **`undefined` reads as omitted at runtime.** A field explicitly
  set to `undefined` behaves exactly like an absent field —
  including `overdue: undefined`, which leaves the axis off and
  `now` unread. Typed callers are held tighter: under
  `exactOptionalPropertyTypes` an explicit `undefined` is a
  compile-time error (omission only), pinned by
  `test/exactOptionalPropertyTypes.test.ts`.
- **Division of labor with the single-axis selectors.** Use a
  single-axis selector for a one-condition listing; use
  `tasksByFilters()` when the board question is an intersection —
  it returns exactly what chaining the single-axis filters and
  intersecting would, without re-scanning every history per axis
  or re-validating per filter. A one-condition
  `tasksByFilters()` call selects the same tasks as the
  corresponding selector. The one axis with no single-axis twin
  is `overdue`: `overdue: true` selects the same set as
  `expiredTasks(tasks, now)`, while `overdue: false` expresses
  the not-overdue complement no watchdog screen returns.

Worked example: three tasks screened at a fixed instant —

```ts
const now = new Date("2026-06-01T00:00:00.000Z");
const stuck = new TaskLifecycle("board-1");
stuck.dispatch("PUBLISH", { actor: "researcher" });
stuck.setSlaDeadline(new Date("2026-06-01T00:00:00.000Z")); // OPEN, due exactly at now
const ahead = new TaskLifecycle("board-2");
ahead.dispatch("PUBLISH", { actor: "researcher" });
ahead.setSlaDeadline(new Date("2026-07-01T00:00:00.000Z")); // OPEN, due later
const fresh = new TaskLifecycle("board-3"); // DRAFT, no deadline
const board = [stuck, ahead, fresh];

tasksByFilters(board, { state: "OPEN", actor: "researcher", event: "PUBLISH", overdue: true }, now)
  .map((t) => t.id); // ["board-1"] — exactly-at-deadline counts as overdue
tasksByFilters(board, { overdue: false }, now)
  .map((t) => t.id); // ["board-2", "board-3"] — the complement
tasksByFilters(board, { states: "OPEN" }); // throws: unknown filter "states"
```

The other half of the loop pairs those tasks against an external
payment ledger, in both directions — a task the ledger never paid,
and a ledger payment no task accounts for. `reconcilePayouts()`
takes the tasks and ledger rows (`{ payoutRef, payoutAmount? }`,
the amount in the same major-unit convention as the
`PAYOUT_COMPLETE` entry) and returns five groups:
`matched`, `taskOnly`, `ledgerOnly`, `amountMismatch`, and
`unreconciled`:

```ts
import { reconcilePayouts } from "dataquest-task-lifecycle";

const { matched, taskOnly, ledgerOnly, amountMismatch, unreconciled } =
  reconcilePayouts(allTasks, ledgerRows);
// matched: reference agrees, and the amount agrees where both sides recorded one
// taskOnly: PAID with a reference no ledger row carries
// ledgerOnly: ledger row no PAID task carries
// amountMismatch: [{ task, ledger, taskAmount, ledgerAmount, groupAmount? }] — same reference, different amounts
// unreconciled: PAID with no reference or no settled amount (the unreconciledPayouts() population)
```

Pairing reads only the `PAYOUT_COMPLETE` entry of `PAID` tasks, so
a request-only reference never pairs and a non-PAID task never
enters a group. Several tasks may share one reference (one
transfer settling a batch); the group is then compared as a batch
total, not task by task: the ledger row's amount is checked
against the sum of the sharing tasks' settled amounts, summed in
integer minor units (the `totalPaidOut()` cents convention, so
`0.1 + 0.2` compares as `0.30`). Equal sums match the whole
group; a difference puts every task in the group into
`amountMismatch`, each entry carrying its own `taskAmount` and
the group's sum as `groupAmount`. A reference carried by exactly
one task keeps the per-task comparison, in integer minor units
like the batch total. A group member that
recorded no amount never pairs (it lands in `unreconciled`) and
contributes nothing to the sum. An amount disagreement is
reported only when both sides recorded an amount and they
differ — when the ledger row recorded none, the task (or the
whole group) pairs on the reference alone; when the task
recorded none, it never pairs: it lands in `unreconciled` instead, the
same population `unreconciledPayouts()` returns. A reference appearing
twice in the ledger throws (`duplicate ledger payoutRef`), as does
any malformed ledger row (including a `payoutRef` longer than 256
characters, or a `payoutAmount` with sub-cent precision — the same
minor-unit bar `dispatch()` applies to task-side amounts, so a
ledger row of 199.996 can never be rounded into a match against a
200.00 batch total); a task id appearing twice in the batch throws too
(`duplicate task`), whether it is the same object passed twice or
two objects sharing one id — counting one task twice would double
the batch sum, so the batch is rejected before any pairing. A task
entry that is not a task-shaped object — null, a primitive, or an
object missing a string `id`, a string `state`, or an array `history`
— throws too, naming the first offending index, as does a non-array
tasks or ledger value; a plain object shaped like a task (a defensive
stand-in with no completion entry at all) still reconciles and lands
in `unreconciled`. Pure, like the other screens.

The reconcile result types (`src/taskLifecycle.ts`, re-exported
from the package entry) are three plain-data shapes. The ledger side
of a pairing is a `LedgerPayout`: a required `payoutRef: string`
plus an optional `payoutAmount?: number` in the same major-unit,
at-most-2-decimal convention as the `PAYOUT_COMPLETE` entry (extra
fields on a caller-supplied row are ignored, never compared). The
optional amount matters below: a row that recorded none can pair,
but it can never disagree. Every `PAID` task lands in exactly one
of `matched`, `taskOnly`, `amountMismatch`, or `unreconciled`, and
every ledger row either pairs with at least one task or lands in
`ledgerOnly`, so the four task-group lengths always sum to the
batch's `PAID` count — a non-`PAID` task lands in no group at all:

`ReconcilePayoutsResult` (the return of
`reconcilePayouts(tasks, ledger)`; all five fields always present,
each group in input order — the task groups in `tasks` order,
`ledgerOnly` in `ledger` order — and holding the caller's own task
and ledger objects, never copies):

| Field | Type | Group rule |
| --- | --- | --- |
| `matched` | `TaskLifecycle[]` | Paired by `payoutRef` with a ledger row, and either the row recorded no amount (a reference-only match) or the amounts agree in integer minor units — the task's own amount for a lone reference, the group's summed amount for a shared one. |
| `taskOnly` | `TaskLifecycle[]` | Settlement-complete (reference and settled amount both recorded) but no ledger row carries its `payoutRef`: a settlement the ledger never paid. |
| `ledgerOnly` | `LedgerPayout[]` | No pairing task carries the row's `payoutRef`: a ledger payment no task accounts for. A row whose reference appears only on an `unreconciled` or non-`PAID` task lands here too — only tasks that reach pairing claim a reference. |
| `amountMismatch` | `ReconcileAmountMismatch[]` | Paired by `payoutRef`, the ledger row recorded an amount, and the amounts disagree in integer minor units (on the group basis for a shared reference — see below). |
| `unreconciled` | `TaskLifecycle[]` | `PAID` but not settlement-complete: the last `PAYOUT_COMPLETE` entry carries no `payoutRef` or no `payoutAmount` (or there is no completion entry at all, defensive only) — the same population `unreconciledPayouts()` returns. Enters no pairing. |

`ReconcileAmountMismatch` (one paired disagreement on money; the
entry object is built per call, while `task` and `ledger` are the
caller's own objects):

| Field | Type | Meaning |
| --- | --- | --- |
| `task` | `TaskLifecycle` | The task whose settled amount disagrees with the ledger. |
| `ledger` | `LedgerPayout` | The ledger row carrying the same `payoutRef`. |
| `taskAmount` | `number` | The settled amount from the task's last `PAYOUT_COMPLETE` entry. Never `undefined`: a task with no recorded amount never pairs. The completion entry only — `PARTIAL_PAYOUT` installments are not added in (contrast `PayoutMismatch` below). |
| `ledgerAmount` | `number` | The amount recorded on the ledger row. Never `undefined`: a row with no recorded amount is a reference-only match, not a disagreement. |
| `groupAmount` | `number` (optional) | The summed settled amount, in major units, of every task sharing this reference that reached pairing (summed in integer minor units). Present only when more than one pairing task shares the reference, and the comparison that produced this mismatch was `groupAmount` against `ledgerAmount`, not `taskAmount` against `ledgerAmount`: a ledger row records one transfer, so a shared transfer is checked as a batch total. Absent on a single-task mismatch, where the compared amount is the task's own. Every task in a mismatched group gets its own entry, each carrying the same `groupAmount` alongside its own `taskAmount`. |

`PayoutMismatch` is the single-task companion on a different axis:
the return of `payoutMismatch(task)`, comparing what one `PAID`
task was quoted against what actually settled. The object exists
only when there is a mismatch to report — `payoutMismatch()` returns
`undefined` when the task is not `PAID`, when either amount was
never recorded, or when the two amounts round to the same minor-unit
amount:

| Field | Type | Meaning |
| --- | --- | --- |
| `quoted` | `number` | The quoted (owed) amount: `quotedAmount` on the last `ACCEPT` entry. |
| `paid` | `number` | The actually settled amount: the cumulative total — every `PARTIAL_PAYOUT` installment plus the `PAYOUT_COMPLETE` amount — when installments exist; the completion entry's amount verbatim otherwise, so a legacy sub-cent entry still reports its recorded value (quoted 100.005, paid 100.004 reports `paid: 100.004`). |
| `delta` | `number` | `paid - quoted` in integer minor units, divided back to major units: negative means underpaid, positive overpaid. Always an exact multiple of 0.01, and never 0 in a returned object — a pair that rounds to the same cent returns `undefined` instead of a delta-0 mismatch. The delta is the authoritative comparison even when the verbatim `paid` carries sub-cent residue (100.005 / 100.004 reports `delta: -0.01`). |

Three reading rules complete the contract. The two mismatch types
answer different questions and neither verdict implies the other:
`ReconcileAmountMismatch` is task against external ledger (it needs
a reference pairing), `PayoutMismatch` is task against its own
quote (no ledger, no reference needed) — a task can match its
ledger row to the cent and still be underpaid against its quote,
or settle its quote exactly and still disagree with the ledger.
Their amount bases differ too: reconciliation reads the completion
entry only, while `payoutMismatch()` reads the cumulative settled
total, so a task that settled a 100 quote as a 40 installment plus
a 60 completion reports no `PayoutMismatch`, yet reconciles against
a ledger row of 60 (its `taskAmount`) and mismatches a row of 100.
The group basis counts pairing tasks only: a group member that
recorded no amount lands in `unreconciled`, contributes nothing to
the sum, and does not turn its sibling into a group — the sibling
pairs on the single-task basis with no `groupAmount`. And a missing
amount is asymmetric by side: a ledger row with no recorded amount
pairs on the reference alone and lands in `matched`, which asserts
the pairing, not that any amount was verified, while a task with no
recorded amount (an amount of 0 still counts as recorded) or no
reference never pairs at all and lands in `unreconciled`, leaving
its would-be ledger row in `ledgerOnly`. Validation runs before any
pairing, so a malformed or duplicated input throws instead of
returning a partial result; an empty task batch against an empty
ledger returns five empty groups, and each call returns fresh
arrays and fresh mismatch entries.

### Payout amounts

A `payoutRef` answers "was there a transfer id"; finance reconciliation
also needs "how much actually settled". `dispatch(event, { payoutAmount })`
records the settled amount verbatim on the audit entry — the `payoutRef`
companion for money:

```ts
task.dispatch("PAYOUT_COMPLETE", {
  actor: "system",
  payoutRef: "xfer-88f2",
  payoutAmount: 10098.5,
});
task.history[8].payoutAmount; // => 10098.5
```

`payoutAmount` must be a finite number ≥ 0 with at most 2 decimal
places — exactly representable in integer minor units; a sub-cent value
throws `invalid dispatch options: …` before the entry is appended, like
payoutRef. It is generic audit metadata (accepted on any event), but
intended for `PAYOUT_COMPLETE`; it survives `toJSON()` / `fromJSON()` and
NDJSON round-trips, is committed into the audit-history hash chain, and
an untrusted snapshot carrying a malformed value is rejected as
`invalid history`. The `totalPaidOut()` helper sums it across `PAID`
tasks:

```ts
import { totalPaidOut } from "dataquest-task-lifecycle";

totalPaidOut(allTasks); // => 20630.0 — sum of cumulative settled amounts (installments + final payment)
```

Honest accounting rules: only `PAID` tasks contribute; a `PAID` task
whose `PAYOUT_COMPLETE` entry carries no `payoutAmount` contributes 0 —
this sums only what was recorded, not what was owed; the total is
accumulated in integer minor units (`toMinorUnits`, exported for
callers that hold cents) and returned in major units, so no float error
can accumulate across the batch, while per-entry amounts are stored
verbatim after the dispatch gate. Overflow is fail-fast: a legacy
amount (or batch sum) whose minor-unit total overflows throws
`total paid out computation overflowed: inputs too large` instead of
returning `Infinity` — legacy snapshots stay readable, only summing
them fails, loudly.

### Installment payouts (`PARTIAL_PAYOUT`)

A quote that settles in tranches is recorded installment by
installment: `dispatch("PARTIAL_PAYOUT", { payoutAmount, payoutRef? })`
from `PAYOUT_PENDING` stays in `PAYOUT_PENDING` — the task only moves
to `PAID` on the closing `PAYOUT_COMPLETE`, which may itself carry 0
when the installments already covered the quote. The amount is
mandatory on this event and must be greater than 0 (a missing or zero
installment throws before anything is appended); the usual shape rules
apply (finite, ≥ 0, at most 2 decimal places). Every installment keeps
its own `payoutRef` in the audit history, so each tranche stays
traceable to its transfer.

The settlement readers sum every installment plus the final payment
as the cumulative settled amount: `remainingOwed()` reports the
shrinking balance while the task is still pending, `totalPaidOut()`
and `payoutMismatch()` read the cumulative total once the task is
`PAID`, and `isSettlementComplete(task, { exact: true })` compares
the cumulative total against the quote. Overpayment by installments
is reported, not blocked, by default — the same "negative remaining
means overpaid" rule as a single overpaid completion — but the
opt-in gates compare cumulatively when enabled: with
`requireExactPayout: true` an installment that would take the
cumulative total past the quote is refused (the exact settlement
would become unreachable) and the closing payment must bring the
cumulative total to exactly the quote; with `maxPayoutAmount` set,
splitting a payment across installments cannot smuggle it past the
cap.

Migration note: the stored fields stay major-unit numbers — no field
is renamed and no existing amount changes meaning. Only new
`dispatch()` writes are gated; a legacy snapshot or webhook payload
carrying a float amount still parses, builds, and verifies (the
`verifyPayoutWebhook` path is untouched). Callers holding integer cents
convert with the exported `fromMinorUnits` / `toMinorUnits` helpers.
For display, `formatMinorUnits` renders integer cents as one bare
fixed format — exactly two decimals, no thousands separator, no
currency symbol (`10098` → `"100.98"`, `-100` → `"-1.00"`); a
non-integer input throws the same error as `fromMinorUnits`, and the
split is integer arithmetic, so large amounts format exactly.
Callers holding amounts as text parse with the exported
`parseMinorUnits` instead of going through `Number()` first: it
accepts only a strict decimal (optional minus, at most 2 decimal
places, surrounding whitespace trimmed), rejects thousands separators,
scientific notation, and anything beyond the safe-integer range, and
round-trips with `formatMinorUnits` (`"12.34"` → `1234`).

The owed half of that comparison is `quotedAmount`: the amount the task
was agreed to pay, recorded with `dispatch(event, { quotedAmount })` —
conventionally on `ACCEPT`, the moment the price is agreed:

```ts
task.dispatch("ACCEPT", { actor: "contributor", quotedAmount: 10098.5 });
```

It follows the exact `payoutAmount` rules: finite number ≥ 0 or
`invalid dispatch options: …` before anything is appended, stored
verbatim, survives `toJSON()` / `fromJSON()` and NDJSON round-trips, is
committed into the audit-history hash chain, and a malformed value in an
untrusted snapshot is rejected as `invalid history`. The
`payoutMismatch()` helper compares the last `ACCEPT` quote against the
cumulative settled amount (every installment plus the final payment), and `mismatchedPayouts()` screens a
batch with it:

```ts
import { mismatchedPayouts, payoutMismatch } from "dataquest-task-lifecycle";

payoutMismatch(paidTask); // => { quoted: 100, paid: 90, delta: -10 } — underpaid by 10
mismatchedPayouts(allTasks); // => PAID tasks whose settled amount differs from the quote
```

The read-side counterpart to the `requireExactPayout` dispatch
gate is `isSettlementComplete(task, { exact: true })`: it
additionally requires the settled amount to equal the quote on the
last `ACCEPT` entry in integer minor units, so an under- or
overpayment no longer counts as complete. A task whose last
`ACCEPT` carries no quote can never be exactly complete (there is
nothing to compare against), so it reports `false` even though the
default call reports `true`; `unreconciledPayouts()` calls the
predicate without options, so its population is unchanged. The
balance itself is `remainingOwed(task)`: it returns
`{ quoted, paid, remaining }` in integer minor units
(`remaining = quoted - paid`, so an exact settlement reports
`remaining: 0`, an underpayment a positive balance, an overpayment
a negative one) and `undefined` when either amount was never
recorded — unlike `payoutMismatch()`, an exact settlement is still
a result, not `undefined`, because a zero balance is information
a caller displays.

`RemainingOwed` (`src/taskLifecycle.ts`, re-exported from the
package entry) is that balance's shape — exactly three fields, in
this order, every one an integer count of minor units (cents),
never a float major-unit amount:

| Field | Type | Meaning |
| --- | --- | --- |
| `quoted` | `number` | The owed amount: the `quotedAmount` on the last `ACCEPT` entry, converted through `toMinorUnits`. A later quoteless `ACCEPT` replaces an earlier quote with "no quote" rather than keeping the earlier figure. |
| `paid` | `number` | The settled amount: the cumulative total of every `PARTIAL_PAYOUT` installment plus the `PAYOUT_COMPLETE` amount, summed in minor units so no float error accumulates (`0.1 + 0.2` against a `0.3` quote settles to exactly zero). |
| `remaining` | `number` | `quoted - paid`. Positive means still owed, zero means settled exactly as quoted, negative means overpaid — overpayment is reported, never clamped or blocked here; the dispatch-time gates (`requireExactPayout`, `maxPayoutAmount`) are the ones that refuse it, and only when enabled. |

The reading is presence-based, not state-based. A
`PAYOUT_PENDING` task whose installments have landed already
reports its shrinking balance — including a negative one once the
installments pass the quote — while a task with no settled amount
recorded reports `undefined` whatever its state, and so does a
task whose last `ACCEPT` carries no quote. A recorded 0 is not an
absence: a `PAYOUT_COMPLETE` amount of 0 reads as `paid: 0` with
the full quote still remaining, and a zero quote settled at zero
reads `{ quoted: 0, paid: 0, remaining: 0 }`. A `SPLIT_SETTLED`
task reports `undefined` too: the arbitrated division rides on
the audit entry as `splitCents`, not as a payout amount, so
nothing settled is observable to compare. Amounts convert
through `toMinorUnits`, so a legacy sub-cent amount rounds to the
nearest cent per entry before summing; payout entries convert
during the history scan while the quote converts only after the
absence check, so a legacy giant payout amount throws `minor
units conversion overflowed: …` even with no quote recorded,
while a giant quote with nothing settled still answers
`undefined`. A non-task input fails fast, before any field is
read, with `invalid remainingOwed: task must be a
TaskLifecycle` — a shape check (string `id`, string `state`,
array `history`), not `instanceof`, so a shape-valid stand-in
still reads. The result is a fresh detached object on every
call; the reader never mutates or dispatches.

```ts
import { remainingOwed } from "dataquest-task-lifecycle";

remainingOwed(paidTask); // => { quoted: 10000, paid: 9000, remaining: 1000 }
remainingOwed(exactTask); // => { quoted: 10000, paid: 10000, remaining: 0 }
remainingOwed(unsettledTask); // => undefined — nothing settled to compare
```

`IsSettlementCompleteOptions` (`src/taskLifecycle.ts`, re-exported
from the package entry) is the predicate's optional second
argument — `isSettlementComplete(task, opts)`. It has exactly one
field, and an omitted `opts`, an empty object, `{ exact: undefined }`,
and `{ exact: false }` all behave identically (the presence-only
verdict):

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `exact` | `boolean` | `false` | Ask for exactness, not just evidence. With `true`, the task is complete only when the cumulative settled amount — every `PARTIAL_PAYOUT` installment plus the final `PAYOUT_COMPLETE` amount — equals the quote on the last `ACCEPT` entry, compared in integer minor units. A task whose last `ACCEPT` carries no quote can never be exactly complete (there is nothing to compare against), so it reports `false` even though the default call reports `true`; an under- or overpayment likewise reports `false` here while staying "complete" under the default. A non-boolean `exact` throws `invalid isSettlementComplete: exact must be a boolean, got …` (the value rendered with `String(...)`, so a `BigInt` renders as its digits rather than surfacing a serializer error). |

Unknown `opts` keys are ignored — this options type has no
unknown-key gate — so a misspelled key such as `exactt` silently
keeps the presence-only verdict; check the spelling against the
table. The field name and the two error wordings are shared with
the sibling escrow predicate's `IsSettlementCompleteOptions`, but
the question `exact` asks differs by domain: escrow's exact mode
asks whether the settlement conserves the deposit to the cent
(nothing still locked, the settlement report balanced), while
this one asks whether what settled equals what was quoted. Neither
verdict implies the other.

Four reading rules complete the contract. Validation runs in a
fixed order: the task shape first (a non-object task, or one
missing a string `id`, a string `state`, or an array `history`,
throws `invalid isSettlementComplete: task must be a
TaskLifecycle` — a shape check, not `instanceof`, so a shape-valid
stand-in still reads), then the `opts` shape (a `null`, array, or
non-object `opts` throws `invalid isSettlementComplete: opts must
be an object`, then the `exact` boolean check), then the state
verdict — a non-`PAID` task, `SPLIT_SETTLED` included, returns
`false` without its history ever being scanned. Only a `PAID`
task's entries are walked, and a non-object entry throws
`invalid isSettlementComplete: entry[N]: …` naming the offending
index. The presence gate runs before the exact comparison and is
literal: the last `PAYOUT_COMPLETE` entry must carry a
`payoutRef` and a `payoutAmount` that are not `undefined` — an
amount of 0 counts as recorded, and the predicate does not
re-validate the reference's shape (the dispatch and snapshot
gates own that) — so installments alone, however exactly they
cover the quote, never make a task complete without a completion
entry carrying both fields, and a `PAID` task with no completion
entry at all is `false` in both modes. The exact comparison reads
the quote off the **last** `ACCEPT` entry: a later `ACCEPT`
carrying no quote replaces an earlier quote with "no quote", not
with the earlier figure. Amounts convert through `toMinorUnits`,
so a legacy sub-cent amount rounds to the nearest cent per entry
before summing, and a non-finite or overflowing legacy amount
throws `minor units conversion overflowed: …` under `exact: true`
— the default verdict never converts anything, so the same task
still reads presence-complete. The predicate is pure in both
modes, and the batch readers keep the default population:
`unreconciledPayouts()`, `reconcilePayouts()`, and
`buildTaskSettlementReport()`'s `complete` field all call it
without options, so asking for exactness here never moves a task
into or out of those reports.

```ts
import { isSettlementComplete, TaskLifecycle } from "./src/index.js";
import type { IsSettlementCompleteOptions } from "./src/index.js";

// Settled 90 against a 100 quote, reference recorded.
isSettlementComplete(paidTask); // => true  (evidence present)
const exactOpts: IsSettlementCompleteOptions = { exact: true };
isSettlementComplete(paidTask, exactOpts); // => false (10 short)

// Settled as a 40 installment plus a 60 completion against 100.
isSettlementComplete(installmentTask, exactOpts); // => true (cumulative)
```

All three readers in one call is `buildTaskSettlementReport(task)`:
it returns `{ taskId, state, quoted?, paid?, remaining?, payoutRef?,
mismatch?, complete }` — the single-task settlement position, the
counterpart to the batch `summarizeTaskSettlements()`. The composite
answers are the helpers' own: `quoted` / `paid` / `remaining` are
`remainingOwed()`'s triple whenever both amounts were recorded,
`mismatch` is `payoutMismatch()`'s return verbatim, and `complete` is
`isSettlementComplete()`'s default presence-only verdict — an under-
or overpayment is still "complete" here, the `{ exact: true }`
variant is deliberately not folded in. Presence is per field: a
quoteless `PAID` task reports `paid` and `payoutRef` but no `quoted`,
no `remaining`, and no `mismatch`; an unsettled quoted task reports
`quoted` but no `paid`, no `remaining`, no `payoutRef`, and no
`mismatch`. A `payoutRef` on `REQUEST_PAYOUT` alone never appears —
only the `PAYOUT_COMPLETE` entry evidences the settlement. The report
is pure and detached: a fresh object on every call, and mutating it
cannot touch the task. A non-task input throws
`invalid buildTaskSettlementReport: task must be a TaskLifecycle`.

```ts
import { buildTaskSettlementReport } from "dataquest-task-lifecycle";

buildTaskSettlementReport(paidTask);
// => { taskId: "DEMO-001", state: "PAID", quoted: 10000, paid: 9000,
//      remaining: 1000, payoutRef: "xfer-88f2",
//      mismatch: { quoted: 100, paid: 90, delta: -10 }, complete: true }
```

A whole day-end batch of those reports travels as NDJSON, one
canonical JSON object per line:
`taskSettlementReportsToNdjson(results)` /
`taskSettlementReportsFromNdjson(text)`, where each result is
`{ taskId, report }` or `{ taskId, error }` — the per-task failure
form, so one un-settleable task never blocks the batch file. Every
line is canonical JSON (keys sorted recursively), so export →
import → export is byte-identical whatever key order the caller's
objects carried. Both directions validate: the envelope (exactly
`taskId` plus one of `report` / `error`), the report shape, and the
settlement arithmetic itself — `remaining` must equal
`quoted - paid`, and a `mismatch` must carry the delta
`(paid - quoted) / 100` with `quoted` / `paid` converting back to
the report's minor-unit figures — so a tampered amount fails at the
boundary instead of flowing into a reconciliation total. Import
skips blank lines, accepts `\r\n`, and attributes every failure to
its 1-based physical line number (`invalid ndjson: line 7: …`); a
repeated `taskId` is rejected, and an empty document throws (an
empty batch *value* still exports to the empty string). A success
line's envelope `taskId` must also match the report's own
`taskId`, so a line that names one task on the envelope and
another inside the report is rejected instead of filing the
figures under the wrong task (a failure entry carries no report
and is unaffected). The check
is structural plus arithmetic recomputation, not a re-verification
of the audit chain: a hand-built report whose figures happen to
add up still imports, and chain verification still belongs to
`verifyHistoryChain` over the task's own history.

A single report travels as one JSON document:
`renderTaskSettlementReportJson(report)` /
`parseTaskSettlementReportJson(text)` — the single-report mirror of
the batch NDJSON above and of escrow's `renderReportJson` /
`parseSettlementReportJson`. The text is canonical JSON (keys sorted
recursively), so rendering the same report twice is byte-identical
whatever key order the caller's object carried, and a parsed report
re-renders byte-identically; an explicit `undefined` optional field
renders exactly like the builder's report, which omits it. Both
directions validate the report shape and recompute the settlement
arithmetic — `remaining` must equal `quoted - paid`, and a
`mismatch` must be present exactly when a `PAID` task's amounts
differ, with its `delta` equal to `(paid - quoted) / 100` — so a
tampered figure fails at the boundary with
`cannot parse task settlement report JSON: …` (or
`cannot render task settlement report JSON: …` on export) instead of
flowing into a reconciliation total. The check is structural plus
arithmetic recomputation, not a re-verification of the audit chain:
a hand-built report whose figures happen to add up still imports,
and chain verification still belongs to `verifyHistoryChain` over
the task's own history. Passing `{ auditSecret }` to either
function switches to the keyed form — the report wrapped in an
HMAC-SHA256 envelope `{ v: 1, report, mac }`, the same shape as the
keyed summary envelope and escrow's keyed single-report envelope
(plain first, keyed second, in the same order escrow went). The MAC
covers the canonical JSON of the report and is compared in constant
time before any report parsing, so a rewritten persisted report —
a shifted `paid` that hides an underpayment — fails closed at
import instead of silently restating the task's position; a
correctly-signed but arithmetically wrong report still reports the
arithmetic error. The secret is a non-empty string or `Buffer`,
never written into the text, and the two forms never accept each
other, so a signed import cannot silently downgrade to the unkeyed
form.

A single report also travels as one CSV row for the bookkeeping
hop: `renderTaskSettlementReportCsv(report)` /
`parseTaskSettlementReportCsv(text)` — the single-report mirror of
the summary CSV and the spreadsheet sibling of the JSON form
above. The header is
`taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted,mismatchPaid,mismatchDelta,complete`;
`quoted` / `paid` / `remaining` stay integer minor units, the
nested `mismatch` flattens into its three major-unit figures
verbatim (a legacy sub-cent `100.004` stays `100.004`), an absent
optional field is an empty cell, and `complete` is `true` or
`false`. `taskId` and `payoutRef` are RFC 4180-quoted when they
carry a comma, quote, or line break. Import is strict — exact
header, exactly one data row, canonical integer/decimal spellings
only, the mismatch columns all empty or all present — and both
directions run the same shape check and settlement-arithmetic
recomputation as the JSON form, so a tampered figure fails with
`cannot parse task settlement report CSV: …` instead of flowing
into a reconciliation total. Passing `{ auditSecret }` to either
function switches to the keyed form — a `#mac:v1:<hex>` trailer
line after the data row, the HMAC-SHA256 digest over the
domain-separated input `task-settlement-report-csv:v1\n` followed
by the plain CSV text, the same trailer format escrow's keyed
single-report CSV uses. The plain rows stay byte-identical, so
the figures remain spreadsheet-readable; the trailer is what
makes a silent edit to any figure detectable at import, where
the MAC is compared in constant time before any CSV parsing —
and a correctly-signed but arithmetically wrong CSV still
reports the arithmetic error. The secret is a non-empty string
or `Buffer`, never written into the text, and the two forms
never accept each other, so a signed import cannot silently
downgrade to the unkeyed form. Like the other transports, this
is structural validation plus arithmetic recomputation, not a
re-verification of the audit chain.

Two reports of the same task compare with
`diffTaskSettlementReport(before, after)` — the single-task mirror
of escrow's `diffSettlementReports`. Only fields that moved are
present (`{ paidChanged: { from: 7000, to: 10000 }, … }`), and two
identical reports diff to `{}`. A field present on one side only
is a move: a quote that appeared, a payout reference that arrived,
a `mismatch` that appeared or vanished. Reports of different tasks
throw instead of reporting nonsense as one task's evolution. Like
its siblings, the diff is a comparison, not a validation: it
shape-checks both reports first, but it does not re-check that
either report's `remaining` equals `quoted - paid` — the
arithmetic stays the builders' / parsers' job.

#### Report diff types

The report diff type (`src/settlementSummary.ts`, re-exported from
the package entry) is one plain-data shape built on one rule:
absent means unchanged. Every field of `TaskSettlementReportDiff`
is optional, so two identical reports diff to `{}` and a field
present in the diff always carries a real move — there is no
`changed: false` placeholder to filter out. The `taskId` itself is
never reported: it is the identity the two reports must share, and
reports of different tasks throw instead of diffing. Every money
figure on a report is already an integer in minor units, so every
comparison is exact — unlike escrow's report diff, which compares
raw floats at integer-cent precision, there is no tolerance to
disagree about here. The one nested value, `mismatch`, compares by
its three carried figures (`quoted` / `paid` / `delta`): a mismatch
whose delta moved by a cent reports, while a mismatch rebuilt with
identical figures does not.

`TaskSettlementReportDiff` fields, in declaration order. Each
present field is a `{ from, to }` pair holding the `a` value and
the `b` value:

| Field | Type | Present when | Meaning |
| --- | --- | --- | --- |
| `stateChanged` | `{ from: TaskState, to: TaskState }` | The lifecycle state moved | The task's position before and after — for example `PAYOUT_PENDING` → `PAID` when the closing `PAYOUT_COMPLETE` lands. |
| `quotedChanged` | `{ from: number \| undefined, to: number \| undefined }` | The quoted (owed) amount moved | The last `ACCEPT` quote in integer minor units. `undefined` means no quote is recorded, so a quote that appeared (or vanished) is a move, and a quoted 0 is distinct from no quote. |
| `paidChanged` | `{ from: number \| undefined, to: number \| undefined }` | The settled amount moved | Every `PARTIAL_PAYOUT` installment plus the `PAYOUT_COMPLETE` amount, in integer minor units. `undefined` means nothing settled is recorded; a settled 0 still counts as recorded and is distinct from `undefined`. |
| `remainingChanged` | `{ from: number \| undefined, to: number \| undefined }` | The outstanding balance moved | `quoted - paid` in integer minor units, positive still owed, zero settled exactly, negative overpaid. Present only when both amounts were recorded, so it appears exactly when the second side lands; it is reported separately from `quotedChanged` / `paidChanged` — both sides moving by the same amount leaves the balance untouched and reports no `remainingChanged`. |
| `payoutRefChanged` | `{ from: string \| undefined, to: string \| undefined }` | The payout reference moved | The external payment reference from the last `PAYOUT_COMPLETE` entry — which transfer settled the task. A re-settlement against a new transfer is a change even when every figure agrees. A reference on `REQUEST_PAYOUT` alone never appears on a built report. |
| `mismatchChanged` | `{ from: PayoutMismatch \| undefined, to: PayoutMismatch \| undefined }` | The discrepancy appeared, vanished, or any of its three figures moved | The quote-vs-settled discrepancy exactly as `payoutMismatch()` reports it — on a built report, present only when the task is `PAID`, both amounts were recorded, and they differ in integer minor units, so settling exactly as quoted reports `to: undefined`. The carried figures are major-unit numbers (`quoted` / `paid` verbatim, including a legacy sub-cent `100.004`; `delta` an exact multiple of 0.01), compared exactly on all three. Both sides are detached copies. |
| `completeChanged` | `{ from: boolean, to: boolean }` | The settlement-complete verdict flipped | `isSettlementComplete()`'s default presence-only verdict: `PAID` and the last `PAYOUT_COMPLETE` entry carries both a `payoutRef` and a `payoutAmount`. An under- or overpayment is still "complete", so a money move alone never flips it — the closing entry, or its reference arriving, does. |

Reading rules for `diffTaskSettlementReport`:

- Presence itself is a move on the five optional dimensions
  (`quoted`, `paid`, `remaining`, `payoutRef`, `mismatch`):
  `undefined` → a value and a value → `undefined` both report,
  even when the figures that stayed put agree. `state` and
  `complete` are always present on a report, so they report plain
  value moves and flips.
- The derived dimensions report on their own entries, never folded
  into `quotedChanged` / `paidChanged`: an installment landing
  moves `paidChanged` and `remainingChanged` together while
  `completeChanged` stays absent (the task is still
  `PAYOUT_PENDING` until the closing `PAYOUT_COMPLETE`), and a
  `payoutRef` arriving on the completion entry reports
  `payoutRefChanged` and `completeChanged` together.
- Both inputs are shape-checked before any field compare, so a
  non-report throws instead of diffing as "no change" or as a
  phantom move: a non-object throws
  `invalid task settlement report diff: both reports must be objects`,
  and a record-shaped but malformed report throws
  `invalid task settlement report diff: …` naming the fault (an
  unknown field; a missing `taskId` / `state` / `complete`; a
  `taskId` that is empty or over `MAX_TASK_ID_LENGTH` (256)
  characters; a `state` that is not a `TaskState`; a
  `quoted` / `paid` that is not a non-negative safe integer or a
  `remaining` that is not a safe integer when present; a
  `payoutRef` that is empty or over `MAX_PAYOUT_REF_LENGTH` (256)
  characters when present; a `mismatch` that is not exactly
  `{ quoted, paid, delta }` with finite numbers; a `complete` that
  is not a boolean). Reports of different tasks throw
  `task settlement report diff failed: cannot diff reports of different tasks ("<a>" vs "<b>")`.
- This is a comparison, not a validation: it does not re-check that
  either report's `remaining` equals `quoted - paid`, that its
  `mismatch` is present exactly when a `PAID` task's amounts differ
  (or that its `delta` arithmetic holds), or that its figures match
  any audit history — a well-shaped but arithmetically wrong pair
  still diffs field by field. Run a report through
  `buildTaskSettlementReport` (or its history through
  `verifyHistoryChain`) when the input itself is untrusted; the
  JSON / CSV / NDJSON transports recompute the arithmetic at their
  boundaries.
- The call is pure: neither report is mutated, and every object the
  diff carries — the `mismatch` copies — is detached from the
  inputs.

```ts
import { diffTaskSettlementReport } from "dataquest-task-lifecycle";

const before = { taskId: "T-1", state: "PAYOUT_PENDING",
  quoted: 10000, paid: 7000, remaining: 3000, complete: false };
const after = { taskId: "T-1", state: "PAYOUT_PENDING",
  quoted: 10000, paid: 10000, remaining: 0, complete: false };
diffTaskSettlementReport(before, after);
// { paidChanged: { from: 7000, to: 10000 },
//   remainingChanged: { from: 3000, to: 0 } }
// (The quote did not move; the second installment closed the
// balance. `complete` did not move either — the task is still
// `PAYOUT_PENDING` until the closing `PAYOUT_COMPLETE`.)

diffTaskSettlementReport(before, before); // {} — identical reports
```

`payoutMismatch()` returns `undefined` — no mismatch to report — when
the task is not `PAID`, when either amount was never recorded (the
library cannot compare what it cannot observe), or when the two
amounts round to the same cent. The comparison runs in integer minor
units: `delta` is
`(toMinorUnits(paid) - toMinorUnits(quoted)) / 100`, negative means
underpaid, positive overpaid. That matters for legacy sub-cent pairs,
which parse fine but were never writable through `dispatch()`: quoted
100.005 / paid 100.004 reports `delta: -0.01`, while 100.001 / 100.002
rounds to the same cent and is no mismatch — so the
`summarizeTaskSettlements()` gap identity holds for legacy pairs too.
All five settlement readers fail fast on malformed input instead of
dying as a bare `TypeError` or silently answering: `totalPaidOut()`,
`totalQuoted()`, `totalRemainingOwed()`, and `mismatchedPayouts()` throw
`invalid <fn>: tasks must be an array` on a non-array batch and name
the first non-task entry, and `payoutMismatch()` throws
`invalid payoutMismatch: task must be a TaskLifecycle` on a task that
is not a task-shaped object — a string batch used to silently answer
0, and a plain `{}` used to silently answer `undefined`. Since
backlog #1459, `totalPaidOut()`, `totalQuoted()`, and
`totalRemainingOwed()` also reject a task id appearing twice in the
batch — `invalid totalPaidOut: duplicate task "<id>"` /
`invalid totalQuoted: duplicate task "<id>"` /
`invalid totalRemainingOwed: duplicate task "<id>"` — checked before any
figure is summed, so the same task passed twice can never double a
settlement total; the check covers every task regardless of state,
the same rule `summarizeTaskSettlements()` already applies.

The batch form of the owed half is `totalQuoted()`: it sums the last
`ACCEPT` quote across `PAID` tasks in integer minor units, the exact
pair of `totalPaidOut()`:

```ts
import { totalPaidOut, totalQuoted } from "dataquest-task-lifecycle";

totalQuoted(allTasks); // => 220.0 — sum of recorded ACCEPT quotes on PAID tasks
totalQuoted(allTasks) - totalPaidOut(allTasks); // => net owed-minus-settled gap
```

It follows the same honest rules as `totalPaidOut()`: only `PAID`
tasks contribute — a quote on an in-flight task is a promise, not a
settlement, so it never enters the total; a `PAID` task whose last
`ACCEPT` carries no quote contributes 0; a `quotedAmount` recorded on
any other event is ignored (the field is generic dispatch metadata);
and overflow is fail-fast with
`total quoted computation overflowed: inputs too large`. On a batch
where every task carries both amounts, the net gap equals the sum of
`quoted - paid` over the tasks `mismatchedPayouts()` flags — each
`payoutMismatch()` delta is `paid - quoted`, so the batch gap is the
negated sum of the per-task deltas. That identity holds if and only
if every `PAID` task carries a quote: a quoteless `PAID` task
contributes 0 to the quoted total but its settled amount to the paid
total, so the gap additionally absorbs that settled amount — the demo
batch pins the shape, gap -9849 against a -249.5 delta sum, the
-10098.5 difference being exactly DEMO-001's quoteless settlement of
10098.5. A quoteless or unpaid task still
counts in the batch totals but is invisible to `payoutMismatch()`,
so it sits outside that identity by construction.

The batch form of the outstanding balance is
`totalRemainingOwed()`: it delegates each task to
`remainingOwed()` and sums the `remaining` figures in integer minor
units, completing the batch trio with `totalQuoted()` and
`totalPaidOut()`:

```ts
import { totalRemainingOwed } from "dataquest-task-lifecycle";

totalRemainingOwed(allTasks); // => 6000 — minor units still owed across the batch
```

Unlike the quoted/paid pair it is presence-based, not
state-based, exactly like `remainingOwed()`: a task
mid-installments in `PAYOUT_PENDING` contributes its shrinking
balance, a quoteless or unpaid task contributes 0, and an overpaid
task contributes its negative balance unclamped, so overpayments
offset underpayments in the total. Overflow is fail-fast with
`total remaining owed computation overflowed: inputs too large`.

The one-call form of that pair is `summarizeTaskSettlements()`: it
returns the whole batch position at once — task and `PAID` counts,
`quotedTotal` and `paidTotal` in integer minor units, the `gap`
(`quotedTotal - paidTotal`), the `mismatched` count, and the
`unquotedPaid` / `unquotedPaidTotal` split that makes the gap's
identity visible in the numbers instead of only in documentation:
`gap + unquotedPaidTotal` is the negated sum of the per-task
`payoutMismatch()` deltas, for every batch.

```ts
import { summarizeTaskSettlements } from "dataquest-task-lifecycle";

summarizeTaskSettlements(allTasks);
// => { tasks: 6, paid: 3, quotedTotal: 650000, paidTotal: 1634900,
//      gap: -984900, mismatched: 1, unquotedPaid: 1,
//      unquotedPaidTotal: 1009850 }
```

The demo batch pins the shape: 6 tasks, 3 `PAID`, quoted 650000,
paid 1634900, gap -984900, 1 mismatched (DEMO-005, delta -249.5),
1 unquoted `PAID` task (DEMO-001, settled 10098.5 with no recorded
quote). Single-currency by construction — tasks carry no currency
field, so a batch mixing currencies must be grouped by currency by
the caller first — and overflow is fail-fast, like the two helpers
it builds on. A task id appearing twice in the batch throws
(`invalid summarizeTaskSettlements: duplicate task "<id>"`) before
any figure is summed, whatever the tasks' states — the same
fail-closed rule `reconcilePayouts` applies. An empty batch returns
an all-zero summary.

The summary also has canonical text forms, so a caller doing batch
reconciliation no longer has to hand-write the export — the escrow
`renderReportCsv` / `parseSettlementReportCsv` /
`renderReportJson` / `parseSettlementReportJson` paradigm, for this
summary:

```ts
import {
  parseTaskSettlementsCsv,
  parseTaskSettlementsJson,
  renderTaskSettlements,
  renderTaskSettlementsCsv,
  renderTaskSettlementsJson,
  summarizeTaskSettlements,
} from "dataquest-task-lifecycle";

const summary = summarizeTaskSettlements(allTasks);
renderTaskSettlements(summary);
// => "Task settlements summary\nTasks: 6 (paid: 3)\nQuoted total: 6500.00\nPaid total: 16349.00\nGap: -9849.00 (overpaid)\nMismatched payouts: 1\nUnquoted paid tasks: 1\nUnquoted paid total: 10098.50\nAmounts are integer minor units (cents)."
renderTaskSettlementsCsv(summary);
// => "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal\n6,3,650000,1634900,-984900,1,1,1009850"
renderTaskSettlementsJson(summary);
// => '{"tasks":6,"paid":3,"quotedTotal":650000,"paidTotal":1634900,"gap":-984900,"mismatched":1,"unquotedPaid":1,"unquotedPaidTotal":1009850}'
parseTaskSettlementsCsv(renderTaskSettlementsCsv(summary)); // => the same summary
parseTaskSettlementsJson(renderTaskSettlementsJson(summary)); // => the same summary
```

The CSV is a header row plus exactly one data row, in canonical
field order, all money figures integer minor units — a row that
pastes straight into a reconciliation spreadsheet or a settlement
statement. The JSON writes the same eight fields as numbers, in
canonical key order, for the API/storage hop. Unlike escrow's CSV,
which drops the deposit breakdown and audit window, this CSV
carries the whole summary: a parsed value is the full summary and
re-renders byte-identically. Both parsers are strict and fail
closed — a bad header, a wrong column count, a non-integer or
non-canonical amount (`5.0`, `1e3`, `007`), a negative count or
total, a `gap` that does not equal `quotedTotal - paidTotal`, a
missing or unknown field, or string amounts in JSON all throw with
the direction's prefix instead of returning a half-summary — and
both renderers apply the same shape check before emitting text, so
a malformed object never becomes a plausible-looking document.
CRLF endings, a trailing newline, trailing blank lines, a UTF-8
BOM, and RFC 4180 quoted fields are transport artifacts and parse;
import is structural validation only, not a re-verification of the
audit histories the summary claims to summarize.

The JSON form also has a keyed variant for the storage hop, where
the file itself cannot be trusted: `renderTaskSettlementsJson(summary, { auditSecret })`
wraps the summary in an HMAC-SHA256 envelope —
`{"v":1,"summary":{...},"mac":"..."}` — where `mac` is the hex
digest over the canonical JSON of the summary (keys sorted, so a
document reordered by a JSON round-trip still verifies), compared
in constant time on parse, and the secret never appears in the
text. `parseTaskSettlementsJson(text, { auditSecret })` rejects a
wrong or missing secret, a tampered summary or MAC, a non-`1`
version, or any extra envelope field (including a smuggled secret)
— and still runs the shape check after the MAC passes, so a
correctly-signed but malformed summary reports a shape error, never
a silent accept. The two forms never accept each other: a keyed
document parsed without a secret fails the shape check on its
envelope fields, and a plain document parsed with a secret fails
the envelope check, so a signed import cannot silently downgrade
to the unkeyed form. The same honest limit applies in both forms:
the MAC authenticates the document; it does not re-verify the
audit histories the summary claims to summarize — that still
belongs to `verifyHistoryChain` over the tasks' own histories. The
secret is the same `AuditChainOptions` shape the hash-chain
functions take: a non-empty string or `Buffer`, a configuration
error when empty or mistyped, and key storage and distribution
remain the caller's responsibility. The CSV form gets the trailer
variant of the same layer: passing `{ auditSecret }` to
`renderTaskSettlementsCsv` / `parseTaskSettlementsCsv` appends a
`#mac:v1:<hex>` line after the data row — HMAC-SHA256 over the
domain-separated input `task-settlements-summary-csv:v1\n` followed
by the plain CSV text, a tag distinct from the single-report CSV's
so trailers never cross-verify. The plain rows stay byte-identical
and spreadsheet-readable; the trailer makes a silent edit to any
total detectable at import, where the MAC is compared in constant
time before any CSV parsing and a correctly-signed but
arithmetically wrong CSV still reports the arithmetic error. The
two forms never accept each other, and the secret is never written
into the text.

#### Tamper-evident settlement reports

A settlement summary is a money document: whoever can edit the
stored file can move a total. The keyed JSON form exists for that
hop — `renderTaskSettlementsJson(summary, { auditSecret })` wraps
the summary in an HMAC-SHA256 envelope so a silent edit to any
figure is detected at import, and `parseTaskSettlementsJson(text,
{ auditSecret })` fails closed on every forgery shape: a tampered
field, an arithmetic-consistent edit that moves a total and the
gap together, a MAC re-computed under a guessed secret, a wrong
secret, or a downgrade attempt that drops the envelope and parses
as plain JSON. The envelope type is
`KeyedTaskSettlementsSummaryJson` (`src/settlementSummary.ts`,
re-exported from the package entry):

| Field | Form | Meaning |
| --- | --- | --- |
| `v` | The number `1` (any numeric spelling, `1e0` included) | Envelope version. It sits outside the MAC coverage — the MAC authenticates the summary, not the tag — and any other value is rejected (`unsupported keyed summary version …`) before the MAC is compared, so a future format can never be read as this one. |
| `summary` | The eight-field `TaskSettlementsSummary` | The batch position being authenticated, written in canonical field order. On parse it must still pass the full shape and self-consistency check after the MAC verifies. |
| `mac` | 64 lowercase hex characters | HMAC-SHA256 over the canonical JSON of `summary`: object keys sorted recursively, array order preserved, no whitespace. A JSON round-trip that reorders keys — or a pretty-printer that reflows the document — therefore still verifies, while any figure change does not. |

Reading rules, each pinned by `test/keyedTaskSettlementsSummary.test.ts`
against `src/settlementSummary.ts`:

- Check order is deliberate and differs by direction. Render:
  secret first (an empty or mistyped `auditSecret` is a
  configuration error, never a verification result), then the
  shape check, then the MAC — a malformed summary is refused
  before any document exists. Parse: envelope shape first
  (exactly `v`/`summary`/`mac`, `v` exactly `1`, `mac` exactly 64
  lowercase hex characters), then the MAC in constant time, then
  the summary shape — so a correctly-signed but malformed summary
  reports a shape error, and a tampered one reports
  `mac mismatch` even when the edit kept the arithmetic
  consistent.
- The MAC comparison guards the decoded length before
  `timingSafeEqual`: a forged, truncated-then-padded, or otherwise
  wrong digest is a `mac mismatch` verdict, never a length
  exception. A digest that is not 64 lowercase hex characters at
  all fails earlier, at the format gate.
- Canonicalization fails closed instead of normalizing: a
  non-finite figure (JSON text `1e999` parses as `Infinity`) or
  any non-JSON value throws rather than being MACed as the `null`
  `JSON.stringify` would have substituted, and the render-side
  shape check refuses non-finite and `undefined` figures before
  canonicalization is reached.
- The secret is a non-empty string or `Buffer` (the same
  `AuditChainOptions` shape the hash-chain functions take); the
  two shapes holding the same bytes produce the same MAC and
  verify each other's documents. The renderer writes only the
  three envelope fields and never serializes the secret in any
  encoding. An explicit `undefined` secret is an omission at
  runtime (the plain form); the type layer rejects it under
  `exactOptionalPropertyTypes`.
- The two forms never accept each other, in either direction, so
  a signed import cannot silently downgrade to the unkeyed form.
  Both calls are pure: rendering snapshots the summary (mutating
  the input afterwards changes nothing), and each parse returns a
  fresh object.
- Honest limit: a MAC is not a signature. Anyone holding the
  secret can mint a valid envelope, so key storage and
  distribution remain the caller's responsibility, and the MAC
  authenticates the document only — it does not re-verify the
  audit histories the summary claims to summarize (that still
  belongs to `verifyHistoryChain` over the tasks' own histories).

```ts
import {
  parseTaskSettlementsJson,
  renderTaskSettlementsJson,
} from "dataquest-task-lifecycle";

const summary = { tasks: 6, paid: 3, quotedTotal: 650000,
  paidTotal: 1634900, gap: -984900, mismatched: 1,
  unquotedPaid: 1, unquotedPaidTotal: 1009850 };
const text = renderTaskSettlementsJson(summary, { auditSecret: "settlement-audit-secret" });
// => '{"v":1,"summary":{"tasks":6,"paid":3,"quotedTotal":650000,"paidTotal":1634900,"gap":-984900,"mismatched":1,"unquotedPaid":1,"unquotedPaidTotal":1009850},"mac":"14c53c81a259a1a8b30b2109036269f378169ac943f6123dc82251fcd8f2b16e"}'
parseTaskSettlementsJson(text, { auditSecret: "settlement-audit-secret" });
// => the same summary

// An arithmetic-consistent forgery: quote and gap raised together,
// so gap === quotedTotal - paidTotal still holds.
const forged = JSON.parse(text);
forged.summary.quotedTotal += 100000;
forged.summary.gap += 100000;
parseTaskSettlementsJson(JSON.stringify(forged), { auditSecret: "settlement-audit-secret" });
// throws: cannot parse task settlements JSON: mac mismatch
```

#### Summary CSV types

The summary CSV type (`src/settlementSummary.ts`, re-exported from
the package entry) is an alias, not a subset:
`TaskSettlementsSummaryCsv` is the whole `TaskSettlementsSummary`,
nothing less. Unlike escrow's `SettlementReportCsv`, which drops
its report's deposit breakdown, settlement parameters, and audit
window, this CSV carries all eight summary fields, so a parsed
value is the full summary and re-renders byte-identically; no
field is ever invented on import. The single-report sibling
`TaskSettlementReportCsv` makes the same whole-value choice for
one task's report (ten columns, the nested `mismatch` flattened);
the two aliases differ in what they carry — a batch position
versus one task's position — never in how much of it they carry.

`TaskSettlementsSummaryCsv` columns, in canonical order — the
declaration order of `TaskSettlementsSummary`, which is also the
JSON rendering's key order. The header row is exactly
`tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal`,
followed by exactly one data row:

| Column | Summary field | Cell form | Meaning |
| --- | --- | --- | --- |
| 1 | `tasks` | Canonical integer, non-negative | Number of tasks in the batch, of every state. Only `PAID` tasks contribute to any money figure or count below. |
| 2 | `paid` | Canonical integer, non-negative | Number of `PAID` tasks in the batch. Never exceeds `tasks` in a well-formed document. |
| 3 | `quotedTotal` | Canonical integer, non-negative | Sum of the last `ACCEPT` quotes across `PAID` tasks, in integer minor units. A `PAID` task with no recorded quote contributes 0 here and is counted in `unquotedPaid` instead. |
| 4 | `paidTotal` | Canonical integer, non-negative | Sum of the recorded settled amounts across `PAID` tasks, in integer minor units. |
| 5 | `gap` | Canonical integer, may be negative | `quotedTotal - paidTotal` in minor units: the batch's net owed-minus-settled gap. Negative means the batch settled more than it was quoted. The only column that may carry a minus sign. |
| 6 | `mismatched` | Canonical integer, non-negative | Number of `PAID` tasks whose settled amount differs from their quote — the `payoutMismatch` population. Never exceeds `paid`. |
| 7 | `unquotedPaid` | Canonical integer, non-negative | Number of `PAID` tasks with no recorded quote on their last `ACCEPT` entry (or no `ACCEPT` entry at all). Never exceeds `paid`. |
| 8 | `unquotedPaidTotal` | Canonical integer, non-negative | Settled amount of the `unquotedPaid` tasks, in minor units — the part of `paidTotal` the gap cannot attribute to a quote. Never exceeds `paidTotal`. With it, `gap + unquotedPaidTotal` is the negated sum of the per-task `payoutMismatch` deltas. |

Reading rules for `renderTaskSettlementsCsv` /
`parseTaskSettlementsCsv`:

- Every cell is a canonical integer spelling — `0`, a positive
  integer with no leading zeros, or a negative integer with no
  leading zeros. `5.0`, `1e3`, `007`, `-0`, `+5`, and ` 5` are all
  rejected (`cannot parse task settlements CSV: <field> must be a
  canonical integer, …`), so a parsed summary re-renders
  byte-identically instead of silently normalizing the spelling a
  caller wrote. Every value must also be a safe integer
  (`Number.MAX_SAFE_INTEGER` bound): past it, `Number` would
  round-trip to a different figure and break the
  `parse(render(s)) === s` identity both directions promise.
  Integers contain no comma, quote, or line break, so no cell ever
  needs quoting in practice; the renderer still runs every value
  through the RFC 4180 escaper, and the parser accepts RFC 4180
  quoted fields, a UTF-8 BOM, CRLF/CR endings, and trailing blank
  lines as transport artifacts.
- Both directions enforce the same shape plus self-consistency,
  failing closed with the direction's prefix
  (`cannot render task settlements summary as CSV: …` on export,
  `cannot parse task settlements CSV: …` on import): exactly the
  eight fields (a missing or unknown field is rejected), every
  field a safe integer, every field non-negative except `gap`,
  `gap === quotedTotal - paidTotal`, and the four cross-field
  consistencies a real `summarizeTaskSettlements` output always
  satisfies (`paid <= tasks`, `mismatched <= paid`,
  `unquotedPaid <= paid`, `unquotedPaidTotal <= paidTotal`). The
  document must hold exactly two records — header plus one data
  row; a blank record anywhere but the trailing line-ending noise
  changes the record count and fails. This is structural
  validation only: importing a summary does not re-verify the
  audit histories it claims to summarize — a hand-built row with
  internally consistent fields parses, just as it would render.
- The keyed form adds no column: with `{ auditSecret }`, a
  `#mac:v1:<hex>` trailer line follows the data row, the
  HMAC-SHA256 digest over the domain-separated input
  `task-settlements-summary-csv:v1\n` followed by the plain CSV
  text exactly as rendered (header and data row joined by `\n`,
  no trailing newline) — a tag distinct from the single-report
  CSV's `task-settlement-report-csv:v1`, so trailers never
  cross-verify. The trailer is checked before any CSV parsing
  (transport noise normalized away first, the MAC compared in
  constant time), and only then do the structural and arithmetic
  checks above run, so a correctly-signed but arithmetically
  wrong CSV still reports the arithmetic error. The two forms
  never accept each other: a keyed document parsed without a
  secret fails the record count (the trailer is a third record),
  and a plain document parsed with a secret fails the trailer
  check. The secret is a non-empty string or `Buffer` (the same
  `AuditChainOptions` shape the hash-chain functions take), never
  written into the text; an empty or mistyped secret is a
  configuration error on both sides. The MAC authenticates the
  CSV text; it does not re-verify the audit histories.
- Both calls are pure: the summary is only read on render, the
  input string only read on parse, and a parse returns a fresh
  object — a second parse of the same text yields an independent
  copy.

```ts
import {
  parseTaskSettlementsCsv,
  renderTaskSettlementsCsv,
} from "dataquest-task-lifecycle";

renderTaskSettlementsCsv(summary);
// => "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal\n6,3,650000,1634900,-984900,1,1,1009850"
parseTaskSettlementsCsv(renderTaskSettlementsCsv(summary));
// => the same summary — all eight fields, nothing invented
```

The same summary also has a plain-text form for a log line or a
terminal paste: `renderTaskSettlements(summary)` prints a title
line, a counts line, the three money lines (amounts through
`formatMinorUnits`, two decimals, no currency symbol), the
mismatched and unquoted rows, and a units line, in that fixed
order. The gap carries its meaning in parentheses — `(overpaid)`
when the batch settled more than it was quoted, `(underpaid)` when
it settled less, `(balanced)` when the totals agree. It is a
display form only: there is no parser back (the CSV and JSON forms
are the round-trippable ones), and it applies the same shape check
first, so a malformed summary throws
`cannot render task settlements summary: …` instead of printing a
plausible-looking document.

The same question one re-run later — "what moved since the summary
I stored?" — is `diffTaskSettlementsSummaries(before, after)`, the
dataquest-side mirror of escrow's `diffSettlementReports` (backlog
#1092): it reports one `{ <field>Changed: { from, to } }` entry per
moved field, and `{}` when nothing moved. Every comparison is an
exact integer comparison (all eight fields are integer minor units
or counts, so there is no float tolerance to disagree about), and
`gap` is its own entry, reported separately from `quotedTotal` /
`paidTotal` — a re-run that moves both totals by the same amount
leaves the gap untouched and reports no `gapChanged`:

```ts
import { diffTaskSettlementsSummaries } from "dataquest-task-lifecycle";

const before = { tasks: 6, paid: 3, quotedTotal: 650000,
  paidTotal: 1634900, gap: -984900, mismatched: 1,
  unquotedPaid: 1, unquotedPaidTotal: 1009850 };
const after = { ...before, paidTotal: 1635000, gap: -985000 };
diffTaskSettlementsSummaries(before, after);
// => { paidTotalChanged: { from: 1634900, to: 1635000 },
//      gapChanged: { from: -984900, to: -985000 } }
```

Two honest limits, both forced by what the summary carries: the
diff is a comparison, not a validation — it never re-checks that
either summary's `gap` equals `quotedTotal - paidTotal` — and
there is no identity guard, because a summary carries no batch id
at all (unlike escrow's `escrowId` check), so diffing summaries of
two different batches is the caller's responsibility. Both inputs
must still be summaries at all — a missing or unknown field, or a
non-integer field, throws
`invalid task settlements summary diff: …` instead of diffing as
no change or a phantom move (backlog #1276). The full
`TaskSettlementsSummaryDiff` field table is collected under
"Snapshot diff types" in the Persistence section.

### Payout webhooks

The in-process `subscribe()` hook cannot notify anything outside the
process. `buildPayoutWebhook(task, secret)` closes that gap for the
payout path: it derives a compact signed notification from a `PAID`
task's audit history — the dataquest-side peer of escrow's
`src/webhooks.ts`:

```ts
import { buildPayoutWebhook, verifyPayoutWebhook } from "dataquest-task-lifecycle";

const { payload, signature } = buildPayoutWebhook(paidTask, webhookSecret);
// payload: { event: "PAYOUT_COMPLETE", taskId, payoutRef?, payoutAmount?, quotedAmount?, at, eventId }
// signature: "sha256=<hex>"
```

The payload carries both sides of settlement reconciliation: the
settled side (`payoutRef`/`payoutAmount`, from the `PAYOUT_COMPLETE`
entry) and the owed side (`quotedAmount`, from the last `ACCEPT`
entry — the same derivation `payoutMismatch()` uses in-repo). A
receiver can therefore recompute the quoted-vs-settled comparison
locally, without querying the sender's store. Each field follows the
same advisory omission rule: when its source entry carries no value,
the key is omitted entirely (legacy `PAID` tasks keep building
unchanged), and every present field is covered by the signature. The
signed bytes are the canonical JSON serialization of the payload:
object keys sorted recursively (arrays keep their order), so a
receiver that rebuilds the payload object in a different key order
still verifies — verify over the raw body bytes when you have them,
and over the parsed object only in-process. The wire form is the
sorted order, not the field order the payload is documented in. The
payload only carries the data — whether a `quotedAmount` /
`payoutAmount` difference is a problem, and what to do about it,
remains the receiver's adjudication. Opt-in gate: pass
`{ requirePayoutRef: true }` to refuse building a notification for a
`PAID` task whose `PAYOUT_COMPLETE` entry carries no `payoutRef`
(single build throws; the batch path records it as that task's
`{ taskId, error }` without blocking the rest). Default off, so
legacy ref-less `PAID` tasks keep building unchanged. Public-key
alternative: pass `{ signingKey: { keyId, privateKey } }` (and
`undefined` as the positional secret) to sign with Ed25519 instead
of the shared secret — the signature is then `ed25519=<base64>`
(the raw 64-byte signature, base64-encoded) over the same canonical
bytes, the built webhook carries the `keyId`, delivery sends it as
the `X-Key-Id` header, and the receiver verifies with
`{ publicKey }` (one key) or `{ keyResolver, keyId }` (look the id
up per webhook; an unknown id fails closed as `false`, never
throws). Opt-in key pinning: pass `{ expectedKeyId: "key-1" }` to pin
the one signing key this receiver accepts — after the signature
matches on the Ed25519 path, the webhook's `keyId` (the `X-Key-Id`
header value, passed as `keyId`) must equal it, or verification
returns `false`; a missing `keyId` fails closed the same way, so a
sender holding two registered keys cannot have either one accepted.
With `{ publicKey }`, pass the observed header value as `keyId`
alongside the pin. The HMAC path has no key id to bind and is
unaffected. The two credential shapes are mutually exclusive when
signing — passing a secret together with a `signingKey` throws a
configuration error — and on the verify side the positional secret
still does not compose with a `publicKey`/`keyResolver`; the
rotation list does (see the dual-credential paragraph below). A
scheme/credential mismatch (an `ed25519=` signature
checked against only an HMAC secret, or vice versa) fails closed
as `false`. Key distribution is the caller's responsibility,
exactly as HMAC secret distribution is: the sender keeps the
private key and publishes the public key, or its `keyId` → key
mapping, out of band. The batch build accepts the same
`signingKey` option and signs every webhook in the batch under it.
Both entry points fail closed on unknown option keys: a typo'd option (say
`requirePayoutAmout` on the build side or `maxAge` on the verify
side) throws a configuration error naming the key before any signing
or verification work, instead of silently falling back to the
default. The signing secret itself is validated the same way: a
secret that is not a string or Buffer (a number, `null`, an object,
…) throws `cannot build payout webhook: signing secret must be a
string or Buffer` before any signing work, instead of dying inside
`createHmac` as a bare `TypeError`; an empty string or Buffer still
reports `must not be empty`. The same fail-closed shape rule covers
the other inputs: a `null`, array, number, or string `opts` (and a
`null`/array `task`, `webhook`, or `attempt`) throws a configuration
error naming the value (`…: opts must be an object`, `…: task must
be an object`, …) before any field is read, never a bare `TypeError`
— the batch build turns a `null` task into that task's
`{ taskId: "unknown", error }` and still builds the rest, and the
dedupe/outbox constructors and their `restore()` /
`restoreSignedSnapshot()` paths inherit the same guard. The batch build shares the guard (a
wrong-type secret throws for the whole batch), and the fan-out
inherits it per endpoint (a bad endpoint secret fails only that
endpoint, with zero fetch calls).

Field-set audit (checked field by field against the audit history
and escrow's `SettlementWebhookPayload`): every identifier and
settlement field deterministically derivable from the same history
is carried — no further field is added, and the exact set and
canonical key order are pinned by snapshot tests
(`test/payoutWebhookFieldSet.test.ts`):

| Payload field | Source | Escrow counterpart | When omitted |
| --- | --- | --- | --- |
| `event` | constant `"PAYOUT_COMPLETE"` | `event` (`"escrow.settled"`) | never |
| `taskId` | the task's own `id` | `escrowId` | never |
| `payoutRef` | `PAYOUT_COMPLETE` entry | — (escrow identifies settlement via `escrowId` + `parties`) | the entry carries no ref |
| `payoutAmount` | `PAYOUT_COMPLETE` entry | — (escrow splits amounts across the `parties` ledger) | the entry carries no amount |
| `quotedAmount` | last `ACCEPT` entry | `deposit` is the closest owed-side field | the last `ACCEPT` entry carries no quote |
| `at` | payload build time | `at` | never |
| `eventId` | build (deterministic derivation / injected) | `eventId` | never |

The remaining history fields are deliberately not carried: `actor`
is a caller-asserted role label (`contributor` / `reviewer` /
`system`), not a unique payee identity; `note` is free-text
annotation, not settlement data; `seq` / `from` / `to` / `prevHash` /
`hash` are audit-chain internals. Escrow's `deposit` / `parties`
ledger has no dataquest counterpart to derive from — the history
records no per-party inflow/outflow — so none is invented here.

The build and verify option surfaces, collected in one place (each
row checked against `src/settlementWebhook.ts`):

`BuildPayoutWebhookOptions` — `buildPayoutWebhook(task, secret, opts?)`:

| Option | Default | Semantics |
| --- | --- | --- |
| `now` | real clock | payload `at` timestamp (`Date \| string`); inject a fixed value for deterministic signatures |
| `eventId` | deterministic settlement-evidence derivation (`payout-<taskId>-<completionSeq>-<hash-prefix>`, `crypto.randomUUID()` only when the task has no `PAYOUT_COMPLETE` entry) | payload `eventId`; must be non-empty and at most `MAX_EVENT_ID_LENGTH` (256) characters — longer throws, never truncated |
| `requirePayoutRef` | `false` | when `true`, a `PAID` task whose `PAYOUT_COMPLETE` entry carries no `payoutRef` fails to build; a missing `payoutAmount` never blocks, and a task with no `PAYOUT_COMPLETE` entry fails the gate the same way |
| `signingKey` | absent (HMAC path, positional `secret` required) | `{ keyId, privateKey }` Ed25519 signing: signature `ed25519=<base64>`, built webhook carries `keyId`; mutually exclusive with the positional secret (both together throw) |

`BuildPayoutWebhooksOptions` — `buildPayoutWebhooks(tasks, secret, opts?)`:

| Option | Default | Semantics |
| --- | --- | --- |
| `now` | real clock at call time | one shared payload `at` for the whole batch, resolved once per call; an invalid value is a call-level error that throws for the whole batch |
| `eventIdFactory` | per-task deterministic derivation | called once per task, in input order; a non-function value throws for the whole batch, while a factory return that is non-string, empty, or over the 256-character cap fails only that task |
| `requirePayoutRef` | `false` | per-task pass-through of the single-build gate: a gated task records its `{ taskId, error }` and never blocks the rest |
| `signingKey` | absent (HMAC path) | signs every webhook in the batch under the one Ed25519 key; the positional `secret` must then be `undefined` |

`VerifyPayoutWebhookOptions` — `verifyPayoutWebhook(body, signature, secret, opts?)`
(the `Strict` column is `verifyPayoutWebhookStrict`, which switches
the three freshness/identity gates on by default):

| Option | Default | Strict | Semantics |
| --- | --- | --- | --- |
| `secrets` | — (positional `secret`, or an Ed25519 shape) | same | rotation list: any one matching secret authenticates, all-mismatch fails closed as `false`; must be a non-empty array of non-empty secrets; mutually exclusive with the positional `secret`, but composes with `publicKey` or `keyResolver` + `keyId` as a dual-credential migration window |
| `maxAgeMs` | unset (signature-only) | `STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS` (300000) | payloads older than this window return `false` after the signature matches; finite non-negative, boundary inclusive (`now - at > maxAgeMs` fails); future timestamps are not bounded by this field |
| `maxFutureSkewMs` | unset (future timestamps pass) | `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS` (60000) | payloads further in the future than this window return `false` after the signature matches; finite non-negative, boundary inclusive (`at - now > maxFutureSkewMs` fails) |
| `requireEventId` | `false` | `true` | when `true`, a verified payload whose `eventId` is missing, non-string, or empty returns `false`; an unparseable string body fails the same way, never throws |
| `now` | real clock | same | "now" for the freshness checks (`Date \| string`); an invalid timestamp throws |
| `publicKey` | — | same | single Ed25519 public `KeyObject`; a non-KeyObject or non-Ed25519-public value throws; mutually exclusive with the positional `secret` and with `keyResolver` |
| `keyResolver` | — | same | `(keyId) => KeyObject \| undefined` per-`keyId` lookup: an unknown id or a bad return value fails closed as `false`, never throws; a non-function value throws |
| `keyId` | — | same | the observed `X-Key-Id` value: meaningful with `keyResolver`, or with `publicKey` + `expectedKeyId` as the observed binding value; present otherwise (or not a non-empty string) throws; absent with a resolver returns `false` |
| `expectedKeyId` | — | same | pins the one accepted Ed25519 `keyId`: after the signature matches, `keyId` must equal it or verification returns `false` (missing `keyId` fails closed too); the HMAC path is untouched; must be a non-empty string |

Strict's defaults are overridable per field, with one anti-downgrade
guard: explicitly disabling a freshness window (`maxAgeMs: undefined`
or `maxFutureSkewMs: undefined`) together with `requireEventId: false`
throws instead of quietly stripping two of the three gates. On both
the single-build and verify entry points an unknown option key throws
a configuration error naming the key before any work, so a typo'd
gate never silently falls back to its default.

For a batch of tasks — a reconciliation run that owes one signed
notification per settled task — `buildPayoutWebhooks(tasks, secret, opts?)`
builds them all without a hand-written try/catch loop:

```ts
import { buildPayoutWebhooks } from "dataquest-task-lifecycle";

const results = buildPayoutWebhooks(tasks, webhookSecret, { now: new Date() });
// results[i]: { taskId, webhook } | { taskId, error } — one per input, in input order
```

Each task is attempted independently: a non-`PAID` task records its
single-build error as `{ taskId, error }` and never blocks later
tasks. One exception: a repeated `taskId` in the batch throws for
the whole batch before anything is built — two entries for one task
would sign two webhooks for the same payout (the same derived
`eventId` twice, or two different ids under a factory that a receiver
deduplicating on `eventId` could not tell apart). The single build is
unaffected: calling it twice for the same task is legitimate — and
now reissues the same `eventId`, so the receiver drops the rebuild
as a duplicate. A second exception, per entry
rather than per batch: when the `eventIdFactory` returns an `eventId`
already issued in this batch (a counter reset or fixed value), that
entry records `duplicate eventId "…" in batch: eventIds must be
unique within a batch` as its `{ taskId, error }` and is never
signed, while later entries are still attempted — and a failed build
never claims its id, so a later task may legitimately reuse that
value. This mirrors escrow's `buildSettlementWebhooks`
issued-`eventId` guard. Call-level configuration errors throw for the whole batch
instead — an empty secret, an invalid shared `now`, or a non-array
`tasks`. The batch shares the `now` timestamp and the `eventId`
generation strategy (`opts.eventIdFactory`, called once per task when
supplied; otherwise each task's `eventId` is derived from its own
settlement evidence, backlog #1426), never the `eventId` value itself:
each task is a distinct payout, so each built webhook carries its
own `eventId` and verifies under the batch secret exactly as a
single build does. Honest limit: building is a signing primitive,
not delivery — nothing is POSTed, queued, or retried here; deliver
each built webhook with `deliverPayoutWebhook` (or fan one task out
with `deliverPayoutWebhookToMany`).

`eventId` defaults to a deterministic derivation from the settlement
evidence (`payout-<taskId>-<completionSeq>-<hash-prefix>` from the
`PAYOUT_COMPLETE` entry; a 256-character task id falls back to a
`payout-<sha256-digest>` form) — receivers MUST deduplicate on it,
because a retried delivery would otherwise look like a second payout,
and a rebuild of the same settlement now reuses the same id, so the
receiver drops it as a duplicate. An injected `eventId` longer than
`MAX_EVENT_ID_LENGTH` (256 characters) is rejected at build, never
truncated — truncation would change the deduplication key, so a retry
and its original could no longer be recognised as the same event; the
derived default stays within the cap by construction. A caller that
needs a longer reference should store it out-of-band and deduplicate
on a short id. `verifyPayoutWebhook(rawBody, signature, secret)` checks the
HMAC-SHA256 in constant time and returns a boolean; malformed signatures
return `false` instead of throwing. Verify over the raw request body
bytes — the object overload re-stringifies for in-process convenience,
but bytes are the transport-safe path. Opt-in gate: pass
`{ requireEventId: true }` (fourth argument, with either the positional
secret or `{ secrets }`) to refuse a payload whose signature verifies
but whose `eventId` is missing, not a string, or an empty string — a
signed-but-keyless notification would otherwise leave a receiver that
deduplicates on `eventId` (`PayoutEventDedupe`) with no key, silently
defeating replay detection. The signature is checked first, so a
forged signature still fails on the signature comparison and never
reaches this gate; an unparseable string body fails the gate as
`false`, never throws. Default off, so legacy keyless payloads keep
verifying on their signature alone.

New receivers should prefer the strict entry point instead of
assembling the three opt-in gates by hand:

```ts
verifyPayoutWebhookStrict(rawBody, signature, secret);
// => maxAgeMs 5 * 60_000, maxFutureSkewMs 60_000, requireEventId: true
```

It is `verifyPayoutWebhook` with all three gates switched on by
default: a legitimately-signed payload older than 5 minutes or more
than 60 seconds in the future returns `false`, as does a signed
payload without a usable `eventId`. Each default is overridable per
field — pass an explicit `maxAgeMs` (one hour accepts a 10-minute-old
payload), `maxFutureSkewMs`, or `requireEventId: false` — and an
explicit `undefined` for a window field means "use the strict
default". One combination throws a configuration error instead of
verifying: explicitly passing `maxAgeMs: undefined` (or
`maxFutureSkewMs: undefined`) together with `requireEventId: false`,
which would strip two of the three gates at once, so strict cannot be
quietly downgraded back to signature-only
verification. The defaults themselves are exported as
`STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS` and
`STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS`. The legacy
`verifyPayoutWebhook()` defaults are unchanged — receivers that
already rely on signature-only verification keep verifying exactly as
before. Strict is defense-in-depth only: receivers MUST still
deduplicate on `eventId` after a successful verify. End to end the
two layers split replay defence: a captured copy replayed more than
5 minutes later is refused by the age gate, a copy replayed inside
the window is caught by the dedupe store on its `eventId`, and
re-keying the copy or rewriting its `at` to look fresh invalidates
the signature, so neither dodge works.

Verification is signature-only by default — and a signature has no
expiry, so a captured webhook could otherwise be replayed forever. Pass
the opt-in fourth argument to bound replays with a freshness window:

```ts
verifyPayoutWebhook(rawBody, signature, secret, { maxAgeMs: 5 * 60_000 });
// => false when the signature is valid but now - payload.at > maxAgeMs
```

The signature is checked first (unauthenticated input is never parsed
for its timestamp); only then is the payload `at` compared against
`now` (injectable as a `Date` or ISO string, default the real clock).
The boundary is inclusive (an age of exactly `maxAgeMs` passes), future
timestamps pass under `maxAgeMs` alone (sender clock skew is tolerated),
and an unparseable `at` fails closed as `false`. An illegal `maxAgeMs`
(negative, `NaN`, infinite, non-number) or an invalid `now` throws a
caller configuration error. Freshness is defense-in-depth only — it
does not replace deduplication on `eventId`.

That deduplication step is included: `PayoutEventDedupe` is the
receiver-side store a handler runs after a successful verify, so
receivers no longer hand-roll a `Map` with ad-hoc TTL/capacity/clock
choices. It follows the sibling rfc9421 `ReplayCache` paradigm
(TTL + LRU, injectable clock):

```ts
import { PayoutEventDedupe } from "dataquest-task-lifecycle";

const dedupe = new PayoutEventDedupe({ ttlMs: 24 * 60 * 60_000 }); // defaults: 1h TTL, 10_000 entries
if (dedupe.checkAndRecord(payload.eventId)) {
  // duplicate delivery — acknowledge it, do not pay out twice
}
```

`checkAndRecord(eventId)` returns `false` on first sighting and
`true` for a repeat within the TTL ("true = is a replay"); at exactly
`ttlMs` the record has expired and the id counts as unseen again, and
a duplicate hit never extends the window. At capacity, expired
entries are reclaimed before the least recently seen entry is
evicted. Illegal configuration (`ttlMs` not a positive finite
number, `maxEntries` not a positive integer) throws at construction,
and an empty or non-string `eventId` throws instead of silently
passing. An `eventId` longer than `MAX_EVENT_ID_LENGTH` (256
characters) throws the same way, and a snapshot carrying one is
rejected at restore — the dedupe key is never truncated, so a
restored id still matches the deliveries it was recorded for.
`size` and `stats()` (`{ size, hits, misses, evictions }`)
expose observability, and `clear()` resets both. The
`PayoutEventDedupeStats` counters read as follows:

| Field | Meaning |
|---|---|
| `size` | Live (unexpired) entries against the store's clock — the same reading as the `size` getter. An entry exactly `ttlMs` old is expired and no longer counts. |
| `hits` | `checkAndRecord` calls whose `eventId` was already recorded within the TTL (duplicates). A hit refreshes LRU recency but never extends the entry's first-seen timestamp. |
| `misses` | `checkAndRecord` calls whose `eventId` was unseen and got recorded, including re-recording an id whose previous record had expired. |
| `evictions` | Entries dropped while making room at capacity: expired-entry reclamation and least-recently-seen eviction both count. Re-recording an expired id is a miss, not an eviction, and expired entries are not reclaimed at all while the store is below `maxEntries`. |

`stats()` returns a fresh copy — mutating it does not affect the
store — and neither `stats()`, `has()`, nor `exportSnapshot()`
moves any counter. A `checkAndRecord` call that throws (for
example on an empty `eventId`) counts nothing. `clear()` drops
every entry and resets all three counters to zero. Snapshots do
not carry the counters: a store restored from
`exportSnapshot()` or a signed envelope starts `hits`, `misses`,
and `evictions` at zero while its live entries survive, and
entries dropped at load (already expired, or over `maxEntries`)
are not counted as evictions. For a read-only question —
"have I seen this `eventId`?" asked before the signature is verified,
e.g. for logging or metrics — use `has(eventId, now?)`: it returns
`true` when the id was recorded within the TTL and `false` otherwise,
without recording anything, so a forged delivery probed before
verification cannot make the later genuine delivery look like a
duplicate. It never refreshes LRU recency, never reclaims expired
entries, and never moves the `hits`/`misses`/`evictions` counters; an
expired id reads `false` (the TTL boundary matches `checkAndRecord`),
and an empty, non-string, or overlong `eventId` throws the same way.
An explicit `now` (milliseconds since the epoch) overrides the
injected clock for that one probe. It mirrors escrow's
`SettlementEventDedupe.has`. Honest limit: the
store is single-process and in-memory only — two receiver processes
cannot see each other's records, so a multi-process receiver must
deduplicate over shared storage (a database unique constraint,
Redis, …) instead.

A single process can still carry its ids across its own restart:
`exportSnapshot()` returns a detached, JSON-serializable
`{ v: 1, entries: [eventId, seenAtMs][] }` of the entries still live
against the store's clock, and `PayoutEventDedupe.restore(snapshot, opts)`
(alias `fromSnapshot`) rebuilds a store from it:

```ts
// before shutdown:
persist(JSON.stringify(dedupe.exportSnapshot()));
// at startup:
const dedupe2 = PayoutEventDedupe.restore(JSON.parse(saved), { ttlMs: 24 * 60 * 60_000 });
```

Restore validates strictly — a wrong version, a non-array `entries`,
a malformed entry, or an unknown top-level field throws instead of
silently disabling deduplication. Entries already expired are dropped
at load, an over-`maxEntries` snapshot evicts the oldest `seenAtMs`
first, and TTLs keep counting from each id's original first-seen time
— restoring never grants a fresh window. The `hits`/`misses`/
`evictions` counters are not part of the snapshot: a restored store
starts them at zero. The snapshot bridges one process across its own
restart only; two processes restoring the same snapshot afterwards
diverge, so it is not a substitute for shared storage. The full
shape is collected under "Payout dedupe snapshot types" below.

#### Idempotent payout event handling

The sender side retries: a timed-out or 5xx-answered delivery is
re-POSTed, and a fan-out sends one logical event to several
endpoints. Exactly-once ingestion is therefore a receiver-side
property, and `PayoutEventDedupe` is the engine that provides it:
verify the signature first, then run the payload's `eventId`
through `checkAndRecord` — `false` means first sighting (process
the payout), `true` means this exact event was already processed
inside its window (acknowledge the delivery, credit nothing). The
engine guarantees, each pinned by a behaviour test in
`test/payoutEventDedupeEngine.test.ts`:

- **The window ends at the first sighting, never at the last
  hit.** An id is a duplicate while `now - firstSeenAt < ttlMs`;
  at exactly `ttlMs` it counts as unseen again. Duplicate hits
  refresh LRU recency but keep the original first-seen timestamp,
  so a sender retrying right up to the deadline cannot push the
  window out.
- **Reclamation before eviction, wherever the expired entry
  sits.** When a new id needs room at capacity, expired entries
  are reclaimed first — including an expired entry sitting at
  the LRU tail because a hit refreshed it there before it
  expired — and reclamation stops as soon as one slot is free.
  Only when nothing is expired does the least recently seen live
  entry get evicted. A duplicate hit never triggers reclamation
  at all: the hit path returns before any pruning.
- **The clock fails closed, and is read once.** A non-finite
  clock reading throws a configuration error before any state is
  read or written, instead of silently reopening the window
  (`NaN` would make every recorded id look unseen). Every
  clock-reading call — `checkAndRecord`, `has`, `size`, `stats`,
  `exportSnapshot` — resolves the clock exactly once, and
  `has(id, explicitNow)` does not read the injected clock at all,
  so no verdict is assembled from two different readings.
- **A restart inside the window stays exactly-once.**
  `exportSnapshot()` / `restore()` carry each id's original
  first-seen timestamp and the LRU order, so a process that
  restarts mid-window keeps rejecting the ids it already
  processed, and its first post-restore eviction drops the
  snapshot's least recently seen entry. Counters restart at
  zero; entries do not.
- **Memory is bounded, and the bound is honest.** At most
  `maxEntries` ids are tracked (default 10_000, pinned at the
  boundary). An evicted id counts as unseen again — with
  `maxEntries: 1`, alternating ids evict each other and never
  deduplicate — so size the cap for the sender's event volume
  inside one TTL window. An id re-recorded after eviction (or
  after expiry) starts a fresh window from its re-recording.

The three `PayoutEventDedupeOptions` fields:

| Field | Default | Contract |
| --- | --- | --- |
| `ttlMs` | `3_600_000` (1 hour) | How long a recorded `eventId` stays deduplicated; finite and `> 0` (fractional values accepted and compared in fractional milliseconds). Duplicate while `now - firstSeenAt < ttlMs`; exactly `ttlMs` is expired. Pick a TTL at least as long as the sender's longest re-delivery horizon (delivery retries plus fan-out), not the freshness window: once the TTL lapses, the same `eventId` is a first sighting again. |
| `maxEntries` | `10_000` | Maximum tracked ids; positive integer. At capacity, expired entries are reclaimed first (only until room exists), then the least recently seen entry is evicted. An evicted id counts as unseen again. |
| `now` | `Date.now` | Clock in milliseconds since the epoch, read exactly once per clock-reading call. A non-finite reading throws a configuration error instead of reopening the window. Inject a fake clock for deterministic tests. |

Worked example (the exact scenario pinned by the test suite): a
receiver credits a payout ledger only on first sightings.
`evt-1` (5_000 cents) is credited, its re-delivery is a
duplicate; `evt-2` (7_000 cents) is credited, and both
re-deliveries are duplicates — the ledger holds exactly
`{ evt-1: 5000, evt-2: 7000 }`. The receiver then restarts:
`exportSnapshot()` before shutdown, `restore()` at startup, and
a re-delivery of `evt-1` is still a duplicate, so the ledger is
unchanged. Only after `ttlMs` lapses does `evt-1` become a first
sighting again and credit a second time — the boundary that
makes `ttlMs` a sizing decision against the sender's retry
horizon, not a freshness knob.

Honest scope: exactly-once holds inside one process (plus that
process's own snapshot restarts), inside the TTL window, and
inside the capacity bound. Two receiver processes cannot see
each other's records; a multi-process receiver must deduplicate
over shared storage (a database unique constraint, Redis, …)
instead, and an unsigned snapshot is trusted configuration —
use the signed envelope (see "Payout dedupe snapshot types"
below) when the persisted file is not fully trusted.

#### Payout dedupe snapshot types

`PayoutEventDedupeSnapshot` is the persisted form of the dedupe
store, produced by `exportSnapshot()` and consumed by
`PayoutEventDedupe.restore(snapshot, opts?)` (alias
`fromSnapshot()`). It is plain JSON data — `JSON.stringify` it to
persist it across a restart:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `v` | `1` | Always | The snapshot format version. The literal `1` is the only version that exists; `restore()` rejects any other value, including a missing `v` or the string `"1"`, instead of guessing (`PayoutEventDedupe: invalid snapshot: unsupported snapshot version … (expected 1)`). |
| `entries` | `Array<[eventId: string, seenAtMs: number]>` | Always | One pair per recorded `eventId` still live at export time; an empty store exports `entries: []`. Export order is LRU order, least recently seen first: a duplicate hit moves its entry to the tail without changing its timestamp, so recording `evt-a`, then `evt-b`, then hitting `evt-a` exports `[evt-b, evt-a]`. The exported object and every pair in it are fresh copies; mutating them does not affect the store, and `restore()` likewise copies what it is given. |

Each entry is a two-element pair, checked position by position:

| Position | Type | Meaning |
| --- | --- | --- |
| `[0]` `eventId` | `string` | The deduplicated payout event id, verbatim. Must be non-empty and at most `MAX_EVENT_ID_LENGTH` (256) characters; restore rejects a longer id by name (`entries[i]: eventId must be at most 256 characters, got …`) and never truncates it, so a restored id still matches the deliveries it was recorded for. |
| `[1]` `seenAtMs` | `number` | The original first-seen time in milliseconds since the epoch, in the same unit as the `now` clock — not the export time. Must be finite and non-negative (`entries[i]: seenAtMs must be a finite non-negative number (milliseconds)`); fractional values, `0`, and future timestamps are accepted verbatim, a future entry expiring at `seenAtMs + ttlMs`. |

Reading rules that follow from the shape:

- The snapshot carries no configuration and no counters — no
  `ttlMs`, no `maxEntries`, no clock, no `hits`/`misses`/
  `evictions` (a snapshot field named any of those is an unknown
  field and is rejected). The restoring call's `opts` supply the
  new store's configuration (defaults `ttlMs: 3_600_000`,
  `maxEntries: 10_000`, `now: Date.now`), and liveness is
  re-derived against the *restoring* `ttlMs` and clock: the same
  entry restored under a shorter `ttlMs` can already be expired
  at load, while a longer one keeps it counting from its original
  `seenAtMs` — restoring never grants a fresh window.
- The TTL boundary is the same on both sides: an entry is live
  while `t - seenAtMs < ttlMs` and expired at exactly `ttlMs`.
  Export excludes entries already expired against the exporting
  store's clock, restore drops entries expired against the new
  clock, and a duplicate hit refreshes LRU recency but never the
  timestamp, so repeated duplicates cannot extend the window; an
  expired id re-recorded through `checkAndRecord` starts over
  with the re-record time as its new `seenAtMs`.
- Restore shapes the surviving entries in a fixed order: expired
  entries are dropped first, duplicate ids collapse to their last
  live occurrence (position and timestamp — a later occurrence
  that is itself expired is skipped and does not displace an
  earlier live one), and if the survivors still exceed the
  restoring `maxEntries`, the oldest by `seenAtMs` are dropped
  first, ties breaking by their order among the survivors. The kept order becomes
  the restored store's LRU order, so its next capacity eviction
  reclaims expired entries first and then the head of that order.
  Load-time drops are not counted as `evictions`: a restored
  store starts `hits`, `misses`, and `evictions` at zero however
  much was dropped, while evictions after the restore count
  normally.
- Member order in the JSON object is irrelevant on restore
  (`{ entries, v }` restores like `{ v, entries }`) and re-export
  normalizes to `{ v: 1, entries }`; a JSON round-trip preserves
  pair order and timestamps exactly. Export is a pure read that
  moves no counter, and a non-finite clock reading throws the
  named finite-number error on export and on restore alike,
  instead of silently reopening the deduplication window.
- Validation is strict and ordered: the snapshot must be an
  object (`expected an object of the form { v: 1, entries: [...] }`),
  then unknown top-level fields are rejected by name — ahead of
  the version check, so `{ v: 2, extra: 1 }` reports the unknown
  field — then the `v` literal, then `entries` as an array, then
  each entry in order (pair shape, `eventId`, `seenAtMs`, each
  error naming its `entries[i]`). Only after the snapshot parses
  are the restoring `opts` constructed and validated (`ttlMs` /
  `maxEntries` / `now`, a non-object `opts` reporting `opts must
  be an object`), so a malformed snapshot beats a bad option. A
  failed restore produces no store and leaves every existing
  dedupe untouched.
- The unsigned snapshot is trusted configuration, and the signed
  envelope below wraps exactly this snapshot: the envelope's
  `snapshot` is exactly what `exportSnapshot()` produces at
  the same clock, the two forms reject each other (the unsigned
  restore reports the envelope's `snapshot` as an unknown field;
  the signed restore rejects a bare snapshot), and a signed
  restore applies this same load shaping after its MAC check.
  The snapshot bridges one process across its own restart only —
  two stores restored from the same snapshot afterwards diverge,
  and ids recorded by one are invisible to the other — so a
  multi-instance receiver still needs shared storage.

```ts
let t = 1_000_000;
const dedupe = new PayoutEventDedupe({ ttlMs: 60_000, now: () => t });
dedupe.checkAndRecord("evt-a"); // false — first sighting
t = 1_010_000;
dedupe.checkAndRecord("evt-b"); // false
t = 1_020_000;
dedupe.checkAndRecord("evt-a"); // true — duplicate; recency refreshed, seenAt stays 1_000_000
t = 1_030_000;
const saved = JSON.stringify(dedupe.exportSnapshot());
// saved === '{"v":1,"entries":[["evt-b",1010000],["evt-a",1000000]]}'
t = 1_050_000;
const restored = PayoutEventDedupe.restore(JSON.parse(saved), { ttlMs: 60_000, now: () => t });
restored.stats(); // => { size: 2, hits: 0, misses: 0, evictions: 0 }
t = 1_060_000;
restored.has("evt-a"); // false — exactly 60_000 old, expired
restored.has("evt-b"); // true — 50_000 old
restored.checkAndRecord("evt-a"); // false — re-recorded fresh at 1_060_000
```

The unsigned snapshot above is trusted configuration: anyone who can
rewrite the persisted file can delete a consumed `eventId` (a retried
duplicate payout notification is then processed a second time) or inject a
forged one (a legitimate payout notification is then dropped as an apparent
duplicate). When the persisted file is not fully trusted, use the
signed envelope instead — `exportSignedSnapshot(secret)` returns
`{ v: 1, snapshot, mac }` with `mac` = HMAC-SHA256 over the canonical
JSON of the snapshot, and
`PayoutEventDedupe.restoreSignedSnapshot(envelope, secret, opts)`
(alias `fromSignedSnapshot`) verifies it before restoring:

```ts
// before shutdown:
persist(JSON.stringify(dedupe.exportSignedSnapshot(process.env.DEDUPE_SNAPSHOT_SECRET!)));
// at startup:
const dedupe2 = PayoutEventDedupe.restoreSignedSnapshot(JSON.parse(saved), process.env.DEDUPE_SNAPSHOT_SECRET!, { ttlMs: 24 * 60 * 60_000 });
```

The secret is never written into the envelope, and the two forms do
not accept each other — a signed envelope is rejected by the unsigned
`restore()`, and an unsigned snapshot is rejected by the signed
restore, so a signed restore cannot silently downgrade to the
trusted-configuration path. A tampered entry, a tampered `seenAtMs`,
a tampered `mac`, or a wrong secret all fail closed with no store
produced, and a MAC-valid envelope whose snapshot is itself malformed
still fails the strict snapshot validation. The envelope can also
carry an optional expiry: `exportSignedSnapshot(secret,
{ expiresAt })` or `{ maxAgeMs, now? }` writes a canonical ISO-8601
UTC `expiresAt` into the envelope, covered by the MAC, and
`restoreSignedSnapshot` rejects an expired envelope
(`now > Date.parse(expiresAt)`) before any snapshot parsing —
restoring at exactly `expiresAt` still succeeds — with the restore
clock injectable through `opts.now`; an envelope without `expiresAt`
never expires (the full `SignedSnapshotExportOptions` contract,
shared with the outbox below, is collected under "Signing key and
signed snapshot types"). The MAC is integrity
protection only, not encryption: the eventIds inside are wire-visible
values, so keep the secret where the snapshot writer keeps its other
signing-side secrets. This mirrors the sibling escrow
`SettlementEventDedupe` signed snapshot (`exportSignedSnapshot` /
`restoreSignedSnapshot`), same envelope shape and canonical form.

`maxAgeMs` alone leaves the future direction unbounded: a
legitimately-signed payload issued far into the future (a sender clock
set wrong or fast) would gain a near-unbounded replay window. Pass
`maxFutureSkewMs` to bound that direction too:

```ts
verifyPayoutWebhook(rawBody, signature, secret, {
  maxAgeMs: 5 * 60_000,
  maxFutureSkewMs: 60_000,
});
// => false when the signature is valid but payload.at - now > maxFutureSkewMs
```

It is enforced only after the signature matches, fails closed as
`false`, and its boundary is likewise inclusive (a skew of exactly
`maxFutureSkewMs` passes); an illegal value throws the same style of
configuration error as `maxAgeMs`. Together the two fields form a
two-sided freshness window. Left unset, `maxFutureSkewMs` changes
nothing — far-future timestamps still pass, exactly as before — and
neither bound replaces deduplication on `eventId`.

During a secret rotation window, a receiver that verified with a
single secret would reject in-flight notifications signed with the
other one. Pass the candidates instead — the positional secret becomes
`undefined` and `secrets` lists both, newest first:

```ts
verifyPayoutWebhook(rawBody, signature, undefined, {
  secrets: [newSecret, oldSecret],
});
// => true when the signature matches EITHER secret
```

Any one matching secret authenticates (array order is a performance
preference only); all-mismatch fails closed as `false`. The positional
secret and `secrets` are mutually exclusive — passing both throws a
configuration error, as do an empty `secrets` array and any empty
entry in it. Signing never rotates: `buildPayoutWebhook` always signs
with the single current secret it is given. Rotation does not relax
freshness — a `maxAgeMs` window passed alongside `secrets` is still
enforced after the signature matches. Honest limit: how long the old
secret stays in the list (the window length) is the caller's policy,
and anyone holding either listed secret can forge signatures for the
duration of the window.

While senders migrate from HMAC to Ed25519 signing, a receiver can
accept either scheme in one call by pairing the rotation list with
one Ed25519 shape — `{ secrets, publicKey }` or
`{ secrets, keyResolver, keyId }`:

```ts
verifyPayoutWebhook(rawBody, signature, undefined, {
  secrets: [newSecret, oldSecret],
  publicKey,
});
// => true when the signature matches EITHER credential shape
```

The signature's scheme prefix selects the path, so a `sha256=`
signature is tried only against the HMAC candidates and an
`ed25519=` signature only against the Ed25519 key; the other
credential can never rescue a wrong-scheme signature, and the
freshness / `eventId` gates still run once, after whichever path
matched. Dual credentials are two alternative credentials for one
signature, never a double signature, and
`verifyPayoutWebhookStrict` passes them through unchanged. The
positional secret does not compose: pairing it with a
`publicKey`/`keyResolver` still throws a configuration error, and
every per-shape validation still applies inside a dual call. The
`expectedKeyId` pin binds the Ed25519 leg of a dual call the same
way (the HMAC leg has no key id to bind and is unaffected).

Delivery is included: `deliverPayoutWebhook(url, webhook)` POSTs the
signed payload as JSON with the `X-Hub-Signature-256: <signature>`
header — the request body is byte-identical to what was signed, so the
receiver verifies it over the raw bytes. Every attempt also carries an
`Idempotency-Key: <payload eventId>` header and an
`X-Event-Id: <payload eventId>` header (retries included, no
opt-out; fan-out endpoints each carry the shared `eventId` the same
way), so a receiver that deduplicates on either header need not parse
the body first — and a gateway that keys only on `X-Event-Id` still
has its dedup key when body parsing fails. Honest limit: both headers
are transport-layer hints, not part of the signature — a receiver must
still verify the signature over the raw body and deduplicate on the
verified body's `eventId`, never on a header alone:

```ts
import { deliverPayoutWebhook } from "dataquest-task-lifecycle";

const result = await deliverPayoutWebhook("https://example.com/hooks/payout", webhook);
// result: { ok: boolean, attempts: number, status?: number, error?: string, deadlineExceeded?: boolean }
```

Retry policy and defaults: `maxAttempts: 3` total attempts,
`timeoutMs: 5000` per attempt (enforced with an `AbortController`),
exponential backoff starting at `backoffMs: 1000`. An opt-in
`jitterMs` (default `0`) adds a uniform `Math.random() * jitterMs`
spread on top of each backoff wait — useful when many deliveries fail
together and would otherwise retry on the same beat (thundering
herd); the jitter is plain de-synchronization, never cryptographic,
and a 429 `Retry-After` hint is always waited exactly with no jitter
added. Only 429, 5xx, and
network errors (including timeouts) are retried; other 3xx/4xx fail
immediately (redirects are never followed with the signed payload). A
429 `Retry-After` hint (delay-seconds or HTTP-date) wins over backoff
and is clamped to `maxRetryDelayMs: 60000` by default, so a runaway
hint can never stall delivery. Every wait actually armed — the
exponential backoff, a clamped 429 hint, the per-attempt timeout,
and the overall deadline (single endpoint and fan-out alike) — is further capped at the Node
`setTimeout` ceiling (`2^31 - 1` ms, about 24.8 days): a schedule
that grows past it waits the ceiling instead of misfiring after
1ms, and timeout/deadline error text still reports the configured
value. An opt-in `overallDeadlineMs` caps the whole single-endpoint
delivery's wall-clock time — the peer of the fan-out's deadline: when
the budget expires, the in-flight request (or a pending backoff
sleep) is aborted, no further attempt is started, and the result is
`{ ok: false, attempts: <attempts actually made>, error: "payout webhook delivery timed out: overall deadline of <ms>ms exceeded", deadlineExceeded: true }`.
It composes with the caller's `signal` (whichever fires first wins),
and a non-integer, zero, or negative value throws
`cannot deliver payout webhook: overallDeadlineMs must be a positive number, got …`
before any request is made. A deadline that never fires leaves the
result untouched — `deadlineExceeded` is only ever present when the
deadline stopped the delivery. An optional `signal` (`AbortSignal`)
lets the caller cancel a delivery — a process shutting down, a job
being cancelled: aborting stops an in-flight request or a pending
backoff sleep, makes no further attempts, and is reported as
`{ ok: false, attempts: <attempts actually made>, error: "payout webhook delivery aborted" }`
(a pre-aborted signal reports `attempts: 0` and fetches nothing); a
non-`AbortSignal` value is a configuration error. Delivery outcomes
are reported in the result object, never thrown; invalid URLs and
invalid options are caller configuration errors and throw before any
request is made. Transport security: `deliverPayoutWebhook` (and each
fan-out endpoint in `deliverPayoutWebhookToMany`) rejects `http:` URLs
by default — a plaintext payout webhook would expose the settlement
amount and let the `X-Hub-Signature-256` header be captured and
replayed in full — throwing
`cannot deliver payout webhook: insecure http url rejected: use https or set allowInsecureHttp: true`
before any request is made. Set `allowInsecureHttp: true` (call-level,
or per endpoint for fan-out) only for a loopback/test receiver or an
endpoint secured some other way; a non-boolean value is itself a
configuration error. Honest limit: this only rejects plaintext — it
performs no certificate validation or TLS pinning, so an `https:` URL
to an untrusted endpoint is still accepted.
`fetchImpl` and `sleepImpl` are injectable so delivery can be tested
with no network and no real sleeps.

#### Delivery option types

`DeliverPayoutWebhookOptions` (`src/settlementWebhook.ts`,
re-exported from the package entry) is the optional third argument
of `deliverPayoutWebhook(url, webhook, opts)` — the collected
contract behind the paragraph above. Every field is optional;
omitting `opts` (or passing `undefined`) applies every default:

| Field | Type | Semantics |
| --- | --- | --- |
| `timeoutMs` | `number` | Per-attempt request timeout, default `5000`, enforced with an `AbortController` whose signal is passed to the fetch implementation. Must be a finite positive number — fractional values are accepted; `0`, negatives, `NaN`, infinities, and non-numbers throw `cannot deliver payout webhook: timeoutMs must be a positive number, got …`. The armed timer is clamped to the Node `setTimeout` ceiling (`2^31 - 1` ms, ~24.8 days), so an over-ceiling value waits the ceiling instead of misfiring after 1ms, while the timeout outcome still reports the configured value: `webhook delivery timed out after <timeoutMs>ms`. A timeout is a retryable failure, counted like a network error. |
| `maxAttempts` | `number` | Total attempts including the initial one, default `3`. Must be a positive integer (`maxAttempts must be a positive integer, got …`); `1` disables retries entirely. |
| `backoffMs` | `number` | Base backoff between retries, default `1000`. Must be a finite non-negative number (`backoffMs must be a non-negative number, got …`); `0` and fractional values are accepted. The wait before retry n (1-based) is `backoffMs * 2^(n-1)`, plus jitter when configured. The armed wait is clamped to the `setTimeout` ceiling, and an injected `sleepImpl` observes the capped schedule — a `backoffMs` of `3e9` records a `2147483647` ms wait, not `3e9`. |
| `maxRetryDelayMs` | `number` | Cap on the `Retry-After` wait honored on a 429, default `60000`. Must be a finite non-negative number (`maxRetryDelayMs must be a non-negative number, got …`); `0` retries a hinted 429 immediately. Only the hint is capped — `Math.min(hinted, maxRetryDelayMs)` — the exponential backoff used when the hint is absent or unparsable is unaffected, and the armed wait is still ceiling-capped afterwards. |
| `jitterMs` | `number` | Opt-in jitter added on top of each exponential backoff wait, default `0` (the deterministic schedule, unchanged). Must be a finite non-negative number (`jitterMs must be a non-negative number, got …`). When greater than `0`, each backoff wait becomes `backoffMs * 2^(n-1) + Math.random() * jitterMs`, spreading retries that failed together across `[backoff, backoff + jitterMs)`. `Math.random` is used only for de-synchronization — never for secrets or signatures. A 429 `Retry-After` hint is the receiver's own prescribed time and is always waited exactly, with no jitter added. |
| `allowInsecureHttp` | `boolean` | Opt-out of the default HTTPS enforcement, default `false`. A non-boolean value throws `allowInsecureHttp must be a boolean, got …`. With the default, an `http:` URL throws `insecure http url rejected: use https or set allowInsecureHttp: true` before any request is made, because the payload carries a settlement amount and the `X-Hub-Signature-256` header could be captured and replayed in full over plaintext. Set `true` only for a loopback/test receiver or an endpoint secured some other way. Honest limit: this only rejects plaintext — it performs no certificate validation or TLS pinning, so an `https:` URL to an untrusted endpoint is still accepted. |
| `fetchImpl` | `PayoutWebhookFetchImpl` | Fetch implementation, defaulting to the global `fetch`. A non-function value throws `fetchImpl must be a function`. It is called as `fetchImpl(url, init)` with a `POST` init carrying the JSON body byte-identical to the signed bytes, the `X-Hub-Signature-256` / `Idempotency-Key` / `X-Event-Id` headers (plus `X-Key-Id` on the Ed25519 path), the composed attempt signal, and `redirect: "manual"` — redirects are never followed with the signed payload. Inject a stub to exercise delivery with no network at all. The full injection contract — call shape, the response surface delivery reads, and the minimal fake — is collected under "Payout webhook fetch types" below. |
| `sleepImpl` | `(ms: number) => Promise<void>` | Sleep used between retries, defaulting to a real `setTimeout` sleep whose timer stays ref'd so an awaited delivery keeps the process alive until the backoff settles. A non-function value throws `sleepImpl must be a function`. The requested wait is clamped to the `setTimeout` ceiling before it reaches the implementation, so a recording `sleepImpl` asserts the exact capped schedule. With a `signal` set, the sleep races the abort: aborting ends the delivery immediately (the underlying sleep may still be pending in the background, but no further attempt is made). |
| `signal` | `AbortSignal` | Optional external abort signal, wired into both the in-flight request and the backoff sleep. A value that is not an `AbortSignal` instance throws `signal must be an AbortSignal, got …` before any request. A pre-aborted signal makes zero fetch calls and reports `{ ok: false, attempts: 0, error: "payout webhook delivery aborted" }`; aborting mid-delivery stops with no further attempts and reports the attempts actually made (keeping `status` when a response was already seen). An abort is a caller request to stop, never a retryable failure, and — like every delivery outcome — it is reported, not thrown. The per-attempt `timeoutMs` still applies independently. |
| `overallDeadlineMs` | `number` (optional) | Overall wall-clock budget for the whole delivery, unset by default (no deadline timer is armed and no result carries `deadlineExceeded`). When present it must be a positive integer — fractional, zero, and negative values throw `overallDeadlineMs must be a positive number, got …` despite the wording. One timer covers the whole call: on expiry the in-flight request (or pending backoff sleep) is aborted, no further attempt is started, and the result is `{ ok: false, attempts: <attempts actually made>, error: "payout webhook delivery timed out: overall deadline of <ms>ms exceeded", deadlineExceeded: true }`. It composes with `signal` — whichever fires first wins, and a `signal` abort keeps the plain abort text with no flag. The armed timer is ceiling-clamped like the others, and the error text still reports the configured value. Honest limit: the deadline aborts via the fetch signal, so a fetch implementation that ignores its signal cannot be force-stopped by the deadline either. |

Reading rules:

- **Validation order is fixed, and every configuration error throws
  before any request is made.** `deliverPayoutWebhook` checks the
  `webhook` object first (`webhook must be an object`), then the
  `opts` object (`opts must be an object` for `null`, arrays, and
  non-objects — never a bare `TypeError` from the first field
  read), then the fields in declaration order — `timeoutMs`,
  `maxAttempts`, `backoffMs`, `maxRetryDelayMs`, `jitterMs`,
  `allowInsecureHttp`, `fetchImpl`, `sleepImpl`, `signal`,
  `overallDeadlineMs` — then a pre-aborted `signal` returns its
  aborted result, and only then is the URL parsed (`invalid url …`),
  its protocol checked (`unsupported protocol … (http/https
  only)`), and the `http:` gate applied. Two consequences are
  pinned behavior: invalid options throw even when the signal is
  already aborted, while a pre-aborted signal paired with an
  invalid URL returns the aborted result without ever parsing the
  URL. Every throw carries the `cannot deliver payout webhook: …`
  prefix and makes zero fetch calls; delivery outcomes themselves
  (including aborts and exhausted retries) are reported in the
  result object, never thrown.
- **Unknown keys are ignored; `undefined` reads as omitted at
  runtime.** There is no unknown-key scan on this options object,
  so a misspelled `timeoutMS` is silently ignored and the `5000`
  default applies — the typo costs the intended tuning, not an
  error. Typed callers are held tighter: under
  `exactOptionalPropertyTypes` an explicit `undefined` is a
  compile-time error (omission only), while a JavaScript caller
  passing `{ timeoutMs: undefined }` gets the default, field by
  field, exactly as if the key were absent.
- **Retry classification and result texts are fixed.** A 2xx
  response returns `{ ok: true, attempts, status }`. Only 429,
  5xx, and network errors (per-attempt timeouts included) are
  retried, up to `maxAttempts` total attempts; any other 3xx/4xx
  fails immediately as `webhook delivery failed with status <s>
  (not retried)`. When retries are exhausted on HTTP failures the
  result is `{ ok: false, attempts: maxAttempts, status, error:
  "server responded with status <s>" }`; on network failures it is
  `{ ok: false, attempts: maxAttempts, error: <cause message> }`
  with no `status` key — there was no response to report.
- **The 429 hint wins over backoff; everything else backs off.**
  On a 429, a parsable `Retry-After` header — delay-seconds
  (fractional values accepted) or an HTTP-date — prescribes the
  wait: a past date means `0`, the parsed hint is clamped to the
  `setTimeout` ceiling, then to `maxRetryDelayMs`, and waited
  exactly with no jitter. An absent, unparsable, or signed hint
  (`-5` is neither delay-seconds nor a date) falls back to the
  exponential backoff plus jitter. The hint is honored on 429
  only: a 503 carrying `Retry-After` still waits the computed
  backoff. The same ceiling discipline covers every armed timer
  in the delivery — backoff waits, clamped hints, the per-attempt
  timeout, and the overall deadline — while timeout and deadline
  error texts always report the configured value.
- **The fan-out inherits this contract.**
  `DeliverPayoutWebhookToManyOptions` extends
  `DeliverPayoutWebhookOptions`, and `deliverPayoutWebhookToMany`
  validates the call-level options once, up front, with these
  exact rules and error texts. Each endpoint may override
  `timeoutMs`, `maxAttempts`, `backoffMs`, `maxRetryDelayMs`,
  `jitterMs`, `allowInsecureHttp`, `fetchImpl`, `sleepImpl`, and
  `signal` for itself; `overallDeadlineMs` has no per-endpoint
  override and stays a call-level budget over the whole fan-out.

Worked example: with `{ maxAttempts: 3, backoffMs: 1000,
maxRetryDelayMs: 5000, jitterMs: 0 }` and a recording `sleepImpl`,
an endpoint answering `429` with `Retry-After: 30`, then `500`,
then `200` records waits `[5000, 2000]` and returns `{ ok: true,
attempts: 3, status: 200 }` — the 30-second hint clamped to the
5-second cap, then the second retry's `1000 * 2^1` backoff. The
same endpoint under the defaults would wait `[30000, 2000]`: the
hint under the 60-second default cap, then the same backoff.

#### Payout webhook fetch types

`PayoutWebhookFetchImpl` (`src/settlementWebhook.ts`, re-exported
from the package entry) is the transport seam behind the
`fetchImpl` delivery option — the one part of a payout webhook
delivery the caller can replace wholesale:

```ts
export type PayoutWebhookFetchImpl = (
  url: string,
  init: RequestInit,
) => Promise<Response>;
```

The global `fetch` satisfies it, and it is the default: omitting
`fetchImpl` (or passing `undefined`) calls the global `fetch`
through a two-argument wrapper. Inject a stub to exercise
delivery with no network at all. A non-function value — `null`
included — is a caller configuration error:
`cannot deliver payout webhook: fetchImpl must be a function`
throws before any request is made, with zero fetch calls (its
slot in the fixed validation order is spelled out under
"Delivery option types" above).

What delivery passes — exactly two arguments, once per attempt,
with `init` carrying exactly five fields:

| Part | Type | Meaning |
| --- | --- | --- |
| `url` | `string` | The normalized target URL string (the validated `URL`'s `toString()`: a bare origin gains its trailing `/`), identical on every attempt. |
| `init.method` | `"POST"` | Always a POST; there is no other method. |
| `init.headers` | plain object | A fresh object literal per attempt, not a `Headers` instance: `content-type: application/json`; `X-Hub-Signature-256` carrying the build-time signature (`sha256=<hex>` on the HMAC path, `ed25519=<base64>` on the Ed25519 path); `Idempotency-Key` and `X-Event-Id` both carrying the payload `eventId` as unsigned transport hints; and `X-Key-Id` only on the Ed25519 path — the header is omitted entirely, never sent empty, on the HMAC path. The same values ride every retry. |
| `init.body` | `string` | The canonical JSON of the payload, byte-identical to the signed bytes (`verifyPayoutWebhook` verifies over exactly this string), identical on every retry. |
| `init.signal` | `AbortSignal` | A fresh signal per attempt. The per-attempt `timeoutMs` timer, the caller's `signal`, and the `overallDeadlineMs` budget all abort this one composed signal — it is the only cancellation channel delivery has into the transport. |
| `init.redirect` | `"manual"` | Redirects are never followed with the signed payload; a 3xx answer surfaces as a response and fails as not retried. |
| return value | `Promise<Response>` | Resolve with the receiver's response, or reject (a synchronous throw counts the same) for a transport failure. |

How delivery reads the settled value — the whole response
surface it ever touches is `ok`, `status`, and, on a 429 only,
`headers.get("retry-after")`; the body is never read (a real
`Response` comes back unconsumed, `bodyUsed` still `false`, and
a fake needs no `text()` or `body` at all):

| Settled shape | What delivery does |
| --- | --- |
| Resolves with truthy `ok` | Success: `{ ok: true, attempts, status }`. `ok` is trusted as-is and never recomputed from `status` — a cast fake resolving `{ ok: true, status: 500 }` succeeds reporting `status: 500` — so keep `ok` consistent with `status` the way a real `Response` does (true exactly for 200–299). |
| Resolves falsy `ok`, `status` 429 | Retryable. Delivery reads `headers.get("retry-after")`: a delay-seconds or HTTP-date hint prescribes the wait (clamped, no jitter; see "Delivery option types"), an absent or unparsable hint falls back to backoff. |
| Resolves falsy `ok`, `status` 500–599 | Retryable with exponential backoff; `headers` is never touched on this branch. |
| Resolves falsy `ok`, any other `status` | Immediate failure, not retried: `webhook delivery failed with status <s> (not retried)` — 3xx, other 4xx, and out-of-range values such as 600 alike. |
| Rejects or throws | A retryable network failure: an `Error` contributes its `message`, anything else is reported as `String(err)`, and an exhausted delivery reports that text with no `status` key. One exception: when the attempt's signal had already fired, the rejection's own reason is discarded and the outcome is attributed to the timer or abort instead — `webhook delivery timed out after <timeoutMs>ms`, the plain abort text, or the overall-deadline text. Attribution keys on the signal's state, never the error's name: a spontaneous `AbortError`-named rejection while the signal never fired is an ordinary retryable network error. |
| Resolves a non-`Response` | Not contained: the resolved shape is not re-validated, so resolving `undefined` or `null` rejects the delivery promise with a `TypeError` from the `ok` read instead of reporting a result, and resolving `{}` reads as a not-retried failure naming `status undefined`. Typed callers reach this only through a cast; the minimal contract below is what a cast fake must honor. |

The minimal fake contract, and where fake/real equivalence ends:

- **Resolve `{ ok, status }` plus, for a 429, `headers.get`.**
  That is the entire surface: a 429 fake must provide
  `headers.get("retry-after")` returning a string or `null` — a
  429 without `headers` rejects the delivery with a `TypeError`,
  and a non-string hint (a number `30`, say) rejects it with the
  parser's named `value must be a string` error; neither is
  reported as a delivery result. Non-429 answers never touch
  `headers`, so a 500 fake needs none.
- **Keep `status` a number.** The 429 branch matches strictly
  (`status === 429`) while the 5xx branch is a range comparison,
  so a cast string `"503"` retries as a 5xx but a string `"429"`
  misses the hint branch and fails as not retried. A real
  `Response` always carries a numeric status; a fake should too.
- **Honor `init.signal`.** Reject promptly when it aborts, the
  way the real `fetch` rejects with an `AbortError`. The
  timeout, the caller's abort, and the overall deadline act only
  through this signal: an implementation that ignores it cannot
  be force-stopped — if it resolves after the timer or abort
  fired, its response is used as-is and can still succeed. A
  pre-aborted caller `signal` is the one case that never reaches
  the transport at all: zero fetch calls, `attempts: 0`.
- **One call per attempt, `maxAttempts` at most.** Each retry
  is a fresh call with a fresh `init.signal` and the same `url`,
  headers, and body; delivery keeps no per-attempt state in the
  transport between calls.
- **The fan-out resolves `fetchImpl` per endpoint.**
  `DeliverPayoutWebhookToManyOptions` inherits the call-level
  `fetchImpl`, validated once up front — a non-function
  call-level value throws before any request even when every
  endpoint carries its own override. An endpoint's own
  `fetchImpl` beats the call-level one; a non-function endpoint
  override is reported for that endpoint alone
  (`{ ok: false, attempts: 0, error: "cannot deliver payout webhook: fetchImpl must be a function" }`)
  and never blocks its siblings; an endpoint without an override
  uses the call-level implementation (or the global `fetch`
  default).

Equivalence with the real `fetch` holds exactly over the
surface above. The real implementation additionally performs
DNS, TLS, and connection handling, derives `ok` from the
status, and answers `headers.get` case-insensitively with a
string or `null` — none of which delivery can observe beyond
the reads in the table. A fake that honors the signal and keeps
`ok`/`status` consistent is therefore interchangeable with the
real transport for every delivery outcome this library reports;
a fake that ignores the signal or lets `ok` disagree with
`status` is testing a transport the real `fetch` never behaves
like.

Worked example: a scripted fake answering 500 once, then 200,
under a recording sleep:

```ts
const calls: Array<{ url: string; init: RequestInit }> = [];
const fetchImpl: PayoutWebhookFetchImpl = async (url, init) => {
  calls.push({ url, init });
  return new Response("{}", { status: calls.length === 1 ? 500 : 200 });
};
const result = await deliverPayoutWebhook(url, webhook, {
  fetchImpl,
  sleepImpl: async () => {},
});
// result: { ok: true, attempts: 2, status: 200 }
// calls[0].init.body verifies under webhook.signature; both
// calls carry the same url and body, each with its own
// init.signal and headers object.
```

And the signal-honoring shape a hanging-endpoint test needs —
the fake settles only when delivery aborts it, so under
`timeoutMs: 50, maxAttempts: 1` the delivery reports
`{ ok: false, attempts: 1, error: "webhook delivery timed out after 50ms" }`
after exactly one fetch call:

```ts
const hanging: PayoutWebhookFetchImpl = (_url, init) =>
  new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(new Error("AbortError")), { once: true });
  });
```

On the sending side, delivery itself keeps no memory: a failed
`deliverPayoutWebhook` call only tells you that one call failed.
`PayoutWebhookOutbox` is the in-memory ledger that answers "which
`(endpoint, eventId)` pairs are still undelivered, and which have
exhausted their retries" (the dataquest-side peer of escrow's
`SettlementWebhookOutbox`, same counting rules — a pair is keyed by
`(endpoint, eventId)`, so one event fanned out by
`deliverPayoutWebhookToMany` under a shared `eventId` still counts
each endpoint independently):

```ts
import { PayoutWebhookOutbox } from "dataquest-task-lifecycle";

const outbox = new PayoutWebhookOutbox({ maxAttempts: 3 });
const result = await deliverPayoutWebhook(url, webhook);
if (result.ok) outbox.acknowledge(url, webhook.payload.eventId);
else outbox.recordAttempt({ endpoint: url, eventId: webhook.payload.eventId, ok: false, error: result.error });
outbox.pending();    // failed but not yet exhausted — still worth a retry
outbox.deadLetter(); // 3 consecutive failures — needs a human, not another retry
outbox.stats();      // { size, pending, deadLettered, totalAttempts } — the same counts, without materializing either list
```

A failed attempt increments the pair's consecutive-failure count
(capped at `maxAttempts`, while later failures still refresh
`lastError`/`lastAt`); a success (`ok: true`, or `acknowledge()`)
clears the pair, so a later failure counts from 1 again. The stored
`lastError` is capped at `MAX_OUTBOX_ERROR_LENGTH` (1024 characters)
at record time — a longer error keeps its prefix and ends with
`…[truncated]`, so one oversized failure (a full HTML error page, a
long stack trace) cannot bloat the ledger or the snapshot exported
from it. The full error body belongs in the log where the delivery
happened; the outbox keeps only the diagnostic hint. `stats()` is the
cheap way to watch the ledger: it returns `{ size, pending,
deadLettered, totalAttempts }` (the same populations as `pending()` /
`deadLetter()`, counted without materializing either list, and
`totalAttempts` sums `attempts` over every tracked pair, dead-lettered
pairs included), is a pure read, and needs no list allocation. An `eventId`
longer than `MAX_EVENT_ID_LENGTH` (256 characters) is rejected at
`recordAttempt()` and at snapshot restore, never truncated —
truncation would change the pair's key.

A dead letter is not a dead end: `redrive(endpoint, eventId,
{ now? })` moves a dead-lettered pair back to `pending()` for a
fresh delivery round — the recovery path after the downstream
endpoint is fixed. The redriven pair keeps its first-recorded
position, its `attempts` reset to 0, its `lastAt` stamped with the
redrive time, and no `lastError` (the old error belonged to the
exhausted round); a later failure counts from 1 again, exactly like
a pair cleared by `acknowledge()`. Only a dead-lettered pair can be
redriven — redriving a pending or untracked pair throws and changes
nothing — and redrive is a manual, per-pair decision, not an
automatic retry: the outbox still never retries on its own. A
redriven pair exports with `attempts: 0`, which `restore()` accepts
as pending (a hand-built snapshot entry with `attempts: 0` restores
the same way; negative and non-integer counts still fail closed),
so a redrive survives a restart through the same snapshot round-trip
as any other pair.

The ledger is capped at `maxEntries` pairs (default 10_000,
mirroring `PayoutEventDedupe`): recording a failure for a new pair
past the cap evicts dead-lettered pairs first (oldest `lastAt`
first) and only then the oldest pending pair, so a burst of fresh
failures never silently drops a pair that still has retries left
while a dead letter is available to drop; re-failing a pair the
ledger already tracks never evicts anything, because the ledger
does not grow. Restoring an over-capacity snapshot keeps the
newest pairs by `lastAt` instead — the same trim
`PayoutEventDedupe.restore` applies — and the signed restore
funnels through the same path, so both restore forms trim alike.

`npm run demo` has an outbox segment near the end: a signed payout
webhook is delivered to the billing endpoint through a scripted
fetch that answers 500 three times — each failure recorded in a
`PayoutWebhookOutbox` on a fixed clock — so after two failures
the pair is still pending (attempts 2) and after the third it
dead-letters at the `maxAttempts` cap of 3, with the exact
`server responded with status 500` delivery error as its
`lastError`; a second event then fails once and delivers 200, so
its success clears its own pair and the ledger ends pending 0,
dead letter 1. The demo then shows the error cap: a fixed
1500-character failure error is truncated to exactly 1024
characters ending in the `…[truncated]` marker, a short error
passes through verbatim, and a fresh outbox stores the capped
form as the pair's `lastError`. The demo then shows the dead
letter coming back:
`redrive()` at a fixed later clock (13:30) moves the pair back to
pending with attempts reset to 0, a second redrive while pending is
rejected with the pinned error, and one scripted 200 after the fix
clears the pair, so the ledger ends pending 0, dead letter 0. The
demo then shows the retry loop over a fresh ledger:
`retryPayoutWebhookOutbox` re-delivers the one pending pair — first
attempt 500, second 200 — with `maxRounds: 2, backoffMs: 0, jitterMs: 0`,
so the summary reports attempted 2, acknowledged 1, still pending 0,
dead letter 0; a `dryRun: true` rehearsal over a second pending pair
reports wouldRetry 1 with attempted 0 and acknowledged 0 and leaves
the ledger unchanged. The segment records each attempt from the
delivery result's `ok` branch — this repo's delivery reports a
failure instead of throwing, so there is no try/catch in the
loop. The demo then shows a caller string length-limit segment:
each of the six guard caps the library landed one item at a
time — dispatch `actor`, webhook `eventId`, task `id`, dispatch
`idempotencyKey` and dispatch `payoutRef`, all 256 characters,
plus arbitration `evidence` at 32768 characters — is shown
firing once, an over-cap caller rejected with its verbatim
error and the task left untouched, and then its exactly-at-cap
boundary accepted verbatim (the boundary key's same-key retry
is still a no-op, so it still dedupes; the at-cap evidence
ruling lands APPROVED and the at-cap payoutRef settles PAID). The demo then shows an exact-payout gate segment: a task constructed with `requireExactPayout: true` refuses an underpaid `PAYOUT_COMPLETE` (5900 against a 6000 quote) with the verbatim mismatch error and no history residue, then settles exactly 6000 and reads `remainingOwed` as `{ quoted: 600000, paid: 600000, remaining: 0 }`; a gate-off control task settles the same underpayment into PAID, where `remainingOwed` still reports 10000 minor units outstanding and `isSettlementComplete(task, { exact: true })` reads `false` while the default reading reads `true`. The demo then shows a payout-amount cap segment: a task constructed with `maxPayoutAmount: 5000` settles 4000 below the cap into PAID, and a second task with the same cap has its 6000 settlement refused with the verbatim cap error and no history residue, then settles exactly 5000 — the boundary is inclusive. The demo then shows an arbitration evidence gate segment: a task constructed with `requireArbitrationEvidence: true` refuses an unevidenced `ARBITRATE_APPROVE` with the verbatim error and no history residue, then rules with evidence `review-notes#42` and records it verbatim on the audit entry; a gate-off probe task shows evidence on `PUBLISH` refused with the verbatim arbitration-only error. The demo then shows a signed quorum snapshot segment: a 2-of-3 moderator quorum collects two Ed25519-verified approvals (the second with evidence `review-notes#117`) under a fixed quorum clock, exports a signed envelope (`{ v: 1, snapshot, expiresAt, mac }`, HMAC-SHA256 under a fixed demo-only secret that is never printed) and is restored from it after a JSON round-trip — the restored quorum keeps counting (a plain third claim brings it to 3 of 3) and `dispatchArbitration` with `requireVerifiedApprovals: true` lands the ruling; a detached copy with one `verified` flag flipped is refused with the verbatim MAC-mismatch error, and `diffQuorumSnapshots` reports exactly the added third approval. The demo then shows an arbitrated split segment: a task quoted 106.30 is driven to DISPUTED and split 70/30 by a 5-of-5 moderator quorum — `dispatchArbitration` with outcome `"split"` lands the ruling in the terminal `SPLIT_SETTLED` state with the 7441/3189-cent division recorded verbatim on the audit entry, `settleArbitrationSplitCents` recomputes the same division from the quote alone (no fee leg: the worker is paid in full, the remainder refunded in full), the evidence `review-notes#118` is recorded verbatim, and `verifyHistoryChain` confirms the split entry is covered by the audit hash chain. The demo then shows a settlement report transport segment: a task quoted 100 pays one `PARTIAL_PAYOUT` installment of 30, its mid-installment report (paid 3000, remaining 7000, `complete: false`, no `payoutRef` yet) is rendered with `renderTaskSettlementReportJson` to canonical JSON, parsed back deep-equal with `parseTaskSettlementReportJson` and re-rendered byte-identically, the closing payment of 70 lands PAID, `diffTaskSettlementReport` reports exactly the five moved fields (state, paid, remaining, `payoutRef`, complete — no `quotedChanged`), and a three-report batch (the exact-payout, installment and transport tasks) round-trips through `taskSettlementReportsToNdjson` / `taskSettlementReportsFromNdjson` with a byte-identical re-export. The demo then shows a quorum snapshot restore segment: a 2-of-3 moderator quorum collects one plain approval under a fixed clock, snapshots, and is restored through the plain `restoreQuorum` after a JSON round-trip reading exactly what it read before the restart (one vote, no quorum), then reaches threshold on the second vote; restoring under a mismatched threshold is refused with the verbatim error, and the segment states plainly that the plain snapshot carries no MAC — only trusted snapshots belong in it, with the signed envelope as the authenticated form. The demo then shows a settlement report CSV segment: a task quoted 100 settles underpaid at 90, its PAID report (paid 9000, remaining 1000, mismatch delta -10) is rendered with `renderTaskSettlementReportCsv` to the two-line CSV (header plus one data row, the mismatch flattened into `mismatchQuoted`/`mismatchPaid`/`mismatchDelta` cells), parsed back deep-equal across all eight fields with `parseTaskSettlementReportCsv`, and re-rendered byte-identically. The demo closes with a batch remaining-owed segment: six tasks (exact-paid, underpaid, mid-installment, overpaid, quoted-but-unpaid and quoteless-paid) are summed by `totalRemainingOwed` to 14000 minor units (0 + 1000 + 15000 - 2000 + 0 + 0) — the overpayment offsets rather than clamping, and the two balances that cannot be observed contribute 0. The ledger is process-local and records only — it never retries, and its
snapshot (`exportSnapshot()` / `PayoutWebhookOutbox.restore()`) is
unsigned trusted configuration in the same posture as
`PayoutEventDedupe.exportSnapshot()`: persist it where the webhook
configuration itself is trusted. When the persisted file is not fully
trusted, use the signed envelope instead —
`exportSignedSnapshot(secret)` returns `{ v: 1, snapshot, mac }`
with `mac` = HMAC-SHA256 over the canonical JSON of the snapshot,
and `PayoutWebhookOutbox.restoreSignedSnapshot(envelope, secret,
opts)` (alias `fromSignedSnapshot`) verifies it before restoring:

```ts
// before shutdown:
persist(JSON.stringify(outbox.exportSignedSnapshot(process.env.OUTBOX_SNAPSHOT_SECRET!)));
// at startup:
const outbox2 = PayoutWebhookOutbox.restoreSignedSnapshot(JSON.parse(saved), process.env.OUTBOX_SNAPSHOT_SECRET!, { maxAttempts: 3 });
```

The secret is never written into the envelope, and the two forms do
not accept each other — a signed envelope is rejected by the unsigned
`restore()`, and an unsigned snapshot is rejected by the signed
restore, so a signed restore cannot silently downgrade to the
trusted-configuration path. A tampered attempts count, a tampered
`lastError`/`lastAt`, a tampered `(endpoint, eventId)` key, a tampered
`mac`, or a wrong secret all fail closed with no outbox produced, and
a MAC-valid envelope whose snapshot is itself malformed still fails
the strict snapshot validation. The envelope can also carry an
optional expiry: `exportSignedSnapshot(secret, { expiresAt })` or
`{ maxAgeMs, now? }` writes a canonical ISO-8601 UTC `expiresAt`
into the envelope, covered by the MAC, and `restoreSignedSnapshot`
rejects an expired envelope (`now > Date.parse(expiresAt)`) before
any snapshot parsing — restoring at exactly `expiresAt` still
succeeds — with the restore clock injectable through `opts.now`;
an envelope without `expiresAt` never expires (the full
`SignedSnapshotExportOptions` contract, shared with the dedupe
above, is collected under "Signing key and signed snapshot
types" below). The MAC is integrity protection only,
not encryption: the endpoints and eventIds inside are wire-visible
values, so keep the secret where the snapshot writer keeps its other
signing-side secrets. Same envelope shape and canonical form as the
`PayoutEventDedupe` signed envelope.

The outbox records only — it never retries on its own. The opt-in
`retryPayoutWebhookOutbox(outbox, deliverOne, opts?)` runner is the
one correct retry loop over the ledger, so callers do not have to
hand-write it (and hand-write its two easiest mistakes: retrying a
dead letter, and forgetting to clear a pair after a success). You
supply the re-delivery — usually one line wrapping
`deliverPayoutWebhook` — and the runner takes the pending list,
re-delivers each pair, acknowledges successes, records failures
toward the dead letter, and sleeps the exponential backoff between
rounds. This module reports delivery failure instead of throwing it,
so the wrapper returns `result.ok` rather than a try/catch:

```ts
import { retryPayoutWebhookOutbox } from "dataquest-task-lifecycle";

const summary = await retryPayoutWebhookOutbox(
  outbox,
  async (endpoint, eventId) => {
    // Rebuild the signed webhook for this (endpoint, eventId) pair
    // and deliver it; `true` means the receiver answered 2xx.
    // `maxAttempts: 1` leaves the retry policy to the runner.
    const result = await deliverPayoutWebhook(endpoint, webhook, { maxAttempts: 1 });
    return result.ok;
  },
  { maxRounds: 3, backoffMs: 1000 },
);
// summary: { attempted, acknowledged, stillPending, deadLettered, aborted }
```

Each round re-reads `outbox.pending()`, so dead-lettered pairs are
never re-delivered and a pair that dead-letters mid-run is not
revisited. `maxRounds` (default 1) bounds the loop; `backoffMs`
(default 1000) is the exponential base between rounds, with opt-in
`jitterMs`; `maxConcurrency` (default 1, serial) bounds the
in-flight re-deliveries the same way `deliverPayoutWebhookToMany`
bounds its fan-out; `signal` aborts at round boundaries with
already-made attempts kept. A `deliverOne` that throws is recorded
as a failed attempt with its message, never a runner crash — and a
`deliverOne` that resolves to a non-boolean is recorded the same way,
with a named error, because truthiness is never read as acceptance
(see the `PayoutWebhookOutboxDeliverOne` contract under "Outbox
types" below). Pass
`dryRun: true` to rehearse instead of retrying: the runner takes
one pass over `outbox.pending()` and reports each pair as
`{ endpoint, eventId, wouldRetry: true }` on the summary's
`wouldRetry` field — no delivery, no ledger writes, no sleep — so a
retry storm over dozens of pending pairs can be previewed before it
is really sent. A dry run never changes the ledger, so rehearsing
and then running the live retry still delivers every pair; an
already-aborted signal reports `aborted: true` with an empty
`wouldRetry` list. `wouldRetry` answers only "in the pending
selection", never "would succeed": a pair whose delivery would fail
is still listed, because the dry run never calls `deliverOne`. The
CLI demo runs the runner over a scripted ledger (`npm run demo`,
payout webhook outbox retry segment): one pending pair fails its
first re-delivery (500) and succeeds on the second (200), and a dry
run rehearses a second pair without touching the ledger. Honest
limit: the runner is in-process only and persists nothing — a dead
process loses the ledger unless it exported a snapshot first (see
Limitations).

#### Reliable payout webhook delivery

`retryPayoutWebhookOutbox` is the delivery-reliability layer over
the failure ledger: bounded rounds, exponential backoff between
rounds, and a summary whose counts are exact — `attempted` is the
number of `deliverOne` calls made, and `stillPending` /
`deadLettered` are the outbox's own list lengths when the run
ended, so the summary can be reconciled against the ledger
instead of trusted. The engine guarantees, each pinned by a
behaviour test in `test/payoutWebhookOutboxRetryEngine.test.ts`:

- **Rounds re-read the ledger.** Every round starts from a fresh
  `outbox.pending()` snapshot, so a pair acknowledged or
  dead-lettered in an earlier round is never re-delivered, and a
  pair that becomes pending mid-run is picked up by the next
  round.
- **Backoff is the deterministic exponential sequence.** The wait
  before round `r` is `backoffMs * 2^(r-1)` (plus opt-in jitter),
  the same schedule as `deliverPayoutWebhook`'s per-attempt
  backoff, and no sleep follows the last round.
- **Abort stops at round boundaries, never mid-round.** A round
  already in flight finishes every pair in its snapshot — the
  signal does not cancel an in-flight `deliverOne` — and the run
  then stops with `aborted: true`, keeping every acknowledgement
  and recorded failure the finished rounds made.
- **Concurrency changes speed, not results.** `maxConcurrency`
  bounds the in-flight re-deliveries within a round (a new pair
  starts only when one settles); the summary counts and per-pair
  attempt counts are identical at any concurrency.
- **The clock fails closed.** The runner resolves `now` once per
  round, before any pair is delivered; a non-finite reading
  throws a configuration error there instead of corrupting the
  round's ledger mid-flight. A dry run never reads the clock.
- **Dry runs rehearse without touching anything.** `dryRun: true`
  reports the pending selection as `wouldRetry` entries with zero
  deliveries, zero ledger writes and zero sleeps — but
  `maxRounds` / `backoffMs` are still validated, so a rehearsal
  with a broken configuration fails the same way the live run
  would.

The eight `PayoutWebhookOutboxRetryOptions` fields:

| Field | Default | Contract |
| --- | --- | --- |
| `maxRounds` | `1` | Rounds over the pending list; positive integer. Each round re-reads `pending()`, so acknowledged or dead-lettered pairs are not revisited. |
| `backoffMs` | `1000` | Base between-rounds wait; round `r` waits `backoffMs * 2^(r-1)`. Non-negative; `0` is allowed (tests). |
| `jitterMs` | `0` | Opt-in jitter added on top of each backoff (`+ Math.random() * jitterMs`). De-synchronizes schedules only; never secret material. |
| `maxConcurrency` | `1` | In-flight re-deliveries per round; positive integer. Summary counts do not depend on it. |
| `signal` | — | `AbortSignal` checked at round boundaries (and handed to `sleepImpl`). An in-flight round runs to its end; the summary reports `aborted: true`. |
| `sleepImpl` | abortable `setTimeout` sleep | Between-rounds sleep; receives `(ms, signal)` and must honor the signal — rejecting while aborted ends the run as `aborted: true`, rejecting while live propagates as a sleep-implementation bug. |
| `now` | `Date.now` | Clock for the `at` stamped on recorded attempts; resolved once per round before delivery. A non-finite reading throws a configuration error. |
| `dryRun` | `false` | Single-pass rehearsal: reports `wouldRetry`, delivers nothing, records nothing, sleeps never. An already-aborted signal reports an empty `wouldRetry` list. |

Worked example (the exact scenario pinned by the test suite): one
pair is pending after a failed send. The receiver answers 500
twice more, then 200. With
`{ maxRounds: 3, backoffMs: 1000, jitterMs: 0 }` the runner
attempts the pair in round 1 (500, recorded), sleeps 1000 ms,
attempts it in round 2 (500, recorded), sleeps 2000 ms, and
attempts it in round 3 (200, acknowledged). The summary is
`{ attempted: 3, acknowledged: 1, stillPending: 0, deadLettered: 0, aborted: false }`
and the ledger ends empty — the pair was delivered exactly three
times, never a fourth, because the acknowledgement removed it
from every later round's snapshot.

`npm run demo` includes a payout webhook timeout segment: the
main task's signed webhook is delivered to a hanging injected
fetch under a pinned `timeoutMs` of 50 with `maxAttempts: 1`, and
the timeout is reported — never thrown — as
`{ ok: false, attempts: 1, error: "webhook delivery timed out after 50ms" }`
after exactly one fetch call; a `timeoutMs` of 0 throws the pinned
`cannot deliver payout webhook: timeoutMs must be a positive number, got 0`
configuration error before any request, with zero fetch calls; and
the same endpoint under a loose `timeoutMs` of 5000 answers 200 at
once and reports the unchanged success shape. The 50 ms wait is
the behaviour under test itself, at its pinned short length — no
elapsed wall-clock duration is asserted. The demo then continues
with a fan-out per-endpoint timeout override segment:
`deliverPayoutWebhookToMany` resolves `timeoutMs` per endpoint
(`endpoint.timeoutMs ?? call-level timeoutMs`), shown in three
pinned forms over three fixed endpoints — under a loose
call-level `timeoutMs` of 5000, one endpoint's override of 50
(with its own hanging injected fetch) makes that endpoint alone
report `{ ok: false, attempts: 3, error: "webhook delivery timed out after 50ms" }`
while the others still succeed in input order; an invalid
override of 0 is reported for its endpoint alone as
`{ ok: false, attempts: 0, error: "cannot deliver payout webhook: timeoutMs must be a positive number, got 0" }`
with zero fetch calls to it; and a fan-out with no override
anywhere behaves exactly as before. No real network, no
randomness, and no elapsed wall-clock duration is asserted.
The demo then continues with a fan-out limits segment: the
two call-level guards of `deliverPayoutWebhookToMany` that
the earlier fan-out segments never exercised — 3 endpoints
under a `maxEndpoints` cap of 2 throw the pinned
`3 endpoints exceed maxEndpoints 2` configuration error
before any request, with zero fetch calls; and under an
`overallDeadlineMs` budget of 50, two endpoints answering
200 at once keep their results while the hanging endpoint
reports `{ ok: false, attempts: 1, error: "payout webhook
delivery timed out: overall deadline of 50ms exceeded" }`
with the aggregate `deadlineExceeded: true`. No elapsed
wall-clock duration is asserted.
The demo then continues with a fan-out concurrency segment:
the same task's payout event is fanned out to five
endpoints under a `maxConcurrency` cap of 2, with billing
slow (250 ms) and the other four answering at once — the
in-flight peak is exactly 2, never 5, all five endpoints
still deliver, and results stay in input order — and then
again under a cap of 1, strictly serial in endpoint
order with a peak of 1. No elapsed wall-clock duration
is asserted.

Multi-endpoint fan-out is included too:
`deliverPayoutWebhookToMany(task, endpoints)` delivers ONE settlement
event concurrently to every endpoint — the marketplace shape where
billing, risk, and notification systems each need the same payout
event, each holding its own secret:

```ts
import { deliverPayoutWebhookToMany } from "dataquest-task-lifecycle";

const out = await deliverPayoutWebhookToMany(paidTask, [
  { url: "https://billing.example.com/hooks/payout", secret: billingSecret },
  { url: "https://risk.example.com/hooks/payout", secret: riskSecret },
]);
// out: { results: DeliverWebhookResult[], delivered: number, failed: number, deadlineExceeded: boolean }
// results[i] corresponds to endpoints[i], in input order.
```

Each endpoint's copy is built and signed independently with that
endpoint's own secret (one endpoint's secret cannot verify another's
delivery), and retry budgets are counted per endpoint — an endpoint
can also override `maxAttempts`/`timeoutMs`/`backoffMs`/`fetchImpl`/
`signal` for itself. The call-level `signal` is passed through to
every endpoint, so one cancellation can stop the whole fan-out, or a
per-endpoint signal just one endpoint's delivery. All copies share ONE `eventId` (and one `at` timestamp):
this is a single logical event fanned out, not one event per endpoint,
so each receiver deduplicates on `eventId` within its own endpoint,
exactly as for a retried single-endpoint delivery. One endpoint's
failure — retries exhausted, network error, even an invalid URL —
marks only that endpoint's result `{ ok: false, … }` and never blocks
the others. Call-level configuration errors still throw before any
request: an empty/non-array `endpoints` list, invalid global delivery
options, or a non-PAID task. Two fan-out limits are also call-level
configuration: `maxEndpoints` caps how many endpoints one call may
carry (exceeding it throws before any request), and
`overallDeadlineMs` caps the whole call's wall-clock time — when it
expires, every still-in-flight endpoint is aborted through a deadline
signal composed with that endpoint's own signal (a per-endpoint signal
override does not exempt an endpoint from the deadline), the stopped
endpoints report the deadline timeout error with
`deadlineExceeded: true` on their own results, and the aggregate result
reports `deadlineExceeded: true` while already-completed endpoints keep
their results. A fetch implementation that ignores its signal cannot be
force-stopped by the deadline, exactly as with an external abort.

Pass `maxConcurrency` to cap how many deliveries run at once: the
fan-out then runs as a bounded pool (a new endpoint starts only when
one settles), so a 50-endpoint fan-out never opens 50 simultaneous
connections. Unset, every endpoint starts at once, as before. A
deadline that fires while endpoints are still queued reports those
endpoints as deadline failures with 0 attempts and no request made;
results stay in endpoint order either way.

#### Outbox types

The exported outbox types in `src/settlementWebhook.ts`
(re-exported from the package entry) are the failure ledger's data
contract: the accumulated per-pair record, its point-in-time counts,
the retry runner's aggregate outcome, and the re-delivery callback
the runner drives. The input side is
deliberately a different shape — `recordAttempt()` takes a
`PayoutWebhookOutboxAttempt` describing one outcome (including an
informational HTTP `status`, which is validated as a finite integer
but not stored, and an `at` that defaults to the outbox clock,
including when passed explicitly as `undefined`) and folds it into
the accumulated entry below.

`PayoutWebhookOutboxEntry` is one tracked `(endpoint, eventId)`
pair's accumulated failure record, as returned by `pending()` and
`deadLetter()`:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `endpoint` | `string` | Always | The destination URL half of the pair key, exactly as recorded (a non-empty string, validated at record time). One endpoint's failures never count toward another endpoint's pair, even when a fan-out shares one `eventId` across endpoints. |
| `eventId` | `string` | Always | The payout event half of the pair key (non-empty, at most `MAX_EVENT_ID_LENGTH` — 256 — characters; an overlong id is rejected at record time, never truncated, because truncation would change the key). |
| `attempts` | `number` | Always | Consecutive failures recorded for this pair since its last success, capped at the outbox's `maxAttempts`: the pair is pending while `attempts < maxAttempts` and dead-lettered once `attempts` reaches the cap, and later failures refresh `lastError`/`lastAt` without pushing the count past it. `0` occurs only for a pair redriven from the dead letter that has not failed again yet in its new round; its next failure counts from `1`. |
| `lastError` | `string` | Only when the most recent recorded failure supplied one | The failure reason handed to `recordAttempt()`, truncated at record time to `MAX_OUTBOX_ERROR_LENGTH` (1024) characters: a truncated value ends with `…[truncated]` and is exactly the cap long, while a value at or under the cap is stored verbatim. A later failure recorded without an `error` clears the field — it is absent, never a stale earlier message — and a redriven entry carries none, because the old error belonged to the exhausted round. |
| `lastAt` | `number` | Always | Milliseconds since the epoch of the most recent recorded failure (the attempt's `at`, or the outbox clock when none was supplied). A redriven pair carries its redrive time here instead, until it fails again. |

Both list readers return fresh copies in first-recorded order —
mutating a returned entry does not affect the ledger — and a success
(`recordAttempt()` with `ok: true`, or `acknowledge()`) removes the
pair entirely, so it appears in neither list and a later failure
starts a new entry at `attempts: 1`.

`PayoutWebhookOutboxStats` is the point-in-time observability
snapshot returned by `stats()` — the same populations as the two
lists, counted without materializing them:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `size` | `number` | Always | Tracked `(endpoint, eventId)` pairs — the same number as the `size` getter, and always `pending + deadLettered`. |
| `pending` | `number` | Always | Pairs that have failed but not yet exhausted their retries (`attempts < maxAttempts`) — the same population as `pending()`, so `stats().pending === pending().length` at the same instant. |
| `deadLettered` | `number` | Always | Pairs that have exhausted their retries (`attempts >= maxAttempts`) — the same population as `deadLetter()`, the pairs that need a human. Record-time capping keeps `attempts` at the cap, so in a live ledger this reads as `attempts === maxAttempts`; the one way past it is a restored entry recorded under a higher cap, which still counts dead here and contributes its full recorded `attempts` to `totalAttempts` (restore does not clamp). |
| `totalAttempts` | `number` | Always | The sum of `attempts` over every tracked pair, dead-lettered pairs included at their capped value — a pair that failed three times contributes `3`, not `1`. It is a cumulative failure count, not a delivery count: a pair stops contributing the moment it is delivered and cleared. |

`stats()` is a pure read returning a fresh object: it records and
drops nothing, and an empty ledger reports four zeros. Reading
rules, each pinned by the stats tests:

- The boundary is inclusive: a pair is dead-lettered the moment
  `attempts` reaches `maxAttempts`, so under `maxAttempts: 1` the
  first failure is already dead — while a redriven pair at
  `attempts: 0` is pending under any cap and contributes `0` to
  `totalAttempts` until it fails again.
- `totalAttempts` is the plain sum of the stored `attempts`:
  failures past the cap refresh `lastError`/`lastAt` without
  moving it, and a restored over-cap entry (see the table) counts
  at its recorded value, not the restoring cap.
- The counters are derived, never stored: the snapshot carries no
  counter fields (a smuggled `totalAttempts` key, at the top level
  or inside an entry, is rejected by name at restore), and a
  restore re-derives `pending`/`deadLettered` under its own
  `maxAttempts` — a pair dead under `3` is pending again under
  `5`, with `totalAttempts` unchanged.
- `stats()` reads no clock and moves nothing: a rejected
  `recordAttempt()` and a success for an untracked pair leave
  every counter untouched, and dead-first capacity eviction (a
  new pair at `maxEntries` evicts a dead-lettered pair first) is
  visible in the counts immediately.

Worked example (`maxAttempts: 3`): after two failures on one pair,
three on a second and one on a third, `stats()` reports
`{ size: 3, pending: 2, deadLettered: 1, totalAttempts: 6 }`; one
more failure on the first pair crosses it to dead —
`{ size: 3, pending: 1, deadLettered: 2, totalAttempts: 7 }` —
and redriving the second pair returns it to pending at
`attempts: 0`: `{ size: 3, pending: 2, deadLettered: 1,
totalAttempts: 4 }`.

`PayoutWebhookOutboxSnapshot` is the persisted form of the ledger,
produced by `exportSnapshot()` and consumed by
`PayoutWebhookOutbox.restore(snapshot, opts?)` (alias
`fromSnapshot()`). It wraps the entries above without adding fields
of their own, and it is plain JSON data — `JSON.stringify` it to
persist it across a restart:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `v` | `1` | Always | The snapshot format version. The literal `1` is the only version that exists; `restore()` rejects any other value, including a missing `v`, instead of guessing (`PayoutWebhookOutbox: invalid snapshot: unsupported snapshot version … (expected 1)`). |
| `entries` | `PayoutWebhookOutboxEntry[]` | Always | One entry per tracked `(endpoint, eventId)` pair, each in the entry shape above. An empty ledger exports `entries: []`. Export order groups by endpoint: endpoint buckets in the order their first pair was recorded, and within a bucket the pairs in first-recorded order — so pairs recorded `A/e1`, `B/e1`, `A/e2` export as `A/e1`, `A/e2`, `B/e1`. The exported object and every entry in it are fresh copies; mutating them does not affect the ledger, and `restore()` likewise copies what it is given. |

Reading rules that follow from the shape:

- The snapshot carries no configuration and no derived counts — no
  `maxAttempts`, no `maxEntries`, no clock, no pending/dead-lettered
  totals. The restoring call's `opts` supply the new outbox's
  configuration (defaults `maxAttempts: 3`, `maxEntries: 10000`),
  and the pending/dead-lettered boundary is re-derived from each
  entry's `attempts` against the *restoring* `maxAttempts`:
  `attempts < maxAttempts` reads pending, `attempts >= maxAttempts`
  reads dead-lettered. The same snapshot restored under a stricter
  cap can therefore read a pair as dead-lettered that was pending
  when exported, and vice versa.
- `attempts` in an exported snapshot is capped at the *exporting*
  outbox's `maxAttempts`, but restore does not clamp it to the
  restoring cap: it accepts any non-negative integer as stored. A
  hand-built entry with `attempts: 5` restored under
  `maxAttempts: 3` reads dead-lettered and contributes 5 to
  `stats().totalAttempts`; its next recorded failure re-caps the
  count to 3 (`min(previous + 1, maxAttempts)`) and refreshes
  `lastError`/`lastAt` as usual.
- `attempts: 0` is a real record, not a missing one: it is a pair
  redriven from the dead letter that has not failed again yet in
  its new round. Restore accepts it and reads it as pending, its
  next failure counts from 1, and its `lastAt` is the redrive time.
  A pair that succeeded (or was never recorded) has no entry at
  all — absence from `entries`, not `attempts: 0`, is what "not
  tracked" looks like.
- `lastError` is omitted when the most recent recorded failure
  supplied no `error` — an errorless failure clears an earlier
  message rather than leaving it stale — and a redriven entry
  carries none. Absence is distinct from a supplied empty string:
  `error: ""` is stored as a present `lastError: ""` and survives a
  JSON round-trip and restore, while an explicit
  `lastError: undefined` in restore input reads as absent. A
  present value is stored verbatim at restore; the 1024-character
  truncation is a record-time rule, so restore does not reject or
  re-truncate a longer hand-built value.
- Restore validates strictly and fails loudly at startup rather
  than silently clearing a dead letter: a non-object snapshot, an
  unknown top-level field, a `v` other than `1`, a non-array
  `entries`, or a malformed entry (an unknown entry field, an empty
  or non-string `endpoint`/`eventId`, an `eventId` over 256
  characters, a negative or non-integer `attempts`, a non-string
  `lastError`, a non-finite `lastAt`) throws
  `PayoutWebhookOutbox: invalid snapshot: …` naming the offending
  `entries[i]`. Duplicate `(endpoint, eventId)` pairs collapse to
  their last occurrence, record and bucket position alike (the
  surviving entry sits where the last occurrence put it). If the
  snapshot holds more pairs than the restoring `maxEntries`, the
  oldest pairs by `lastAt` are dropped until it fits, ties breaking
  by snapshot order, earliest first.
- The unsigned snapshot is trusted configuration, as described
  above: anyone able to rewrite the persisted file can silently
  clear a dead letter (the pair is then retried, or resurrected as
  pending) or invent failures, without detection. The signed
  envelope is the authenticated form of exactly this snapshot:
  `exportSignedSnapshot(secret)` returns `{ v: 1, snapshot,
  mac }` (plus `expiresAt` when an expiry is set) with `snapshot`
  byte-for-byte what `exportSnapshot()` produces, and the two
  forms reject each other — the unsigned `restore()` rejects an
  envelope's `snapshot`/`mac` fields as unknown, and
  `restoreSignedSnapshot()` rejects a bare snapshot — so a signed
  restore cannot silently downgrade. Boundary re-derivation
  applies after a signed restore exactly as after an unsigned one;
  the MAC proves the entries were not rewritten, it does not
  freeze the restoring cap's reading of them.

Worked example — one snapshot, two restoring caps:

```ts
const before = new PayoutWebhookOutbox({ maxAttempts: 5 });
before.recordAttempt({ endpoint: url, eventId: "evt-1", ok: false, error: "HTTP 500", at: 100 });
before.recordAttempt({ endpoint: url, eventId: "evt-1", ok: false, at: 200 });
const saved = JSON.stringify(before.exportSnapshot());
// saved: {"v":1,"entries":[{"endpoint":"…","eventId":"evt-1","attempts":2,"lastAt":200}]}
// (no lastError: the second failure supplied none)

PayoutWebhookOutbox.restore(JSON.parse(saved), { maxAttempts: 3 }).pending().length;    // 1 — 2 < 3
PayoutWebhookOutbox.restore(JSON.parse(saved), { maxAttempts: 2 }).deadLetter().length; // 1 — 2 >= 2
```

`PayoutWebhookOutboxRetrySummary` is the aggregate outcome of
`retryPayoutWebhookOutbox(outbox, deliverOne, opts?)`:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `attempted` | `number` | Always | `deliverOne` calls made during the run, including calls that threw or resolved to a non-boolean (each is recorded as a failed attempt — a thrown error with its message, a non-boolean with the named `deliverOne must resolve to a boolean` error — and the run continues). Across multiple rounds the same pair can be attempted again, so this can exceed the pending count the run started with; a pair that dead-letters mid-run is not revisited by a later round. `0` on a dry run, which never calls `deliverOne`. |
| `acknowledged` | `number` | Always | Pairs cleared by a successful re-delivery during the run. `0` on a dry run. |
| `stillPending` | `number` | Always | `outbox.pending().length` when the run ended — pairs that still have retries left, including pairs the run never reached because it aborted. |
| `deadLettered` | `number` | Always | `outbox.deadLetter().length` when the run ended. This counts every dead-lettered pair in the ledger at that moment: pairs that exhausted their retries during the run and pairs that were already dead-lettered before it started (which are never attempted). |
| `aborted` | `boolean` | Always | `true` only when the run stopped early because the caller's `signal` aborted at a round boundary. Attempts already made keep their results either way. |
| `wouldRetry` | `PayoutWebhookOutboxRetryDryRunEntry[]` | Dry runs only | The pairs a dry run would have retried, in `pending()` order. Absent on every live run — a live summary never carries the field — and an already-aborted dry run reports an empty list, because the abort stops the run before any pair is selected. |

For a run over a ledger nothing else mutates, the counts close:
`acknowledged + stillPending + deadLettered` equals the number of
pairs the ledger tracked when the run started, because every tracked
pair ends the run either cleared, still pending, or dead-lettered.
Note the two easily confused names: an entry's `attempts` is that
pair's capped consecutive-failure count, while the summary's
`attempted` is the run's uncapped count of `deliverOne` calls; and
`deadLettered` means the same population in `stats()` and in the
summary, read at different moments — whenever `stats()` is called,
versus when the run ended.

`PayoutWebhookOutboxRetryDryRunEntry` is one pair a dry run would
have retried:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `endpoint` | `string` | Always | The endpoint the pair would have been re-delivered to. |
| `eventId` | `string` | Always | The event the pair would have been re-delivered for. |
| `wouldRetry` | `true` | Always | The literal `true`: this pair is in the pending selection the dry run made. It answers only "would be attempted", never "would succeed" — the dry run never calls `deliverOne`, so a pair whose delivery would fail is still listed. Dead-lettered pairs are never listed. |

Each dry-run entry is a fresh object, and a dry run changes nothing
in the ledger — no delivery, no recording, no sleep, and not even a
reading of the runner clock — so rehearsing and then running the
live retry still delivers every pair:

```ts
const s = outbox.stats();
if (s.deadLettered > 0) {
  // Page a human with the exhausted pairs: outbox.deadLetter()
}
const preview = await retryPayoutWebhookOutbox(outbox, deliverOne, { dryRun: true });
// preview: { attempted: 0, acknowledged: 0, stillPending, deadLettered, aborted: false,
//            wouldRetry: [{ endpoint, eventId, wouldRetry: true }, ...] }
```

`PayoutWebhookOutboxDeliverOne` is the re-delivery callback
`retryPayoutWebhookOutbox(outbox, deliverOne, opts?)` drives — the
one part of the retry loop the caller supplies:

```ts
export type PayoutWebhookOutboxDeliverOne = (
  endpoint: string,
  eventId: string,
) => Promise<boolean>;
```

| Part | Type | Meaning |
| --- | --- | --- |
| `endpoint` | `string` | The destination URL half of the pair key, exactly as it sits in the round's `pending()` snapshot — the same string `recordAttempt()` stored, never normalized or rebuilt by the runner. |
| `eventId` | `string` | The payout event half of the pair key. The callback receives the pair key and nothing else: no entry object, no attempt count, no clock reading, and no payload — exactly two arguments are passed. Rebuilding (and signing) the webhook for the pair is the callback's job; the runner never builds or signs a payload. |
| return value | `Promise<boolean>` | Resolve `true` when the receiver accepted the re-delivery (a 2xx answer), `false` when it did not. The usual implementation wraps `deliverPayoutWebhook` and returns `result.ok` — this module reports delivery failure as `{ ok: false, ... }` instead of throwing it, so the wrapper returns the verdict rather than catching one — typically with `maxAttempts: 1`, leaving the retry policy to the runner. A plain synchronous function returning a boolean also works: the runner awaits the result either way. |

How the runner reads each outcome — one `deliverOne` call per
pending pair per round, in that round's `pending()` snapshot order
under the serial default (`maxConcurrency` above 1 lets calls
overlap, a new pair starting only when one settles; dead-lettered
pairs are never passed, and a pair that dead-letters mid-run is not
revisited by a later round):

| Outcome | What the runner records |
| --- | --- |
| Resolves `true` | `acknowledge(endpoint, eventId)`: the pair is cleared from the ledger entirely, so a later failure starts counting from 1 again, and the summary's `acknowledged` rises by one. |
| Resolves `false` | A failed attempt (`recordAttempt({ endpoint, eventId, ok: false, at })`) stamped with the round's resolved clock: `attempts` rises by one toward the cap, `lastAt` becomes the round time, and `lastError` is cleared — no error was supplied, so the field is absent rather than a stale earlier message. |
| Throws or rejects | The same failed attempt, with `error` set to the thrown value's message (`Error` instances contribute their `message`; anything else is recorded as `String(err)`, so throwing `"plain string"` records `plain string` and throwing `42` records `42`). The message passes through `recordAttempt()`'s usual truncation to `MAX_OUTBOX_ERROR_LENGTH` (1024) characters ending in `…[truncated]`. A synchronous throw is treated exactly like a rejection. The run continues with the remaining pairs — a throwing transport never crashes the runner. |
| Resolves to a non-boolean | The same failed attempt, with the named error `retryPayoutWebhookOutbox: deliverOne must resolve to a boolean, got <typeof>` — `got string` for `"yes"`, `got number` for `1`, `got undefined`, and `got object` for `null` (that is what `typeof null` reports). Truthiness is never read as acceptance: resolving `1` records a failure, not a success. The run continues with the remaining pairs. |

Reading rules that follow from the table:

- Every call counts in the summary's `attempted`, including calls
  that threw or resolved to a non-boolean; only a `true` resolution
  counts in `acknowledged`. Across rounds the same still-pending
  pair is called again, so `attempted` can exceed the pending count
  the run started with.
- All failures recorded within one round share the round's single
  resolved clock reading as their `at` — the callback is not handed
  a timestamp, and a clock that goes bad mid-round cannot split the
  round's ledger entries across two times.
- A `deliverOne` that is not a function is a caller bug, not a
  delivery outcome: the runner throws
  `retryPayoutWebhookOutbox: deliverOne must be a function` before
  any pair is touched. The validation order is fixed — the `outbox`
  instance check first, then `deliverOne`, then `opts` — so a bad
  callback is named even when `opts` is also malformed.
- A dry run (`dryRun: true`) never calls `deliverOne` at all; the
  callback's behaviour cannot make a rehearsal predict success.
- The runner's `signal` aborts at round boundaries and does not
  cancel a `deliverOne` call already in flight — a round in flight
  runs to its end, with its results recorded. A wrapper around
  `deliverPayoutWebhook` that wants prompt cancellation passes the
  same signal through to the delivery.

Honest limit: these types describe an in-memory ledger and an
in-process runner. The outbox never retries on its own, the runner
persists nothing, and a process that dies loses the ledger unless it
exported a snapshot first — retries across restarts or processes must
be built over shared storage, with these shapes as the per-pair
record to store.

#### Batch result types

The two exported batch result types in `src/settlementWebhook.ts`
(re-exported from the package entry) are what a TypeScript caller
branches on after a batch build or a fan-out. They are not
interchangeable: the batch build returns one discriminated outcome
per input task, while the fan-out returns one aggregate whose
per-endpoint outcomes are reported, never thrown individually.

`BuildPayoutWebhooksResult` is one task's outcome in the array
`buildPayoutWebhooks` returns. It is a discriminated union — exactly
one of `webhook` / `error` is set:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `taskId` | `string` | Always | The input task's `id`, joining this result back to its task. An entry that is not an object with a string `id` (for example a `null` task) reports `"unknown"` here and still gets its own failed result rather than failing the whole batch. |
| `webhook` | `PayoutWebhook` | Only on the success branch | The signed webhook for this task: `{ payload, signature }`, plus `keyId` on the Ed25519 path only. On this branch `error` is `undefined` (absent). |
| `error` | `string` | Only on the failure branch | The caught single-build error's message (`err.message`, or `String(err)` for a non-`Error` throw): a non-`PAID` task, a `requirePayoutRef` gate refusal, a factory return that is non-string, empty, or over the 256-character cap, or a duplicate already-issued `eventId` (`duplicate eventId "…" in batch: …`, never signed). On this branch `webhook` is `undefined` (absent). |

The returned array has one entry per input, in input order, so
`results[i]` corresponds to `tasks[i]`; branch on
`result.webhook !== undefined` for success (equivalently
`result.error !== undefined` for failure). A per-task failure never
blocks later tasks, and a failed build never claims its `eventId`, so
a later task may legitimately reuse that factory value. Call-level
configuration errors instead throw before any task is attempted and
produce no array at all: a non-array `tasks`, an invalid or empty
secret (or a secret together with a `signingKey`), an invalid shared
`now`, a non-function `eventIdFactory` — and a repeated `taskId`,
which aborts the whole batch before anything is built.

`DeliverWebhookResult` is one endpoint's outcome inside a fan-out
(it is also the direct return of a single `deliverPayoutWebhook`
call, where caller configuration errors throw instead of being
reported per endpoint):

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `ok` | `boolean` | Always | `true` exactly when this endpoint returned a 2xx within its retry budget. Delivery outcomes are reported, never thrown. |
| `attempts` | `number` | Always | Total HTTP attempts actually made for this endpoint, including the initial one. `0` when the endpoint failed before any request: a malformed endpoint entry, an empty or invalid endpoint secret, an invalid URL, an unsupported protocol, a plaintext-`http:` refusal, an invalid per-endpoint override, a pre-aborted signal — or, under `maxConcurrency`, an endpoint still queued when the overall deadline fired. |
| `status` | `number` | Only when a response was received | The HTTP status of the last attempt, when a response was received: the successful 2xx on `ok: true`; on `ok: false`, the last failed response's status when one arrived (an exhausted 429/5xx, or a non-retried 3xx/4xx). Absent (genuinely `undefined`) when no response arrived: a network failure, a timeout, an abort before any response, and every `attempts: 0` pre-flight failure. |
| `error` | `string` | Only when `ok` is `false` | Human-readable last failure cause. A deadline-stopped endpoint reports `payout webhook delivery timed out: overall deadline of <ms>ms exceeded` instead of the plain abort text; endpoints that failed on their own merits keep their own error text. Absent on success. |
| `deadlineExceeded` | `boolean` | Only when the deadline stopped this endpoint | `true` only when an `overallDeadlineMs` budget was set and its timer fired before this delivery settled. Absent (`undefined`) in every other case, including a call with no deadline at all and a delivery that completed before its deadline — the flag marks "the deadline stopped this delivery", never "a deadline was configured". |

Unlike escrow's per-endpoint result, this type carries no `url`
field: a fan-out result joins back to its input endpoint by position
alone (`results[i]` is `endpoints[i]`'s outcome).

`DeliverPayoutWebhookToManyResult` is the fan-out aggregate:

| Field | Type | Present | Meaning |
| --- | --- | --- | --- |
| `results` | `DeliverWebhookResult[]` | Always | One result per input endpoint, with `results[i]` always corresponding to `endpoints[i]`: input order is preserved even though deliveries run concurrently or through the bounded `maxConcurrency` pool. |
| `delivered` | `number` | Always | How many endpoints reported `ok: true`. |
| `failed` | `number` | Always | How many endpoints reported `ok: false`. |
| `deadlineExceeded` | `boolean` | Always | `true` only when an `overallDeadlineMs` budget was set and its timer fired before every endpoint had settled. `false` in every other case, including a call with no deadline at all and a call where every endpoint settled before the timer fired. Endpoints that already completed keep their results either way. Note the asymmetry with the per-endpoint flag: the aggregate field is a plain `boolean` that is always present, while each `DeliverWebhookResult.deadlineExceeded` is optional and only ever `true`. |

The aggregate invariant is `delivered + failed === results.length`
(and therefore `=== endpoints.length`). Call-level configuration
errors still throw before any request and produce no aggregate
result at all — an empty or non-array `endpoints` list, invalid
global delivery options, an invalid shared `now`/`eventId`, a
non-`PAID` task, or an invalid or exceeded `maxEndpoints` /
`maxConcurrency` cap; only per-endpoint failures are reported as
results.

#### Signing key and signed snapshot types

The two key-management types in `src/settlementWebhook.ts`
(re-exported from the package entry) are the shapes an integrator
assembles by hand most often: `PayoutWebhookSigningKey`, the
sender's Ed25519 signing identity, and
`SignedSnapshotExportOptions`, the expiry options for the
`PayoutEventDedupe` / `PayoutWebhookOutbox` signed envelopes. Neither
type is ever serialized as-is: the signing key resolves to a
signature plus a `keyId` string, and the export options resolve to
one `expiresAt` string in the envelope, or to its absence.

`PayoutWebhookSigningKey` is passed as
`BuildPayoutWebhookOptions.signingKey` (single build) or
`BuildPayoutWebhooksOptions.signingKey` (batch build, where the one
key signs every webhook in the batch and each built webhook carries
the same `keyId`). It has exactly two fields:

| Field | Type | Meaning |
| --- | --- | --- |
| `keyId` | `string` | Key identifier. Must be a non-empty string; that is the only check — no length cap is enforced (a 500-character id builds) and a whitespace-only id passes. The value travels with the webhook: it is the built webhook's `keyId` field and the `X-Key-Id` header `deliverPayoutWebhook` sends, so the receiver can resolve the right public key before verifying. |
| `privateKey` | `KeyObject` | The Ed25519 private key (`type: "private"`, `asymmetricKeyType: "ed25519"`). A public key, an RSA/EC key, or a non-`KeyObject` value is rejected up front (below), so an RSA key can never sign under an `ed25519=` prefix. The private key itself is never copied into the payload, the webhook, or its JSON form — only the `keyId` travels, and the matching public key (or `keyId` → public-key mapping) reaches receivers out of band. |

Exactly one credential signs a build. With `signingKey` present, the
positional `secret` must be `undefined` — any other secret value,
an empty string included, throws `cannot build payout webhook: pass
either 'secret' or 'signingKey', not both` (the batch build throws
the same rule with the plural `cannot build payout webhooks: …`
prefix, once for the whole batch). With `signingKey` absent or
explicitly `undefined`, the HMAC path runs and the secret is
required: passing neither throws `cannot build payout webhook: a
signing secret is required (pass 'secret' or 'signingKey')` (the
batch build surfaces the secret guard's wording instead:
`cannot build payout webhook: signing secret must be a string or
Buffer`). Signing is `crypto.sign(null, canonicalBytes, privateKey)`
over exactly the bytes the HMAC path signs, rendered as
`ed25519=<base64>` (the raw 64-byte signature): the payload is
scheme-independent (the same `now`/`eventId` produce the identical
payload object on either path), the signature is deterministic, and
the returned webhook is exactly `{ payload, signature, keyId }`
where the HMAC path returns `{ payload, signature }` with no
`keyId` key. Delivery adds the `X-Key-Id` header only on the
Ed25519 path. The sender side takes one key per build call — there
is no signing-key list — so rotation means building new webhooks
under the new key while receivers keep resolving both ids (the
receiver shapes are `publicKey`, `keyResolver` + `keyId`, and the
`expectedKeyId` pin in the verify table above: a resolver that
returns `undefined`, returns a non-Ed25519-public value, or throws
fails closed as `false`, while a malformed `publicKey` option
throws as caller configuration).

Three reading rules complete the signing-key contract. The shape
guard runs in a fixed order and names the offending field:
`signingKey must be an object` (a `null`, array, or non-object
value), then `signingKey.keyId must be a non-empty string`, then
`signingKey.privateKey must be a KeyObject`, then `signingKey.privateKey
must be an Ed25519 private key` — all under the `cannot build payout
webhook: ` prefix, so a bad `keyId` is reported even when the
`privateKey` is also bad. Extra fields inside the `signingKey`
object are ignored (the key object has no unknown-field gate, so
`{ keyId, privateKey, label: "x" }` builds), but the options object
around it is gated: a typo'd `signingkey` option throws `cannot
build payout webhook: unknown option "signingkey"`, and a misspelled
field inside the key (`keyID`) fails as the missing `keyId` it is.
And validation order decides which error a doubly-wrong call sees:
the single build checks the `task`/`opts` shapes, then unknown
option keys, then the `PAID` state, then credential selection and
the key guard, then `now` and the remaining fields — so a non-`PAID`
task with a bad key reports the state, an unknown option beats the
state check, and a bad key beats a bad `now`. The batch build
validates the key once, up front — after the `tasks` array and
`opts` shape checks, before `eventIdFactory`, `now`, the
duplicate-`taskId` scan, and any per-task work — so a bad key throws
for the whole batch with no results array, while per-task failures
(a non-`PAID` task, a gate refusal) stay isolated once the key has
passed.

`SignedSnapshotExportOptions` is the optional second argument of
`PayoutEventDedupe.exportSignedSnapshot(secret, opts?)` and
`PayoutWebhookOutbox.exportSignedSnapshot(secret, opts?)`. Both
classes share one resolver; every error below is prefixed with the
owning class's label (`PayoutEventDedupe: …` /
`PayoutWebhookOutbox: …`). All three fields are optional, and an
omitted `opts`, an empty object, and `{ expiresAt: undefined,
maxAgeMs: undefined, now: undefined }` all behave identically —
no expiry:

| Field | Type | Default | Meaning |
| --- | --- | --- | --- |
| `expiresAt` | `string` | unset (no expiry) | Absolute expiry, written verbatim into the envelope. Must already be a canonical ISO-8601 UTC timestamp under the round-trip rule (`new Date(Date.parse(s)).toISOString() === s`, so milliseconds and a `Z` suffix are required — a date-only string, a no-milliseconds string, and an offset form such as `+09:00` are all rejected with `exportSignedSnapshot option expiresAt must be a canonical ISO-8601 UTC timestamp string`). Mutually exclusive with `maxAgeMs`. A past timestamp is accepted: the envelope exports already expired and every restore then rejects it. |
| `maxAgeMs` | `number` | unset (no expiry) | Relative expiry: the envelope's `expiresAt` becomes `new Date((now ?? Date.now()) + maxAgeMs).toISOString()`. Must be a positive finite number (`exportSignedSnapshot option maxAgeMs must be a positive finite number` otherwise). Fractions are accepted but sub-millisecond parts are lost in `Date` resolution (`0.5` against an integer `now` resolves to that same millisecond), and an absurd value that overflows the `Date` range surfaces as a bare `RangeError: Invalid time value` rather than a named configuration error. Mutually exclusive with `expiresAt`. |
| `now` | `number` | `Date.now()` | Clock override, milliseconds since the epoch, used only to resolve `maxAgeMs`. Must be a finite number (a negative value is accepted); supplying it without `maxAgeMs` throws `exportSignedSnapshot option now is only used with maxAgeMs`, because there is nothing for it to compute. Inject a fixed value for deterministic tests. |

Resolution runs in a fixed order, and the secret is validated
before any of it (an empty or mistyped secret throws its
`signed snapshot secret must …` error even when the options are
also wrong): the options must be an object (`exportSignedSnapshot
options must be an object` for a `null`, array, or non-object
value), then the combination check (`… must not combine expiresAt
and maxAgeMs`, reported before either value's own validity), then
`now`-without-`maxAgeMs`, then `now` finiteness, then the
`expiresAt` canonical check, then `maxAgeMs` positivity. Unknown
option keys are ignored — this options type has no unknown-key
gate, unlike the webhook build/verify options — so a misspelled
`maxAge` silently exports a non-expiring envelope; check the
spelling against the table. When neither expiry field resolves,
the envelope is exactly `{ v: 1, snapshot, mac }`, the same shape
envelopes had before expiry existed, and it never expires. When
one resolves, the envelope is `{ v: 1, snapshot, expiresAt, mac }`
and the MAC covers the canonical JSON of `{ expiresAt, snapshot }`,
so the expiry cannot be extended without the secret.

On the restore side the checks mirror that order: a malformed
envelope `expiresAt` fails the canonical check before the MAC is
compared (`invalid signed snapshot envelope: expiresAt must be a
canonical ISO-8601 UTC timestamp string`), a tampered-but-canonical
`expiresAt` fails as a MAC mismatch (never reported as an expiry),
and only a MAC-valid envelope reaches the expiry check — expired
exactly when `now > Date.parse(expiresAt)`, so restoring at
`expiresAt` itself succeeds and one millisecond later throws
`signed snapshot envelope expired at <expiresAt>`, before any
snapshot parsing and with no store produced. The restore clock is
the restore options' `now` function (`opts.now`, default
`Date.now`); passing a number instead of a function throws
`restore option now must be a function`. Envelope expiry is not
entry expiry: a non-expiring envelope restored far in the future
still restores, but its `PayoutEventDedupe` entries past their TTL
are dropped exactly as on any restore.

One boundary to keep straight: `TaskLifecycle.exportSignedSnapshot`
does not take this type. It takes its own twin,
`TaskLifecycleExportSignedSnapshotOptions` (the Persistence
section), with the same three fields and rules but its own resolver
— its errors carry the `TaskLifecycle: ` prefix, which is how you
can tell which resolver a failure came from. `SignedSnapshotExportOptions`
covers only the two payout-side stores above.

```ts
import { generateKeyPairSync } from "node:crypto";
import {
  buildPayoutWebhook,
  verifyPayoutWebhook,
  PayoutEventDedupe,
} from "dataquest-task-lifecycle";
import type {
  PayoutWebhookSigningKey,
  SignedSnapshotExportOptions,
} from "dataquest-task-lifecycle";

// Sender: one Ed25519 identity. Publish publicKey (or the
// keyId -> publicKey mapping) to receivers out of band.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const signingKey: PayoutWebhookSigningKey = { keyId: "key-2026-12", privateKey };
const webhook = buildPayoutWebhook(paidTask, undefined, { signingKey });
// webhook: { payload, signature: "ed25519=<base64>", keyId: "key-2026-12" }
// delivery sends X-Key-Id: key-2026-12 alongside the signature.

// Receiver: resolve by the observed X-Key-Id value (a missing
// header omits keyId, and the resolver path then fails closed).
const observedKeyId = req.headers["x-key-id"];
const ok = verifyPayoutWebhook(rawBody, signature, undefined, {
  keyResolver: (keyId) => keysById.get(keyId),
  ...(typeof observedKeyId === "string" ? { keyId: observedKeyId } : {}),
});

// Persisted dedupe state with a one-day envelope life:
const exportOpts: SignedSnapshotExportOptions = { maxAgeMs: 24 * 3600_000 };
const envelope = dedupe.exportSignedSnapshot(secret, exportOpts);
// envelope: { v: 1, snapshot, expiresAt: "<now + 24h>", mac }
const restored = PayoutEventDedupe.restoreSignedSnapshot(envelope, secret);
```

Honest limit: these types move key material and expiry decisions
into the caller's hands, not into the library's custody. The
library never stores the private key or the snapshot secret, cannot
tell a well-kept key from a leaked one, and trusts the restore
clock it is given — an envelope is only as unexpired as the clock
that checks it.

Honest limits: the payload carries only what the audit history records —
`payoutRef`/`payoutAmount` are omitted when the entry lacks them (a `PAID`
task with no ref still builds; a missing reference is unevidenced, not a
build failure). Secret distribution is the caller's responsibility.

## Dispatch idempotency keys

Payment flows retry webhooks, and a retried dispatch used to mean a
duplicate audit entry. `dispatch(event, { idempotencyKey })` fixes that:
the task remembers every key consumed by a successful dispatch, and a
repeat with a known key is a full no-op — it returns the current state,
appends nothing, notifies no listeners, and does not even validate the
transition (safe to replay after the task has moved on):

```ts
task.dispatch("PUBLISH", { idempotencyKey: "webhook-dlv-9f3a" });
task.dispatch("PUBLISH", { idempotencyKey: "webhook-dlv-9f3a" }); // no-op
task.history.length; // => 1
```

Keys are bound to the dispatch they first executed, not just to the
key string: a consumed key records a fingerprint — the event plus
the payload fields that identify that execution (`actor`,
`payoutRef`, `payoutAmount`, `quotedAmount`, each recorded only when
the dispatch carried it). A repeat with the same event and the same
payload is the no-op above; reusing the same key for a different
event, a different actor, or a different payout amount or reference
throws `dispatch conflict: idempotency key "<key>" was already used
for <event>, got <event>` instead of silently reporting success — a
redelivered payout webhook and a fresh payout that accidentally
reused the key are different dispatches, and the second one must
fail loudly rather than vanish into a no-op. Only `at` and
`expectedSeq` are excluded from the binding (a legitimate retry may
carry a fresh timestamp or seq), as is `note` (an annotation, not
payment identity). The key itself must be a non-empty string
of at most 256 characters (`MAX_IDEMPOTENCY_KEY_LENGTH`, exported from
the index — the same ceiling the sibling escrow repo uses): an overlong
key is rejected up front (`invalid dispatch options: …`), never
truncated, at dispatch, at the constructor seed, at snapshot parse,
and at `fromHistory()`. Failed dispatches consume
nothing — fix the bad call and retry with the same key and it executes.
Omitting the key preserves the exact pre-idempotency behavior.

Snapshot persistence: the consumed-key set is written into the
`toJSON()` snapshot whenever it is non-empty (an empty set is omitted,
so keyless tasks keep the legacy snapshot shape), alongside an
`idempotencyKeyFingerprints` record — key to the dispatch that key
first executed — written only when at least one key carries a
fingerprint. `fromJSON()` restores both through strict validation:
a snapshot whose key list is not an array of non-empty strings, or
carries an entry longer than 256 characters, is rejected, and
duplicates are deduped; a fingerprint naming an unknown event, or a
key the snapshot never consumed, is rejected the same way. Keys
without a fingerprint entry are legacy bare keys (seeded, or restored
from a snapshot written before fingerprints existed) and keep the old
any-event no-op — the binding is recorded where the dispatch
happened, never invented afterwards. A retry with a consumed key
after a snapshot restore is therefore still a no-op for the same
dispatch, and still a conflict for a different one.
`fromHistory()` cannot recover keys from the audit log (they are not
audit data), so re-attach them explicitly:
`TaskLifecycle.fromHistory(id, history, { idempotencyKeys: [...] })`
(bare keys, legacy behavior) or with their bindings:
`{ idempotencyKeys: [...], idempotencyKeyFingerprints: { "<key>": { event, ... } } }`.

Honest limit: this preserves exactly-once across restarts that go
through the snapshot, within one process/store. It is not a
distributed lock — two processes restoring the same snapshot in
parallel can both execute the same key. For cross-process
exactly-once semantics, pair this with a durable store (e.g. a
`UNIQUE` constraint on the key column).

`npm run demo` closes with a preseeded-keys segment: a task
constructed with a duplicated `idempotencyKeys` seed carries the
deduped key list in its snapshot, a dispatch under a seeded key is
a complete no-op even for an event that is illegal from the
current state (no transition validation, no history append, no
listener notification), the same event under fresh keys advances
and consumes them, an empty-string seed throws the pinned
`invalid option: idempotencyKeys …` error at construction, and a
seed-free task dispatches keylessly exactly as before.

## Optimistic concurrency (`expectedSeq`)

Two writers holding the same snapshot of a task can both dispatch
against it — the second writer then advances a state it never saw, a
classic cause of double-settlement accidents in payment flows.
`dispatch(event, { expectedSeq })` is the optimistic-lock guard:
`expectedSeq` asserts the task's current sequence number — the
history length, which is the last entry's `seq` (`0` for a task with
no history yet):

```ts
task.dispatch("PUBLISH", { expectedSeq: 0 }); // seq 0 -> 1
task.dispatch("ACCEPT", { expectedSeq: 1 });  // seq 1 -> 2
task.dispatch("START_CAPTURE", { expectedSeq: 1 });
// throws: dispatch conflict: expected seq 1 but task is at seq 2
```

The check runs before every other dispatch check — option
validation, the idempotency dedupe, transition legality, RBAC, and
the budgets — and a rejected dispatch changes nothing: no state move,
no history entry, no idempotency key consumed, no listener notified,
so re-reading the task and retrying with the fresh `expectedSeq`
works. A non-integer or negative `expectedSeq` is a caller error and
throws `invalid dispatch options: …` up front. Omitting it preserves
the exact pre-guard behavior.

Unknown option keys fail closed right after the guard: `dispatch`
accepts exactly the eight documented keys (`actor`, `note`, `at`,
`payoutRef`, `payoutAmount`, `quotedAmount`, `idempotencyKey`,
`expectedSeq`) and throws
`invalid dispatch options: unknown option "<key>"` on any other key,
before any field is read — so a typo'd `payoutref` can never silently
drop the settlement-reconciliation anchor, and a typo'd
`quotedamount` can never silently drop the quote the payout is
reconciled against. A stale `expectedSeq` still reports its conflict
first; a rejected dispatch consumes no idempotency key.

Honest limit: this is a single-process optimistic lock — it compares
against the in-memory history, so it cannot stop two processes that
each restored the same snapshot from racing. Cross-process writers
still need compare-and-swap in the durable store itself (e.g. a
conditional update keyed on a version column).

`npm run demo` includes an `expectedSeq` segment: five
dedicated tasks under fixed timestamps (no network, no
randomness) act the guard out — a task driven to a pinned
2-entry ACCEPTED history advances exactly one step under
`START_CAPTURE` with `expectedSeq: 2` (its last entry is
seq 3, pinned in full); a second task at the same history
rejects the same dispatch with a stale `expectedSeq: 1`
with `dispatch conflict: expected seq 1 but task is at seq 2`
and its state and history are byte-identical afterwards;
a fresh task advances under `expectedSeq: 0`, the guard
for an empty history; `-1` and `1.5` are rejected with
their pinned `invalid dispatch options: …` configuration
errors and append nothing; and a task dispatched with no
`expectedSeq` at all advances exactly as before the guard
existed — the optimistic-concurrency guard, shown instead
of only asserted by the expectedSeq tests.

`npm run demo` also includes a history immutability segment: a task
(DEMO-045) driven PUBLISH -> ACCEPT under fixed timestamps has its
returned history snapshot probed — a push of a forged entry, a splice,
and an entry.note rewrite all throw TypeError while the internal
history stays at exactly 2 unchanged entries; two getter calls return
deep-equal but reference-independent snapshots (the array is never
handed out twice); and a later START_CAPTURE dispatch leaves the
earlier snapshot at 2 entries while the live history grows to 3 — a
frozen detached copy, with dispatch() the only append path. The
audit-trail immutability the historyFreeze tests pin, shown instead of
only asserted.

The demo then shows a stale patrol segment: five
further tasks screened by `staleTasks()` alone at the
same fixed `now` under a patrol `maxAgeByState` map
(DRAFT / OPEN / PAID at 7 days each, IN_REVIEW
deliberately absent) — exactly one task is stale; the
other four are each excluded for a different pinned
reason (exactly at the budget, terminal, no history,
unmapped state) — with a notify-only disposition
through `actOnStaleTasks()` that dispatches nothing,
and a fail-fast check pinning the exact
`invalid maxAgeByState: unknown state "BOGUS"`
configuration error an unknown state name throws.

The demo then shows an Idempotency-Key header
segment: one more PAID task (DEMO-054) whose signed
payout webhook is delivered twice to a real loopback
receiver — the first delivery and the redelivery of
the same webhook object — and both captured requests
carry `Idempotency-Key` equal to the pinned payload
`eventId` (`evt_demo_idempotency_key_001`):
`deliverPayoutWebhook` has no separate
idempotency-key option, the eventId IS the key, so a
redelivery necessarily reuses the same value. The
captured wire body verifies under the demo secret as
the contrast: the header is an unsigned transport
hint, and the verified body's `eventId` is the
authoritative dedup key.

The demo then shows an X-Event-Id header
segment: one more PAID task (DEMO-055) whose signed
payout webhook is delivered twice to a real loopback
receiver — the first delivery and the redelivery of
the same webhook object — and both captured requests
carry `X-Event-Id` equal to the pinned payload
`eventId` (`evt_demo_x_event_id_001`), with the
same requests also carrying `Idempotency-Key` equal
to that same eventId: one logical event, two header
names for it. The captured wire body verifies under
the demo secret as the contrast: the headers are
unsigned transport hints, and the verified body's
`eventId` is the authoritative dedup key.

The demo then closes with a jitter backoff segment:
one more PAID task (DEMO-056) whose signed payout
webhook is delivered three times to a real loopback
receiver, once per path-scripted script, each with
its own recording sleep and no real wait. Under
`jitterMs` 1000 and `backoffMs` 100, the 500 / 500 /
200 script's two waits land inside [100, 1100] and
[200, 1200] — only the intervals are pinned, never
the random draw — while the `jitterMs` 0 control
over the same script waits exactly [100, 200], the
pure exponential schedule. A 429 with
`Retry-After: 30` under `jitterMs` 1000 still waits
exactly [30000]: the receiver's prescribed time is
waited verbatim, with no jitter added on top.

## Retry budgets

A task can cap how many times it may be resubmitted — the production
"bound appeals" habit, as a task-level policy:

```ts
const task = new TaskLifecycle("task-042", { maxResubmits: 2 });
// …REJECTED → RESUBMIT → CAPTURING → … → REJECTED → RESUBMIT → …
// the third dispatch("RESUBMIT") throws:
//   resubmit budget exhausted: 2 of 2 RESUBMITs already used
```

`maxResubmits` defaults to unlimited (the pre-budget behavior is
unchanged) and must be a non-negative integer or `Infinity`. The used
count is derived from the append-only history — the audit entries are the
source of truth — so it survives persistence with the budget: `toJSON()`
stores the finite budget in the snapshot envelope, and `fromJSON()` /
`TaskLifecycle.fromHistory(id, log, { maxResubmits })` rehydrate it
without resetting either. The check runs after the transition legality
check and before anything is appended, so a rejected dispatch leaves no
trace in the history.

## Dispute budgets

The transition table lets the appeal path (REJECTED → DISPUTED →
ARBITRATE_REJECT → REJECTED) loop without limit; a task can cap how many
appeal rounds it may run — the production "bound appeals" habit, as a
task-level policy:

```ts
const task = new TaskLifecycle("task-042", { maxDisputes: 1 });
// …REJECTED → DISPUTE → DISPUTED → ARBITRATE_REJECT → REJECTED…
// the second dispatch("DISPUTE") throws:
//   dispute budget exhausted: 1 of 1 DISPUTEs already used
```

`maxDisputes` defaults to unlimited (the pre-budget behavior is
unchanged) and must be a non-negative integer or `Infinity`. The used
count is derived from the append-only history — the audit entries are the
source of truth — so it survives persistence with the budget: `toJSON()`
stores the finite budget in the snapshot envelope, and `fromJSON()` /
`TaskLifecycle.fromHistory(id, log, { maxDisputes })` rehydrate it
without resetting either. The check runs after the transition legality
and RBAC checks and before anything is appended, so a rejected dispatch
leaves no trace in the history. It is independent of `maxResubmits`: the
two budgets govern disjoint events on the same task.

## State visit budgets

The event budgets cap actions; a task can still bounce between states
without bound (CAPTURING → REJECTED → CAPTURING → …). A per-state visit
budget caps entries into a state instead — the production "a task stuck
in a loop" guard, as task-level policy:

```ts
const task = new TaskLifecycle("task-042", { maxVisitsByState: { CAPTURING: 2 } });
// …first pass through CAPTURING (visit 1 of 2), REJECTED → RESUBMIT → CAPTURING (visit 2 of 2)…
// the next dispatch("RESUBMIT") throws:
//   state visit budget exhausted: CAPTURING already visited 2 of 2 times
```

A visit is counted as 1 for the task's initial state (the first history
entry's `from`, or the current state when the history is still empty)
plus 1 per history entry landing in that state — so the count is derived
from the append-only history and survives persistence with the budget:
`toJSON()` stores a non-empty map in the snapshot envelope (an empty map
is omitted, keeping legacy snapshots byte-identical), and `fromJSON()` /
`TaskLifecycle.fromHistory(id, log, { maxVisitsByState })` rehydrate it
without resetting either. States absent from the map are unlimited, and
omitting the map disables the check entirely (the pre-budget behavior).
Each budget must be a positive integer — 0 is a construction error, since
the initial visit alone would already spend it. The check runs after the
transition legality, RBAC, and event-budget checks and before anything is
appended, so a rejected dispatch leaves no trace in the history. Note the
consequence: a budget of 1 for a state the task already passed through is
already spent — the budget counts total visits, not re-entries on top of
the first visit. The CLI demo shows this end to end (`npm run demo`,
state visit budget branch): DEMO-083 with `{ CAPTURING: 2 }` takes one
RESUBMIT round inside the budget and has its second RESUBMIT rejected
with the pinned error, while the unbudgeted DEMO-084 runs the same two
rounds and both pass.

## Reading budget usage

The three budgets' used counts used to be readable only by waiting for
the budget-exhausted error text — a watchdog that wants to ask "how
many RESUBMITs are left" before dispatching had no read path. Read-only
accessors expose the same history-derived counts the budget checks
read, so they can never drift from the audit trail:

```ts
task.resubmitCount; // RESUBMITs used so far
task.disputeCount; // DISPUTE rounds used so far
task.visitCount("CAPTURING"); // visits to a state so far (1 for the initial state)
```

The matching remaining values answer "how many are left" without
recomputing `max - used` or hand-rolling the unconfigured-budget
branch:

```ts
task.remainingResubmits; // RESUBMITs left (Infinity with no maxResubmits)
task.remainingDisputes; // DISPUTE rounds left (Infinity with no maxDisputes)
task.remainingVisits("CAPTURING"); // entries into a state left (Infinity with no budget for it)
```

Each remaining value is `Math.max(0, budget - used)` from the same
history-derived counts the budget checks read, so 0 means the next
dispatch of that kind is rejected and the budget-exhausted error names
the same used and budget numbers. A 0 budget reads 0 from the start.
A budget of 1 for a state the task already passed through — including
its starting state, whose initial visit already counts — reads 0.

All six are readable with or without a budget configured: unlimited
is not uncounted — a remaining value with no budget is `Infinity`,
never a guess. `visitCount` throws `invalid visit count: unknown
state …` on a misspelled state — the same fail-fast bar
`setSlaDeadline` applies — rather than returning a misleading 0, and
`remainingVisits` throws `invalid remaining visits: unknown state …`
on the same bar. Counts and remaining values are pure reads (no state
or history mutation) and need no new snapshot fields: they are derived
from the history, so `toJSON()` / `fromJSON()` and `fromHistory()`
preserve them automatically. The CLI demo shows the read side end to
end (`npm run demo`, budget-remaining branch): DEMO-100 with
`maxResubmits: 1`, `maxDisputes: 1` and `maxVisitsByState: { CAPTURING: 2 }`
reads 1 / 1 / 2 at construction, 0 / 1 / 0 after one RESUBMIT round and
0 / 0 / 0 after one DISPUTE round, with each exhaustion's error naming
the same numbers, while the unbudgeted DEMO-101 reads Infinity for all
three. The matching budget-used branch (`npm run demo`, right after the
remaining branch) shows the used side on DEMO-102 with the same budgets:
used reads 0 / 0 / 0 at construction, 0 / 0 / 1 in REJECTED after the first
pass, 1 / 0 / 2 after one RESUBMIT round — where used + remaining equals
the budget on all three (1 + 0 = 1, 0 + 1 = 1, 2 + 0 = 2) — and 1 / 1 / 2
after one DISPUTE round, the dispute count stepping while the other two
stay put; the unbudgeted DEMO-103 reads 0 / 0 / 0 at construction and
0 / 0 / 1 after the same drive to REJECTED — unlimited is not uncounted,
the visit counter still steps.

## Event-level RBAC

Tasks can gate individual events on named actors — the "only a senior
moderator may arbitrate" rule from the case study, as task configuration:

```ts
const task = new TaskLifecycle("task-042", {
  rolePolicy: {
    ARBITRATE_APPROVE: ["senior-moderator"],
    ARBITRATE_REJECT: ["senior-moderator"],
    PUBLISH: ["researcher", "admin"],
  },
});
task.dispatch("ARBITRATE_APPROVE", { actor: "contributor" });
// throws: actor not authorized for ARBITRATE_APPROVE: "contributor" is not in [senior-moderator]
```

Rules: the policy is `Partial<Record<TaskEvent, string[]>>` — events it
does not list are unrestricted (no actor needed), and a task built
without a policy behaves exactly as before. A listed event requires an
`actor` that exactly matches one of the allowed names (case-sensitive);
missing or non-matching actors throw `actor not authorized for …`, after
the transition legality check and before anything is appended, so rejected
dispatches leave no history trace. Invalid policies (unknown events,
empty or non-string role lists) throw `invalid option: rolePolicy …` at
construction. The policy survives `toJSON()`/`fromJSON()` (tampered
policies in stored snapshots are rejected) and re-attaches via
`TaskLifecycle.fromHistory(id, log, { rolePolicy })`.

A policy only constrains the events it lists; deployments that need
every state change attributable can opt in to the blanket gate instead
(or as well): constructing the task with
`new TaskLifecycle(id, { requireActor: true })` makes any dispatch
without an `actor` throw `actor required: …` (checked after the
transition/RBAC/budget checks, before the idempotency key is consumed —
a rejected dispatch leaves no trace and consumes nothing). A listed
event still needs a matching actor, not just any actor. Like the payout
switch, the gate is task configuration, not audit data, but it IS
written into the `toJSON()` snapshot when enabled, so a restored task
keeps the gate (an explicit `fromJSON` option overrides the stored
value); a history-only rebuild re-enables it via
`fromHistory(id, history, { requireActor: true })`.

Honest caveat: this is a caller-supplied allowlist, not identity — the
library records the actor string it is given but cannot verify who
"senior-moderator" really is. It guarantees policy violations never
dispatch and every allowed dispatch is audited with its actor string.

Actor length cap: an actor is at most 256 characters
(`MAX_ACTOR_LENGTH`, exported). `dispatch()` and `parseHistory()`
(hence `fromJSON()` / `fromHistory()` and the NDJSON import) reject a
longer actor with an explicit error, never truncating it — truncating
would change who the audit trail says performed the dispatch. The
check runs beside the actor shape check, before the idempotency
dedupe and the RBAC check, so an overlong actor reports the length
error (and consumes no key) even on a policy-listed event. Policy
names themselves are deliberately not capped: a policy is task
configuration, never audit data, and an overlong policy name can never
match a legal dispatch (dispatch rejects first), so it is only dead
configuration.

Task id length cap: a task id is at most 256 characters
(`MAX_TASK_ID_LENGTH`, exported). The constructor and the snapshot
parser (hence `fromJSON()` and, through it, every restore path) and
`TaskLifecycle.fromHistory()` (hence the NDJSON import) all reject a
longer id with an explicit error, never truncating it — truncating
would change which task a log belongs to — so an oversized id can
never inflate the log, a snapshot, an NDJSON export, or a payout
webhook payload (`taskId`).

`npm run demo` includes this segment: a task under a pinned policy
(PUBLISH by researcher, ACCEPT by contributor, arbitration by
senior-moderator) rejects wrong and missing actors with no history
trace, advances under the allowlisted actors, runs its uncovered
events actor-less, and a policy-free task arbitrates actor-less
exactly as before.

## Arbitration evidence

An arbitration ruling is a moderator trust decision: the audit log
records who ruled, when, and which way — but by default not on what
basis. `dispatch("ARBITRATE_APPROVE" | "ARBITRATE_REJECT" | "ARBITRATE_SPLIT", { evidence })`
attaches an evidence reference (a dispute case id, a ticket URL, an
attestation hash) to the ruling's audit entry, so a later review can
tell an evidenced ruling from an unevidenced one. Evidence is
arbitration-only: any other event carrying it throws
`invalid dispatch options: evidence only allowed on
ARBITRATE_APPROVE/ARBITRATE_REJECT/ARBITRATE_SPLIT events, got …` up front, before
anything mutates. The reference must be a non-empty string of at most
32,768 characters (`MAX_EVIDENCE_LENGTH`, exported); `parseHistory()`
(and hence `fromJSON()` / `fromHistory()` and the NDJSON import)
applies the same bar, so a reference on a non-arbitration entry — or
an empty, non-string, or overlong one — in a stored log is rejected,
never silently accepted. Evidence is covered by the audit hash chain:
rewriting the cited reference on a persisted entry breaks
`verifyHistoryChain`. It also joins the idempotency fingerprint, so a
retry under the same key citing different evidence is a different
dispatch (`dispatch conflict`), not a silent no-op.

Deployments that need every ruling to cite its basis can opt in to
the gate: constructing the task with
`new TaskLifecycle(id, { requireArbitrationEvidence: true })` makes an
arbitration dispatch without `evidence` throw
`arbitration evidence required: dispatch("…") requires a non-empty
evidence reference when requireArbitrationEvidence is enabled`
(checked after the transition/RBAC/budget checks, before the
idempotency key is consumed — a rejected dispatch leaves no trace and
consumes nothing). Unlike the payout/actor gates, this switch is pure
instance configuration: it is NEVER written into the `toJSON()`
snapshot, so a restored task always starts gate-off and the gate must
be re-enabled explicitly (`fromJSON(snapshot,
{ requireArbitrationEvidence: true })` or `fromHistory(id, history,
{ requireArbitrationEvidence: true })`).

Honest caveat: requiring evidence cannot verify the evidence is real
or supports the ruling — the library cannot check the cited case, and
a moderator could cite a bogus reference. The gate only guarantees the
audit trail records what was cited, mirroring
escrow-state-machine-ts's `requireVerifyEvidence` gate for
`VERIFY_PASS`.

## Arbitration quorum

A plain `dispatch("ARBITRATE_APPROVE")` lets a single actor rule on a
`DISPUTED` task — one compromised or mistaken moderator can settle a
dispute outright. `createQuorum` (`src/quorum.ts`) adds an M-of-N
counting gate, mirroring escrow-state-machine-ts's quorum (a 5-of-9
moderator panel, for example):

```ts
import { createQuorum, dispatchArbitration } from "./index.js";

const quorum = createQuorum({
  threshold: 5,
  signers: ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5",
            "mod-6", "mod-7", "mod-8", "mod-9"],
});
quorum.approve("mod-3"); // idempotent while the approval still counts

// Below the threshold this throws
// `arbitration requires quorum: 1/5 approvals` and the task stays
// DISPUTED; once reached it dispatches ARBITRATE_APPROVE (or
// ARBITRATE_REJECT for "reject") and returns the new state.
dispatchArbitration(task, quorum, "approve", {
  actor: "senior-moderator",
  evidence: "review-notes#42",
});
```

Rules: `approve()` is idempotent while the signer's approval still
counts (re-approving changes nothing — including the evidence
recorded on the original entry; revoke, then approve again, to
change it), and it takes an optional `evidence` reference (a
vote-record link, governance proposal id, or attestation reference)
recorded verbatim on the log entry and in snapshots, exactly like
`approveSigned()`'s — a reference, never proof, and counting is
unaffected by whether it is present; `revoke()` withdraws a vote;
`hasQuorum()` / `approvalCount()` / `remainingApprovals()` /
`approvals()` read the counted set; `approvalLog()` returns the full
audit trail in record order. An optional `maxApprovalAgeMs` makes
approvals older than the window stop counting (exactly-at-window still
counts; the log never expires — expiry only un-counts). `snapshot()` /
`restoreQuorum()` round-trip the quorum through JSON with strict
validation: a snapshot restored under a different threshold, signer
set, or expiry window is refused, as is any malformed snapshot
(unknown fields, non-canonical timestamps, duplicate entries,
out-of-order entries). The injected `now` clock (default `Date.now`)
must return a finite number or reads fail closed.

`dispatchArbitration(task, quorum, "approve" | "reject" | "split", opts?)`
forwards `at` / `actor` / `evidence` / `idempotencyKey` /
`expectedSeq` to the dispatch (and `split` as the dispatch's
`splitCents` on a split ruling). The `expectedSeq` guard is checked
*before* the quorum gate, so a stale seq reports its conflict
instead of the quorum error; a below-threshold rejection never
consumes an idempotency key, so the caller can gather approvals and
retry with the same key. The task's own rules still apply: ruling
from a state other than DISPUTED throws `invalid transition`, and a
task built with `requireArbitrationEvidence: true` still refuses an
unevidenced ruling through this entry point. The opt-in
`opts.requireVerifiedApprovals: true` re-counts the gate on
signature-verified votes only — `verifiedApprovalCount()` /
`verifiedApprovals()`, the verified-only views of the counted set
with the same expiry semantics as `hasQuorum()` — and a
below-threshold verified count throws `arbitration requires quorum:
<v>/<threshold> verified approvals` with the task untouched and the
key unconsumed; a non-boolean value fails fast, and a duck-typed
quorum without the verified views fails closed instead of being
trusted on its plain count. The flag is consumed by the gate and
never forwarded to the dispatch. Unlike escrow-state-machine-ts,
this port's unsigned restore keeps `verified: true` flags exactly as
recorded, so a restored quorum reads the restored verified count —
the flag is only as trustworthy as the snapshot itself. A verified
vote is signature authenticity, not arbitration fairness (see the
honest caveat below).

#### Arbitration dispatch types

The entry point's two exported types (`src/arbitration.ts`,
re-exported from the package entry) are the contract a caller codes
against: `ArbitrationOutcome` is the third argument, and
`ArbitrationDispatchOptions` the optional fourth. The call returns
the new `TaskState` on success.

`ArbitrationOutcome` is the three-value union `"approve" | "reject" |
"split"` — the only rulings a `DISPUTED` task can receive (they are
also `DISPUTED`'s only outgoing edges):

| Outcome | Event dispatched | State on success | `split` option |
| --- | --- | --- | --- |
| `"approve"` | `ARBITRATE_APPROVE` | `APPROVED` — not terminal; `REQUEST_PAYOUT` and `EXPIRE` remain | Must be omitted |
| `"reject"` | `ARBITRATE_REJECT` | `REJECTED` — not terminal; the task may `RESUBMIT` or `DISPUTE` again, budgets permitting | Must be omitted |
| `"split"` | `ARBITRATE_SPLIT` | `SPLIT_SETTLED` — terminal; the quote is fully divided, nothing stays payable | Required |

`ArbitrationDispatchOptions` is `Pick<DispatchOptions, "at" | "actor"
| "evidence" | "idempotencyKey" | "expectedSeq"> & {
requireVerifiedApprovals?: boolean; split?: ArbitrationSplitCents }`.
Every field is optional; omitting `opts` (or passing `null` / `{}`)
keeps the plain gated dispatch:

| Field | Type | Semantics |
| --- | --- | --- |
| `at` | `string` | Canonical ISO-8601 timestamp recorded on the ruling entry; must not be earlier than the previous entry's `at` (exactly equal is allowed), and defaults to the dispatch time. A non-canonical value throws `invalid dispatch options: at must be canonical ISO-8601, got …`. Excluded from the idempotency fingerprint, so a legitimate retry may carry a fresh `at`. |
| `actor` | `string` | Who ruled, recorded verbatim on the entry. Must be a non-empty string of at most `MAX_ACTOR_LENGTH` (256) characters. A caller-asserted name, not a verified identity. Required when the task has `requireActor` on, or when `rolePolicy` lists the arbitration event (then it must match a listed name, else `actor not authorized for …`). |
| `evidence` | `string` | Reference to the evidence behind the ruling, recorded verbatim. Must be a non-empty string of at most `MAX_EVIDENCE_LENGTH` (32,768) characters. Always in scope here — this entry point only ever dispatches the three arbitration events — and a task built with `requireArbitrationEvidence: true` refuses a ruling without one. An invalid value throws before anything is appended. |
| `idempotencyKey` | `string` | Exactly-once dedupe key: a non-empty string of at most `MAX_IDEMPOTENCY_KEY_LENGTH` (256) characters. The same key with the same fingerprint (event, actor, evidence, split; `at` excluded) makes a repeated call a pure no-op that appends nothing and returns the task's *current* state — which may have moved past the ruling since (an approved task now `PAYOUT_PENDING` replays as `PAYOUT_PENDING`). The same key with a different fingerprint throws `dispatch conflict: …`. The key is consumed only when the dispatch itself succeeds: a quorum rejection, an `expectedSeq` conflict, or a validation failure consumes nothing, so the caller can fix the call — or gather approvals — and retry with the same key. |
| `expectedSeq` | `number` | Optimistic-concurrency guard: the history length (last entry's `seq`; `0` when empty) the caller expects. Must be a non-negative integer. Pre-checked *before* the quorum gate (see the guard order below), and re-checked by the dispatch after it. A stale value throws `dispatch conflict: expected seq <n> but task is at seq <m>`; a malformed one throws `invalid dispatch options: expectedSeq must be a non-negative integer, got …` (the value is rendered with `String(...)`, so a `BigInt` reports its digits). |
| `requireVerifiedApprovals` | `boolean` | Gate-only flag, default `false` / omitted. When `true`, the quorum gate re-counts on signature-verified votes only: a below-threshold verified count throws `arbitration requires quorum: <verified>/<threshold> verified approvals`, while `hasQuorum()` / `approvalCount()` keep reporting the full count — the flag changes what the gate requires, never what the quorum reports. The flag is stripped before forwarding and never reaches the dispatch. Verified means the signer held the key — signature authenticity, not arbitration fairness — and a restored quorum's verified count is only as trustworthy as its snapshot (see the caveat above). |
| `split` | `ArbitrationSplitCents` (`{ workerCents: number, refundCents: number }`) | The arbitrated division for outcome `"split"` only, forwarded to the dispatch as its `splitCents`. Required on `"split"` (`split is required on ARBITRATE_SPLIT: the split amounts are the event`) and refused on `"approve"` / `"reject"` (`invalid dispatch options: splitCents only allowed on ARBITRATE_SPLIT events, got …`). Each share must be a safe non-negative integer number of cents (an unknown field inside the object is rejected by name), either share may be zero, and the two must sum exactly to the quote on the last `ACCEPT` entry, compared in `BigInt` (`split amounts must equal the quoted amount: worker … + refund … = … cents but the quote is … cents`); a quoteless last `ACCEPT` fails closed (`split requires a quote: …`). The object is copied on dispatch, and the split joins the idempotency fingerprint. |

Reading rules:

- **The guard order is fixed: outcome, task shape, quorum shape,
  flag type, `expectedSeq` pre-check, quorum gate, then the
  dispatch's own checks.** Concretely: (1) an invalid outcome throws
  `invalid arbitration outcome: …` before anything else is read;
  (2) `task` must be a `TaskLifecycle` instance and (3) `quorum` an
  object carrying `hasQuorum()` / `approvalCount()` / `approvals()`
  functions — a duck-typed quorum with exactly that surface passes,
  anything missing a method throws `invalid dispatchArbitration: …
  must be a Quorum, got …` here instead of crashing mid-message;
  (4) a non-boolean `requireVerifiedApprovals` (`null` included,
  reporting `got object`) throws its own error, because the value
  decides which gate runs at all; (5) `expectedSeq` is shape-checked
  and compared against the history length; (6) the quorum gate runs
  — under `requireVerifiedApprovals: true` a quorum without
  `verifiedApprovalCount()` / `verifiedApprovals()` fails closed at
  this step rather than being trusted on its plain count; (7)
  `task.dispatch` runs its own validation (unknown option keys,
  field shapes, the `expectedSeq` re-check, the idempotency dedupe,
  then transition, RBAC, budget, evidence-gate, and split checks).
  The observable consequences: a stale `expectedSeq` reports its
  conflict instead of a below-threshold quorum error; a non-boolean
  flag reports its type error ahead of both; and a below-threshold
  quorum reports `arbitration requires quorum: …` ahead of an
  invalid `actor`, `evidence`, or `split`, and ahead of an
  `invalid transition` — option validation is the dispatch's, and
  the gate runs first. Every rejection before the dispatch leaves
  state and history untouched and consumes no idempotency key;
  dispatch rejections append nothing. The step-(7) re-check is
  load-bearing, not redundant: a quorum callback that itself moves
  the task (a reentrant `hasQuorum()` plain-dispatching
  `ARBITRATE_APPROVE`) still ends in `dispatch conflict: expected
  seq 7 but task is at seq 8` instead of advancing a state the
  caller never saw.
- **An idempotent replay still passes the gates first.** The dedupe
  lives inside the dispatch, so a replay whose quorum has since
  dropped below threshold (votes revoked or expired) throws the
  quorum error instead of no-oping, and a replay carrying the
  original `expectedSeq` throws the conflict — the seq moved when
  the first call landed. Retry with the fresh seq (or none) to get
  the no-op.
- **The type is the contract; runtime forwarding is a rest
  spread.** After stripping `requireVerifiedApprovals` and renaming
  `split` to `splitCents`, the remaining options object is spread
  into the dispatch. Typed callers are held to the seven fields
  above, but a JavaScript caller passing a `DispatchOptions` field
  outside the type — `note`, `payoutRef`, even `splitCents` under
  its dispatch name — sees it reach the dispatch and take effect
  (a `note` / `payoutRef` is recorded on the ruling entry;
  `splitCents` on a split ruling settles; when both `split` and
  `splitCents` are given, `split` wins). A key the dispatch does
  not know fails closed with `invalid dispatch options: unknown
  option "<key>"` — after the quorum gate, like every other
  dispatch validation. A non-object `opts` degrades the same way:
  `"x"` spreads to an unknown `"0"` option and throws, while `[]`
  spreads to nothing and behaves like `{}`.
- **Outcome validation is a table lookup, with one honest wart.**
  An ordinary invalid outcome throws `invalid arbitration outcome:
  <value> (expected "approve", "reject", or "split")` with the value
  rendered by `JSON.stringify` (`null` and `42` render as
  themselves; `"Approve"` is rejected — matching is case-sensitive).
  A `BigInt` or circular outcome dies as a bare `TypeError` from
  that `JSON.stringify` instead of the named error. And because the
  lookup reads a plain object, inherited `Object.prototype` names
  (`"toString"`, `"constructor"`, `"__proto__"`,
  `"hasOwnProperty"`) slip past the outcome check and fail later,
  inside the dispatch, as `invalid transition: function toString()
  { [native code] } from DISPUTED`. TypeScript callers cannot pass
  any of these; a JavaScript caller gets a rejection either way,
  just later and uglier. The task is untouched in every case.
- **No quorum note is written on the ruling entry.** Unlike
  escrow-state-machine-ts, whose arbitration appends a quorum note,
  this port's options carry no `note` field in the type, so there
  is nowhere a plain signer could be listed — the gate, not a
  note, is what distinguishes verified from plain votes here. The
  entry records the ruling's `actor` / `evidence` / `splitCents`
  (when given) and the hash chain, nothing about the vote count.
- **A reached quorum does not override the state machine.** The
  gate passing only means the dispatch is attempted: ruling from a
  state other than `DISPUTED` throws `invalid transition`, and the
  task's RBAC, evidence gate, and budgets apply exactly as they do
  to a plain `dispatch`.

Worked example: a task driven to `DISPUTED` at seq 7, ruled on
with a retry-safe call —

```ts
const seq = task.history.length; // 7
dispatchArbitration(task, quorum, "approve", {
  actor: "senior-moderator",
  evidence: "review-notes#42",
  idempotencyKey: "ruling-task-042-1",
  expectedSeq: seq,
}); // -> "APPROVED"; the ruling entry is seq 8

// A timed-out retry with the same key and fingerprint (a fresh
// `at` is allowed) and the fresh seq is a pure no-op:
dispatchArbitration(task, quorum, "approve", {
  actor: "senior-moderator",
  evidence: "review-notes#42",
  idempotencyKey: "ruling-task-042-1",
  expectedSeq: 8,
}); // -> "APPROVED" again; history still 8 entries
// The same retry with `expectedSeq: 7` would throw
// `dispatch conflict: expected seq 7 but task is at seq 8`
// before the dedupe is ever reached.
```

Signature-verified approvals are opt-in: register Ed25519 public
keys in `signerPublicKeys` and collect votes with
`approveSigned(signerId, signature, evidence?)`, which verifies the
signature against the canonical statement
`dataquest-quorum:approve:<signerId>` (see `approvalStatement`,
exported from the entry point) and marks the entry `verified: true`
in the log and the snapshot. The statement domain is deliberately
`dataquest-quorum`, not escrow-state-machine-ts's `escrow-quorum`,
so a signature minted for an escrow quorum cannot verify here. An
optional `statementContext` (e.g. `"task-042-approve"`) binds the
signature to one arbitration: a signature minted without it, or
under a different context, fails verification and records nothing.
`:` is a reserved separator in the canonical statement, so a signer
id or a context containing it is rejected at construction and at
the mint point (`invalid approval statement: … must not contain
":"`): without that bar, `mod-1` + `x:y` and `mod-1:x` + `y` would
mint byte-identical statements and one signature could be re-read
as another signer's vote in another arbitration. Use `-` or `_`
inside ids and contexts instead.
A failed verification throws `quorum signature verification failed
for signer "<id>"` and records nothing; calling `approveSigned` for
a signer with no registered key throws. Keys are configuration, not
data: they are never written into a snapshot, and a snapshot carries
only the `verified` flags recorded on its entries (a plain snapshot
is unauthenticated, so a flag in it is only as trustworthy as the
snapshot itself — restore only snapshots you trust). Verified and
unverified approvals count identically toward the threshold; a valid
signature upgrades a still-counting unverified approval in place
(same timestamp, now verified), and after expiry it appends a fresh
verified entry. Configuration mistakes fail fast at construction:
a non-KeyObject value, a private key, a non-Ed25519 public key, or
a key for an unknown signer is rejected, as is a bad
`statementContext`.

Quorum snapshots can be integrity-protected: `exportSignedQuorumSnapshot(quorum, secret, opts?)`
wraps the snapshot in an HMAC-SHA256 envelope `{ v: 1, snapshot, mac }` (same shape and canonical
form as the `PayoutEventDedupe` and task signed snapshots), and
`restoreSignedQuorumSnapshot(config, envelope, secret, opts?)` verifies the MAC in constant time
before any snapshot parsing, so a rewritten persisted file — a flipped `verified` flag, an invented
approval, a dropped revocation — fails closed instead of restoring silently. The secret is never
written into the envelope and the envelope is integrity protection only, not encryption. `opts`
optionally bounds the envelope's life with `expiresAt` (absolute canonical ISO-8601 UTC) or
`maxAgeMs` (relative to `opts.now`); the timestamp is covered by the MAC, so it cannot be extended
without the secret, and a tampered `expiresAt` fails as a MAC mismatch first. An expired envelope
(`now > expiresAt`) is refused after the MAC check; restoring at exactly `expiresAt` still
succeeds, and an envelope without an expiry never expires. The unsigned `snapshot()` /
`restoreQuorum()` path is unchanged, and the two forms never accept each other.
`diffQuorumSnapshots(a, b)` compares two snapshots field by field — threshold, signer set,
expiry window, and the approval set — reporting added / removed / modified approvals (an
in-place `verified` upgrade is one modification) plus an `approvalsChanged` master switch, for
the governance-audit question of what moved since the last stored snapshot. The full
`QuorumSnapshotDiff` field table is collected under "Snapshot diff types" in the Persistence
section.

#### Quorum config types

`QuorumConfig` (`src/quorum.ts`, re-exported from the package
entry) is the configuration both `createQuorum(config)` and
`restoreQuorum(config, snapshot)` validate before anything else
happens — a restore validates the config before the snapshot is
even read. Two fields are required (`threshold`, `signers`); the
other four are optional, and an explicit `undefined` reads as
omitted for each of them:

| Field | Type | Semantics |
| --- | --- | --- |
| `threshold` | `number` | Approvals required. Must be an integer ≥ 1 — a fractional, zero, string, or `NaN` value throws `quorum threshold must be an integer ≥ 1` — and no larger than the signer count (`quorum threshold 4 exceeds signer count 3`). Validated after the signer list, so a bad signer id reports before a bad threshold. |
| `signers` | `readonly string[]` | The panel. Must be a non-empty array (`quorum signers must be a non-empty array`) of unique non-empty strings, each at most `MAX_ACTOR_LENGTH` (256) characters — a signer id is stamped verbatim onto every approval log entry and snapshot, so it is audit data and the actor cap applies (`quorum signer id must be at most 256 characters, got …`). A `:` in an id throws `quorum signer id must not contain ":", got …` (the separator bar below), and a repeat throws `quorum signer id duplicated: "…"`. Per-id checks run in list order: non-empty, then length, then `:`, then duplicate. Order is preserved in snapshot exports but is not significant for identity — a restore matches signer *sets*. |
| `now` | `() => number` (optional) | Clock for approval timestamps, in milliseconds since the Unix epoch; defaults to `Date.now`. A non-function value throws `quorum now must be a function returning milliseconds`. Every *reading* must be a finite number: a `NaN`, infinite, or non-number reading throws `quorum: now must return a finite number of milliseconds since the epoch, got …` (the value rendered with `String(...)`, so a string reading reports its digits) before anything is recorded or counted — `NaN` would otherwise make every expiry comparison false and poison the log with an unprintable timestamp. A fractional reading truncates to whole milliseconds. Inject a fixed sequence in tests for deterministic audit logs. |
| `maxApprovalAgeMs` | `number` (optional) | Approval-expiry window in milliseconds. When present it must be a positive finite number — `0`, negatives, `NaN`, infinities, strings, and `null` all throw `quorum maxApprovalAgeMs must be a positive finite number`; fractional values are accepted. Absent means approvals never expire. An approval exactly one window old still counts (`now - at <= maxApprovalAgeMs`); only strictly older ones stop counting, and they stay in the audit log — expiry never erases history. A future-dated approval counts. |
| `signerPublicKeys` | `Record<string, KeyObject>` (optional) | Ed25519 public keys for signature-verified approvals, keyed by signer id. Only signers listed here can use `approveSigned()`; a signer without a registered key can only approve via the unverified `approve()` claim. The value must be an object keyed by signer id (`quorum signerPublicKeys must be an object keyed by signer id` — `null` and arrays included), every key must name a configured signer (`quorum signerPublicKeys has a key for unknown signer: "…"`), and every value must be a `KeyObject` holding an Ed25519 *public* key — a private key, an RSA/EC key, or a non-`KeyObject` value is rejected at construction, so a misconfigured quorum fails fast instead of failing open at vote time. Per-entry checks run unknown-signer first, then `KeyObject`, then Ed25519-public. Keys are configuration, not data: they are never written into a snapshot. |
| `statementContext` | `string` (optional) | A caller-chosen label for the arbitration this quorum collects votes for (a task id, an outcome, a round — e.g. `"task-042-approve"`), bound into every signed approval statement. When set, the canonical statement becomes `dataquest-quorum:approve:<signerId>:<statementContext>` and `approveSigned()` verifies against that statement only: a signature minted without a context, or under a different one, fails with `quorum signature verification failed for signer "<id>"` and records nothing, so a vote cannot be replayed across arbitrations. When unset, the signer-only statement `dataquest-quorum:approve:<signerId>` is used. Must be a non-empty string of at most `MAX_ACTOR_LENGTH` (256) characters when present, and may not contain `:` (see the separator rule). Not carried in snapshots: a restored quorum verifies new signatures under the *restoring* config's context. |

Reading rules:

- **Validation order is fixed, and unknown keys fail closed.**
  `createQuorum` (and `restoreQuorum`, before it reads the
  snapshot) checks: (1) the config is a plain object — `null`, an
  array, or a string throws `quorum: config must be an object, got
  …` naming the shape actually passed, instead of a misleading
  field error; (2) the unknown-key scan against the six fields
  above — a typo'd `threshhold` or `maxApprovalAge` throws
  `quorum: unknown option "threshhold"` as itself, before any field
  is read, rather than being silently dropped (a dropped
  `maxApprovalAge` would quietly disable the expiry window);
  (3) the signer list; (4) the threshold (integer, then
  exceeds-count); (5) `now`'s type; (6) `maxApprovalAgeMs`;
  (7) `statementContext` (shape, then `:`); (8) `signerPublicKeys`.
  Every shape error is a construction-time throw: a quorum that
  exists has a valid config. The only config failure that can
  surface later is a bad clock *reading*.
- **`:` is a reserved separator in signer ids and contexts.**
  The canonical statement joins its fields with `:`, so an id or
  context containing one is rejected at construction (and again at
  the mint point, `approvalStatement`, with `invalid approval
  statement: … must not contain ":"`): without the bar, `mod-1`
  with context `x:y` and `mod-1:x` with context `y` would mint
  byte-identical statements, and one signature could be re-read as
  another signer's vote in another arbitration. Use `-` or `_`
  inside ids and contexts instead.
- **The clock is read only where a timestamp is needed.** The
  record path (`approve()` / `approveSigned()`) reads it on every
  call, so a non-finite reading there throws and records nothing.
  Counting reads it only to age entries: with `maxApprovalAgeMs`
  set and at least one entry to age, `approvalCount()` /
  `hasQuorum()` / `approvals()` / `remainingApprovals()` /
  `verifiedApprovalCount()` throw the finite-number error on a
  bad reading; with no window configured, or an empty log,
  counting never reads the clock and a broken clock goes
  unnoticed until the next approval. `revoke()`, `approvalLog()`,
  and `snapshot()` never read it.
- **Three fields are snapshot-carried config; three are not.**
  `threshold`, `signers`, and `maxApprovalAgeMs` are written into
  every snapshot and a restore must match them exactly (see
  "Quorum snapshot types" below). `now`, `signerPublicKeys`, and
  `statementContext` never enter a snapshot: a restored quorum
  counts on the restoring config's clock and verifies new
  signatures under its keys and context, while previously recorded
  `verified` flags survive as recorded.

Worked example: a 2-of-3 panel with a one-minute expiry window
under a fixed clock —

```ts
let t = Date.parse("2030-01-01T00:00:00.000Z");
const quorum = createQuorum({
  threshold: 2,
  signers: ["mod-1", "mod-2", "mod-3"],
  now: () => t,
  maxApprovalAgeMs: 60_000,
  statementContext: "task-042-approve",
});
quorum.approve("mod-1");
quorum.approve("mod-2");
quorum.hasQuorum(); // true

t += 60_000; // exactly one window old: still counts
quorum.hasQuorum(); // true
t += 1; // strictly older: expired, but still in the log
quorum.hasQuorum(); // false; approvalLog() still has both entries

createQuorum({ threshhold: 2, signers: ["mod-1"] });
// throws `quorum: unknown option "threshhold"` — the typo is
// reported as itself, not as a missing threshold.
```

#### Quorum snapshot types

`QuorumSnapshot` (`src/quorum.ts`, re-exported from the package
entry) is the plain persisted form behind the paragraph above: what
`quorum.snapshot()` produces, what `restoreQuorum(config, snapshot)`
consumes after a restart, what `diffQuorumSnapshots(a, b)` compares,
and what the signed envelope wraps verbatim. It carries the
configuration the approvals were collected under plus the complete
approval audit trail — expired and superseded entries included, with
their original timestamps:

| Field | Type | Semantics |
| --- | --- | --- |
| `v` | `1` | Snapshot format version, the literal `1` — the only version that exists. Restore rejects anything else instead of guessing: a missing `v` reports `unsupported snapshot version undefined (expected 1)`, and the string `"1"` is rejected the same way (`String(v)` in the message, so it reads `version 1`). |
| `threshold` | `number` | Approvals required, as configured. Must be an integer ≥ 1 and no larger than the signer count (`threshold 4 exceeds signer count 3`); a fractional, zero, or string value throws `threshold must be an integer ≥ 1, got …`. On restore it must also equal the restoring config's threshold exactly. |
| `signers` | `string[]` | Signer ids as configured, in config order — export preserves that order. Must be a non-empty array of unique non-empty strings (`signer id duplicated: "…"`). The restore config match compares signer *sets*, so a snapshot whose `signers` are reordered still restores, and the restored quorum re-exports in the config's order. |
| `maxApprovalAgeMs` | `number` (optional) | Approval-expiry window in milliseconds, present only when configured — export omits the key entirely when no window is set, and an explicit `undefined` on restore reads as absent. When present it must be a positive finite number (fractional values are accepted); absent means approvals never expire. On restore it must equal the config's window exactly: absent-vs-set, set-vs-absent, and a different value all throw. |
| `approvals` | `ApprovalLogEntry[]` | The approval audit trail in record order (an empty array is valid). Timestamps must be non-decreasing — equal timestamps are fine, out-of-order entries throw — and an exact duplicate (same signer, same timestamp) is rejected even if its evidence differs, while the same signer at different timestamps is legitimate (re-approval after expiry appends a fresh entry). Counting reads each signer's *latest* entry only; superseded entries stay in the trail without counting, and revoking a signer removes all of its entries, so the snapshot carries no revocation tombstone. |

Each `approvals` entry is an `ApprovalLogEntry` — exactly
`{ signerId, at }` plus two optional fields, exported in that key
order:

| Field | Type | Semantics |
| --- | --- | --- |
| `signerId` | `string` | Who approved. Must be a non-empty string naming a signer from the snapshot's own `signers` list (`approvals[i]: unknown signer "…"`). |
| `at` | `string` | When, a canonical ISO-8601 timestamp: exactly the `new Date(ms).toISOString()` spelling `Date.parse` round-trips, so date-only (`2030-01-01`), no-milliseconds (`…T00:00:00Z`), and offset spellings throw `approvals[i]: at must be canonical ISO-8601, got …`. The original approval time, never the export time — exporting and restoring never refresh an approval's age. |
| `evidence` | `string` (optional) | Caller-supplied reference to the off-chain evidence behind the vote, recorded verbatim and never verified. Present only when `approve()` / `approveSigned()` was called with one. Must be a non-empty string of at most `MAX_EVIDENCE_LENGTH` (32,768) characters; oversized evidence is rejected outright, never truncated. |
| `verified` | `boolean` (optional) | Present — and always `true` — only when the approval was recorded via `approveSigned()` after its Ed25519 signature verified. A present-but-not-`true` value throws `approvals[i]: verified must be true when present`. The flag survives a plain restore exactly as recorded (see the trust rule below). |

Reading rules:

- **Export is detached and complete; configuration is not data.**
  `snapshot()` returns a fresh object on every call — member order
  `v`, `threshold`, `signers`, `maxApprovalAgeMs` (when set),
  `approvals` — and mutating it cannot alter the quorum; restore
  likewise copies, so mutating the input snapshot afterwards cannot
  alter the restored quorum, and a failed restore leaves the input
  untouched and produces no quorum. Member order in the input is
  irrelevant (fields are read by name) and re-export normalizes
  entry key order. The `now` clock, `signerPublicKeys`, and
  `statementContext` are never written into a snapshot: a restored
  quorum counts on the restoring config's clock and verifies new
  signatures under the restoring config's keys and context, while
  previously recorded `verified` flags survive as recorded.
- **Restore validation order is fixed.** `restoreQuorum` validates
  the config first — a bad config throws its `quorum: …` error
  before the snapshot is even read — then the snapshot shape, then
  the config match. The shape bar runs: plain-object check (`null`
  and arrays throw `expected a JSON object`), unknown top-level
  field scan (an unknown field is reported as itself, ahead of a
  bad `v`), the `v` gate, the threshold integer check, the signer
  list (array shape, per-entry non-empty string, duplicates, then
  non-empty, then threshold-vs-count), the expiry window, and
  finally the approvals array entry by entry (`approvals[i]` tags:
  object shape, unknown field, signer id, known signer, canonical
  `at`, evidence, `verified`, duplicate pair, record order). Only
  then does the config match run — threshold, signer set, expiry
  window, in that order. Every snapshot problem throws
  `invalid quorum snapshot: …`. One honest seam: the shape bar
  itself checks signer ids only for non-empty and unique; the
  256-character cap and the `:` bar reach a restore through the
  config validation plus the set match (an overlong or colon-bearing
  id fails as the config's own error), while `diffQuorumSnapshots`,
  which applies the shape bar without a config, accepts such ids
  structurally.
- **Expiry counts from the original timestamp, inclusively.** With
  `maxApprovalAgeMs` set, a signer's latest entry counts while
  `now - at <= maxApprovalAgeMs`: an approval exactly one window old
  still counts, a strictly older one stops counting (it stays in
  the trail), and a future-dated approval counts (negative age).
  Restoring never refreshes an age, so an approval that had expired
  when the snapshot was taken is still expired after the restore,
  and re-approving appends a fresh entry instead of reviving the
  old one.
- **The plain form is structural validation only.** A hand-built
  snapshot with internally consistent fields — known signers,
  canonical non-decreasing timestamps — restores silently, invented
  approvals and a forged `verified: true` included: the plain form
  carries no signature to re-verify a flag against, so restore only
  snapshots you trust. The signed envelope is the authenticated
  form of exactly this snapshot: it wraps the snapshot verbatim,
  verifies the MAC in constant time before any snapshot parsing (a
  flipped `verified` flag fails as a MAC mismatch, never as a
  snapshot error), and the two forms reject each other — a plain
  restore of an envelope throws `unknown field "snapshot"`, a
  signed restore of a plain snapshot throws the envelope error.
  `diffQuorumSnapshots` is the comparison form: it applies the same
  shape bar to both sides *minus* the config match (the two
  snapshots may legitimately come from different configurations —
  that is the point of diffing them), compares the signer set so a
  pure reordering is not a change, treats an absent-vs-set expiry
  window as a change, identifies approvals by signer plus timestamp
  (an in-place `verified` upgrade is one modification, never an
  add-plus-remove pair), and does not report `v` at all; the full
  `QuorumSnapshotDiff` table is under "Snapshot diff types" in the
  Persistence section.

Worked example: a 2-of-3 quorum under a fixed clock —

```ts
const config = {
  threshold: 2,
  signers: ["mod-2", "mod-1", "mod-3"], // config order is kept
  now: () => Date.parse("2030-01-01T00:00:00.000Z"),
};
const quorum = createQuorum(config);
quorum.approve("mod-1", "review-notes#1");
quorum.approve("mod-2");
quorum.snapshot();
// { v: 1, threshold: 2, signers: ["mod-2", "mod-1", "mod-3"],
//   approvals: [
//     { signerId: "mod-1", at: "2030-01-01T00:00:00.000Z",
//       evidence: "review-notes#1" },
//     { signerId: "mod-2", at: "2030-01-01T00:00:00.000Z" } ] }
// No maxApprovalAgeMs key: no window was configured.

const restored = restoreQuorum(config, JSON.parse(text));
restored.hasQuorum(); // true; re-export deep-equals the snapshot
// Restoring the same text under threshold: 3 throws
// `invalid quorum snapshot: threshold 2 does not match config
// threshold 3`; under the same signers in a different order it
// restores, and re-exports in the config's signer order.
```

#### Quorum signed snapshot option types

The two option objects behind the envelope above are exported from
the entry point. `QuorumExportSignedSnapshotOptions` is the optional
third argument of `exportSignedQuorumSnapshot(quorum, secret,
opts?)` — an optional expiry for the envelope, nothing else:

| Field | Type | Semantics |
| --- | --- | --- |
| `expiresAt` | `string` | Absolute expiry, a canonical ISO-8601 UTC timestamp: exactly the `new Date(ms).toISOString()` spelling `Date.parse` round-trips, so date-only (`2030-01-01`), no-milliseconds (`…T01:00:00Z`), and offset (`…+00:00`) spellings — and non-strings such as a millisecond number or a `Date` — throw `Quorum: exportSignedQuorumSnapshot option expiresAt must be a canonical ISO-8601 UTC timestamp string`. Mutually exclusive with `maxAgeMs`. A past value is accepted and exports an already-expired envelope; export never compares it against a clock. |
| `maxAgeMs` | `number` | Relative expiry in milliseconds: the envelope's `expiresAt` becomes `new Date(now + maxAgeMs).toISOString()`. Must be a positive finite number (`0`, negatives, `NaN`, infinities, and numeric strings throw `… option maxAgeMs must be a positive finite number`). Fractional values are accepted and truncated by `Date`'s millisecond resolution. Mutually exclusive with `expiresAt`. |
| `now` | `number` | Clock override, milliseconds since the epoch, default `Date.now()`, read only to resolve `maxAgeMs`. Supplying it without `maxAgeMs` throws `… option now is only used with maxAgeMs`; a non-finite or non-number reading (`NaN`, `null`, a string) throws `… option now must be a finite number of milliseconds since the epoch`. Fractional readings truncate like `maxAgeMs`. |

`QuorumRestoreSignedSnapshotOptions` is the optional fourth argument
of `restoreSignedQuorumSnapshot(config, envelope, secret, opts?)` and
carries the expiry-check clock only:

| Field | Type | Semantics |
| --- | --- | --- |
| `now` | `number` | Clock override, milliseconds since the epoch, default `Date.now()`, read only when the envelope carries `expiresAt` — on a non-expiring envelope the clock is never read, so even `NaN` restores plainly. The boundary is inclusive: the envelope is expired only when `now > Date.parse(expiresAt)`, so restoring at exactly `expiresAt` succeeds and a reading half a millisecond past it already throws `Quorum: signed snapshot envelope expired at <expiresAt>`. Zero and negative finite readings are ordinary pre-boundary instants. A non-finite or non-number reading on an expiring envelope throws `Quorum: invalid signed snapshot envelope: restore option now must be a finite number of milliseconds since the epoch`. `null` and `undefined` coalesce to the real clock (`??`), unlike the export side, where `now: null` is the named finite-number error. |

Reading rules:

- **No expiry option means no expiry.** Omitting `opts`, passing
  `{}`, or setting every field to `undefined` exports the plain
  `{ v: 1, snapshot, mac }` envelope, which never expires and whose
  MAC covers the snapshot alone. With an expiry resolved, the
  envelope is `{ v: 1, snapshot, expiresAt, mac }` (that key order)
  and the MAC covers `{ expiresAt, snapshot }`, so the timestamp
  cannot be extended without the secret. Present-but-`undefined`
  fields count as unset throughout: `{ expiresAt: undefined,
  maxAgeMs: 1000, now }` resolves normally instead of tripping the
  mutual-exclusion check. The secret itself is not an option — it is
  the positional second argument (a non-empty string or `Buffer`,
  the two forms producing identical MACs over the same snapshot) and
  is never written into the envelope.
- **Unknown keys fail closed on both sides.** The export scan runs
  before any field is read, so a typo'd `expiry` throws `Quorum:
  exportSignedQuorumSnapshot: unknown option "expiry"` — reported as
  itself, even when its value is `undefined` and even when the known
  fields are also wrong — instead of silently producing a
  never-expiring envelope. The restore scan likewise rejects a
  typo'd clock (`noww`) with `… unknown option "noww"` instead of
  silently falling back to `Date.now()`. This is deliberately
  stricter than this repo's `PayoutEventDedupe` / `PayoutWebhookOutbox`
  `SignedSnapshotExportOptions`, which ignore unknown keys (a
  misspelled `maxAge` there silently exports a non-expiring envelope)
  and take the restore clock as a `now` *function*; the quorum
  options take a millisecond number and refuse to guess.
- **Validation order is fixed.** Export checks the quorum shape,
  then the secret, then the options object (`null`, arrays, and
  non-objects throw `… options must be an object`), then the
  unknown-key scan, mutual exclusion, `now`-without-`maxAgeMs`, the
  `now` finite-number check, and finally the `expiresAt` spelling or
  the `maxAgeMs` positivity check — so a bad secret beats bad
  options, and `now` without `maxAgeMs` beats a malformed
  `expiresAt`. Restore checks the options object and unknown keys
  *before* the secret, then the envelope shape, the `expiresAt`
  spelling, and the MAC, and only then the clock and expiry, before
  any snapshot parsing. Two consequences are worth knowing: a
  tampered `expiresAt` spelled non-canonically fails as the spelling
  error, while a canonically spelled but changed one fails as a MAC
  mismatch (never as an expiry, and a `NaN` clock on a tampered
  envelope likewise reports the MAC first); and a MAC-valid envelope
  wrapping a malformed snapshot reports expiry past the boundary and
  the snapshot's own validation error at it.
- **A failed restore consumes nothing.** Caller options and the
  envelope are never mutated (frozen option objects work on both
  sides), and an expired attempt leaves the envelope untouched:
  retrying the same envelope with an earlier `now` succeeds. One
  honest wart on the export side: a `maxAgeMs` so large that
  `now + maxAgeMs` leaves the `Date` range surfaces as a bare
  `RangeError: Invalid time value` from `toISOString()`, not as a
  named quorum error.
- **The escrow twin boundary.** escrow-state-machine-ts exports
  options with the same two names, the same fields, the same error
  wordings, the same fail-closed unknown-key scans, and the same
  inclusive boundary, so an envelope's expiry means the same thing in
  both repos. What differs is downstream of the MAC: escrow's
  unsigned `restoreQuorum()` strips `verified: true` flags and only
  its signed path keeps them, while this repo's unsigned restore
  already keeps the flags and the signed restore delegates to it
  directly once the MAC and expiry check out — here the MAC is what
  makes a carried flag trustworthy, not a separate restore path. The
  task-level twin is collected under "Restore signed snapshot option
  types" in the Persistence section; note its restore options accept
  `null` and ignore unknown keys, where the quorum restore options
  reject both.

Worked example:

```ts
const envelope = exportSignedQuorumSnapshot(quorum, secret, {
  maxAgeMs: 3_600_000,
  now: Date.parse("2030-01-01T00:00:00.000Z"),
}); // envelope.expiresAt === "2030-01-01T01:00:00.000Z"
restoreSignedQuorumSnapshot(config, envelope, secret, {
  now: Date.parse("2030-01-01T01:00:00.000Z"),
}); // succeeds: exactly at the inclusive boundary
restoreSignedQuorumSnapshot(config, envelope, secret, {
  now: Date.parse("2030-01-01T01:00:00.001Z"),
}); // throws `Quorum: signed snapshot envelope expired at 2030-01-01T01:00:00.000Z`
```

Honest caveat: approvals are caller-trust claims by default —
`approve()` records that a signer id approved, with no cryptography
behind it, so a counted quorum is not proof of who voted. The
opt-in `approveSigned()` proves only that the holder of the
registered key signed the canonical statement for that signer id —
it does not prove the signer is who the id names, and it does not
make the arbitration itself fair. A revoked verified vote can be
re-approved by re-presenting the same signature (Ed25519
signatures are deterministic, and this port keeps no
revoked-signature tombstone); see SECURITY.md.

### Split ruling (`"split"`)

A dispute does not have to end all-or-nothing. Once the quorum is
reached, `dispatchArbitration(task, quorum, "split", { split })`
dispatches `ARBITRATE_SPLIT` and settles the task into the new
terminal state `SPLIT_SETTLED` (the fourth terminal state, alongside
`PAID` / `ABANDONED` / `EXPIRED`). The outcome and options types
behind this call are collected under "Arbitration dispatch types"
above:

```ts
dispatchArbitration(task, quorum, "split", {
  split: { workerCents: 7441, refundCents: 3189 }, // 70/30 of a $106.30 quote
  actor: "senior-moderator",
  evidence: "review-notes#42",
});
```

`split` is the event: the call without it throws
`split is required on ARBITRATE_SPLIT: the split amounts are the
event`. Both shares are integer cents; their sum must equal exactly
the amount quoted on the task's last `ACCEPT` entry (compared in
`BigInt`, so a sum that overflows the safe-integer range is rejected
as a mismatch, not rounded), and a task whose last `ACCEPT` carries
no quote fails closed (`split requires a quote: ARBITRATE_SPLIT
needs a quotedAmount on the last ACCEPT entry, got none`). The
direct `dispatch("ARBITRATE_SPLIT", { splitCents })` form takes the
same shape under the `splitCents` name; `splitCents` on any other
event is rejected up front.

The split is scoped to the arbitration through `statementContext`:
a signed vote minted under `"task-042-split"` verifies only for a
split ruling on that task, and a vote minted under
`"task-042-approve"` fails verification under it (`quorum signature
verification failed for signer "mod-1"`). Note the deviation from
the escrow port's premise: this repo's quorum has no structured
`statementScope` field — only the `statementContext` string — so
there is no `"split"` scope to register; the context string is the
scoping mechanism. Evidence is allowed on `ARBITRATE_SPLIT` like on
the other rulings, and the `requireArbitrationEvidence` gate covers
it. The split joins the idempotency fingerprint, so a retry under
the same key with the same split is a no-op, while the same key
with a different split is a `dispatch conflict`. The split is
covered by the audit hash chain: rewriting the amounts on a
persisted entry breaks `verifyHistoryChain`.

`settleArbitrationSplitCents({ grossCents, workerCents })`
(exported from the entry point) computes the division for a caller
that already knows the worker's share: it returns
`{ grossCents, workerCents, refundCents, balanced }` with
`refundCents = grossCents - workerCents` and `balanced` true when
the two shares sum to the gross. This repo charges no fee, so the
helper carries no fee fields — the escrow port's "fee only on the
worker leg" is vacuous here. Honest limit: the quorum backs the
`"split"` outcome, not the amounts — the shares are
caller-asserted and only sum-checked against the quote, so a
caller that passes a wrong-but-summing division still settles it.
Escrow's port premise also names a `settlementRef` recorded on the
split entry under an opt-in `requireSettlementRef` gate; this repo
has no `settlementRef` field anywhere, so that item maps onto the
evidence reference instead: `evidence` is recorded verbatim on the
`ARBITRATE_SPLIT` entry (see the arbitration-evidence section) and
the `requireArbitrationEvidence` gate covers the split ruling the
same way it covers approve/reject.

#### Split settlement cents types

The helper's input/result pair is exported from the entry point.
`ArbitrationSplitSettlementInputsCents` is the caller-supplied
division request — the quoted gross and the arbitrated worker share,
both already in whole cents:

| Field | Type | Semantics |
| --- | --- | --- |
| `grossCents` | `number` | The quoted gross in whole integer cents. Required; must be a non-negative safe integer (`Number.isSafeInteger`). |
| `workerCents` | `number` | The arbitrated worker share in whole integer cents. Required; must be a non-negative safe integer and must not exceed `grossCents`. |

`ArbitrationSplitSettlementCents` is the computed division, always
returned with all four fields in this order:

| Field | Type | Semantics |
| --- | --- | --- |
| `grossCents` | `number` | The input gross, echoed verbatim. |
| `workerCents` | `number` | The input worker share, echoed verbatim — the worker leg is paid in full. |
| `refundCents` | `number` | `grossCents - workerCents`: the refund leg absorbs the entire remainder. |
| `balanced` | `boolean` | The conservation verdict, `workerCents + refundCents === grossCents`. It is `true` on every returned result — an unbalanced division cannot be constructed, because every input that would break conservation throws instead of returning `false`. |

Reading rules:

- **No rounding, no percentages, no fee.** The inputs are already
  whole cents, so `refundCents` is an exact integer subtraction —
  there is no rounding residue to apportion and no
  largest-remainder rule. The helper never derives a share from a
  percentage, and it carries no fee fields (the escrow port's
  platform-fee leg is vacuous here, since this repo charges no fee).
- **Guard order is shape, unknown fields, values, then the
  over-gross check.** A non-object input (including `null` and
  arrays) throws `invalid settleArbitrationSplitCents: inputs must
  be an object { grossCents, workerCents }, got …`; an unknown own
  field — a stray `feeCents`, say — is rejected by name rather than
  ignored, before any value is read; `grossCents` is then gated
  before `workerCents` (each must be a non-negative safe integer,
  so fractional, negative, `NaN`, infinite, unsafe-magnitude, and
  string values all throw with the offending value rendered in the
  message), and only then is `workerCents > grossCents` rejected.
  A missing field reports as that field's value error (`got
  undefined`), not as a bare `TypeError`. One honest wart: a
  `BigInt` or circular-object field value is rejected by the gate,
  but rendering it into the message throws a bare `TypeError` from
  `JSON.stringify` instead of the named error.
- **Boundaries settle cleanly.** A zero worker share is a full
  refund; a worker share equal to the gross refunds nothing; a zero
  gross settles as `0 / 0 / 0`. `-0` passes the non-negative gate
  and echoes back as `-0`.
- **Pure and fresh.** The call reads no task, quorum, or quote,
  never mutates its input (a frozen input object works), and
  returns a new result object on every call.
- **The dispatch side is the enforcement.** This helper is
  arithmetic only: it cannot know whether `grossCents` matches any
  task's quote. The ruling itself takes `ArbitrationSplitCents`
  (`{ workerCents, refundCents }`, both caller-supplied) and
  sum-checks the pair in `BigInt` against the last `ACCEPT` quote
  converted with `toMinorUnits`. The intended flow is
  `grossCents = toMinorUnits(quoted)`, choose `workerCents`, let
  the helper derive `refundCents`, then dispatch
  `{ workerCents, refundCents }` as `splitCents` — a
  wrong-but-consistent gross settles arithmetically here and is
  caught only by that dispatch sum check.

Worked example: `settleArbitrationSplitCents({ grossCents: 10630,
workerCents: 7441 })` returns `{ grossCents: 10630, workerCents:
7441, refundCents: 3189, balanced: true }` — the 70/30 split of a
$106.30 quote used throughout this section.

## Dispatch subscriptions

`dispatch()` has an in-process notification seam — the starting point
for notification fan-out (emails, Slack pings, queue messages), which
callers build on top:

```ts
const task = new TaskLifecycle("task-042");
const unsub = task.subscribe((event, from, to, entry) => {
  // fire-and-forget: hand off to your notifier here
  console.log(`${event}: ${from} -> ${to} (seq ${entry.seq})`);
});
task.dispatch("PUBLISH", { actor: "researcher" }); // listener runs here
unsub();
```

Rules: listeners run **after** the audit entry is appended, in
subscription order, and receive the exact entry (a frozen, detached
copy — listeners cannot rewrite the audit trail). Failed dispatches
notify nobody. A listener that throws is **isolated**: the error is
swallowed, the remaining listeners still run, and dispatch returns
normally — a bad fan-out consumer can never break the state machine or
corrupt the history. That silence is deliberate by default, but you can
opt into visibility without wrapping every listener yourself:

```ts
const unsub = task.subscribe(
  (event, from, to, entry) => notifier.send(`${event}: ${from} -> ${to}`),
  {
    onError: (err, { event, from, to }) => {
      // called with the exact thrown error and the dispatch context
      logger.error("fan-out consumer failed", { err, event, from, to });
    },
  },
);
```

Isolation semantics are unchanged by `onError`: the error is still
swallowed after the hook runs, and a throwing `onError` is swallowed
too — no error hook can ever break dispatch or starve peers.
Invalid options (non-object `opts`, non-function `onError`) fail fast
with a clear `invalid subscribe: …` error.

#### Callback shape (`TaskEventListener`)

The listener type is `(event, from, to, entry) => void` — exactly
four arguments, pinned by `test/taskEventListener.test.ts`:

| Argument | Type | Reading |
| --- | --- | --- |
| `event` | `TaskEvent` | The dispatched event. |
| `from` | `TaskState` | The state before the dispatch. |
| `to` | `TaskState` | The state after it (already `task.state` when the listener runs — notification is after the append). |
| `entry` | `TaskHistoryEntry` | The exact appended audit entry, as one frozen, detached object shared by every listener in the round (`entry === entry` across listeners, `entry !== task.history.at(-1)`, JSON-equal to it). Keys in order: `seq`, `event`, `from`, `to`, `at`, `prevHash`, then the optional payload fields the dispatch carried (`actor`, `note`, `quotedAmount`, …), then `hash`. The first entry's `prevHash` is `GENESIS_PREV_HASH`; each later `prevHash` is the previous entry's `hash`. |

Shape rules the pins lock in:

- **Synchronous contract.** The return value is ignored and an
  `async` listener is not awaited: `dispatch()` returns before the
  listener's post-`await` continuation runs, and a late rejection
  is unhandled rather than routed to `onError`.
- **`onError` context.** The hook receives `(err, context)` where
  `err` is the exact thrown value (a non-`Error` throw arrives
  verbatim) and `context` is exactly `{ event, from, to }` — no
  `entry`, no task handle. A throwing `onError` is swallowed the
  same way.
- **Options.** `SubscribeOptions` has the single optional field
  `onError`. `{}` and a runtime `{ onError: undefined }` both
  subscribe plainly; unknown keys are ignored, so a misspelled
  `onerror` silently subscribes without a hook. Validation is
  fail-fast with named errors (`invalid subscribe: listener must
  be a function, got …`, `… options must be an object, got …`,
  `… onError must be a function, got …`) and a failed subscribe
  registers nothing.
- **Identity unsubscribe.** Registering the same function twice is
  two registrations (called twice per dispatch, `listenerCount`
  counts both). Each unsubscribe call removes the first remaining
  registration of that function — so with a duplicated function,
  calling one handle twice removes both — and an unsubscribe with
  nothing left to remove is a no-op.
- **Snapshot rounds.** Each notification iterates a snapshot of
  the listener list: subscribing during a round takes effect from
  the next dispatch, and unsubscribing a peer mid-round does not
  stop the peer running in the current round.
- **Reentrancy.** A listener may dispatch: the nested dispatch's
  whole notification round completes before the outer round moves
  to its next listener.
- **Silence cases.** A failed dispatch and an idempotent replay
  (same `idempotencyKey`, no append) notify nobody.
- **Shallow freeze (honest limit).** The delivered entry is a
  shallow copy: its nested `splitCents` object on an
  `ARBITRATE_SPLIT` entry is the history entry's own object and is
  not itself frozen. Treat the whole entry as read-only; rewriting
  `entry.splitCents` would rewrite the live audit entry (and
  `verifyHistoryChain` would then report the break).

Honest caveat: subscriptions are in-memory only — they do not survive
`toJSON()`/`fromJSON()`/`fromHistory()` (rehydrated tasks start with
zero listeners), and the library provides no durable fan-out (queues,
webhooks, retries). That remains the caller's infrastructure.

## Input length limits

Every caller-supplied string that lands in the append-only audit
history, a snapshot, or a webhook payload carries a length cap, so no
single field can permanently inflate every export. All caps are
exported constants; a value exactly at the cap is accepted, one
character over is rejected with a named error — never silently
truncated, because truncating an identifier would change what it
names. The one exception is `MAX_OUTBOX_ERROR_LENGTH`, a diagnostic
hint that is truncated with a marker instead of rejected.

| Constant | Limit (chars) | Applies to | Enforced at |
| --- | ---: | --- | --- |
| `MAX_TASK_ID_LENGTH` | 256 | task id | `TaskLifecycle` constructor, `TaskLifecycle.fromHistory()`, snapshot parser (`fromJSON()`), settlement-report shape/envelope parsers |
| `MAX_ACTOR_LENGTH` | 256 | `actor`; quorum `signerId` / `statementContext` | `dispatch()` options, `parseHistory()`, snapshot parser (history entries and idempotency fingerprints), quorum config and `approvalStatement()` |
| `MAX_NOTE_LENGTH` | 32,768 | `note` | `dispatch()` options, `parseHistory()`, snapshot parser |
| `MAX_EVIDENCE_LENGTH` | 32,768 | arbitration `evidence` | `dispatch()` options, `parseHistory()`, snapshot parser (history entries and idempotency fingerprints), quorum evidence checks and quorum snapshot parser |
| `MAX_PAYOUT_REF_LENGTH` | 256 | `payoutRef` | `dispatch()` options, `parseHistory()`, snapshot parser (history entries and idempotency fingerprints), `reconcilePayouts()` ledger rows, settlement-report shape parser |
| `MAX_IDEMPOTENCY_KEY_LENGTH` | 256 | `idempotencyKey` | `dispatch()` options, constructor seed, snapshot parser (key list and fingerprints), `fromHistory()` via the constructor |
| `MAX_EVENT_ID_LENGTH` | 256 | payout webhook `eventId` | `buildPayoutWebhook()` `eventId` option, `PayoutEventDedupe` (`checkAndRecord()` / `has()` and snapshot restore), `PayoutWebhookOutbox.recordAttempt()` and outbox snapshot restore |
| `MAX_OUTBOX_ERROR_LENGTH` | 1,024 | outbox `lastError` | `truncateOutboxError()` at record time — truncates to exactly the cap ending in `…[truncated]`, does not reject |

Read-only lookups that never persist the value (for example
`tasksByPayoutRef()` / `tasksByFilters()`) deliberately impose no
cap, and `rolePolicy` actor names are not capped either — a policy
name is configuration, never written into the audit history, and an
overlong one simply can never match a legal dispatch actor.

## FAQ (honest)

- **Is this the real DataQuest platform backend?**
  No. This is an off-chain reproduction of the task lifecycle *rules*
  from the DataQuest portfolio case study (a human-action data
  marketplace for embodied AI), written as a TypeScript library with
  zero runtime dependencies. There is no production backend here: no
  built-in store, no identity layer, and no deadline scheduler (see
  "Limitations" below). It models the lifecycle — creation through
  payout, plus abandonment, expiration, and dispute resolution — not
  the platform itself.

- **Does a task reaching `PAID` mean money actually moved?**
  No. `PAID` means a caller dispatched `PAYOUT_COMPLETE`; the library
  records the settlement evidence it is given (`payoutRef`,
  `payoutAmount`) verbatim in the audit history, but it cannot verify
  whether an external payment actually happened — see "Settlement
  payout references". `unreconciledPayouts()` exists precisely to flag
  `PAID` tasks whose `PAYOUT_COMPLETE` entry carries no `payoutRef` or
  no `payoutAmount`.

- **If an SLA deadline passes, does the task expire on its own?**
  No. SLA deadlines are advisory only: there is no timer and no
  background scheduler, and a deadline never moves a task by itself.
  Expiry is always an explicit `EXPIRE` event, so it lands in the
  append-only history. The intended wiring is a watchdog (cron, queue
  consumer) that polls `isOverdue()` / `expiredTasks()` and dispatches
  `EXPIRE` itself — `expireOverdueTasks()` is that executor; see "SLA
  deadlines".

- **Is the payout webhook a payment?**
  No. `buildPayoutWebhook` derives a compact signed *notification*
  from a `PAID` task's audit history — HMAC-SHA256 by default
  (`sha256=<hex>`), or Ed25519 with the opt-in `signingKey`
  (`ed25519=<base64>`, see "Payout webhooks") — it announces that
  the lifecycle reached payout; it does not move money. Delivery
  (`deliverPayoutWebhook` / `deliverPayoutWebhookToMany`) is in-process
  with retries but no durable queue and no cross-process retry, so a
  process dying mid-delivery leaves reconciliation — and receiver-side
  deduplication on `eventId` — to the caller; see "Payout webhooks".

- **Are snapshots and NDJSON a database?**
  No. `toJSON()` / `fromJSON()` snapshots and the NDJSON history export
  are interchange formats, not built-in storage: you choose the store,
  save the plain JSON, and rehydrate later (see "Persistence").
  Snapshots carry the full task (state, history, SLA deadlines,
  configured budgets/policy); NDJSON carries the audit history only —
  replay restores state + history, while the task id and SLA deadlines
  are not part of the log and are not restored from it (re-attach
  deadlines via `fromHistory`'s `slaDeadlines` option).

- **Does event-level RBAC authenticate who is calling?**
  No. `rolePolicy` is a caller-supplied actor allowlist, not identity:
  the library records the actor string it is given and guarantees a
  policy violation never dispatches, but it cannot verify who
  `"senior-moderator"` really is. The same holds for the `requireActor`
  opt-in: it guarantees every dispatch carries a non-empty actor
  string, not that the string names the real caller. Authentication
  belongs to the deployment in front of the library; see "Event-level
  RBAC" and SECURITY.md.

- **Can one moderator decide a dispute alone?**
  With a plain `dispatch("ARBITRATE_APPROVE")`, yes — any single
  actor can rule on a `DISPUTED` task, and the audit trail only
  records who claimed to rule. `dispatchArbitration` (see
  "Arbitration quorum") gates the ruling on an M-of-N moderator
  quorum instead, so no single vote can settle a dispute. The votes
  themselves are caller-trust claims by default (no signature
  verification — a signed variant is a listed follow-up), so the
  gate proves *how many* approved, not *who* cryptographically.

## Limitations (honest)

Security scope, the caller-trust model, and what this library does
*not* guarantee are collected in [SECURITY.md](SECURITY.md).

- **Off-chain reproduction.** The case study is a product-design artifact;
  this models the *rules* of the lifecycle, not a production backend.
  `toJSON()` / `fromJSON()` export and rehydrate in-memory snapshots (see
  "Persistence") — there is still no built-in store, no identity layer
  (event-level RBAC is a caller-supplied actor allowlist, not
  authentication — see "Event-level RBAC"), no
  deadline scheduler (expiry is an explicit event, not a timer). In-process
  dispatch subscriptions exist (`task.subscribe` — fire-and-forget,
  listener errors swallowed, not persisted). Multi-endpoint webhook
  fan-out does exist (`deliverPayoutWebhookToMany`, see "Payout
  webhooks" above), but there is still no durable queue and no
  cross-process retry: delivery is in-process only, so if the process
  dies mid-fan-out some endpoints may have received the event and
  others not — the caller must reconcile and re-deliver, letting
  receivers deduplicate on the shared `eventId`. The
  `PayoutWebhookOutbox` failure ledger is likewise in-process only: a
  process that dies loses it unless it exported a snapshot first, and
  the outbox itself never retries, but the opt-in
  `retryPayoutWebhookOutbox` runner re-delivers the pending pairs
  in-process (bounded rounds, exponential backoff, dead letters never
  retried) — it is still process-local and persists nothing, so a
  deployment that needs retries across restarts or processes must
  build them over shared storage (a database outbox table, a
  queue, …) instead. Webhook-shaped
  payout *signing* does exist — `buildPayoutWebhook`/
  `verifyPayoutWebhook` derive and sign a `PAYOUT_COMPLETE`
  notification from a PAID task's audit history, HMAC-SHA256 by
  default (`sha256=<hex>`) or Ed25519 with the opt-in `signingKey`
  (`ed25519=<base64>` + `X-Key-Id`), the two shapes mutually
  exclusive — and single-endpoint delivery with retries exists too
  (`deliverPayoutWebhook`, see "Payout webhooks" above).
- **Simplified arbitration.** Appeal rounds (REJECTED → DISPUTED →
  arbitration → REJECTED) can be capped per task with `maxDisputes`
  (default unlimited; used-round count derived from the append-only
  history so it survives persistence) — see "Dispute budgets" above.
  Per-state visit budgets also exist (`maxVisitsByState` — see "State
  visit budgets" above) for tasks bouncing between states without bound.
  Production would additionally keep these bounds in a durable policy
  store rather than task configuration. (Task-level
  RESUBMIT retry budgets exist since v0.1.0 — see "Retry budgets" above;
  per-state SLA deadlines also exist — see "SLA deadlines"; expiry remains
  explicit.)
- **No reputation/quality scoring.** The case study's contributor tiers and
  earnings wallet are out of scope here.
- **Append-only history is runtime-frozen.** `task.history` returns a frozen
  copy (array and entries), so consumers cannot rewrite the audit log at
  runtime, even by accident — `dispatch()` is the only append path. This is
  in-memory integrity, not tamper-proofing: persisted snapshots and NDJSON
  exports additionally carry a SHA-256 hash chain (`prevHash`/`hash` on
  every entry, genesis links to `"GENESIS"`), which `parseHistory()`
  re-verifies on rehydration — a rewritten, truncated, or reordered
  persisted log fails loudly. The chain is unkeyed by default: it catches
  edits made without recomputing the hashes, not a full-log rewrite by
  someone who recomputes them. The opt-in keyed mode
  (`auditSecret`, HMAC-SHA256 links) covers that rewrite attacker —
  anyone without the secret can no longer recompute a valid chain —
  at the price of key management, which stays the caller's problem.

## Contributor reputation

`scoreContributors(tasks)` derives a per-contributor trust score from
the audit histories the lifecycle already records, so work-allocation
decisions (how much a contributor may hold at once, how closely their
submissions need review) read from the same evidence as everything
else instead of a parallel score table that can drift.

Attribution is the `actor` on each task's `ACCEPT` entry: dispatch
`ACCEPT` with the contributor's id as the actor to get per-person
scores. Tasks with no attributable acceptance are counted in
`unattributedTasks` and never scored. Signals are first-pass vs
after-rework approval, paid completion, rejections, resubmits, dispute
rulings (upheld / split / rejected), abandonment, and expiry from
contributor-held states (`ACCEPTED`/`CAPTURING`); expiry during review
or payout is reported but never counted against the contributor. Each
signal adds weighted evidence to a Beta posterior seeded with a
neutral prior (score 50), so volume moves the score and one task
cannot mint or destroy a reputation, and evidence decays with a
configurable half-life (default 180 days) so recent behaviour
outweighs old behaviour. Every score carries its raw counts and a
ranked `reasons` breakdown, because a trust decision a moderator
cannot explain is a trust decision nobody should automate.

```ts
import {
  contributorEligibility,
  scoreContributors,
} from "@toniadreal/dataquest-task-lifecycle";

const report = scoreContributors(allTasks); // sorted by score desc
for (const contributor of report.contributors) {
  const gate = contributorEligibility(contributor);
  // gate: { tier, canAcceptNewTask, maxConcurrentTasks,
  //         requiresEnhancedReview, reasons }
}
```

Tiers are `trusted` (score >= 75 over at least 3 attributed tasks),
`standard`, `new` (good score, not enough history yet), `watch`
(score < 50), and `restricted` (score < 35 with enough history, or a
severe signal such as abandonment or a denied dispute).
`contributorEligibility` maps a tier — or `undefined`, for a newcomer
with no history — to a concurrency cap (trusted 5, standard 3, new
and watch 1, restricted 0) and an enhanced-review flag. Real output
for three first-pass paid tasks (alice) and one abandonment (bob),
decay disabled:

```
alice: score 87.5 tier trusted confidence 0.75 maxConcurrent 5 enhancedReview false reasons FIRST_PASS_APPROVALx3=6, PAID_COMPLETIONx3=6
bob: score 22.2 tier restricted confidence 0.56 maxConcurrent 0 enhancedReview true reasons ABANDONMENTx1=5
unattributed 0/4
```

Honest boundary: actor strings are caller-declared, not
authentication, so scores are only as trustworthy as the caller's
dispatch discipline. There is no submission-quality model and no
identity verification behind the score — it summarises recorded
outcomes, nothing more. Duplicate task ids in the input are rejected
rather than double-counted.

## Deadline extensions and grace period

`DeadlineExtensionManager` models the marketplace operations loop
between an SLA deadline and `EXPIRE`: a contributor who can see they
will miss a deadline asks for more time, the requester approves or
rejects, and a grace window names slightly-late submissions instead
of silently expiring them.

- `requestExtension(task, { contributor, reasonCode, requestedMs })`
  is contributor-initiated with a closed reason-code set (`ILLNESS`,
  `EQUIPMENT`, `DATA_ACCESS`, `SCOPE_CLARIFICATION`,
  `DEPENDENCY_DELAY`, `OTHER`). It fails closed on a state the
  contributor does not hold, no deadline to extend, a contributor who
  is not the task's recorded `ACCEPT` actor, a second pending request
  for the same task, and any ask over the per-request cap (default
  72h) or the cumulative per-task cap (default 7 days, approved total
  plus the new ask) — over-cap asks never enter the queue.
- `approveExtension` moves the task's SLA deadline for the request's
  state by exactly the requested amount. The contributor cannot
  decide their own request, and approval fails closed if the task has
  left the state the request was made in or the deadline moved since
  the request. `rejectExtension` leaves the original deadline
  untouched. Both decisions land in an append-only audit trail.
- While a request is pending, expiry is suspended:
  `assessDeadline(task, now)` reports `pending-extension` with
  `shouldExpire: false` even past the grace window, because expiring
  work whose extension is still being decided punishes the
  contributor for the requester's latency. Rejection ends the
  suspension immediately; the original deadline plus grace applies
  again on the next assessment.
- The grace window (default 24h, zero disables it) is half-open,
  `[deadline, deadline + grace)`: a submission inside it is named
  `late-but-accepted` by `classifySubmission`, and at the grace end
  the task is `overdue` with `shouldExpire: true`. The boundary
  mirrors `isOverdue`, where the deadline instant itself already
  counts as overdue. A request may still be made inside grace, but
  not at or after the grace end — an extension cannot resurrect an
  expirable task.
- `reputationSignal(contributor)` returns request counts, the
  approved total, and a light frequency penalty (first approved
  extension free by default, 0.5 points per extra). Approved
  extensions are agreed schedule changes, never violations
  (`approvedIsViolation: false`).

```ts
import {
  DeadlineExtensionManager,
} from "@toniadreal/dataquest-task-lifecycle";

const mgr = new DeadlineExtensionManager();
const req = mgr.requestExtension(task, {
  contributor: "alice",
  reasonCode: "DATA_ACCESS",
  requestedMs: 24 * 3600_000,
});
mgr.approveExtension(task, req.id, { decidedBy: "researcher" });
// watchdog: if (mgr.assessDeadline(task).shouldExpire) task.dispatch("EXPIRE", ...)
```

Real output for a 2026-06-03 deadline, a one-day request, and a
watchdog check on 2026-06-10 while the request still pends:

```
pending past grace: {"taskId":"task-1","state":"CAPTURING","status":"pending-extension","lateButAccepted":true,"shouldExpire":false,"deadline":"2026-06-03T00:00:00.000Z","graceEndsAt":"2026-06-04T00:00:00.000Z","pendingRequestId":"ext-task-1-1"}
deadline now: 2026-06-04T00:00:00.000Z
classify in grace: late-but-accepted
signal: {"contributor":"alice","requests":1,"approved":1,"rejected":0,"pending":0,"totalApprovedMs":86400000,"penaltyPoints":0,"approvedIsViolation":false}
audit: 1:EXTENSION_REQUESTED 2:EXTENSION_APPROVED
```

Honest boundary: single-process state machine. It sends no
notifications (the caller owns webhooks/email), persists nothing by
itself (export `auditTrail()` / `requests()` to store them), and
actor strings are caller-declared, not authentication.

## Task bidding and assignment

`TaskBiddingManager` is the comparison surface between `OPEN` and
`ACCEPT`: instead of first-come-first-served acceptance, contributors
bid and the requester picks with price, speed, and track record in
view.

- `placeBid(task, { contributorId, quoteAmount, estimatedDurationMs })`
  requires an `OPEN` task. The quote is major units with at most two
  decimal places (stored also as integer minor units), the duration
  estimate is capped (default 90 days), and the optional message is
  length-capped (default 500 chars). One active bid per contributor
  per task: re-bidding updates the existing bid in place (same id,
  `revision` steps) instead of double-counting, and a per-contributor
  cap on active bids across tasks (default 5) bounds bid spam —
  updates never count against it, `withdrawBid` frees room.
- Every bid expires. The effective `expiresAt` is the caller's
  `expiresAt`/`ttlMs` (default 7 days) clamped to the task's `OPEN`
  SLA deadline, so a bid never outlives its task, and bidding at or
  after the task deadline fails closed (`TASK_EXPIRED`).
  `expireBids` sweeps due bids with a named reason (`BID_EXPIRED` for
  the bid's own clock, `TASK_EXPIRED` for the task's); `shortlist`
  and `acceptBid` sweep first, so an expired bid can never be ranked
  or accepted. The expiry instant itself already counts as expired.
- `shortlist(task, { reputations })` ranks active bids by a pinned,
  recomputable key: reputation score descending (a contributor with
  no reputation entry ranks at the neutral prior 50, tier `new`),
  then quote ascending in minor units, estimated duration ascending,
  `placedAt` ascending, contributor id ascending. Trust outranks
  price. Unrankable bids are named in `excluded` —
  `REPUTATION_RESTRICTED`, `BID_EXPIRED`, `TASK_EXPIRED`,
  `BID_NOT_ACTIVE` — never silently dropped. Supplying
  `skillMatches` (see "Skill-based matching") puts match score first
  in the key instead of reputation.
- `acceptBid(task, bidId, { requesterId })` assigns atomically: the
  lifecycle `ACCEPT` dispatch (winner as actor, bid quote as
  `quotedAmount`) runs first, so a role-policy refusal leaves every
  bid untouched; then the winner becomes `accepted` and every other
  active bid becomes `rejected` (`not-selected`), each named in the
  result. A second acceptance fails closed because the task is no
  longer `OPEN`. The requester cannot accept their own bid, and a
  `restricted`-tier winner is refused when reputation data is
  supplied. Every placement, update, withdrawal, expiry, acceptance,
  and rejection lands in an append-only audit trail.

```ts
import {
  scoreContributors,
  TaskBiddingManager,
} from "@toniadreal/dataquest-task-lifecycle";

const mgr = new TaskBiddingManager();
mgr.placeBid(task, {
  contributorId: "alice",
  quoteAmount: 120,
  estimatedDurationMs: 2 * 24 * 3600_000,
});
const { ranked, excluded } = mgr.shortlist(task, {
  reputations: scoreContributors(allTasks).contributors,
});
mgr.acceptBid(task, ranked[0].bid.id, { requesterId: "researcher" });
// task is now ACCEPTED, quoted at the winning bid
```

Real output for alice bidding 120 then revising to 115, bob bidding
110, reputations alice 90 / bob 70:

```
shortlist: #1 alice quote=115 rep=90 rev=2 | #2 bob quote=110 rep=70 rev=1
accepted: alice state: ACCEPTED rejected: bid-task-1-2
audit: BID_PLACED BID_PLACED BID_UPDATED BID_REJECTED BID_ACCEPTED
```

Honest boundary: single-process state machine. A bid quote is an
offer recorded for comparison, not a payment commitment or escrow
deposit — settlement still runs through the lifecycle payout path.
It sends no notifications, persists nothing by itself (export
`bids()` / `auditTrail()`), and actor strings are caller-declared,
not authentication. Reputation is caller-supplied; with none, every
bidder ranks at the neutral prior and nobody is excluded on
reputation grounds.

## Skill-based matching

`SkillTaxonomy` + `buildSkillProfiles` + `matchContributors` answer
the question reputation and bidding cannot: can this contributor do
*this* task, and can the score be explained factor by factor?

- The taxonomy is a controlled vocabulary injected by the caller.
  Any skill outside it — in a claim, a requirement, or a task tag —
  fails closed with a named `UNKNOWN_SKILL` error. Proficiency is an
  integer 1–5 everywhere; anything else is rejected.
- Claimed and verified levels are stored separately on every profile
  entry, never merged. The verified level is derived from this
  engine's own task history by a recomputable rule: a task counts
  when it carries the skill tag (caller-supplied via `taskSkillTags`),
  its `ACCEPT` actor is the contributor, and its history contains an
  approval (`APPROVE` / `ARBITRATE_APPROVE`);
  `verifiedLevel = min(5, approved tagged task count)`, with the
  contributing task ids listed and the verification source named
  (`task-history:approved-tagged-tasks`, or `none`). When verified
  evidence exists it overrides the claim for matching, including
  downward — evidence outranks assertion. The claim is used only
  when there is no verified evidence for that skill.
- A required skill that is neither claimed nor verified is a hard
  exclusion named `MISSING_REQUIRED_SKILL`; no reputation compensates
  for it. A present skill below the required level is scored, not
  excluded: per required skill,
  `clamp(80 + 10 * min(surplus, 2) - 20 * gap, 0, 100)` (meeting the
  requirement scores 80, each level above adds 10 up to +20, each
  level below subtracts 20), averaged into `skillScore` (neutral 50
  when a task requires no skills). The combined score uses pinned,
  non-tunable weights so scores stay comparable:
  `matchScore = 0.7 * skillScore + 0.3 * reputationScore`, with the
  neutral prior 50 for a contributor with no reputation entry. Every
  factor appears in `reasons` with its weighted `contribution`, and
  the contributions sum to `matchScore`.
- Composition with bidding: pass the results to
  `TaskBiddingManager.shortlist` as `skillMatches` and the match
  score sits first in the sort key (match score descending, then
  quote, duration, `placedAt`, contributor id). Reputation is not a
  separate key in that mode because it is already inside the match
  score at weight 0.3. Skill-ineligible bidders are excluded as
  `MISSING_REQUIRED_SKILL`, bidders with no supplied match as
  `SKILL_MATCH_MISSING`. Without `skillMatches`, the original
  reputation-first key is unchanged.

```ts
import {
  buildSkillProfiles,
  matchContributors,
  scoreContributors,
  SkillTaxonomy,
} from "@toniadreal/dataquest-task-lifecycle";

const taxonomy = new SkillTaxonomy(["python", "sql", "annotation"]);
const profiles = buildSkillProfiles(
  taxonomy,
  [{ contributorId: "alice", claimed: { python: 5, sql: 3 } }],
  allTasks,
  { "task-1": ["python"], "task-2": ["python"] },
);
const ranking = matchContributors(
  taxonomy,
  profiles,
  [
    { skill: "python", requiredLevel: 3 },
    { skill: "sql", requiredLevel: 3 },
  ],
  scoreContributors(allTasks).contributors,
);
// ranking.ranked / ranking.excluded, each with reasons[];
// feed [...ranking.ranked, ...ranking.excluded] to
// mgr.shortlist(task, { reputations, skillMatches }) to rank bids.
```

Real output for alice (claimed python 5 / sql 3, two approved
python-tagged tasks so verified python 2, reputation 90), bob
(claimed python 4 / sql 4, no verified evidence, reputation 70), and
carol (no python at all, reputation 99), requiring python 3 and
sql 3:

```
#1 bob match=84.0 skill=90.0 rep=70 reasons=SKILL_LEVEL:31.5 SKILL_LEVEL:31.5 REPUTATION:21.0
#2 alice match=76.0 skill=70.0 rep=90 reasons=SKILL_LEVEL:21.0 SKILL_LEVEL:28.0 REPUTATION:27.0
excluded carol: MISSING_REQUIRED_SKILL python
```

Alice's claimed python 5 does not save her: her verified level 2 is
what gets scored against the required 3 (gap 1, per-skill 60), so
bob's unverified-but-consistent claim outranks her stronger record.

Honest boundary: derived verification is based only on this engine's
task history — approved tasks carrying caller-supplied skill tags.
It is not external skill certification, not a test, and not identity
verification. A tag is only as honest as the caller who attached it,
and an approval proves the work was accepted, not that the skill was
exercised at any particular depth. Actor strings are caller-declared,
not authentication.

## Milestone-based delivery

`MilestonePlan` splits a task into funded stages instead of one
all-or-nothing submission and payout. It sits next to a real
`TaskLifecycle` (typically after `TaskBiddingManager.acceptBid`
picks the contributor and quote):

- Milestone amounts are positive integer minor units and must sum
  to the task total *exactly*; a mismatch fails closed at
  construction (`MILESTONE_SUM_MISMATCH`), as do duplicate ids and
  empty plans. Mode is pinned at construction: `sequential`
  (default) requires every earlier milestone to be terminal
  (`released` or `refunded`) before the next may be submitted
  (`MILESTONE_DEPENDENCY_UNMET` names the blocker); `parallel`
  allows any order.
- Each milestone runs `pending -> submitted -> accepted ->
  released`, with `requestChanges` looping a submission back to
  `pending` (counted in `resubmissions`). Only the named
  contributor submits; only the named requester accepts, requests
  changes, or releases. Illegal moves fail with
  `ILLEGAL_MILESTONE_TRANSITION` naming the current status.
- A dispute (either party, from `submitted` or `accepted`) freezes
  only its own milestone: siblings keep their full lifecycle and
  can be released while one milestone is disputed in parallel
  mode. Resolution is by a third-party arbiter with a named
  outcome: `release`, `refund`, or `resubmit`.
- `settlementSummary()` gives one row per milestone plus totals
  with `released + refunded + locked === total` and a
  `reconciles` flag. Reputation signals are counted **per
  milestone**, not per task (`MILESTONE_RELEASED`,
  `MILESTONE_DISPUTE_REFUNDED`, `MILESTONE_CHANGES_REQUESTED`), so
  a five-milestone task contributes up to five signals to
  `reputationSignals()`; per-task weighting is the caller's job.
  Every step lands in an append-only `auditTrail()`.

```ts
import { MilestonePlan } from "@toniadreal/dataquest-task-lifecycle";

const plan = new MilestonePlan({
  taskId: "task-1",
  requesterId: "researcher",
  contributorId: "alice",
  totalMinor: 10000,
  mode: "parallel",
  milestones: [
    { id: "m1", title: "Collect", amountMinor: 4000 },
    { id: "m2", title: "Clean", amountMinor: 3500 },
    { id: "m3", title: "Report", amountMinor: 2500 },
  ],
});
plan.submit("m1", { actor: "alice" });
plan.dispute("m1", { actor: "researcher", reason: "wrong schema" });
// m2 and m3 still submit, accept, and release while m1 is disputed.
```

Real output for that plan after m2/m3 release, then an arbiter
refunds m1:

```
released=6000 refunded=0 locked=4000 reconciles=true complete=false
after ruling: released=6000 refunded=4000 locked=0 complete=true
m2:MILESTONE_RELEASED m3:MILESTONE_RELEASED m1:MILESTONE_DISPUTE_REFUNDED
```

Honest boundary: this is a single-process state machine. Release
and refund are bookkeeping events, not real payouts; no escrow
account is debited and settlement still runs through the lifecycle
payout path. Actor strings are caller-declared, not
authentication.

## Submission originality and duplicate detection

`SubmissionOriginalityIndex` screens submissions before acceptance,
where the cheapest marketplace fraud is submitting someone else's
work or the same work twice:

- Text is normalized first (Unicode NFKC, case folding,
  punctuation/whitespace collapsing), so respelling cannot launder
  a copy. Exact duplicates match on the SHA-256 of the normalized
  text; near duplicates score exact Jaccard similarity over word
  shingles (default 5-grams, unigram fallback for short answers),
  with a deterministic MinHash signature whose agreement rate
  estimates the same similarity for cheap pre-screening. The
  estimate is reported next to the exact score, never instead of it.
- Verdicts are relationship-aware: `original`, `review` (similarity
  in the review band, default >= 0.5), or `duplicate` (default
  >= 0.8). A contributor revising their own submission on the same
  task is a `self_revision` and never convicts; recycling the same
  work across tasks is `recycled`; matching a different contributor
  is `cross_contributor_copy`. Every report names the best match,
  the shared-shingle count, and explainable reasons; every check
  lands in an append-only `auditTrail()` with `stats()` counters.

```ts
import { SubmissionOriginalityIndex } from "@toniadreal/dataquest-task-lifecycle";

const index = new SubmissionOriginalityIndex();
index.register({ submissionId: "s1", taskId: "t1", contributorId: "alice", text });
const report = index.check({
  submissionId: "s2", taskId: "t1", contributorId: "bob",
  text: text.replace("quick brown fox", "quick red fox"),
});
```

Real output for that near-copy:

```
duplicate cross_contributor_copy 0.829 0.828 29
similarity 0.829 to s1 (29 shared shingles) | matched submission belongs to a different contributor (alice)
```

Honest boundary: this is lexical similarity over caller-supplied
text in a single process. It does not detect LLM paraphrase,
translation, or image/audio copies, and a high score is evidence
for human review, not proof of intent — templated tasks can
legitimately overlap, which is why the review band exists.
Contributor and task ids are caller-declared, not authentication.

## Annotation consensus and inter-rater agreement

`AnnotationConsensus` is the quality surface for tasks labeled by
several contributors, where a silent majority vote would hide ties,
weak pluralities, and raters who cannot pass known-answer tasks:

- Consensus is recomputed from the ratings, weighted by rater
  calibration. The leading label decides only at or above the
  strength threshold (default 0.6 of the weighted vote); a tie for
  first place is named `TIE` and a weak plurality `LOW_CONSENSUS`,
  and both route to an adjudication queue instead of an arbitrary
  pick. Too few ratings is `INSUFFICIENT_RATINGS` and decides
  nothing.
- Agreement is measured, not assumed: Cohen's kappa for a pair of
  raters (`pairwiseAgreement`, or the pure `cohensKappa`) and
  Fleiss' kappa across raters (`overallAgreement` / `fleissKappa`),
  with Landis and Koch interpretation bands. Below the sample
  minimum (default 5) the result is `INSUFFICIENT_RATINGS` with
  `kappa: null` — no number is fabricated from two data points.
  Gold tasks are excluded from agreement statistics.
- Gold tasks carry a known expected label and calibrate their
  raters. With at least 5 gold attempts, accuracy below 0.8
  downweights a rater's labels (weight = accuracy, floored at
  0.25), the downweight is named in every consensus it touches,
  and `calibration(id).reputationSignal` exposes it as a named
  signal for contributor reputation. Too few gold attempts is
  `GOLD_CALIBRATION_PENDING` at full weight, not silent trust.
- An adjudicator who did not rate the task resolves queued tasks
  with a final label; the task closes to new ratings and each
  rater's `agreementWithFinal` statistics update from the outcome.

```ts
import { AnnotationConsensus } from "@toniadreal/dataquest-task-lifecycle";

const engine = new AnnotationConsensus();
// Gold tasks calibrate raters; mallory gets 2 of 5 right.
for (let i = 0; i < 5; i += 1) {
  engine.registerGoldTask(`gold-${i}`, "cat");
  engine.submitAnnotation({ taskId: `gold-${i}`, contributorId: "mallory",
    label: i < 2 ? "cat" : "dog" });
  engine.submitAnnotation({ taskId: `gold-${i}`, contributorId: "alice", label: "cat" });
}
engine.calibration("mallory").reputationSignal;
// { code: "GOLD_CALIBRATION_DOWNWEIGHT", weight: 0.4, goldAccuracy: 0.4, ... }

engine.submitAnnotation({ taskId: "t2", contributorId: "alice", label: "cat" });
engine.submitAnnotation({ taskId: "t2", contributorId: "mallory", label: "dog" });
// consensus "cat" at strength 0.714: raw 1-1, weighted 1 vs 0.4,
// with mallory named in downweightedRaters.

engine.submitAnnotation({ taskId: "t3", contributorId: "alice", label: "cat" });
engine.submitAnnotation({ taskId: "t3", contributorId: "bob", label: "dog" });
// status "tie", label null, tiedLabels ["cat", "dog"], queued TIE.
engine.adjudicate({ taskId: "t3", adjudicatorId: "judge", label: "dog" });
```

Honest boundary: kappa measures agreement between raters, not
correctness — raters can agree and all be wrong, which is what gold
tasks and adjudication are for. Thresholds, sample minimums, and the
downweight formula are sample policy, not an annotation standard.
Ids are caller-declared, not authentication, and state is
in-process.

## Contributor tax reporting

`ContributorTaxReporting` is the year-end surface for contributor
payouts: who crossed the reporting threshold, whose tax form is
missing or expired, and what changed after a report was issued.

- Every payout is recorded once under a caller payout id;
  re-recording the id is a named `PAYOUT_CONFLICT`, never a silent
  double count. Amounts are signed minor units (negative is a
  reversal/clawback of its category). Reimbursements are tracked
  but excluded from the reportable net.
- The annual summary is per contributor, UTC tax year, and
  currency (no FX conversion is invented): gross, reversals, net
  reportable, a 12-month breakdown, and the date the running net
  first crossed the threshold (default 60000 minor units). A
  contributor who crossed and later dropped back below through a
  reversal is named `dropped_below_threshold`, not quietly
  unreportable.
- Tax profiles (W-9 / W-8BEN / W-8BEN-E) store only the TIN's
  last four digits; a full TIN is rejected. Missing profile,
  missing TIN, an expired W-8, or a backup-withholding (B-) notice
  each name a withholding reason, and the summary estimates backup
  withholding at the policy rate (default 24%).
- Issuing a report freezes a versioned snapshot. Payouts recorded
  afterwards surface as `pendingCorrectionMinor`; issuing again
  creates a corrected version that supersedes the previous one and
  names the delta. `annualCsv(year)` exports the year's summaries
  for the filing pipeline.

```ts
import { ContributorTaxReporting } from "@toniadreal/dataquest-task-lifecycle";

const tax = new ContributorTaxReporting();
tax.recordProfile({ contributorId: "alice", legalName: "Alice Example",
  formType: "W-9", tinLast4: "6789", country: "US",
  certifiedAt: "2026-01-15T00:00:00.000Z" });
tax.recordPayout({ payoutId: "p1", contributorId: "alice",
  category: "task_payout", amountMinor: 80_000, currency: "USD",
  paidAt: "2026-03-01T00:00:00.000Z" });
tax.summary("alice", 2026, "USD");
// status "reportable", netReportableMinor 80000,
// thresholdCrossedAt "2026-03-01T00:00:00.000Z"
const v1 = tax.issueReport("alice", 2026, "USD", "2027-01-15T00:00:00.000Z");
```

Honest boundary: the threshold, withholding rate, and form
validity are sample policy defaults mirroring common US practice,
not tax advice and not a filing. Ids are caller-declared, not
authentication, and state is in-process.

## Gold-standard quality control

`GoldStandardQc` mixes known-answer (gold) tasks blind into
contributor queues and gates continued assignment on blind accuracy,
complementing the consensus weighting above: consensus downweights a
weak rater, the gold gate pauses assignment entirely. Consensus alone
can be gamed by collusion or shared misunderstanding; gold items
cannot, because the answer is known before the contributor sees the
task.

- `planQueue` interleaves gold items evenly at the policy ratio
  (default 10%, one gold per nine regular tasks), with a
  per-contributor deficit carry so small queues honor the ratio over
  time instead of overshooting it. The contributor view carries only
  an assignment id and a task id: no gold flag, no expected answer.
  A gold item is never assigned twice to the same contributor, and
  planning fails atomically with `INSUFFICIENT_GOLD_POOL` when the
  unused pool cannot cover the ratio.
- Accuracy is computed over the most recent `windowSize` gold
  attempts (default 20). Below `minGoldAttempts` (default 5) the
  status is the named `INSUFFICIENT_GOLD` with a null accuracy; no
  score is fabricated from a handful of items. Accuracy exactly at
  the threshold (default 0.8) passes; below it the contributor is
  paused with `GOLD_ACCURACY_BELOW_GATE` and `planQueue` refuses new
  work. The gold gate is checked before reputation or consensus
  considerations: a paused contributor receives no queue regardless
  of reputation.
- A paused contributor may appeal. Reinstatement opens a fresh
  measurement epoch (assignable on probation, accuracy re-earned from
  zero); upholding keeps the pause in force. Submission receipts and
  the audit trail record outcomes only; the expected answer never
  appears in any contributor- or operator-facing surface.

```ts
import { GoldStandardQc } from "@toniadreal/dataquest-task-lifecycle";

const qc = new GoldStandardQc();
qc.registerGoldItem({ itemId: "gold-1", expectedAnswer: "cat" });
const plan = qc.planQueue("alice", regularTaskIds); // 18 tasks -> 2 gold, blind
qc.submitAnswer(plan.assignments[0].assignmentId, "alice", "cat");
qc.assessment("alice");
// { status: "insufficient_gold", reason: "INSUFFICIENT_GOLD", accuracy: null, ... }
```

Honest boundary: gold items and expected answers are caller-supplied;
this module generates no annotation content and cannot judge whether
a gold answer is itself correct. Answer comparison is exact after
trimming whitespace (case-sensitive), which suits label-style tasks,
not free text. Contributor ids are caller-declared, not
authentication, and state is in-process.

## Agent task harness

`AgentTaskQueue` is the durable execution layer for agent subtasks, built
for agent harnesses that fan work out to workers (tool calls, sub-agents,
background jobs) and must survive crashes without executing anything
twice. The division of labor with the lifecycle above: `TaskLifecycle`
decides whether a business result is acceptable (review, payout,
dispute); the harness decides who runs what, when, and how often. A
completed agent result feeds back into the lifecycle as a `SUBMIT` (see
the worked example below), and a dead-lettered agent task is the queue
of work that needs a human, not a lifecycle state.

```ts
import { AgentTaskQueue } from "@toniadreal/dataquest-task-lifecycle";

const queue = new AgentTaskQueue({ maxAttempts: 3, backoffMs: 1_000 });

// The idempotency key names one execution: re-enqueueing it returns the
// existing task instead of running the work twice.
const { record } = queue.enqueue({
  idempotencyKey: "capture:task-42",
  payload: { tool: "capture", taskId: "task-42" },
});

const leased = queue.lease("worker-a"); // undefined when nothing is leasable
if (leased !== undefined) {
  queue.heartbeat(record.id, leased.lease.leaseId); // extend while working
  queue.complete(record.id, leased.lease.leaseId, { captured: ["row-1"] });
}

// Persist the append-only log wherever you keep durable state, and
// rebuild the queue after a restart by replaying it:
const recovered = AgentTaskQueue.fromLog(queue.exportLog());
```

How the pieces behave:

- **Leases and heartbeats.** `lease(workerId)` grants the available
  task with the highest effective priority (base `priority` plus its
  aging bonus; ties break by enqueue order) under a
  lease that expires after `leaseMs` (default 30s). `heartbeat` extends
  a live lease by the same length. An expired lease is reclaimable by
  the next `lease` call — the new grant supersedes the old one, counts
  as the next attempt, and the old worker's late `complete`/`fail`/
  `heartbeat` throws `AgentTaskError` with code `LEASE_LOST` and stores
  nothing. There is no background reaper; expiry is judged by the
  injected clock at call time.
- **Idempotent execution.** `enqueue` deduplicates on the idempotency
  key: the same key with the same payload (compared as canonical JSON,
  so key order does not matter) returns the existing record with
  `deduplicated: true` and appends no log entry; the same key with a
  different payload throws `IDEMPOTENCY_CONFLICT`. Completion is
  idempotent per task: completing an already-completed task replays
  the stored result with `deduplicated: true`, so a worker that crashes
  after completing but before acknowledging can safely retry. The first
  valid completion wins.
- **Retries and dead letters.** `fail` returns the task to pending with
  an exponential-backoff delay of `backoffMs * 2^(attempt-1)` (capped
  at `maxBackoffMs`, default 60s) — the same schedule the payout outbox
  retry runner uses. The task is leasable again exactly at the boundary
  instant. Once `attempts` reaches `maxAttempts` (default 3, per-task
  override at enqueue), the task dead-letters: `deadLetters()` lists
  it with its `lastError` for human handling, and it is never leased
  again.
- **Crash recovery.** Every state change appends one entry to a JSONL
  log (`enqueue`/`approval`/`lease`/`heartbeat`/`complete`/`fail`, `seq` from 1
  with no gaps). `fromLog` replays it deterministically — replay reads
  no clock; every instant comes from the entries. A crash can leave
  the final line half-written: an unparseable final line is dropped
  and counted by `parseAgentTaskLog` (`droppedTailLines`), while
  corruption anywhere else — or a final line that parses but is not a
  valid entry — throws `LOG_CORRUPT` naming the line. For long logs,
  `exportSnapshot()` folds the state at `lastSeq`, and
  `recoverFromSnapshotAndLog(snapshot, logText)` replays only the
  tail; the log may be the full history or just the tail.
- **Worked crash example.** A worker leases `capture:task-42`, captures
  two rows, and the process dies after the `complete` entry is appended
  but before the caller sees the result. On restart, `fromLog` rebuilds
  the task as completed with its result; the caller reads the result
  and dispatches `SUBMIT` on the lifecycle task. If the process instead
  dies mid-append, the truncated `complete` line is dropped, the task
  replays as leased, its lease expires, another worker reclaims it, and
  the idempotency key guarantees the capture still executes to a single
  recorded completion.

- **Human approval gate.** A task enqueued with `valueTier: "high"`
  (or `requiresApproval: true` on any tier) starts in
  `awaiting_approval` and is never leased until a human decision is
  recorded. `approve(taskId, { approver, reason })` releases it to
  normal execution; `reject(taskId, { approver, reason })` is
  terminal — never leased, never retried. A gate left undecided past
  its deadline (`approvalTimeoutMs`, default 24h, per-task override)
  auto-rejects: `expireApprovals()` sweeps explicitly, and `lease()`
  plus any late decision attempt sweep lazily (a late `approve`
  records the timeout rejection and throws `APPROVAL_EXPIRED`).
  `stats()` counts `awaitingApproval` and `rejected` separately, and
  `awaitingApprovals()` lists the paused work. Every decision —
  approve, reject, timeout — is appended to a hash-chained audit log
  (`approvalAudit()`, verified by `verifyApprovalAuditChain`): each
  entry links to the previous entry's SHA-256 hash (genesis
  `"GENESIS"`), or HMAC-SHA256 when the queue is constructed with an
  `auditSecret`. The chain is replayed from the JSONL log and folded
  into snapshots, and a rewritten decision fails recovery closed.
  Honest boundary: approver identities are caller-declared strings,
  not authentication — the chain proves recorded decisions were not
  rewritten after the fact, not who actually made them. The unkeyed
  chain catches edits made without recomputing hashes; the keyed
  chain also stops a full-log rewrite by anyone without the secret.

- **Priority aging (queue fairness).** Each task declares a base
  `priority` at enqueue (integer, default 0; higher leases first,
  equal effective priority leases in enqueue order). A waiting task's
  effective priority rises by one point per
  `priorityAgingIntervalMs` waited since it became leasable (default
  60s per point, `0` disables aging), capped at
  `maxPriorityAgingBonus` (default 10), so a low-priority task
  cannot be starved forever by newer high-priority work whose gap
  fits inside the cap. Aging never bypasses the other gates: time
  in the approval gate and in retry backoff does not age a task
  (aging starts when it becomes leasable), and an expired lease
  ages from its expiry while reclaimable. `effectivePriority(id)`
  reads one task's current effective priority, and
  `schedulingStats()` reports the leasable count, the longest
  current wait, and the aged-task / total / max aging bonuses.
  Priority survives log replay and snapshots; logs written before
  priority existed read as priority 0. Honest boundaries: this is
  in-process, logical-clock scheduling, not a distributed fair
  queue, and a priority gap larger than the aging cap can still
  starve the lower task — size the cap above the gaps you must
  bridge.

Worked starvation example — a priority-0 task waits five minutes,
then leases ahead of a fresh priority-5 task on the FIFO tie-break:

```ts
let at = 0;
const queue = new AgentTaskQueue({ now: () => at, priorityAgingIntervalMs: 60_000 });
queue.enqueue({ id: "low", idempotencyKey: "low", payload: null, priority: 0 });
at += 5 * 60_000;
queue.enqueue({ id: "high", idempotencyKey: "high", payload: null, priority: 5 });
queue.effectivePriority("low"); // 5 (0 + 5 aging points)
queue.schedulingStats();
// { leasable: 2, longestWaitMs: 300000, agedTasks: 1, totalAgingBonus: 5, maxAgingBonus: 5 }
queue.lease("worker-a")?.record.id; // "low" — tie at 5, enqueued first
```

Worked approval example — a high-value payout pauses, is approved,
and executes; a second one is rejected and never runs:

```ts
const queue = new AgentTaskQueue({ approvalTimeoutMs: 3_600_000 });

const payout = queue.enqueue({
  idempotencyKey: "pay:invoice-9",
  payload: { tool: "pay", amount: 9_900 },
  valueTier: "high", // requiresApproval defaults to true
}).record;
queue.lease("worker-a"); // undefined — the gate holds the task

queue.approve(payout.id, { approver: "ops-lead", reason: "invoice verified" });
const leased = queue.lease("worker-a"); // now leasable
queue.complete(payout.id, leased!.lease.leaseId, { paid: true });

const dubious = queue.enqueue({
  idempotencyKey: "pay:invoice-10",
  payload: { tool: "pay", amount: 9_900 },
  valueTier: "high",
}).record;
queue.reject(dubious.id, { approver: "risk", reason: "duplicate invoice" });
queue.stats(); // { ..., awaitingApproval: 0, rejected: 1 }
verifyApprovalAuditChain(queue.approvalAudit()); // { valid: true, entries: 2 }
```

Options (`AgentTaskQueueOptions`, all validated at construction;
non-JSON payloads/results, unknown ids, and a clock that reads
non-finite values fail closed with named `AgentTaskError` codes):

| Option | Default | Meaning |
| --- | --- | --- |
| `now` | `Date.now` | Millisecond clock; must read finite numbers |
| `maxAttempts` | `3` | Attempts before dead-lettering (per-task override at enqueue) |
| `backoffMs` | `1000` | Base retry delay; attempt n waits `backoffMs * 2^(n-1)` |
| `maxBackoffMs` | `60000` | Cap on the retry delay |
| `leaseMs` | `30000` | Lease length; per-lease override via `lease(workerId, { leaseMs })` |
| `approvalTimeoutMs` | `86400000` | Approval-gate deadline before auto-rejection; per-task override at enqueue |
| `auditSecret` | — | Keys the approval audit chain with HMAC-SHA256; replaying a keyed log needs the same secret |
| `priorityAgingIntervalMs` | `60000` | Waiting time per +1 aging point; `0` disables aging |
| `maxPriorityAgingBonus` | `10` | Cap on the aging bonus added to a task's base `priority` |

Honest boundaries: single-process and storage-agnostic — the queue
keeps in-memory indexes rebuilt from the log, and two live instances
must not share one log (there is no cross-process locking). Payloads
and results must be JSON values; anything else is rejected rather than
silently dropped. Returned records are detached copies.

## Property-based fuzz testing

Beyond the hand-written suites, a seeded property fuzz harness
(`src/fuzz.ts`, backlog #1839) drives the state machine with
generated event sequences — legal and illegal events mixed, logical
time advances, and duplicate deliveries under idempotency keys —
and re-derives the expected state from the audit history after
every step:

- the recorded history is a walk over an **independent oracle copy**
  of the transition table (not read from `transitionTable()`), so a
  relaxed transition guard cannot silently re-define legality;
- seq numbers are contiguous, from/to links continuous, timestamps
  canonical and non-decreasing, and the hash chain verifies;
- a rejected dispatch mutates nothing, an accepted dispatch appends
  exactly one entry, and a duplicate delivery under a consumed
  idempotency key is an exact no-op;
- money is conserved in integer minor units: the quote, cumulative
  installments plus final payment, split sums, and `remainingOwed`
  all agree with an independent recomputation over the history;
- resubmit/dispute/visit budget counters never exceed their budgets
  and never move backwards; time alone never moves a task; and
  every task rebuilds identically from its history (`fromHistory`)
  and from a JSON snapshot round-trip.

Generation and execution read no wall clock — every dispatch
carries an explicit `at` from a logical clock — so a seed always
produces the same step table, the same report, and the same
failure. A failure throws `FuzzInvariantError` with the seed, the
step index, and the step prefix that reproduces it;
`shrinkFuzzSteps` greedily removes steps while the failure persists
to minimise the reproduction. The harness is exported
(`runFuzz`, `runFuzzSeeds`, `generateFuzzSteps`, `replayFuzzSteps`,
`checkFuzzInvariants`, `shrinkFuzzSteps`) and runnable:

```sh
npm run fuzz              # default seed set: 20 seeds x 240 steps
npm run fuzz -- --long    # long run: 200 seeds x 400 steps
npm run fuzz -- --seeds 1839,42 --steps 300 --json
```

Measured coverage (2026-12-21): the default set runs 4,800 steps
over 645 tasks — 2,576 accepted, 1,770 rejected (invalid-transition
1,533, seq-conflict 220, budget 15, settlement-gate 2), 1,650
illegal attempts, 408 duplicate deliveries (63 idempotent no-ops),
391 time advances — covering all 14 states, all 24 transition
edges, and all four terminal states. The long run
(`--long`, 80,000 steps over 9,606 tasks, 80,000 invariant checks,
~7 s) passes with the same full coverage and a maximum history
length of 22.

Honest boundary: this is in-process, model-level fuzzing of one
task at a time. It does not fuzz concurrent dispatchers racing on
one instance, persistence-layer corruption, or wall-clock SLA
behaviour.

## Reproducibility

`npm test` runs 2953 tests covering the happy path, the agent task
harness (worker leases and heartbeats, priority aging against
starvation, idempotent execution, backoff
retries and dead letters, the human approval gate with its
hash-chained decision audit, JSONL log replay with half-written-tail
tolerance, and snapshot-plus-tail recovery), reject→resubmit
(including the RESUBMIT retry budget: budget enforcement, invalid
budgets, and snapshot round-trips that preserve the budget and used
count), the DISPUTE appeal budget (`maxDisputes`: budget enforcement,
exhaustion-before-append semantics, invalid-budget rejection, snapshot
round-trips that preserve the budget and used count, `fromHistory`
re-attachment, and independence from the RESUBMIT budget), the per-state
visit budget (`maxVisitsByState`: total-visit counting including the
initial visit, state-based (not event-based) blocking, check ordering
after transition/RBAC/event budgets, snapshot round-trips that preserve
the budget and used count, `fromHistory` re-attachment, and
malformed-envelope rejection), the budget-usage read-only API
(`resubmitCount` / `disputeCount` / `visitCount(state)`: counts stepping
with dispatch, agreement with the exhausted-error numbers, snapshot and
`fromHistory` survival, unknown-state rejection for `visitCount`,
read purity, and the CLI demo's budget-used branch: used counts stepping
0 / 0 / 0 to 1 / 1 / 2 with used + remaining equal to the budget at every
checkpoint, and the unbudgeted control still counting its CAPTURING
visit) and the budget-remaining read-only API
(`remainingResubmits` / `remainingDisputes` / `remainingVisits(state)`:
remaining values stepping down to 0 exactly at the blocking point,
agreement with the exhausted-error numbers, `Infinity` with no budget
configured, a 0 budget reading 0 from the start, an already-spent
budget of 1 for a passed-through state, unknown-state rejection for
`remainingVisits`, and snapshot and `fromHistory` survival),
dispute→arbitration (both outcomes, plus event-level RBAC: moderator-only
arbitration, partial policies, exact actor matching, and policy
persistence round-trips), abandonment, expiration, SLA
deadlines and overdue checks (including the `system`-actor attribution
the two watchdog executors share), JSON snapshot persistence
(round-trip, detached copies, rejection of 18 malformed-snapshot
shapes, and the snapshot schema-version gate: `v: 1` always written,
legacy snapshots without `v` still accepted, any other `v` rejected
before structural checks, plus fail-closed unknown-field rejection at
both the snapshot and history-entry level), event-sourced replay (golden paths, input detachment, and 10
malformed-history shapes), invalid transitions, terminal-state
locking, the seeded property fuzz harness (default seed set with
full 14-state / 24-edge coverage, deterministic replay, injected
illegal-transition / split-sum / hash-chain tampering caught by
name, failure repro shrinking, CLI exit codes), the
README-diagram sync guard, the `npm run diagram` CLI
output, audit-history integrity (seq increment, from/to chain continuity,
canonical ISO timestamps, no partial entry on failed dispatch,
dispatch actor/note input validation (non-empty actor, `MAX_NOTE_LENGTH`
note cap, rejection of oversized/untrusted entries, no-trace fail-fast),
injected dispatch timestamp (`at`:
canonical ISO-8601, non-decreasing vs. the previous entry, fail-fast
before the transition check), runtime
freeze of the returned history), dispatch subscription hooks (order,
unsubscribe, listener-error isolation, frozen detached entries,
in-memory-only semantics, plus the optional `onError` observability hook:
context delivery, peer isolation preserved, throwing `onError`
containment, unsubscribe semantics, invalid-option fail-fast), stale-task watchdog screening (`staleTasks`:
dwell budgets per state, terminal/history-less exclusion, invalid-budget
fail-fast, purity), the stale-task watchdog executor (`actOnStaleTasks`:
mixed-batch per-task outcomes with the default ABANDON action,
unactionable stale tasks never blocking the batch, failed tasks
untouched, custom notify-only and throwing actions isolated per task,
fail-fast validation of the budget/`now`/action before any action runs,
dry-run rehearsal (`{ dryRun: true }`: same stale set, zero action
calls, `wouldAct` answering "selected" only, illegal options and a
bad `at` pin failing fast, zero subscription notifications),
injectable `now`, auditable `actor: "system"` dispatch with an intact
hash chain), and per-edge agreement between the rendered
diagram and `transition()`. Settlement payout references are covered too
(`payoutRef` verbatim recording, empty/non-string rejection fail-fast
before any mutation, `toJSON`/`fromJSON`/`fromHistory` round-trip
preservation, malformed-ref snapshot rejection, the no-ref
PAYOUT_COMPLETE advisory path, and the `requirePayoutRef` opt-in
enforcement: gate-on-PAYOUT_COMPLETE-only, non-boolean rejection at
construction, failed-dispatch key non-consumption, in-memory-only
switch semantics with `fromHistory` re-attachment), and the
`requirePayoutAmount` opt-in enforcement (same gate shape, plus a
0-amount pass and invalid-amount shape errors ahead of the gate), and settlement reconciliation screening
(`unreconciledPayouts`: mixed PAID batches, request-only refs not
reconciling, ref-without-amount now unreconciled with a 0-amount pass,
empty-input and purity, snapshot-rehydrated tasks), and
dispatch idempotency keys (duplicate no-op without transition validation,
per-task global keys, failed-dispatch key non-consumption, shape
validation, snapshot persistence: non-empty-only envelope field,
strict rehydration validation with dedupe, `fromHistory` re-attachment,
failed keys never persisted, seq-continuity), the optimistic
concurrency guard (`expectedSeq`: matching-seq advance, seq 0 on an
empty history, stale and ahead conflicts leaving state, history,
the idempotency-key set, and listeners untouched, non-integer /
negative / non-number rejection, check-first ordering ahead of
option validation, the idempotency dedupe, and transition legality,
conflict-then-fresh-retry, and unchanged behavior when the option is
omitted), payout amounts
(dispatch-time finite/≥0 validation with fail-fast semantics, verbatim
recording on the entry, toJSON/fromJSON round-trips, malformed-amount
snapshot rejection, hash-chain commitment, `totalPaidOut`: per-PAID-task
sums, unrecorded amounts as 0, non-PAID exclusion, cent-rounded totals,
purity), quoted amounts (`quotedAmount`: same dispatch-time finite/≥0
validation and fail-fast semantics, verbatim recording on the ACCEPT
entry, toJSON/fromJSON and NDJSON round-trips, malformed-quote snapshot
rejection, hash-chain commitment with legacy canonical bytes unchanged,
`payoutMismatch`: underpaid negative delta / overpaid positive delta,
exact-settlement and missing-amount and non-PAID undefined, and
`mismatchedPayouts` mixed-batch screening with purity, plus
`totalQuoted`: per-PAID-task last-ACCEPT sums, quoteless-ACCEPT as 0,
non-PAID exclusion, non-ACCEPT quote ignored, second-ACCEPT
impossibility pinning last-wins by construction, legacy-giant and
accumulation-only overflow fail-fast, batch-gap identity against
`totalPaidOut` and the per-task deltas plus its quoteless-settled
boundary (demo-batch deviation, multi-quoteless sum, all-quoteless
negated settled total, no-payout-amount quoteless case, empty batch,
non-PAID exclusion), cent-exact multi-task sums,
and purity with rehydrated tasks, and the payout
webhook carrying the same derived quote (`quotedAmount`: canonical
(sorted) key order — after `payoutRef` —, signature-covered with tamper
rejection, whole-key omission when the last ACCEPT entry is quoteless,
zero quote not omitted, and last-ACCEPT-wins cross-checked against
`payoutMismatch` on the same histories)), and the batch settlement
summary (`summarizeTaskSettlements`: demo-batch numbers pinned in
integer minor units, empty batch all zeros, two-unquoted deviation
split, all-quoted gap identity against the per-task deltas, non-PAID
exclusion, minor-unit integer-ness on a 0.1 + 0.2 batch, quote
without a recorded payout neither mismatched nor unquoted,
exact-settlement non-mismatch, legacy-giant and
accumulation-only overflow fail-fast, and purity), and the
settlement summary shape check (per-field shape, gap identity,
and the four count/amount consistencies — `paid <= tasks`,
`mismatched <= paid`, `unquotedPaid <= paid`,
`unquotedPaidTotal <= paidTotal` — rejected at all four
render/parse entry points, boundary equalities still accepted),
and the keyed settlement summary JSON (`auditSecret`: keyed
round-trip and byte-identical re-render, envelope shape and
64-hex MAC, wrong/missing-secret rejection, both forms never
accepting each other, summary/MAC/version/unknown-field tamper
rejection, string/Buffer secret interchangeability, canonical
MAC over a reordered document, valid-MAC-but-malformed-summary
shape error, unkeyed regression, empty/mistyped-secret
configuration errors, and snapshot secrecy — the secret never
enters the rendered text), and the tamper-evident settlement
report envelope guarantees (the MAC golden over the literal
canonical bytes, render key-order independence, per-field and
arithmetic-consistent forgery rejection, a re-MAC under a guessed
secret, pretty-printed and envelope-reordered verification,
numeric version spellings, overlong/non-hex/non-string MAC format
rejection, truncated-then-padded mismatch, valid-MAC null and
nested-figure shape errors, non-finite canonicalization refusal,
empty-`Buffer` configuration errors, secret-encoding absence, and
render snapshotting),
and the audit-history
SHA-256 hash chain (`verifyHistoryChain`: genesis linkage, tamper/deletion/
reorder/forgery detection, legacy pass-through, mixed-history rejection,
parseHistory/replay enforcement, NDJSON round-trip chain preservation,
legacy snapshot re-chaining on rehydration), and the keyed HMAC audit
chain (`auditSecret`: correct-secret verification, wrong/missing-secret
rejection, unkeyed-with-secret rejection — fail-closed both ways,
identical string/Buffer chains, caller-Buffer mutation defense,
empty/invalid secret construction errors, wrong-key full-log-rewrite
forgery detection, snapshot secrecy — the secret never enters
`toJSON()` — keyed `fromJSON`/`fromHistory` re-attachment and
continued dispatch, legacy snapshot keyed re-chaining, and keyed NDJSON
round-trips), and the overdue-expiry
watchdog executor (`expireOverdueTasks`: mixed-batch per-task outcomes,
unexpirable tasks classified `unexpirable: true` with no error instead
of failing, the `stuckTasks` selector partitioning the overdue set,
failed tasks untouched, auditable dispatch appends with an unbroken
hash chain), and
documentation-shape coverage (the README claims about history-entry
fields and the snapshot shape are verified against `TaskHistoryEntry`
and `TaskSnapshot` in `src/taskLifecycle.ts`; no behavior changed in
this release), and payout webhook freshness (the opt-in `maxAgeMs`
replay window on `verifyPayoutWebhook`: fresh/stale payloads, the
inclusive boundary and `maxAgeMs: 0`, future-timestamp tolerance,
illegal-window configuration errors, signature-before-freshness
ordering, fail-closed unparseable `at`, and legacy signature-only
behavior when the option is omitted), and payout webhook future skew
(the opt-in `maxFutureSkewMs` future-timestamp bound on
`verifyPayoutWebhook`: far-future rejection for object and string
bodies, in-window and inclusive-boundary passes including
`maxFutureSkewMs: 0`, legacy far-future acceptance when the option is
omitted, illegal-skew configuration errors,
signature-before-timestamp ordering, and the two-sided
`maxAgeMs` + `maxFutureSkewMs` window), and payout webhook secret
rotation (the `secrets` candidate list on `verifyPayoutWebhook`:
new-secret and old-secret acceptance inside the rotation window,
unrelated-secret failure, positional/`secrets` mutual-exclusion and
empty-candidate configuration errors, Buffer candidates,
malformed-signature fail-closed behavior, and `maxAgeMs` freshness
still enforced after a rotation match), and payout webhook
multi-endpoint fan-out (`deliverPayoutWebhookToMany`: per-endpoint
secrets with cross-secret verification failure, one shared `eventId`
across endpoints, input-ordered results with aggregate counts,
single-endpoint equivalence with `deliverPayoutWebhook`, per-endpoint
retry counting and `maxAttempts`/`fetchImpl` overrides, an invalid-URL
or network-error endpoint failing only itself, and empty-endpoints /
invalid-global-option configuration errors thrown before any request),
and payout webhook batch building (`buildPayoutWebhooks`: mixed
PAID/non-PAID batches with input-ordered per-task results, a bad item
first never blocking later items, distinct per-task `eventId`s under
a shared `now` with each webhook verifying under the batch secret,
empty-secret and invalid-shared-option configuration errors thrown
for the whole batch, and one-item equivalence with
`buildPayoutWebhook`),
and payout webhook receiver deduplication (`PayoutEventDedupe`:
first-sighting `false` / duplicate `true` semantics, TTL expiry with
an age of exactly `ttlMs` counting as unseen, duplicate hits not
extending the window, capacity eviction — expired entries reclaimed
before LRU eviction and hits refreshing recency — injectable-clock
deterministic double-runs, illegal-configuration and
empty/non-string-`eventId` rejection, `size`/`stats()` observability
with detached snapshots, `clear()`, per-instance isolation, and
snapshot export/restore: live-only detached exports, restored ids
still deduping with TTLs counted from the original first-seen time,
strict malformed-snapshot rejection, expired entries dropped at
load, over-capacity loads evicting the oldest `seenAtMs` first, and
counters restarting at zero).
No network, no randomness in assertions.

## Benchmarks

`npm run bench` measures locally-observed throughput for the one hundred sixty-two hot
paths (3000 timed iterations per op after 200 warmup, printing the Node
version and CPU): hash-chained `dispatch`, dispatch
idempotency dedupe (`dispatch` with a pinned
`idempotencyKey` — one keyed dispatch plus its same-key
duplicate on a fresh task), dispatch payout-reference
enforcement (`dispatch` with `requirePayoutRef: true` —
one with-reference `PAYOUT_COMPLETE` on a fresh task
driven to `PAYOUT_PENDING`), dispatch actor-attribution
enforcement (`dispatch` with `requireActor: true` — one
with-actor `PAYOUT_COMPLETE` on a fresh task driven to
`PAYOUT_PENDING`), dispatch optimistic-concurrency
guard (`dispatch` with `expectedSeq` — one guarded
`START_CAPTURE` on a fresh task driven to a pinned
2-entry history), dispatch dispute budget
(`dispatch` with `maxDisputes` — one budgeted `DISPUTE`
on a fresh task driven to a pinned 6-entry history in
`REJECTED`), dispatch retry budget
(`dispatch` with `maxResubmits` — one budgeted
`RESUBMIT` on a fresh task driven to a pinned 6-entry
history in `REJECTED`), dispatch state-visit budget
(`dispatch` with `maxVisitsByState` — one budgeted
`RESUBMIT` into `CAPTURING` on a fresh task driven to a
pinned 6-entry history in `REJECTED`, the second of 2
budgeted visits), arbitration dispatch
(`dispatchArbitration` approve / reject / split — one ruling on a
fresh task driven to a pinned 7-entry DISPUTED history under a
fixed 5-of-5 plain quorum, the rebuild cost inside the timed
region, self-checked per iteration for the verdict, the
exactly-one-entry history growth, and the ruling entry's
event / from / to / timestamp / actor / evidence — the split row
additionally pins the ruling entry's 70/30 splitCents (8750/3750
of the 125 quote) and the whole history's hash chain, paying one
full chain re-verification per iteration — with a
below-threshold refusal and a missing/wrong-sum split refusal
pinned once outside the timed loop —
this port writes no quorum note onto the audit entry, unlike
its escrow twin, so the rows pin the caller-supplied evidence
instead; a fourth arbitration row runs the same approve ruling
under the verified-only gate (`requireVerifiedApprovals: true`)
over a mixed 7-signer quorum — five pre-signed Ed25519 votes and
two plain claims, so the plain count reads 7/5 while the verified
count reads exactly 5/5 — self-checked per iteration for both
counts and the verified signer order plus the same ruling pins,
with a verified-short twin (four verified, plain still 6/5)
pinned once outside the timed loop to the exact verified-quorum
error and the same twin pinned to pass the plain gate; a fifth
arbitration row times the pure split arithmetic
(`settleArbitrationSplitCents` over the #1541 golden 70/30 split —
gross 10630, worker 7441, refund 3189, balanced — one call per op,
self-checked per iteration for every field plus the conservation
identity, with the 100/0, 0/100, and zero-gross boundary divisions
and the over-gross refusal pinned once outside the timed loop), quorum threshold formation (`createQuorum` +
`approveSigned` — one 5-of-5 threshold formed from five
pre-signed Ed25519 votes under a fixed clock, the keys and
signatures minted once at module load so the timed region pays
only the build plus five verifications, self-checked per
iteration for the verified count and vote order, with a
four-vote quorum and a foreign-context signature pinned once
outside the timed loop), event-sourced
`replay`/`fromHistory`/`stateAt`/`stateAtFromHistory`, `verifyHistoryChain`, keyed hash-chain
verification (`verifyHistoryChain` with `auditSecret`), payout webhook
build/verify, payout webhook secret-rotation verification
(`verifyPayoutWebhook` with `{ secrets: [new, old] }`), payout webhook
maxAgeMs freshness-window verification
(`verifyPayoutWebhook` with `{ maxAgeMs, now }`), payout webhook
maxFutureSkewMs future-skew verification
(`verifyPayoutWebhook` with `{ maxFutureSkewMs, now }`), payout webhook
secrets-rotation x maxFutureSkewMs combination verification
(`verifyPayoutWebhook` with `{ secrets: [new, old], maxFutureSkewMs, now }`
— the old-signed payload inside the future-skew window, so every pass
pays one failed HMAC trial before the match and then the freshness
gate), payout webhook verify x dedupe receiver flow
(`verifyPayoutWebhook` then `PayoutEventDedupe.checkAndRecord` — one
measured op per receiver pass: a first sighting, its redelivery
duplicate, and a tampered-body rejection whose claimed id still
records as first-seen afterwards), payout webhook freshness x
dedupe receiver flow (`verifyPayoutWebhook` under the two-sided
freshness window `{ maxAgeMs, maxFutureSkewMs, now }` then
`PayoutEventDedupe.checkAndRecord` — one measured op per receiver
pass: an in-window first sighting, its redelivery duplicate, and
an over-age rejection (1 ms past `maxAgeMs`) whose claimed id
still records as first-seen afterwards), payout webhook strict
verification (`verifyPayoutWebhookStrict` over the fixed signed
webhook at the fixed signing clock — the recommended receiver path
with all three gates on by default, the 5-minute `maxAgeMs`, the
60-second `maxFutureSkewMs`, and `requireEventId`, so the row
measures the three default-value parses plus the gates on top of
the signature-only verify — checked exactly true on every
iteration, with a payload 1 ms past the strict 5-minute window
pinned to false once outside the timed loop), payout webhook strict
future-skew guard (`verifyPayoutWebhookStrict` over the same fixed
signed webhook with the injected clock 30 seconds before the payload
`at`, so the payload sits 30 seconds in the future inside the strict
default 60-second `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS` guard —
the future-side twin of the strict row, the future-skew gate binding
while all three defaults still resolve per call — checked exactly
true on every iteration, with a clock 1 ms before the boundary pinned
to false while the signature still verifies under the legacy verifier
and a clock exactly at the boundary pinned to true, both once outside
the timed loop), payout webhook Ed25519
verification (`verifyPayoutWebhook` over one fixed Ed25519-signed
webhook — one direct `publicKey` verification plus one `keyResolver`
lookup verification per pass, keys derived once at module load from a
pinned 32-byte seed, checked exactly true on every iteration, with an
unknown keyId, a wrong public key, and a tampered body pinned to false
once outside the timed loop), payout webhook Ed25519 building
(`buildPayoutWebhook` with the `signingKey` over the same fixed paid
task / timestamp / eventId as the verify row — one timed pass is one
signing plus one `verifyPayoutWebhook` under the public key, the
signature checked byte-identical to the fixture's, with the `ed25519=`
prefix and the pinned keyId, on every iteration, so the row is a
build-plus-verify cost, not a pure signing cost, with a wrong-key build
pinned to fail verification once outside the timed loop), NDJSON
history export/import (`historyToNdjson` /
`historyFromNdjson`, whose import path interleaves per-line parsing
with a full hash-chain re-verification), plus the keyed NDJSON
round-trip row (`historyToNdjson` -> `historyFromNdjson` under the
pinned audit secret — one timed pass exports the same 8-entry
keyed history and imports it back, self-checked per iteration for
the byte-identical re-export and the re-verified HMAC chain, with
wrong-secret, unkeyed, and tampered-line imports pinned to reject
once outside the timed loop, and the secret never appearing in the
NDJSON text), payout reconciliation
screening (`mismatchedPayouts` / `unreconciledPayouts` / `totalPaidOut` /
`totalQuoted` / `totalRemainingOwed` / `summarizeTaskSettlements` over a batch of tasks, plus the
per-task predicate `isSettlementComplete` on its own row — one complete
PAID task and two controls, a PAID task whose completion entry carries a
payoutRef but no payoutAmount and a non-PAID task carrying a quote, one
timed pass is three calls self-checked per iteration for the true /
false / false verdicts, plus the per-task balance reader `remainingOwed`
on its own row — one task per shape it distinguishes (an exactly-settled
task, a partially-settled task, a quoted-but-unpaid task, and a settled
task that was never quoted), one timed pass is four calls self-checked
per iteration for the two hand-computed balances and the two `undefined`
readings), plus the single-task settlement report `buildTaskSettlementReport`
on its own row — one task per report shape it distinguishes (an exactly-settled
task, an underpaid task, a quoted-but-unpaid APPROVED task, and an overpaid
task), one timed pass is one call rotating through the four tasks, self-checked
per iteration for all eight report fields against the hand-computed
expectations, plus the batch form of those reports as NDJSON
(`taskSettlementReportsToNdjson` / `taskSettlementReportsFromNdjson`
over the same fixed mixed batch of five results — exactly-settled,
underpaid, quoteless-paid, quoted-but-unpaid, and one failure entry —
one timed pass is one whole-batch conversion, the export self-checked
per iteration for byte-identical output and the import self-checked
per iteration for all five results against the hand-computed
expectations), plus the single-report forms of that transport on
five rows of their own — `renderTaskSettlementReportJson` /
`parseTaskSettlementReportJson` over one fixed underpaid PAID report
(quoted 100, settled 90, carrying its mismatch and payoutRef),
self-checked per iteration against the hand-written canonical JSON
text and the hand-computed report fields, the spreadsheet sibling
pair `renderTaskSettlementReportCsv` / `parseTaskSettlementReportCsv`
over that same report, self-checked per iteration against the
hand-written two-line CSV text and the hand-computed report fields,
and
`diffTaskSettlementReport` over an installment before/after pair (70
of a 100 quote landed in PAYOUT_PENDING against the closed PAID
report — state, paid, remaining, payoutRef, and complete move),
self-checked per iteration for the five changed fields, with an
identical pair pinned to `{}` outside the timed loop — summary
comparison (`diffTaskSettlementsSummaries` over two fixed summaries — one
identical pair, one four-field move) and summary text rendering
(`renderTaskSettlements` over the same fixed summary — nine lines, pinned
verbatim), summary interchange round-trips
(`renderTaskSettlementsCsv` -> `parseTaskSettlementsCsv` and
`renderTaskSettlementsJson` -> `parseTaskSettlementsJson` over the same
fixed summary — render, parse back, re-render byte-identically), NDJSON x unreconciled screening
(`historyToNdjson` -> `historyFromNdjson` ->
`TaskLifecycle.fromHistory` -> `unreconciledPayouts` over the same
12-task screening batch), payout webhook fan-out delivery
(`deliverPayoutWebhookToMany` to 4 endpoints), payout webhook
fan-out x dedupe receiver flow
(`deliverPayoutWebhookToMany` to 4 endpoints, each receiver
verifying under its own secret then
`PayoutEventDedupe.checkAndRecord` — one measured op per
fan-out pass: a fresh fan-out's 4 first sightings plus its
redelivery's 4 duplicates), payout webhook
fan-out x resubmit payoutRef x dedupe receiver flow
(`deliverPayoutWebhookToMany` to 4 endpoints for a task
rejected, resubmitted, then paid — each receiver verifying
under its own secret then
`PayoutEventDedupe.checkAndRecord` — one measured op per
fan-out pass: a fresh eventId's 4 first sightings, each copy
carrying the new PAYOUT_COMPLETE payoutRef and never the
REJECT entry's ref, plus a pre-recorded old eventId's
re-fan-out reporting 4 duplicates), payout webhook
fan-out x secrets rotation x dedupe receiver flow
(`deliverPayoutWebhookToMany` to 4 endpoints, each receiver
verifying under its own rotation candidate list `[new, old]`
then `PayoutEventDedupe.checkAndRecord` — one measured op per
fan-out pass: a fresh fan-out's 4 first sightings, its
redelivery's 4 duplicates, and a tampered copy's failed
rotation verification whose claimed id still records as
first-seen afterwards), payout webhook
fan-out x dedupe x jitterMs receiver flow
(`deliverPayoutWebhookToMany` to 4 endpoints, one endpoint on
a 500 / 500 / 200 script with call-level `jitterMs` 1000, each
receiver verifying under its own secret then
`PayoutEventDedupe.checkAndRecord` — one measured op per
fan-out pass: a jittered fan-out's 4 first sightings (the
retrying endpoint's successful delivery is a first sighting,
not a duplicate) plus its jittered redelivery's 4 duplicates), payout webhook
fan-out limits (`deliverPayoutWebhookToMany` under `maxEndpoints` /
`overallDeadlineMs` — the timed loop runs the 50 ms deadline case,
so that row's throughput is deadline-bound, not fan-out overhead),
payout webhook fan-out maxConcurrency 2
(`deliverPayoutWebhookToMany` to 4 endpoints under a `maxConcurrency`
cap of 2 — one measured op per fan-out pass: delivered 4 / failed 0,
every result `{ ok: true, attempts: 1, status: 200 }`, exactly 4 fetch
calls in endpoint order, every call body byte-identical, and the
in-flight peak exactly 2; each injected fetch settles on a 0 ms timer
tick, so the row's throughput is timer-tick-bound — two waves of two
deliveries — and the meaningful comparison is against the serial row
and the unbounded fan-out row, not the absolute rate), payout webhook
fan-out maxConcurrency 1 (the same 4-endpoint fan-out under a
`maxConcurrency` cap of 1 — one measured op per fan-out pass: the same
four deliveries with the in-flight peak exactly 1 and the fetch calls
in endpoint order, the serial fallback; outside the timed loop, an
invalid `maxConcurrency` 0 is pinned to throw the configuration error
with zero fetch calls),
payout webhook fan-out limits x dedupe receiver flow
(`deliverPayoutWebhookToMany` under `maxEndpoints` 3 over 4
endpoints, each receiver verifying under its own secret then
`PayoutEventDedupe.checkAndRecord` — one measured op per
fan-out pass: an over-cap batch that throws with zero fetch
calls and zero dedupe records, an in-limit fan-out's 4 first
sightings, plus its redelivery's 4 duplicates),
single-target
payout webhook delivery (`deliverPayoutWebhook` to 1 endpoint),
single-target Ed25519 payout webhook delivery
(`deliverPayoutWebhook` to 1 endpoint with the Ed25519-signed
webhook — the timed loop checks the result, the captured
`ed25519=` signature verifies under the pinned public key, and
the `X-Key-Id` header carries the pinned keyId),
payout webhook Retry-After cap delivery (`deliverPayoutWebhook`
with `maxRetryDelayMs` clamping a 429 `Retry-After` hint),
payout webhook AbortSignal pre-abort delivery
(`deliverPayoutWebhook` with a pre-aborted external `signal`),
payout webhook timeoutMs timeout delivery
(`deliverPayoutWebhook` with a pinned short `timeoutMs`
over a hanging injected fetch),
payout webhook jitterMs backoff delivery
(`deliverPayoutWebhook` with `jitterMs` over a 500 / 500 / 200
script — the timed loop checks the jittered sleeps land inside
[100, 1100] and [200, 1200] and the zero-jitter control sleeps
exactly [100, 200], with the exact [100, 700] spread pinned
outside the timed loop under a stubbed `Math.random` sequence),
payout webhook fan-out jitterMs backoff delivery
(`deliverPayoutWebhookToMany` to 4 endpoints, every endpoint on
the same 500 / 500 / 200 script with `jitterMs` 1000 — the timed
loop checks per-endpoint sleeps land inside [100, 1100] and
[200, 1200] and the zero-jitter control fan-out sleeps exactly
[100, 200] per endpoint, with every endpoint reporting
`{ ok: true, attempts: 3, status: 200 }`; the exact spread stays
pinned by the single-endpoint row, since concurrent endpoints
share the global `Math.random`),
payout webhook fan-out maxRetryDelayMs cap delivery
(`deliverPayoutWebhookToMany` to 4 endpoints, one endpoint on
a 429 `Retry-After: 30` script with call-level `maxRetryDelayMs`
5000 and `backoffMs` 100 — the timed loop checks the 429
endpoint reports `{ ok: true, attempts: 2, status: 200 }` with
exactly one recorded sleep of exactly 5000 ms, the three healthy
endpoints report `{ ok: true, attempts: 1, status: 200 }` with
zero sleeps, and all four bodies are byte-identical copies of the
same shared `eventId`; outside the timed loop, per-endpoint
signatures are verified under each endpoint's own secret, a
below-cap `Retry-After: 2` hint is honored exactly at 2000 ms,
and a 500 carrying a `Retry-After` header ignores the hint for
the 100 ms backoff base; sleeps are recorded, never slept),
payout webhook delivery-header verification
(`deliverPayoutWebhook` to a loopback server answering 500 then
200 — every attempt's `Idempotency-Key` and `X-Event-Id` equal
to the body `eventId`, with the captured signature pinned equal
to the build-time signature outside the timed loop, pinning both
headers outside signature coverage; the row is local-HTTP-bound,
not a measure of delivery logic overhead),
receiver-side
payout event dedupe (`PayoutEventDedupe.checkAndRecord` duplicate
hits, `PayoutEventDedupe.restore` snapshot restore,
`PayoutEventDedupe.exportSnapshot` snapshot export,
`PayoutEventDedupe.clear` window reset,
`PayoutEventDedupe.stats` observability snapshot, and
`PayoutEventDedupe.checkAndRecord` first-sighting misses with
LRU eviction, and `PayoutEventDedupe.has` read-only probe (hit /
unseen / expired rotation over a fixed capacity-3 dedupe with 2
pre-recorded ids, self-checked per iteration for the verdict, with
non-consumption and unmoved stats pinned outside the timed loop), payout webhook outbox (`PayoutWebhookOutbox.recordAttempt` failure recording, `PayoutWebhookOutbox.pending()` / `PayoutWebhookOutbox.deadLetter()` listing over a fixed 1,000-pair ledger of 700 pending and 300 dead-lettered pairs, `PayoutWebhookOutbox.acknowledge` clearing, `PayoutWebhookOutbox.exportSnapshot` export, `PayoutWebhookOutbox.restore` from the JSON-round-tripped snapshot, `PayoutWebhookOutbox.stats` read-only counts over a fixed 3-pair ledger (2 pending, 1 dead-lettered, 6 failed attempts in total), self-checked on every iteration for the hand-pinned snapshot {size: 3, pending: 2, deadLettered: 1, totalAttempts: 6}, with the pure-read shape (pending/dead-letter lists byte-identical before and after `stats()`, a mutated snapshot leaving a re-read unchanged, an empty outbox reading all zeros) and the redrive step (the dead-lettered pair back to pending, counts stepping to {size: 3, pending: 3, deadLettered: 0, totalAttempts: 3}, then three fresh failures restoring the fixture) pinned once outside the timed loop, and `PayoutWebhookOutbox.redrive` moving one dead-lettered pair (3 failures, the paid task's own webhook event) back to pending at a fixed later clock and re-delivering its signed webhook through a fake fetch that answers 200 on the first attempt, the success clearing the pair so the ledger ends pending 0, dead letter 0, with the redriven shape and the delivered body and signature pinned on every iteration, `retryPayoutWebhookOutbox` re-delivering three pending pairs (one recorded 500 failure each) through a stub that answers 500 on a pair's first re-delivery and 200 on its second, with `maxRounds: 2, backoffMs: 0, jitterMs: 0`, the summary pinned to attempted 6, acknowledged 3, still pending 0, dead letter 0, and the stub's six calls in order, on every iteration, with a `dryRun: true` rehearsal and a dead letter that is never re-delivered pinned once outside the timed loop, and `truncateOutboxError` error truncation over a fixed 3-case corpus (a short error, an exactly-at-cap error, and a 10 KB error -- one measured op truncates all three, pinning the short and at-cap pass-throughs and the 10 KB truncation to exactly 1024 characters with the `…[truncated]` marker) -- the failure ledger a payout gateway keeps for its webhooks, previously unit tests only with no throughput baseline), signed-snapshot envelopes
(`exportSignedSnapshot` / `restoreSignedSnapshot` on all three
HMAC-SHA256 signed snapshot envelopes — `PayoutEventDedupe`
#1011, `TaskLifecycle` #1018, `PayoutWebhookOutbox` #1031 — six
rows over the fixtures the unsigned snapshot rows already pin:
the dedupe exports / restores its fixed 1,000-entry snapshot
(ids `bench-restore-0000` .. `bench-restore-0999` under the fixed
restore clock), the task exports / restores the fixed BENCH-001
DRAFT -> PAID 8-entry chain, and the outbox exports / restores
its fixed 1,000-pair ledger (700 pending, 300 dead-lettered);
the restore rows run through the JSON round-tripped envelope on
every iteration — the persisted form a process reloads at startup
— and every per-iteration self-check pins the restored state
against the hand-written composition (dedupe size 1,000 with the
first / middle / last ids still duplicates, task id / state /
8-entry history entry for entry through the canonical NDJSON
serializer, outbox size / pending / dead-letter counts with their
pinned attempts / error / timestamp); outside the timed loop,
each signed envelope's snapshot is pinned byte-identical to its
unsigned snapshot, and a tampered envelope and a wrong secret are
pinned to be rejected by each `restoreSignedSnapshot` with the
MAC-mismatch error while a previously restored instance keeps its
state — this is the restart cost a gateway pays for
tamper-evident persistence, the canonical-JSON + HMAC overhead
over the unsigned snapshot rows), quorum signed-snapshot
envelopes (`exportSignedQuorumSnapshot` /
`restoreSignedQuorumSnapshot` / `diffQuorumSnapshots` — three
rows over the fixed 5-vote signed quorum: the export
re-exports from the same live quorum on every iteration and
is pinned byte-identical to the pinned envelope (the export
is deterministic under the fixed secret and expiry), the
restore runs through the JSON round-tripped envelope under
the fixed bench clock and pins the restored threshold,
signer list, approval count, verified count, and approvals
in vote order, and the diff compares the fixed 4-vote
snapshot against the fixed 5-vote snapshot and pins exactly
the fifth vote added; outside the timed loop, a tampered
envelope and a wrong secret are pinned to the MAC-mismatch
error, an expired envelope to the expiry error, an
identical diff pair to no change, and a threshold move to
`thresholdChanged`), quorum plain snapshot restore
(`restoreQuorum` — one row over the fixed 5-vote plain
snapshot: five plain `approve()` claims one second apart on a
stepped fixed clock, JSON round-tripped — the restore pins the
restored threshold, approval count, approvals in vote order,
and the 5-entry audit log with its pinned timestamps on every
iteration, and outside the timed loop the restored quorum
re-exports byte-identical to the source snapshot; the
unsigned counterpart of the signed-envelope restore row, and
the restart cost a gateway pays for plain persistence, with
no MAC work), quorum plain snapshot export (`snapshot()` — one
row over the same fixed 5-vote plain snapshot: five plain
`approve()` claims one second apart on a stepped fixed clock —
the export pins its envelope key order, threshold, signer
order, and the 5 approval timestamps on every iteration, and
outside the timed loop the JSON round-tripped export
re-imports byte-identical to the source snapshot; the
persistence-write side of the restore row, and the cost of
materializing the snapshot a gateway persists), quorum remaining-approvals read
(`remainingApprovals()` — one row over the fixed 2-of-3 quorum
with one counted approval: one pure read per op, self-checked
per iteration for exactly 1 remaining, with the threshold /
revoke / fresh-quorum probes pinned outside the timed loop;
the "1 to go" a multi-sig UI shows before the threshold is
reached), quorum approval-statement construction
(`approvalStatement` — one row over the fixed 5-of-5 quorum
with the fixed `task-042-approve` statement context: one op
constructs all five signers' canonical statements, self-checked
per iteration byte for byte against hand-pinned expectations,
with the context-tamper and shape-guard probes pinned outside
the timed loop; the per-signature statement cost
`approveSigned()` pays before the Ed25519 sign call), quorum revoke cycle
(`revoke()` — one row over a fresh 5-of-5 quorum on a fixed injected clock:
five approvals to the threshold, one revoke below it, one re-approval back
to it, with the count / quorum / approvals order self-checked at every
stage and the re-approved signer returning last, with the unknown-signer
and not-approved revoke rejections pinned outside the timed loop; the
change-of-vote cost a multi-sig pays before the threshold is finally
reached), quorum approval-expiry counting (`maxApprovalAgeMs` — one row over a fresh 5-of-5 quorum on an advancing injected clock with a 60-second window: five approvals staggered at BASE, BASE + 30s and BASE + 60s, checked while all five count with the oldest exactly at the inclusive boundary, then expiring one at a time as the clock crosses each window, with the audit log pinned at its full 5 entries throughout and the two expired signers re-approving to restore the quorum, with the fully-expired log retention and the re-approval fresh timestamp pinned outside the timed loop; the expiry cost a multi-sig pays when votes age out before the threshold is finally reached), batch
payout webhook building (`buildPayoutWebhooks` over
a batch of PAID tasks), watchdog screening (`expiredTasks` /
`staleTasks` over a batch of mixed-state tasks, plus `stuckTasks`
over a fixed 40-task batch — 25 expirable-overdue, 10 stuck across
DRAFT / REJECTED / DISPUTED, 5 not yet overdue), state-filter listing (`tasksByState` over the same 12-task batch — the OPEN slice), actor-filter listing (`tasksByActor` over a fixed 6-task mixed-actor batch — the moderator slice), event-filter listing (`tasksByEvent` over a fixed 6-task mixed-history batch — the RESUBMIT slice, the twice-resubmitted task matched once), combined-filter listing (`tasksByFilters` over a fixed 6-task mixed batch — the reviewer + IN_REVIEW + REJECT slice, the dispute-round task matched once), external-ledger reconciliation (`reconcilePayouts` over a fixed 5-task batch against a 4-row ledger — matched, task-only, ledger-only, amount-mismatch, and unreconciled groups, self-checked per iteration for the five group counts and the matched amount 350), snapshot comparison (`diffTaskSnapshots` over a fixed 25-entry before snapshot against a 28-entry after snapshot — state, settled payout, appended history, and SLA-map changes, self-checked per iteration for the four changed keys and the appended seq range 26..28), payout aging (`payoutAging` over a fixed 10-task batch — seven unreconciled PAID tasks across all four buckets including the 7-day and 30-day endpoints, one unknown stand-in, one reconciled task, and one PAYOUT_PENDING task, self-checked per iteration for the four bucket counts and the pinned age days), payout-reference reverse lookup (`tasksByPayoutRef` over a fixed 6-task batch — two PAID tasks settled under one ref, one under a different ref, one request-only task, one no-ref task, and one fresh task, self-checked per iteration for the two-hit slice in input order holding the same task objects), minor-unit display formatting (`formatMinorUnits` over the fixed 12-vector demo corpus — positive, zero, negative, -0, large, and MAX_SAFE_INTEGER, plus the finance-pass total — self-checked against the demo's pinned strings), minor-unit string parsing (`parseMinorUnits` over a fixed 10-vector corpus — positive, zero, negative, whitespace-trimmed, `-0.00` without a minus sign, and MAX_SAFE_INTEGER-adjacent — self-checked per iteration against the hand-pinned minor units, with illegal shapes pinned to their exact fail-fast errors), minor-unit conversion (`toMinorUnits`/`fromMinorUnits` over a fixed 4-vector corpus — the finance-pass total, zero, a negative amount, and the 0.33 round-trip — plus the 0.333 nearest-cent rounding vector, self-checked in both directions, with a fractional minor input pinned to its exact fail-fast error), SLA
approaching-deadline screening (`tasksApproachingDeadline` over a
fixed 6-task batch — in-window, upper-bound, lower-bound, overdue,
no-deadline, and terminal cases under the half-open window `(now,
now + withinMs]`), next-SLA-deadline scheduling (`nextSlaDeadline` over a fixed 8-task batch: earliest future current-state deadline wins, tie keeps input order, terminal, overdue, and departed-state deadlines excluded, self-checked against the hand-pinned NSL-01 winner), whole-map next-deadline scheduling (`nextTaskDeadline` over a fixed 8-task batch: earliest future deadline anywhere in any task's SLA map wins — including deadlines on states not yet reached — tie keeps input order, within-task ties keep transition-table declaration order, terminal-state deadlines never count, a departed-state deadline counts, self-checked against the hand-pinned NTD-03 winner), budget-usage reads (`resubmitCount` / `disputeCount` / `visitCount` over one fixed 12-entry REJECTED task — 1 resubmit of 2 budgeted, 1 dispute of 1, 2 CAPTURING visits of 2 — self-checked against the hand-pinned counts), budget-remaining reads (`remainingResubmits` / `remainingDisputes` / `remainingVisits` over one fixed fresh task — 1 resubmit of 1 budgeted, 1 dispute of 1, 2 CAPTURING visits of 2 — self-checked against the hand-pinned remaining values), and watchdog
execution (`expireOverdueTasks` / `actOnStaleTasks` over the same
batch, plus `actOnStaleTasks` with a notify-only action over the same
batch — the reminder-loop shape that notifies without dispatching), plus `actOnStaleTasks` with the default ABANDON action over the same batch with a collecting listener subscribed to every task — the #746 bench variant of the #732 test row, self-checked per iteration for exactly 1 notification (the WD-04 ABANDON), plus `expireOverdueTasks` over the same batch with a collecting listener subscribed to every task — the #754 bench variant of the #748 test row, self-checked per iteration for exactly 3 notifications (the WD-01 / WD-10 / WD-12 EXPIREs),
payout Retry-After parsing
(`parsePayoutRetryAfter` over a fixed corpus of header values),
payout mismatch judgement (`payoutMismatch` over a fixed set of
5 tasks), allowed-events query (`allowedEvents` over all
14 states), standalone history parsing (`parseHistory` over
the same fixed 8-entry chained history), and terminal-state
judgement (`isTerminal` over all 14 states), transition-table
JSON export (`transitionTableJson`), transition-table pure
object construction (`transitionTable`), state diagram
generation (`stateDiagram`), README diagram sync check
(`readmeDiagramInSync`), SLA overdue judgement
(`isOverdue` over a fixed corpus of 4 tasks), dispatch
subscription notification (`subscribe` with one collecting
listener over the full lifecycle), subscribe `onError` error
routing (`subscribe` with one throwing listener and a
collecting `onError` hook over the full lifecycle), JSON snapshot
round-trip (`toJSON` / `TaskLifecycle.fromJSON` over the
same fixed 8-entry snapshot), policy snapshot
round-trip (`toJSON` / JSON text / `TaskLifecycle.fromJSON`
over a fixed 10-entry REJECTED snapshot carrying a pinned
`rolePolicy` and finite `maxResubmits` / `maxDisputes`
budgets — the persistence path where the RBAC policy and
budgets must come back enforceable), SLA deadline read
(`getSlaDeadline` over all 14 states), dispatch note
length guard (`MAX_NOTE_LENGTH` over a fixed 2-case corpus),
arbitration evidence length guard (`MAX_EVIDENCE_LENGTH` over
a fixed 2-case corpus), settlement payoutRef length guard
(`MAX_PAYOUT_REF_LENGTH` over a fixed 2-case corpus),
dispatch actor length guard (`MAX_ACTOR_LENGTH` over a fixed
2-case corpus), dispatch idempotency-key length guard
(`MAX_IDEMPOTENCY_KEY_LENGTH` over a fixed 2-case corpus),
constructor task-id length guard (`MAX_TASK_ID_LENGTH`
over a fixed 2-case corpus), payout webhook event-id
length guard (`MAX_EVENT_ID_LENGTH` over a fixed 2-case
corpus),
SLA deadline write (`setSlaDeadline` / `clearSlaDeadline`
as a write–overwrite–clear cycle on a fixed OPEN task),
and single-step transition dispatch (`benchTransition`
restoring a fixed OPEN snapshot and dispatching one
`ACCEPT` step).
Fixtures are
deterministic — one task driven through the full
`DRAFT → PAID` lifecycle (8 hash-chained audit entries), with a fixed
webhook secret, payload timestamp, and `eventId`; the screening paths
use a fixed batch of 12 PAID tasks (settled exactly as quoted or for a
different amount, with or without a `payoutRef`). The fan-out path
injects a deterministic fake fetch (immediate 200, no network, no real
sleep), so it measures this library's fan-out overhead — one shared
`eventId`, one byte-identical body, each copy signed with its
endpoint's own secret — not network throughput. The single-target path
injects the same kind of fake fetch (immediate 200, no network,
`backoffMs` 0 with an injected no-op sleep), so it measures the
steady-state cost of one signed POST — the path under the fan-out
wrapper; its per-iteration self-check pins the reported result
(`{ ok: true, attempts: 1, status: 200 }`), exactly one captured call
to the pinned URL, and a captured body byte-identical to the signed
body whose `X-Hub-Signature-256` equals the built webhook's signature
and verifies over the captured body, and a persistent-500
retry-exhaustion shape (`{ ok: false, attempts: 3, status: 500,
error: "server responded with status 500" }` after exactly 3 calls)
is pinned once outside the timed loop. The dedupe path
pre-records 1,000 fixed `eventId`s under an injected fixed clock (the
clock never advances, so no entry expires or is evicted in the timed
loop) and cycles steady-state duplicate hits over them. The dedupe
restore path rebuilds a dedupe on every iteration from a
1,000-entry snapshot (the persisted JSON-round-tripped form of a
dedupe that recorded 1,000 fixed `eventId`s under the same fixed
clock; default TTL and capacity, so every entry is live at load and
none is evicted); its per-iteration self-checks pin the restored
size and the zeroed observability counters to the hand-written
expectations in the bench comments, spot-check the first / middle /
last snapshot ids as duplicates, and an exhaustive all-ids check
runs once outside the timed loop. The dedupe export path exports a
fixed dedupe on every iteration (6 ids recorded under an
injectable clock that advances only while the fixture is built,
with a 60-second TTL: the first id recorded exactly one TTL
before the export instant, so it is expired at export time, and
5 later ids with staggered first-seen times all still live);
its per-iteration self-check pins the snapshot to the
hand-written expectations in the bench comments (`v` is 1,
exactly the 5 live entries in recorded order, the first and
last entries pinned in full, the expired id absent); outside
the timed loop, a mutated detached copy is pinned to leave a
re-export unchanged, and an empty dedupe is pinned to export
`{ v: 1, entries: [] }`. The dedupe clear path rebuilds a
fresh dedupe on every iteration (1,000 fixed `eventId`s recorded
under an injected fixed clock, plus one duplicate hit on the
first id, so the stats about to be zeroed read
`{ size: 1000, hits: 1, misses: 1000, evictions: 0 }`), then
calls `clear()`; because `clear()` mutates the store, its
numbers include the fixture-rebuild cost (prefill plus clear) —
a conservative floor for the pure clear cost, not the pure
cost itself. Its per-iteration self-check pins the size and
every counter at zero right after the clear and pins that the
first id records as a new event again; outside the timed loop,
clearing an empty dedupe is pinned as a harmless no-op. The dedupe
stats path reads the observability snapshot of a fixed dedupe on
every iteration (7 ids recorded under an injectable clock that
advances only while the fixture is built, with a 60-second TTL
and a capacity of 6: one id is LRU-evicted during construction,
one id sits expired in the map at the stats instant, and 5 ids
are live); its per-iteration self-check pins the snapshot to the
hand-written expectation in the bench comments
(`{ size: 5, hits: 1, misses: 7, evictions: 1 }` — `size` counts
only the live ids, so the expired id still sitting in the map is
excluded); outside the timed loop, a mutated detached snapshot
is pinned to leave a re-read unchanged, and an empty dedupe is
pinned to report all-zero stats. The dedupe miss/evict path
rebuilds a fresh dedupe on every iteration (a capacity of 100
under an injected fixed clock, recording a deterministic
sequence of 250 brand-new ids on every pass, so every call is a
first sighting and the 150 records beyond capacity force LRU
evictions of the oldest surviving ids); because a miss mutates
the store, its numbers include the fixture-rebuild cost. Its
per-iteration self-check pins the stats to the hand-written
expectation in the bench comments
(`{ size: 100, hits: 0, misses: 250, evictions: 150 }` —
`size` pinned at capacity); outside the timed loop, a probe
pins that the oldest surviving id still records as a duplicate
hit and an already-evicted id records as a new event again.
The receiver-flow path reuses the fixed signed webhook and a
dedicated dedupe under the same fixed clock (capacity 100,000,
so the 6,400 ids recorded across warmup + timed calls never
evict); its per-iteration self-checks pin the first-sighting /
redelivery-duplicate / tampered-rejection shapes described in
the bench comments, with the tampered delivery's claimed id
still recording as first-seen on a later genuine delivery.
The fan-out receiver-flow path reuses the plain fan-out
fixture (4 endpoints, injected fake fetch answering 200
immediately) and one independent dedupe per endpoint under
the same fixed clock (capacity 100,000, so the 3,200 ids
recorded per dedupe across warmup + timed calls never
evict); its per-iteration self-checks pin a fresh fan-out's
delivered 4 / first-seen 4 and its same-`eventId` redelivery's
delivered 4 / duplicate 4, with every copy verified under its
own endpoint's secret — the #740 test row's bench variant,
which neither the fan-out-only row nor the single-endpoint
receiver-flow row exercises together.
The batch-build
path builds webhooks for a fixed batch of 12 PAID tasks (settled exactly
as quoted, each with a `payoutRef`) under one shared payload timestamp,
with per-task `eventId`s from an injected deterministic factory; its
self-checks pin the result count and input order, verify every built
webhook under the batch secret, and confirm — on a separate mixed
batch, outside the timed loop — that one non-PAID task fails only
itself and never blocks the batch. The `totalPaidOut` path reuses the
same 12-task screening batch; its per-iteration self-check pins the
returned total to the hand-computed sum of the batch's recorded
`payoutAmount`s (100 + 80 + 150 + 200 + 132 + 75 + 300 + 200 + 175 +
80 + 440 + 54 = 1986), written out in the bench comments rather than
derived from the implementation itself. The `totalQuoted` path runs
over its own fixed mixed batch of 10 tasks (6 PAID with quotes, 2
PAID without a quote, 2 non-PAID carrying quotes that must contribute
0); its per-iteration self-check pins the returned total to the
hand-computed sum of the contributing quotes (100 + 200 + 150 + 300 +
250 + 175 = 1175), and the empty batch is pinned to 0 once, outside
the timed loop. The `totalRemainingOwed` path runs over the same
fixed six-task mixed batch the demo closes with (exact-paid,
underpaid, mid-installment, overpaid, quoted-but-unpaid, and
quoteless-paid); its per-iteration self-check pins the returned
total to the hand-computed 14000 minor units (0 + 1000 + 15000 -
2000 + 0 + 0) and to the per-task `remainingOwed` sum, so the row
pays the identity check on top of the batch call, and the empty
batch is pinned to 0 once, outside the timed loop. The
`summarizeTaskSettlements` path runs the one-call
batch summary over its own fixed mixed batch of 10 tasks (6 PAID
quoted-and-settled, 2 of them mismatched, 2 PAID without a quote, 2
non-PAID carrying quotes that must contribute 0); its per-iteration
self-check pins all eight summary fields to the hand-computed
expectation (tasks 10, paid 8, quoted 117500, paid 131500, gap
-14000, mismatched 2, unquotedPaid 2, unquotedPaidTotal 15000, all in
minor units), and the empty batch is pinned to the all-zero summary
once, outside the timed loop. The `diffTaskSettlementsSummaries` path
compares that same fixed summary against a second hand-computed
summary over the same 10-task batch re-driven with three payout
amounts moved (STS-04 settles 290 instead of 280, STS-05 settles
exactly its 250 quote instead of 260, STS-06 settles 100 instead of
90); its per-iteration self-check pins the four moved fields
(paidTotal 131500 -> 132500, gap -14000 -> -15000, mismatched 2 -> 1,
unquotedPaidTotal 15000 -> 16000) and the four unmoved ones' absence
from the diff, and an identical pair is pinned to `{}` once, outside
the timed loop. The `renderTaskSettlements` path renders the fixed
summary to its nine-line plain text; its per-iteration self-check
pins the rendering verbatim, line for line, and the re-driven
summary's rendering is pinned verbatim once, outside the timed loop.
The two interchange round-trip paths run over the same fixed
summary: each timed pass renders it to CSV (or JSON), parses the
text back, and re-renders it, self-checking the parsed summary
field for field against the hand-computed expectation and the
re-rendering byte-identically against the hand-written text — the
bookkeeping hop (CSV) and the API/storage hop (JSON) a
reconciliation export actually takes, measured as a verified closed
loop rather than a render nobody ever reads back. The NDJSON x
unreconciled row runs the whole forwarder-to-reconciliation chain
over that same batch on every iteration: each task is exported to
NDJSON, parsed back, and rebuilt with `TaskLifecycle.fromHistory`,
and the rebuilt batch is screened; its per-iteration self-check
pins every rebuilt task's id, PAID state, and 8-entry history,
byte-identical re-exported NDJSON, and exactly the hand-computed
unreconciled ids (BENCH-SCR-03 / -06 / -09 / -12) in batch order.
The watchdog paths use a
separate fixed batch of 12 mixed-state tasks (OPEN / ACCEPTED /
IN_REVIEW / CAPTURING / SUBMITTED / DRAFT, plus one terminal PAID
task; past, future, exactly-at, and absent SLA deadlines; dwell times
over, under, and exactly at the per-state budgets) screened under one
injected fixed `now` (`BASE + 40 days`) with budgets
`{ OPEN: 30 days, ACCEPTED: 7 days, IN_REVIEW: 7 days }`; their
per-iteration self-checks pin both selections to the hand-counted
expectations written out in the bench comments (expired: WD-01,
WD-06, WD-10, WD-12; stale: WD-01, WD-04, WD-06, WD-08), never
derived from the helpers themselves. The watchdog execution paths
act on the same 12-task batch but rebuild it fresh on every
iteration — both executors dispatch (`EXPIRE`, or the default
`ABANDON` action) and so mutate the tasks they act on — which makes
their numbers include the fixture-rebuild cost: a conservative
floor for the pure executor cost, not the pure cost itself. Their
per-iteration self-checks pin the hand-counted outcomes (expire:
WD-01, WD-10 and WD-12 expire, WD-06 — IN_REVIEW, which has no
`EXPIRE` edge — fails in isolation; stale action: only WD-04 —
ACCEPTED — is abandoned, WD-01 / WD-08 (OPEN) and WD-06 (IN_REVIEW)
fail in isolation) and the resulting task states. A third
execution row runs the same batch through `actOnStaleTasks` with a
notify-only action (the reminder-loop shape: record the id,
dispatch nothing). It mutates nothing, but it still rebuilds the
fixture fresh on every iteration, so its numbers stay comparable
with the other executor rows instead of flattering the notify path
with a reused batch; its per-iteration self-check pins 4
notifications in batch order (WD-01, WD-04, WD-06, WD-08), every
outcome acted with no audit entry, and byte-identical states and
histories across the whole batch. The expire
self-check additionally pins each successful outcome's `entry`
against that task's history last entry (seq/event/from/to/at),
and requires the failed WD-06 outcome to carry no entry. The
`parsePayoutRetryAfter` path parses a fixed 11-value corpus on every
iteration under one injected fixed `nowMs`
(`2026-06-01T12:00:00.000Z`, never the wall clock, and no network):
delay-seconds values (`120`, `0`, `2.5`, and a whitespace-padded
`30`), a future HTTP-date, a past HTTP-date, signed numbers,
garbage, and absent (`null` / `undefined`) values. Its per-iteration
self-check pins every returned value to the hand-written expectation
written out in the bench comments (a future date yields its exact
delta, a past date clamps to 0, and signed / garbage / absent values
yield `undefined`, so the caller falls back to exponential
backoff); one timed pass is one full corpus pass of 11 parses. A
non-string value is not part of the corpus — it throws the named
`parsePayoutRetryAfter: value must be a string, got …` error instead
of returning `undefined` (a wrong-typed value is a caller bug, not an
absent hint), pinned once outside the timed loop. The
`payoutMismatch` path judges a fixed set of 5 tasks on every
iteration (fixed dispatch timestamps, no network, no wall clock):
one settled exactly as quoted, one settled for a different amount,
one with no recorded quote, one whose settlement entry records no
amount, and one non-PAID task. Its per-iteration self-check pins
every returned value to the hand-written expectation written out
in the bench comments (the mismatched task yields
`{ quoted: 200, paid: 175.5, delta: -24.5 }` with the delta
computed by hand; the other four yield `undefined`); one timed
pass is one full set pass of 5 per-task calls. The
`allowedEvents` path queries every state on every iteration (no
network, no wall clock): all 14 states in transition-table
declaration order. Its per-iteration self-check pins every
returned list to the hand-written expectation written out in the
bench comments (each non-terminal state returns exactly its
outgoing events in declaration order; the terminal states PAID / SPLIT_SETTLED /
ABANDONED / EXPIRED return an empty list); one timed pass is one
full state-set pass of 14 per-state calls. The
`parseHistory` path parses the same fixed 8-entry chained
history on every iteration (no network, no wall clock) — the
direct validation a holder of a bare history array pays,
without the per-line JSON parsing the NDJSON import path
bundles in. Its per-iteration self-check pins the returned
entry count and the last entry's `seq` / state to the
hand-written expectations in the bench comments (8 entries,
last `seq` 8, final state PAID); a detached tampered copy
(its `PAYOUT_COMPLETE` entry's `payoutAmount` altered from
125 to 126) is rejected once, outside the timed loop, with
the hash-chain error. The
`isTerminal` path judges every state on every iteration (no
network, no wall clock): all 14 states in transition-table
declaration order. Its per-iteration self-check pins every
returned value to the hand-written truth table written out in
the bench comments (only the terminal states PAID / SPLIT_SETTLED /
ABANDONED / EXPIRED return `true`; the other ten states return `false`);
one timed pass is one full state-set pass of 14 per-state
calls. The
`transitionTableJson` path exports the full transition table on every
iteration (no network, no wall clock): all edges enumerated in
declaration order and serialized as canonical JSON (2-space indent,
trailing newline) — the export a frontend or documentation tool
consumes. Its per-iteration self-check parses the output back and
pins it to the hand-written expectations in the bench comments
(exactly 24 edges — the count pinned by the committed snapshot —
with the first edge DRAFT / PUBLISH / OPEN, the payout edge
PAYOUT_PENDING / PAYOUT_COMPLETE / PAID present, and the last edge
DISPUTED / ARBITRATE_SPLIT / SPLIT_SETTLED in place); one timed pass is
one full export call. The
`transitionTable` path constructs the full transition table on every
iteration (no network, no wall clock): all edges enumerated in
declaration order as plain objects, without any serialization —
the form a state-machine consumer uses directly, and the
construction the JSON export and the diagram both build on. Its
per-iteration self-check pins the output to the hand-written
expectations in the bench comments (exactly 24 edges written out
in full in declaration order — the list pinned by the committed
snapshot — with every edge's keys in from / event / to order,
spot-checked against the `transitionTableJson` edge set through
the shared pinned first edge DRAFT / PUBLISH / OPEN, payout edge
(index 16) PAYOUT_PENDING / PAYOUT_COMPLETE / PAID, and last edge
DISPUTED / ARBITRATE_SPLIT / SPLIT_SETTLED); outside the timed loop,
the full edge set is compared to the parsed JSON edge set edge
for edge and a hand-pinned non-existent edge
(DRAFT / PAYOUT_COMPLETE / PAID) is confirmed absent from both;
one timed pass is one full construction call. The
`stateDiagram` path renders the full transition table on every
iteration (no network, no wall clock): all edges enumerated in
declaration order and assembled as a Mermaid stateDiagram-v2 block
— the block this README embeds verbatim above. Its per-iteration
self-check pins the output to the hand-written expectations in
the bench comments (exactly 29 lines — the opening fence, the
`stateDiagram-v2` / direction / initial lines, the 24 edges, and
the closing fence — with all 14 states present, the first edge
DRAFT / PUBLISH / OPEN, the payout edge PAYOUT_PENDING /
PAYOUT_COMPLETE / PAID present, and the last edge DISPUTED /
ARBITRATE_SPLIT / SPLIT_SETTLED in place); one timed pass is one
full render call. The
`readmeDiagramInSync` path runs the README diagram sync check on
every iteration (no network, no randomness, no wall clock): it
reads only this repo's README.md from disk and confirms it embeds
the exact diagram block generated from the transition table —
the check a documentation CI pays on every run. Its
per-iteration self-check pins the return value to the
hand-written expectation in the bench comments (exactly `true`,
the in-sync state the test suite pins via the CLI `--check`
test and the README drift test); one timed pass is one full
check call. The
`isOverdue` path judges a fixed corpus of 4 tasks on every
iteration (no network, no randomness, no wall clock): all four
tasks in ACCEPTED under one injected fixed `now`
(`2026-10-04T00:00:00.000Z`) — one already past its deadline,
one whose deadline is exactly `now`, one whose deadline is
still ahead, and one with no SLA deadline at all. Its
per-iteration self-check pins every returned value to the
hand-written expectation written out in the bench comments
(`true` / `true` / `false` / `false`, cross-checked against
the SLA tests; the exactly-at case pins the inclusive
boundary — `now >= deadline`, not `>`); one timed pass is one
full corpus pass of 4 per-task calls, and an exhaustive check
runs once outside the timed loop. The
`subscribe` path drives a fresh task through the same fixed
full `DRAFT → PAID` lifecycle on every iteration with one
collecting listener subscribed before any dispatch (no
network, no randomness, no wall clock; the task is rebuilt
fresh per iteration because dispatch mutates it, so the
number includes the fixture-rebuild cost). Its per-iteration
self-check pins the notification sequence to the hand-written
expectations written out in the bench comments (exactly 8
notifications in dispatch order, each `(event, from, to)`
triple in place, each carried entry equal to the history entry
with the same `seq`, field for field); outside the timed loop,
an unsubscribe check pins that a further dispatch notifies
nobody and an isolation check pins that a throwing listener
neither breaks a dispatch nor starves its peer; one timed
pass is one full subscribed lifecycle of 8 dispatches + 8
notifications. The
`toJSON` + `fromJSON` snapshot round-trip path exports the
same fixed full-lifecycle task and rehydrates it on every
iteration (no network, no randomness, no wall clock): one
export of the plain-JSON snapshot envelope (`v` 1, state
PAID, the full 8-entry history, empty SLA deadlines, and no
budget / policy / idempotency fields — both budgets are
unlimited, so none are stored) plus one strict rehydration
through the untrusted-snapshot reader. Its per-iteration
self-check pins the restored state and the full history to
the hand-written expectations in the bench comments (entry
for entry, hashes included), the history-derived used
RESUBMIT / DISPUTE counts (0 on both sides — the used counts
are derived from the history, never stored), and the
re-export fixed point (identical snapshot content at the
same serialized byte length); outside the timed loop, a
JSON text round-trip (`JSON.stringify` / `JSON.parse` — the
form a document store actually persists) is pinned to
restore identically, and two detached tampered copies are
pinned to be rejected with their hand-pinned envelope
errors (a copy whose `v` is rewritten to 2 with
`invalid snapshot: unsupported snapshot version 2`, and a
copy carrying one extra top-level field with
`invalid snapshot: unknown field "benchExtraField"`),
with the intact fixture pinned to restore afterwards;
one timed pass is one export + one
rehydration of the 8-entry snapshot. The
`toJSON` + `fromJSON` policy snapshot round-trip path
covers the persistence combination the plain snapshot
path never times: on every iteration it exports a fixed
task (BENCH-522, 10 hash-chained entries ending in
REJECTED) that carries a pinned `rolePolicy`
(`DISPUTE`/`RESUBMIT` → `["contributor"]`) and finite
budgets (`maxResubmits` 1 with 1 of 1 used,
`maxDisputes` 2 with 0 used), round-trips the envelope
through JSON text, and rehydrates it through the strict
reader. Its per-iteration self-check pins the restored
state and the full history entry for entry (hashes
included), the history-derived used counts (1 and 0),
the envelope's byte-identical policy and budget fields,
and the re-export fixed point; outside the timed loop,
an unauthorized actor on the policy-covered DISPUTE is
pinned to the exact authorization wording and an
authorized RESUBMIT to the exact budget-exhaustion
wording — the budget is history-derived, so
persistence does not reset it — each leaving state and
history byte-identical. The
`fromHistory` path rebuilds a task from the same fixed
8-entry history on every iteration (no network, no
randomness, no wall clock): the event-sourcing rebuild a
crash recovery pays once per task. Its per-iteration
self-check pins the rebuilt id and state and the full
history to the source history entry for entry (hashes
included; compared field-wise and through the canonical
NDJSON serializer, because rehydration normalizes
history-entry key order); outside the timed loop, a
detached tampered copy (the `PAYOUT_COMPLETE` entry's
`payoutAmount` altered from 125 to 126) is pinned to be
rejected with the hash-chain error, and the intact
fixture is pinned to rebuild afterwards; one timed pass
is one rebuild of the 8-entry history. The
`stateAtFromHistory` path answers the state at a moment over
a fixed 64-entry history on every iteration (no network, no
randomness, no wall clock): fifteen SUBMIT -> BEGIN_REVIEW ->
REJECT -> RESUBMIT review cycles after the PUBLISH -> ACCEPT
-> START_CAPTURE opening, ending SUBMITTED. Unlike the
instance `stateAt` read, the module-level query re-validates
the whole log with `parseHistory` on every call, so one timed
pass is one full chain re-validation plus the linear scan —
the time-travel cost an auditor pays on every point-in-time
question. Its per-iteration self-check pins the mid-history
query (BASE + 31.5s, between the seq-32 and seq-33 SUBMIT
entries) to SUBMITTED and the fixture to 64 entries
afterwards; outside the timed loop, the boundary queries are
pinned (before the first entry DRAFT, exactly on the first
entry OPEN, exactly on and after the last entry SUBMITTED),
a detached actor-tampered copy is pinned to be rejected with
the hash-chain error, and the intact fixture is pinned to
answer afterwards; one timed pass is one query over the
64-entry history. The `stateAt` path answers the state at three moments
over one fixed live 3-entry task on every iteration (no network, no
randomness, no wall clock): PUBLISH -> ACCEPT -> START_CAPTURE with
injected timestamps, ending CAPTURING. Unlike the module-level query,
the instance read scans the already-trusted in-memory history with no
hash-chain re-validation, so one timed pass is three bare scans — the
time-travel cost a live task pays on every point-in-time question, and
the gap to the `stateAtFromHistory` row is the validation cost of the
bare-log path. Its per-iteration self-check pins all three queries
(between ACCEPT and START_CAPTURE ACCEPTED, exactly on the
START_CAPTURE entry CAPTURING, before the first entry DRAFT) and the
task to CAPTURING with 3 entries afterwards; one timed pass is three
queries over the 3-entry history. The
`verifyHistoryChain` path re-verifies the same fixed
8-entry history on every iteration; its per-iteration
self-check pins the genesis link (the first entry's
`prevHash` is `GENESIS_PREV_HASH`) and every successor
link (each entry's `prevHash` equals its predecessor's
`hash`); outside the timed loop, a detached tampered
copy (the middle `SUBMIT` entry gaining a
`payoutAmount` of 999 it never carried) is pinned to
return false, and the intact fixture is pinned to
verify afterwards; one timed pass is one verification
of the 8-entry history. The
`verifyHistoryChain` with `auditSecret` path re-verifies a fixed
8-entry keyed history on every iteration (no network, no
randomness, no wall clock): the same full lifecycle steps and
fixed timestamps as the unkeyed fixture, chained under a pinned
audit secret so every link is HMAC-SHA256 instead of plain
SHA-256 — the tamper-evidence check a holder of a keyed audit
log pays on every read. Its per-iteration self-check pins the
verdict to exactly `true` and pins the genesis and successor
links (the first entry's `prevHash` is `GENESIS_PREV_HASH`,
each later entry's `prevHash` equals its predecessor's
`hash`); outside the timed loop, a wrong secret is pinned to
return `false`, a detached tampered copy (the middle `SUBMIT`
entry gaining a `payoutAmount` of 999 it never carried) is
pinned to return `false`, and the same keyed history verified
without a secret is pinned to return `false` (fail-closed,
exactly as the keyed hash-chain tests pin), with the intact
fixture pinned to verify afterwards; one timed pass is one
keyed verification of the 8-entry history. The
dispatch idempotency dedupe path runs one keyed dispatch
pair on a fresh task on every iteration (no network, no
randomness, no wall clock): a `PUBLISH` under a pinned
`idempotencyKey`, then the same event under the same key
again — the retry-safety cost every payment-flavored
dispatch pays, previously invisible inside the plain
dispatch row, which never carries a key. Its
per-iteration self-check pins both returns to the current
state (OPEN), the history growth to exactly one entry
with a gap-free seq, the consumed-key snapshot to exactly
the pinned key, and the listener notifications to exactly
the first dispatch; outside the timed loop, the same key
under a different event is pinned to dedupe, a stale retry
after the task moved on is pinned to answer with the
current state, a failed dispatch is pinned to consume no
key (the corrected retry under the same key executes),
and two keyless dispatches are pinned to append two
entries; one timed pass is one fresh task plus the keyed
dispatch pair, so its numbers include the fresh-task
rebuild cost. The
`verifyPayoutWebhook` secret-rotation path verifies the fixed
old-signed webhook on every iteration under the rotation
candidate set `{ secrets: [new, old] }` (no network, no
randomness, no wall clock): the matching candidate is the
second one tried, so every pass pays one failed HMAC trial
before the match — the steady-state receiver cost inside a
rotation window, previously invisible inside the single-secret
verify row. Its per-iteration self-check pins the verdict to
exactly `true`; outside the timed loop, a candidate pair in
which neither secret matches is pinned to return `false`
(all-mismatch fails closed, no throw), and an empty `secrets`
array is pinned to throw its exact configuration error
(`cannot verify payout webhook: secrets must be a non-empty array`);
one timed pass is one rotation verification of the fixed
webhook. The
`verifyPayoutWebhook` maxAgeMs freshness-window path verifies the fixed
webhook on every iteration under `{ maxAgeMs: 300000, now }` with the
receiver `now` injected 60 seconds after signing (no network, no
randomness, no wall clock): the freshness gate every
freshness-checking receiver pays after the signature matches — a
legitimately-signed payload older than the window fails closed even
though its signature alone would verify forever — previously
invisible inside the plain verify row, whose options never carry a
freshness window at all. Its per-iteration self-check pins the
verdict to exactly `true` (an age of 60,000 ms inside the 5-minute
window); outside the timed loop, a payload aged 1 ms past the window
is pinned to return `false`, a payload aged exactly `maxAgeMs` is
pinned to still verify (the boundary is inclusive — only
`now - at > maxAgeMs` fails), and an illegal `maxAgeMs` of -1 is
pinned to throw its exact configuration error
(`cannot verify payout webhook: maxAgeMs must be a finite non-negative number, got -1`);
one timed pass is one freshness-window verification of the fixed
webhook. The
`verifyPayoutWebhook` maxFutureSkewMs future-skew path verifies the fixed
webhook on every iteration under `{ maxFutureSkewMs: 300000, now }` with the
receiver `now` injected 60 seconds before signing (no network, no
randomness, no wall clock): the future side of the two-sided
freshness window every freshness-checking receiver pays after the
signature matches — a legitimately-signed payload dated further
in the future than the window fails closed even though a
`maxAgeMs`-only check would pass it (a negative age always
passes) and its signature alone would verify forever — previously
invisible inside the plain verify row and the maxAgeMs row, whose
options never bound the future direction at all. Its per-iteration
self-check pins the verdict to exactly `true` (a future skew of
60,000 ms inside the 5-minute window); outside the timed loop, a
payload 1 ms beyond the window is pinned to return `false`, a
payload skewed exactly `maxFutureSkewMs` is pinned to still verify
(the boundary is inclusive — only `at - now > maxFutureSkewMs`
fails), the two-sided window formed with `maxAgeMs` is pinned on
all three sides (inside both bounds verifies, beyond the future
bound returns `false`, beyond the age bound returns `false`), and
an illegal `maxFutureSkewMs` of -1 is pinned to throw its exact
configuration error
(`cannot verify payout webhook: maxFutureSkewMs must be a finite non-negative number, got -1`);
one timed pass is one future-skew verification of the fixed
webhook. The
`verifyPayoutWebhook` secrets-rotation x maxFutureSkewMs combination
path verifies the fixed old-signed webhook on every iteration under
`{ secrets: [new, old], maxFutureSkewMs: 300000, now }` with the
receiver `now` injected 60 seconds before signing (no network, no
randomness, no wall clock): the steady-state receiver cost inside a
rotation window when the sender clock runs ahead — previously
invisible inside the rotation row and the future-skew row, which
never exercised the pair together. The semantic anchor is order:
the freshness gate runs only after a signature matches, so rotation
matching comes first and the skew rejection second. Its
per-iteration self-check pins the verdict to exactly `true` (a
future skew of 60,000 ms inside the 5-minute window, matched by the
second candidate, so every pass pays one failed HMAC trial before
the match and then the freshness gate); outside the timed loop, a
payload skewed exactly `maxFutureSkewMs` under rotation is pinned
to still verify (the inclusive boundary, same as the single-secret
row), a payload 1 ms beyond the window under rotation is pinned to
return `false` (the skew gate rejects even a correctly
rotation-matched signature), and an all-mismatch candidate pair
under the same skew window is pinned to return `false` both inside
and beyond the window (the failure is signature-driven and
skew-independent: no freshness window can rescue a signature that
never matched); one timed pass is one rotation x future-skew
verification of the fixed webhook. The
`verifyPayoutWebhook` requireEventId gate path verifies the fixed
webhook on every iteration under `{ requireEventId: true }` (no
network, no randomness, no wall clock): the opt-in event-id presence
gate every dedupe-keyed receiver pays after the signature matches —
a legitimately-signed payload with no `eventId` fails closed even
though its signature alone would verify forever — previously
invisible inside the plain, rotation, and freshness verify rows,
whose options never set the gate. Its per-iteration self-check pins
the verdict to exactly `true`; outside the timed loop, a signed
payload with `eventId` stripped before signing is pinned to return
`false` under the gate (a verified signature with no dedupe key is
refused) and to still verify without the option (the legacy
signature-only behavior is unchanged); one timed pass is one
requireEventId-gated verification of the fixed webhook. The
`deliverPayoutWebhook` `maxRetryDelayMs` cap path delivers the fixed
webhook on every iteration through an injected fake fetch that
answers 429 with a pinned `Retry-After: 30` hint (30000 ms) on the
first attempt and 200 on the second (no network, no randomness, no
real waiting: the injected sleep only records), with `backoffMs`
100 and `maxRetryDelayMs` 5000 — the runaway-hint guard every
hinted retry pays, previously invisible inside the single-target
row, whose 200-immediately script never retries at all. Its
per-iteration self-check pins the result to
`{ ok: true, attempts: 2, status: 200 }`, exactly two captured
calls to the pinned URL with byte-identical signed bodies, and
the recording sleep receiving exactly the clamped 5000 ms
(`Math.min(30000, 5000)` — never the raw hint, never the 100 ms
backoff base); outside the timed loop, a 429 without a hint is
pinned to fall back to the 100 ms exponential-backoff base, a
below-cap hint (`Retry-After: 2`) is pinned to be honored exactly
at 2000 ms, and a 500 carrying a `Retry-After` header is pinned
to be ignored as a hint (only 429 hints are read) and to fall
back to the backoff base as well; one timed pass is one capped
delivery of the fixed webhook. The
`deliverPayoutWebhook` AbortSignal pre-abort path delivers the fixed
webhook on every iteration through an injected counting fake
fetch with an external `signal` that is aborted before the
call (no network, no randomness, no real waiting: the
injected sleep is a no-op that is never reached) — the
deterministic cancellation guard every externally-signalled
delivery pays before it starts, previously invisible inside
the single-target row, whose script never carries a signal
at all. Its per-iteration self-check pins the reported
result to
`{ ok: false, attempts: 0, error: "payout webhook delivery aborted" }`
with no status, and the counting fetch to exactly zero
calls (the caller asked to stop before the delivery
started, and the abort is reported, never thrown); outside
the timed loop, a non-`AbortSignal` signal value is pinned
to throw exactly
`cannot deliver payout webhook: signal must be an AbortSignal, got bench-not-a-signal`
before any request, and a signal that never aborts is
pinned to leave the normal delivery unchanged
(`{ ok: true, attempts: 1, status: 200 }` after exactly one
fetch call); one timed pass is one pre-aborted delivery
attempt of the fixed webhook. The
dispatch `requirePayoutRef` path runs one enforced
settlement dispatch on a fresh task on every iteration
(no network, no randomness, no wall clock): the task is
constructed with `{ requirePayoutRef: true }` and driven
through the pinned lifecycle steps to `PAYOUT_PENDING`
under fixed timestamps, then `PAYOUT_COMPLETE` carries
the pinned `payoutRef` — the settlement-reconciliation
guard every enforced payout pays, previously invisible
inside the plain dispatch row, whose tasks never enable
the option. Because the dispatch settles the task, its
numbers include the fresh-task rebuild cost. Its
per-iteration self-check pins the dispatch return to
PAID, the history to exactly 8 entries, and the last
entry to the pinned settlement fields (seq 8,
`PAYOUT_COMPLETE`, at BASE + 7s, carrying the pinned
`payoutRef` verbatim); outside the timed loop, a
ref-less dispatch on an enforced task is pinned to throw
exactly `payout reference required: PAYOUT_COMPLETE must
carry a non-empty payoutRef when requirePayoutRef is
enabled` and to leave state and history untouched, and a
default task (option unset) is pinned to still settle
without a reference; one timed pass is one fresh enforced
task driven to `PAYOUT_PENDING` plus its with-reference
settlement dispatch. The
dispatch `requireActor` path runs one enforced
settlement dispatch on a fresh task on every iteration
(no network, no randomness, no wall clock): the task is
constructed with `{ requireActor: true }` and driven
through the pinned lifecycle steps to `PAYOUT_PENDING`
under fixed timestamps, then `PAYOUT_COMPLETE` carries
the pinned actor — the audit-attribution guard every
enforced dispatch pays, previously invisible inside the
plain dispatch row, whose tasks never enable the option.
Because the dispatch settles the task, its numbers
include the fresh-task rebuild cost. Its per-iteration
self-check pins the dispatch return to PAID, the history
to exactly 8 entries, and the last entry to the pinned
settlement fields (seq 8, `PAYOUT_COMPLETE`, at BASE +
7s, carrying the pinned actor verbatim); outside the
timed loop, an actor-less dispatch on an enforced task
is pinned to throw exactly `actor required: dispatch
must carry a non-empty actor when requireActor is
enabled` and to leave state and history untouched, and
a default task (option unset) is pinned to still settle
without an actor; one timed pass is one fresh enforced
task driven to `PAYOUT_PENDING` plus its with-actor
settlement dispatch. The
dispatch `expectedSeq` path runs one guarded dispatch on
a fresh task on every iteration (no network, no
randomness, no wall clock): the task is driven through
the pinned lifecycle steps to a 2-entry history in
ACCEPTED under fixed timestamps, then `START_CAPTURE`
carries `expectedSeq: 2` — the optimistic-concurrency
guard every concurrent writer pays before any other
dispatch check, previously invisible inside the plain
dispatch row, whose dispatches never carry the guard.
Because the dispatch mutates the task, its numbers
include the fresh-task rebuild cost. Its per-iteration
self-check pins the dispatch return to CAPTURING, the
history to exactly 3 entries, and the last entry to the
pinned step fields (seq 3, `START_CAPTURE`, at
BASE + 2s); outside the timed loop, a stale
`expectedSeq: 1` is pinned to throw exactly
`dispatch conflict: expected seq 1 but task is at seq 2`
and to leave state and history byte-identical,
`expectedSeq: 0` on an empty history is pinned to
advance, illegal values (-1 and 1.5) are pinned to
throw their exact configuration errors, and dispatch
without `expectedSeq` is pinned to behave unchanged;
one timed pass is one fresh task driven to the pinned
2-entry history plus its guarded dispatch. The
dispatch `maxDisputes` path runs one budgeted dispute on
a fresh task on every iteration (no network, no
randomness, no wall clock): the task is constructed
with `maxDisputes: 1` and driven through the pinned
lifecycle steps to a 6-entry history in REJECTED under
fixed timestamps, then `DISPUTE` spends the single
appeal round — the dispute budget every moderation
deployment pays on a contested rejection, previously
invisible inside the plain dispatch row, whose tasks
carry no budget, and inside the snapshot row, where
`maxDisputes` appears only as a fixture field. Because
the dispatch mutates the task, its numbers include the
fresh-task rebuild cost. Its per-iteration self-check
pins the dispatch return to DISPUTED, the history to
exactly 7 entries, and the last entry to the pinned
step fields (seq 7, `DISPUTE`, at BASE + 6s); outside
the timed loop, a second `DISPUTE` after one full
appeal round is pinned to throw exactly
`dispute budget exhausted: 1 of 1 DISPUTEs already used`
and to leave state and history byte-identical, a budget
of 0 is pinned to make the first `DISPUTE` throw
`dispute budget exhausted: 0 of 0 DISPUTEs already used`
at once, a task built without the option is pinned to
run repeated appeal rounds (the pre-budget default), a
snapshot round-trip is pinned to keep the budget
exhausted (the used count is history-derived, so it
does not reset), and illegal budgets (-1 and 1.5) are
pinned to throw their exact `invalid option` errors,
with an illegal snapshot budget pinned to its exact
`invalid snapshot` error; one timed pass is one fresh
budgeted task driven to the pinned 6-entry history plus
its budgeted dispute dispatch. The
dispatch `maxVisitsByState` path runs one budgeted
`RESUBMIT` into `CAPTURING` on a fresh task on every
iteration (no network, no randomness, no wall clock):
the task is constructed with
`maxVisitsByState: { CAPTURING: 2 }` and driven through
the pinned lifecycle steps to a 6-entry history in
REJECTED under fixed timestamps, then `RESUBMIT`
spends the second of the 2 budgeted CAPTURING visits —
the per-state visit cap every resubmission loop pays on
a task that must not cycle through capture forever,
previously invisible inside the plain dispatch row,
whose tasks carry no budget, and inside the snapshot
row, where `maxVisitsByState` appears only as a fixture
field. Because the dispatch mutates the task, its
numbers include the fresh-task rebuild cost. Its
per-iteration self-check pins the dispatch return to
CAPTURING, the history to exactly 7 entries, and the
last entry to the pinned step fields (seq 7, `RESUBMIT`,
at BASE + 6s); outside the timed loop, a second
`RESUBMIT` after one full resubmit round is pinned to
throw exactly
`state visit budget exhausted: CAPTURING already visited 2 of 2 times`
and to leave state and history byte-identical, a budget
of 1 is pinned to make the first `RESUBMIT` throw
`state visit budget exhausted: CAPTURING already visited 1 of 1 times`
at once because the first pass already spent the visit,
a task built without the option is pinned to run
repeated resubmit rounds (the pre-budget default), a
snapshot round-trip is pinned to keep the budget
exhausted (the used count is history-derived, so it
does not reset), and illegal budgets (0, -1 and 1.5),
an unknown state, and a non-object map are pinned to
throw their exact `invalid option` errors, with an
illegal snapshot budget pinned to its exact
`invalid snapshot` error; one timed pass is one fresh
budgeted task driven to the pinned 6-entry history plus
its budgeted resubmit dispatch. The
dispatch `rolePolicy` path runs one authorized `ACCEPT`
on a fresh task on every iteration (no network, no
randomness, no wall clock): the task is constructed with
`rolePolicy: { ACCEPT: ["reviewer"] }` and driven
through `PUBLISH` to a pinned 1-entry history in OPEN
under fixed timestamps, then `ACCEPT` passes the
allowlist check — the event-level RBAC every dispatch
into a policy-covered event pays, previously invisible
inside the plain dispatch row, whose tasks carry no
policy, and inside the snapshot row, where `rolePolicy`
appears only as a fixture field. Because the dispatch
mutates the task, its numbers include the fresh-task
rebuild cost. Its per-iteration self-check pins the
dispatch return to ACCEPTED, the history to exactly 2
entries, and the last entry to the pinned step fields
(seq 2, `ACCEPT`, at BASE + 1s, actor "reviewer");
outside the timed loop, an unauthorized actor
("viewer") is pinned to throw exactly
`actor not authorized for ACCEPT: "viewer" is not in [reviewer]`
and to leave state and history byte-identical, a
missing actor is pinned to throw exactly
`actor not authorized for ACCEPT: policy requires an actor in [reviewer]`
the same untouched way, and a task built without a
policy is pinned to advance the same actorless
`ACCEPT` with no authorization check (the pre-RBAC
default); one timed pass is one fresh policy-carrying
task driven to the pinned 1-entry history plus its
authorized dispatch. The
dispatch `{at}` path runs one explicit-timestamp `START_CAPTURE`
on a fresh task on every iteration (no network, no
randomness, no wall clock): the task is driven through
`PUBLISH` and `ACCEPT` to a pinned 2-entry history in
ACCEPTED under fixed timestamps, then `START_CAPTURE`
carries an injected canonical ISO-8601 `at` that lands
verbatim in the history entry — the audit-determinism path
every reproducible deployment pays instead of the
wall-clock read the plain dispatch rows take. Its
coverage existed only as unit tests
(`test/dispatchAt.test.ts`) before this row; the bench
never gave it a number. Because the dispatch mutates the
task, its numbers include the fresh-task rebuild cost. Its
per-iteration self-check pins the dispatch return to
CAPTURING, the history to exactly 3 entries, and the last
entry to the pinned step fields (seq 3, `START_CAPTURE`,
at byte-identical to the injected BASE + 2s value, actor
"reviewer"); outside the timed loop, a non-canonical `at`
is pinned to throw exactly
`invalid dispatch options: at must be canonical ISO-8601, got not-a-date`
and to leave state and history byte-identical; one timed
pass is one fresh task driven to the pinned 2-entry
history plus its timestamped dispatch. The dispatch
`PARTIAL_PAYOUT` single-installment path runs one
installment of 30 on a fresh task on every iteration (no
network, no randomness, no wall clock): the task is
driven through `PUBLISH`, `ACCEPT` (quote 100), and the
rest of the lifecycle to a pinned 7-entry history in
`PAYOUT_PENDING` under fixed timestamps, then one
`PARTIAL_PAYOUT` of 30 lands — the installment-payout
path every tranche-settling deployment pays. Its
per-iteration self-check pins the dispatch return to
`PAYOUT_PENDING`, the state to stay `PAYOUT_PENDING`,
the history to exactly 8 entries, the appended entry to
the pinned step fields (seq 8, `PARTIAL_PAYOUT`,
`PAYOUT_PENDING` -> `PAYOUT_PENDING`, amount 30, the
fixed BASE + 7s timestamp, actor "system"), and
`remainingOwed()` to the hand-written balance
`{ quoted: 10000, paid: 3000, remaining: 7000 }`; outside
the timed loop, a module-load probe pins the
pre-installment shape (`PAYOUT_PENDING`, 7 entries,
`remainingOwed()` undefined) and runs the full sequence
once. The dispatch `PARTIAL_PAYOUT` sequence path runs
two installments of 30 plus the closing `PAYOUT_COMPLETE`
of 40 (payoutRef "bench-close-001") on a fresh task on
every iteration (no network, no randomness, no wall
clock), from the same pinned 7-entry `PAYOUT_PENDING`
fixture. Its per-iteration self-check pins the balances
7000 -> 4000 -> 0 across the three dispatches, the final
state to `PAID`, the history to exactly 10 entries, and
the closing entry to the pinned step fields (seq 10,
`PAYOUT_COMPLETE`, `PAYOUT_PENDING` -> `PAID`, amount 40,
payoutRef "bench-close-001", the fixed BASE + 9s
timestamp, actor "system"). Both rows prebuild their fresh
tasks once at module load (one per timed pass), so the
fixture rebuild cost stays outside the timed region and the
figures are the dispatch-plus-self-check cost. The
`getSlaDeadline` path reads the SLA deadline of every
state on every iteration (no network, no randomness, no
wall clock): all 14 states in transition-table
declaration order, queried on one fixed ACCEPTED task
carrying a deadline for exactly two states (OPEN at
`2026-02-01T09:00:00.000Z` and ACCEPTED at
`2026-03-01T09:00:00.000Z`). Its per-iteration self-check
pins every returned value to the hand-written
expectation written out in the bench comments (the two
set states return their fixed ISO deadlines, the other
twelve states return `undefined`, and the no-argument
form returns the current ACCEPTED state's deadline —
cross-checked against the SLA tests); outside the timed
loop, an exhaustive check on a separate probe task pins
that overwriting a deadline reads back the new value
and leaves the timed fixture untouched; one timed pass
is one full state-set pass of 14 per-state calls. The
`MAX_NOTE_LENGTH` path runs a fixed 2-case corpus on
fresh tasks on every iteration (no network, no
randomness, no wall clock): a dispatch whose note is
exactly the limit (32768 characters) and a dispatch
whose note is one character over (32769). Its
per-iteration self-check pins both cases to the
hand-written expectations written out in the bench
comments (the at-limit dispatch succeeds — the task
lands in OPEN with exactly 1 history entry whose stored
note length is 32768 — and the over-limit dispatch is
rejected with exactly `invalid dispatch options: note
must be at most 32768 characters, got 32769`, leaving
the fresh task in DRAFT with 0 history entries —
cross-checked against the actor/note hardening tests);
the notes are presented only by length and are never
printed; one timed pass is one full corpus pass of 2
dispatch attempts. The `MAX_EVIDENCE_LENGTH` and
`MAX_PAYOUT_REF_LENGTH` paths run the same fixed 2-case
corpus shape for the two sibling dispatch length guards
(no network, no randomness, no wall clock): arbitration
evidence capped at 32768 characters — a fresh task driven
to DISPUTED (7 entries) per case, exactly-at-limit
evidence landing APPROVED with 8 entries recorded
verbatim and 32769 characters rejected with exactly
`invalid dispatch options: evidence must be at most 32768
characters, got 32769`, leaving the task in DISPUTED with
7 entries — and the settlement payoutRef capped at 256
characters — a fresh task driven to PAYOUT_PENDING
(7 entries) per case, an exactly-at-limit payoutRef
settling PAID with 8 entries recorded verbatim and 257
characters rejected with exactly `invalid dispatch
options: payoutRef must be at most 256 characters, got
257`, leaving the task in PAYOUT_PENDING with 7 entries.
Each row's per-iteration self-check pins both cases to
the hand-written expectations in the bench comments
(cross-checked against the demo's length-limit probes);
the filler strings are presented only by length and are
never printed; one timed pass of either row is one full
corpus pass of 2 cases, including both 7-step drives to
the guarded state. The `MAX_ACTOR_LENGTH` and
`MAX_IDEMPOTENCY_KEY_LENGTH` paths run the same fixed
2-case corpus shape for the two dispatch-option length
guards every call pays first (no network, no randomness,
no wall clock): the actor recorded verbatim in the audit
history capped at 256 characters — a fresh task whose
PUBLISH carries an exactly-at-limit actor landing OPEN
with 1 entry storing the exact actor and 257 characters
rejected with exactly `invalid dispatch options: actor
must be at most 256 characters, got 257`, leaving the
task in DRAFT with 0 entries — and the dedupe key checked
before the dedupe lookup capped at 256 characters — an
exactly-at-limit idempotencyKey landing OPEN with 1 entry
(its same-key retry a no-op) and 257 characters rejected
with exactly `invalid dispatch options: idempotencyKey
must be at most 256 characters, got 257` on
re-presentation too, leaving the task in DRAFT with 0
entries. Each row's per-iteration self-check pins both
cases to the hand-written expectations in the bench
comments (cross-checked against the demo's DEMO-097 /
DEMO-098 length-limit probes); the filler strings are
presented only by length and are never printed; one timed
pass of either row is one full corpus pass of 2 dispatch
attempts on fresh tasks. The `MAX_TASK_ID_LENGTH` and
`MAX_EVENT_ID_LENGTH` paths close the length-guard group
in the same fixed 2-case corpus shape (no network, no
randomness, no wall clock): the constructor task id
capped at 256 characters — an exactly-at-limit id
constructing a task in DRAFT with 0 entries storing the
exact id, its PUBLISH landing OPEN with 1 entry, and 257
characters rejected with exactly `invalid task: id must
be at most 256 characters, got 257` before any task
exists — and the payout webhook eventId capped at 256
characters — an exactly-at-limit eventId building the
fixed PAID task's signed webhook with its pinned payload
fields and deterministic HMAC signature and 257
characters rejected with exactly `cannot build payout
webhook: 'eventId' must be at most 256 characters, got
257 for task BENCH-001`, leaving the task in PAID with 8
entries. Each row's per-iteration self-check pins both
cases to the hand-written expectations in the bench
comments (cross-checked against the demo's length-limit
probes); the filler strings are presented only by length
and are never printed; one timed pass of the taskId row
is one full corpus pass of 2 construction attempts (the
accepted one plus its PUBLISH), and one timed pass of
the eventId row is 2 build attempts on the shared PAID
fixture, which building never mutates. The
`setSlaDeadline` + `clearSlaDeadline` path runs one full
write cycle on a shared fixed OPEN task on every iteration
(no network, no randomness, no wall clock): set the current
state's deadline from a `Date` (`2026-05-01T09:00:00.000Z`),
overwrite it from an ISO string
(`2026-06-01T09:00:00.000Z`), then clear it — the clear
restores the fixture's initial no-deadline state, so the
same task serves every iteration. Its per-iteration
self-check pins every read-back to the hand-written
expectations written out in the bench comments (the set and
overwritten deadlines read back exactly, the cleared state
reads back `undefined`, an untouched state reads back
`undefined` throughout, and the task stays in OPEN with its
single PUBLISH entry — the writes are configuration, never
a dispatch, cross-checked against the SLA tests); outside
the timed loop, exhaustive checks on separate probe tasks
pin the per-state and clear-all forms, the normalized-ISO
storage of a non-ISO parseable input, the setter's one
rejection (an unparseable deadline, rejected with exactly
`invalid SLA deadline: not-a-date`, leaving the stored
value untouched), and that setting a deadline on a terminal
(ABANDONED) task is stored rather than rejected — the
setter has no state guard; one timed pass is one full
write cycle of 2 sets + 1 clear. The
`benchTransition` path restores a fixed OPEN snapshot on every
iteration and dispatches exactly one legal step (`ACCEPT`,
carrying the same quoted amount 125 the full lifecycle's
`ACCEPT` step carries, pinned at `BASE + 1s`) (no network, no
randomness, no wall clock): the steady-state cost of a single
dispatch — restore plus one hash-chained audit append — that
the full-lifecycle path only reports as an 8-step aggregate.
Its per-iteration self-check pins the hand-written
expectations written out in the bench comments (the state
advances exactly one step — OPEN to ACCEPTED — the history
grows by exactly one entry, and the appended entry's `seq`
continues the snapshot's `seq` with no gap); outside the
timed loop, an exhaustive pure-`transition()` check pins
every state/event pair (the 19 legal edges return their
hand-pinned targets and every other pair throws exactly
`invalid transition: <event> from <state>`), and the illegal
`PAYOUT_COMPLETE` dispatch from OPEN is pinned to be
rejected with that same exact message, leaving the restored
task untouched; one timed pass is one restore + one dispatch. The
`subscribe onError` path drives a fresh task through the same fixed
full `DRAFT → PAID` lifecycle on every iteration with one
throwing listener subscribed with a collecting `onError` hook
(no network, no randomness, no wall clock; the task is rebuilt
fresh per iteration because dispatch mutates it, so the number
includes the fixture-rebuild cost). Its per-iteration self-check
pins that every dispatch succeeded, the history count and the
routed report count both equal the dispatch count (exactly 8
reports), every report carries the pinned listener message, and
the first report's context matches the hand-written expectation
written out in the bench comments (PUBLISH, DRAFT → OPEN);
outside the timed loop, a probe pins that a throwing `onError`
hook is swallowed too, and the non-function `onError` rejection
is pinned to its exact message
(`invalid subscribe: onError must be a function, got string`,
registering nothing); one timed pass is one full subscribed
lifecycle of 8 dispatches + 8 routed error reports. The
`history getter` path calls `get history()` on a fixed task
carrying a pinned 64-entry hash-chained history on every
iteration (no network, no randomness, no wall clock): the O(n)
copy plus per-entry `Object.freeze` the audit-immutability
guarantee costs on every read — the price every polling UI or
audit exporter pays when it looks at the trail, previously
invisible inside the subscribe / replay / snapshot rows, which
never isolated the getter itself. Its per-iteration self-check
pins exactly 64 entries, the frozen array and frozen entries,
content byte-identical to the fixture baseline, and consecutive
calls never sharing entry references (detached copies); outside
the timed loop, one-off probes pin that a push, a splice, and
an entry-field write on the returned snapshot all throw and
leave the internal history untouched — the same assertions
`test/historyFreeze.test.ts` pins; one timed pass is one
getter call over 64 entries. Immutability is not free: the
getter trades read throughput for a runtime guarantee that the
append-only audit log cannot be rewritten, even by accident. The
`nextSlaDeadline` path runs one scheduler pick over a fixed 8-task
batch on every iteration (no network, no randomness, no wall clock):
the earliest future current-state deadline wins, the 12-hour tie
keeps input order (NSL-01 over NSL-02), and the terminal PAID task,
the at-now and overdue tasks, the no-deadline task, and the
departed-state deadline task are all excluded. Its per-iteration
self-check pins the winner task object and its deadline ISO string
to the hand-written expectations written out in the bench comments;
outside the timed loop, the all-excluded sub-batch is pinned to
return undefined; one timed pass is one scheduler pick over 8 tasks.
The `nextTaskDeadline` path runs one whole-map scheduler pick over a fixed 8-task
batch on every iteration (no network, no randomness, no wall clock): the
earliest future deadline anywhere in any task's SLA map wins — including
deadlines on states the task has not reached yet — so the winner is the
task whose ACCEPTED deadline 6 hours out beats the 12-hour tie (input
order keeps NTD-01 over NTD-02), the at-now and overdue deadlines, the
no-deadline task, the terminal-state deadline on a live task, and the
terminal PAID task; the departed-state deadline counts but loses on
lateness. Its per-iteration self-check pins the winner task object, its
state (ACCEPTED — first in transition-table declaration order among the
two tied deadlines on the winner), and its deadline ISO string to the
hand-written expectations written out in the bench comments; outside
the timed loop, the all-excluded sub-batch is pinned to return
undefined, the departed-state-only sub-batch pins its departed-state
winner, and the tie-only sub-batch pins input order; one timed pass is
one scheduler pick over 8 tasks.
The budget-counts path runs one read of all three budget-usage counts
over one fixed REJECTED task on every iteration (no network, no
randomness, no wall clock): the task carries budgets `maxResubmits` 2,
`maxDisputes` 1, and `maxVisitsByState` { CAPTURING: 2 } and was driven
through one resubmit round and one appeal round back to REJECTED, so
the history-derived counts read 1 resubmit, 1 dispute, and 2 CAPTURING
visits. Its per-iteration self-check pins the three counts to the
hand-written expectations written out in the bench comments; outside
the timed loop, a further DISPUTE is pinned to the exact
budget-exhausted error with state and history byte-identical, and a
fresh task is pinned to 0 resubmits / 0 disputes with the initial DRAFT
visit already counted, plus the unknown-state fail-fast; one timed pass
is one three-count read over a 12-entry history.
The budget-remaining path runs one read of all three budget-remaining values
over one fixed fresh task on every iteration (no network, no
randomness, no wall clock): the task carries budgets `maxResubmits` 1,
`maxDisputes` 1, and `maxVisitsByState` { CAPTURING: 2 } and has not
dispatched anything, so the remaining values read 1 / 1 / 2. Its
per-iteration self-check pins the three remaining values to the
hand-written expectations written out in the bench comments; outside
the timed loop, the readings are pinned to step in lockstep with the
budget gates (1 / 1 / 1 in REJECTED after the first pass, 0 / 1 / 0
after one RESUBMIT round, 0 / 0 / 0 after one DISPUTE round), a second
RESUBMIT and a second DISPUTE are pinned to their exact
budget-exhausted errors with state and history untouched, and an
unbudgeted task is pinned to read Infinity for all three; one timed pass
is one three-value read over a fresh task.
The `reconcilePayouts` path runs one five-way reconciliation over a fixed
5-task batch against a 4-row ledger on every iteration (no network, no
randomness, no wall clock): two tasks settle exactly as the ledger records,
one carries a reference no ledger row carries, one agrees on the reference but
not the amount, one settles with no reference at all, and one ledger row has
no task. Its per-iteration self-check pins the five group counts, the matched
amount 350, and the mismatch amounts (task 200 vs ledger 180) to the hand-
written expectations written out in the bench comments; outside the timed
loop, a duplicate ledger reference is pinned to its exact fail-fast error; one
timed pass is one reconciliation over 5 tasks and 4 ledger rows.
The `diffTaskSnapshots` path runs one snapshot comparison over a fixed 25-entry before snapshot and its 28-entry after snapshot on every iteration (no network, no randomness, no wall clock): five review cycles build the long prefix, an OPEN SLA deadline is carried over, a PAYOUT_PENDING deadline is added, and three dispatches settle the task for 900. Its per-iteration self-check pins the four changed keys, the state move IN_REVIEW -> PAID, the payout move undefined -> 900, and the appended seq range 26..28 to the hand-written expectations written out in the bench comments; outside the timed loop, an identical pair is pinned to report no change and a rewritten or truncated history is pinned to its exact fail-fast divergence error; one timed pass is one comparison over a 25-entry prefix.
The `payoutAging` path runs one batch aging pass over a fixed 10-task batch on every iteration (no network, no randomness, no wall clock): seven unreconciled PAID tasks whose completion dates land in every bucket including both pinned endpoints (exactly 7 days lands in days7To30, exactly 30 days lands in over30Days), one PAID stand-in with no completion entry (the defensive unknown shape), one reconciled PAID task, and one PAYOUT_PENDING task, the last two excluded from every bucket. Its per-iteration self-check pins the four bucket counts and the pinned age days (2 and 6 under 7 days, 7, 22, and 29 in days7To30, 30 and 59 over 30 days, one unknown) to the hand-written expectations written out in the bench comments; outside the timed loop, an invalid `now` is pinned to its exact fail-fast error; one timed pass is one aging pass over 10 tasks.
The `tasksByPayoutRef` path runs one reverse lookup over a fixed 6-task batch on every iteration (no network, no randomness, no wall clock): two PAID tasks settled under "xfer-bench-01" with a different-ref task between them, one PAID task settled under "xfer-bench-02", one PAID task whose REQUEST_PAYOUT alone names "xfer-bench-01" (its completion entry carries no ref, so it must not match), one PAID task with no ref, and one fresh DRAFT task. Its per-iteration self-check pins the two-hit slice [BENCH-REF-01, BENCH-REF-03] in input order holding the same task objects; outside the timed loop, the "xfer-bench-02" contrast finds only BENCH-REF-02, and an empty or non-string ref is pinned to its exact fail-fast error; one timed pass is one lookup over 6 tasks.
The `tasksByEvent` path runs one event-filter lookup over a fixed 6-task batch on every iteration (no network, no randomness, no wall clock): a disputed task, a never-disputed task, a twice-resubmitted task, an expired task, a second disputed task interleaved after the resubmitted one, and a fresh task with no history. Its per-iteration self-check pins the one-hit RESUBMIT slice [BENCH-EVENT-03] in input order holding the same task object, so the twice-resubmitted task appears exactly once; outside the timed loop, the DISPUTE contrast finds [BENCH-EVENT-01, BENCH-EVENT-05], the EXPIRE contrast finds only BENCH-EVENT-04, and an unknown event is pinned to its exact fail-fast error; one timed pass is one lookup over 6 tasks.
The `tasksByFilters` path runs one combined-filter lookup over a fixed 6-task batch on every iteration (no network, no randomness, no wall clock): a plain IN_REVIEW task the reviewer BEGIN_REVIEWed but never rejected, a disputed task with the right actor and event but the wrong state, a task that went through a full dispute round and came back to IN_REVIEW, two PAID tasks settled under different refs, and a fresh task with no history. Its per-iteration self-check pins the one-hit slice [BENCH-FILTER-03] in input order holding the same task object, so the dispute-round task is the only one matching all three conditions; outside the timed loop, dropping the event condition widens the slice to [BENCH-FILTER-01, BENCH-FILTER-03], the payoutRef axis finds only BENCH-FILTER-04, the empty filter returns the whole batch, and an unknown state / unknown event / empty actor is pinned to its exact fail-fast error; one timed pass is one lookup over 6 tasks.
See the throughput row below. One real run on 2026-11-16:
| path | throughput |
|------|------------|
| dispatch (full lifecycle, 8 dispatches) | ~10,033 ops/sec (99.67 µs/op) |
| dispatch idempotency dedupe (keyed dispatch + duplicate) | ~70,898 ops/sec (14.10 µs/op) |
| dispatch requirePayoutRef (with payoutRef) | ~10,844 ops/sec (92.21 µs/op) |
| dispatch requireActor (with actor) | ~10,214 ops/sec (97.90 µs/op) |
| dispatch expectedSeq (optimistic concurrency guard) | ~33,760 ops/sec (29.62 µs/op) |
| dispatch maxDisputes (dispute budget, 1 DISPUTE) | ~13,236 ops/sec (75.55 µs/op) |
| dispatch maxResubmits (retry budget, 1 RESUBMIT) | ~18,949 ops/sec (52.77 µs/op) |
| dispatch maxVisitsByState (visit budget, 2 CAPTURING visits) | ~9,719 ops/sec (102.89 µs/op) |
| dispatch rolePolicy (authorized ACCEPT dispatch) | ~63,514 ops/sec (15.74 µs/op) |
| dispatch {at} (explicit timestamp) | ~41,833 ops/sec (23.90 µs/op) |
| dispatch PARTIAL_PAYOUT (single installment, 30 of 100 quoted) | ~50,365 ops/sec (19.85 µs/op) |
| dispatch PARTIAL_PAYOUT sequence (2 x 30 + closing 40, full settlement) | ~14,117 ops/sec (70.84 µs/op) |
| dispatchArbitration approve (DISPUTED, 5/5 plain quorum, rebuilt fixture) | ~7,623 ops/sec (131.18 µs/op) |
| dispatchArbitration reject (DISPUTED, 5/5 plain quorum, rebuilt fixture) | ~15,055 ops/sec (66.42 µs/op) |
| dispatchArbitration split (DISPUTED, 5/5 plain quorum, rebuilt fixture) | ~7,274 ops/sec (137.47 µs/op) |
| dispatchArbitration requireVerifiedApprovals (approve, mixed quorum, rebuilt fixture) | ~1,093 ops/sec (914.64 µs/op) |
| settleArbitrationSplitCents (golden 70/30 split, integer cents) | ~1,377,512 ops/sec (0.73 µs/op) |
| replay (8-entry history) | ~18,883 ops/sec (52.96 µs/op) |
| fromHistory (8-entry history) | ~6,477 ops/sec (154.40 µs/op) |
| stateAt (3-entry history, 3 time-travel queries) | ~306,996 ops/sec (3.26 µs/op) |
| stateAtFromHistory (64-entry history, mid-history query) | ~2,780 ops/sec (359.71 µs/op) |
| verifyHistoryChain (8 entries) | ~45,710 ops/sec (21.88 µs/op) |
| verifyHistoryChain auditSecret (8 entries, keyed) | ~22,284 ops/sec (44.88 µs/op) |
| buildPayoutWebhook (sign) | ~95,521 ops/sec (10.47 µs/op) |
| buildPayoutWebhook Ed25519 (signingKey) | ~4,139 ops/sec (241.59 µs/op) |
| verifyPayoutWebhook | ~187,046 ops/sec (5.35 µs/op) |
| verifyPayoutWebhook (secrets rotation, 2 candidates) | ~100,340 ops/sec (9.97 µs/op) |
| verifyPayoutWebhook maxAgeMs freshness window | ~149,964 ops/sec (6.67 µs/op) |
| verifyPayoutWebhook maxFutureSkewMs future-skew window | ~139,163 ops/sec (7.19 µs/op) |
| verifyPayoutWebhook (secrets rotation x maxFutureSkewMs) | ~88,213 ops/sec (11.34 µs/op) |
| verifyPayoutWebhook (requireEventId gate) | ~115,416 ops/sec (8.66 µs/op) |
| verifyPayoutWebhook x PayoutEventDedupe receiver flow | ~45,951 ops/sec (21.76 µs/op) |
| verifyPayoutWebhook freshness x PayoutEventDedupe receiver flow | ~34,830 ops/sec (28.71 µs/op) |
| verifyPayoutWebhookStrict (recommended receiver path, 3 gates on) | ~102,069 ops/sec (9.80 µs/op) |
| verifyPayoutWebhookStrict (future-skew guard, payload 30s ahead) | ~128,705 ops/sec (7.77 µs/op) |
| verifyPayoutWebhook Ed25519 (publicKey + keyResolver, 2 verifications) | ~1,600 ops/sec (625.00 µs/op) |
| historyToNdjson (8 entries) | ~21,952 ops/sec (45.55 µs/op) |
| historyFromNdjson (8 entries, chain re-verify) | ~20,283 ops/sec (49.30 µs/op) |
| historyToNdjson -> historyFromNdjson keyed (auditSecret, 8 entries, chain re-verify) | ~1,042 ops/sec (959.30 µs/op) |
| mismatchedPayouts (12 PAID tasks) | ~42,527 ops/sec (23.51 µs/op) |
| unreconciledPayouts (12 PAID tasks) | ~43,779 ops/sec (22.84 µs/op) |
| NDJSON -> fromHistory -> unreconciledPayouts (12 PAID tasks) | ~213.3 ops/sec (4687.68 µs/op) |
| totalPaidOut (12 PAID tasks) | ~41,067 ops/sec (24.35 µs/op) |
| isSettlementComplete (3 verdicts: complete PAID, missing-amount PAID, non-PAID) | ~257,129 ops/sec (3.89 µs/op) |
| remainingOwed (4-task set: exact, partial, quoted-unpaid, no-quote) | ~66,420 ops/sec (15.06 µs/op) |
| buildTaskSettlementReport (4-task set, rotating: exact, underpaid, approved-unpaid, overpaid) | ~16,739 ops/sec (59.74 µs/op) |
| taskSettlementReportsToNdjson (5-result mixed batch) | ~46,996 ops/sec (21.28 µs/op) |
| taskSettlementReportsFromNdjson (5-result mixed batch) | ~36,744 ops/sec (27.22 µs/op) |
| renderTaskSettlementReportJson (underpaid PAID report) | ~112,083 ops/sec (8.92 µs/op) |
| parseTaskSettlementReportJson (underpaid PAID report) | ~308,136 ops/sec (3.25 µs/op) |
| renderTaskSettlementReportCsv (underpaid PAID report) | ~340,233 ops/sec (2.94 µs/op) |
| parseTaskSettlementReportCsv (underpaid PAID report) | ~145,544 ops/sec (6.87 µs/op) |
| diffTaskSettlementReport (installment close, 5 fields moved) | ~1,536,295 ops/sec (0.65 µs/op) |
| totalQuoted (10 mixed tasks) | ~17,457 ops/sec (57.28 µs/op) |
| totalRemainingOwed (6 mixed tasks) | ~10,102 ops/sec (98.99 µs/op) |
| summarizeTaskSettlements (10 mixed tasks) | ~21,195 ops/sec (47.18 µs/op) |
| diffTaskSettlementsSummaries (10-task summaries, 4 fields moved) | ~821,488 ops/sec (1.22 µs/op) |
| renderTaskSettlements (10-task summary, 9-line text) | ~364,244 ops/sec (2.75 µs/op) |
| renderTaskSettlementsCsv -> parseTaskSettlementsCsv round-trip (10-task summary) | ~41,794 ops/sec (23.93 µs/op) |
| renderTaskSettlementsJson -> parseTaskSettlementsJson round-trip (10-task summary) | ~108,225 ops/sec (9.24 µs/op) |
| deliverPayoutWebhookToMany (4 endpoints) | ~3,724 ops/sec (268.50 µs/op) |
| deliverPayoutWebhookToMany x PayoutEventDedupe fan-out receiver flow (4 endpoints) | ~2,706 ops/sec (369.62 µs/op) |
| deliverPayoutWebhookToMany x resubmit payoutRef x PayoutEventDedupe fan-out receiver flow (4 endpoints) | ~1,156 ops/sec (865.04 µs/op) |
| deliverPayoutWebhookToMany x secrets rotation x PayoutEventDedupe fan-out receiver flow (4 endpoints) | ~1,159 ops/sec (862.86 µs/op) |
| deliverPayoutWebhookToMany x PayoutEventDedupe x jitterMs fan-out receiver flow (4 endpoints) | ~790.9 ops/sec (1264.32 µs/op) |
| deliverPayoutWebhookToMany limits (maxEndpoints / overallDeadlineMs) | ~18.6 ops/sec (53812.42 µs/op) |
| deliverPayoutWebhookToMany maxConcurrency 2 (4 endpoints, bounded pool) | ~132.0 ops/sec (7573.64 µs/op) |
| deliverPayoutWebhookToMany maxConcurrency 1 (4 endpoints, serial) | ~76.9 ops/sec (13005.39 µs/op) |
| deliverPayoutWebhookToMany limits x PayoutEventDedupe fan-out receiver flow (4 endpoints) | ~1,938 ops/sec (515.98 µs/op) |
| deliverPayoutWebhook (single endpoint) | ~98,597 ops/sec (10.14 µs/op) |
| deliverPayoutWebhook Ed25519 (signingKey, single endpoint) | ~4,287 ops/sec (233.24 µs/op) |
| deliverPayoutWebhook maxRetryDelayMs cap | ~51,065 ops/sec (19.58 µs/op) |
| deliverPayoutWebhook jitterMs backoff | ~26,446 ops/sec (37.81 µs/op) |
| deliverPayoutWebhookToMany jitterMs fan-out (4 endpoints) | ~3,346 ops/sec (298.89 µs/op) |
| deliverPayoutWebhookToMany maxRetryDelayMs fan-out (4 endpoints) | ~10,524 ops/sec (95.02 µs/op) |
| deliverPayoutWebhook AbortSignal pre-abort | ~1,273,109 ops/sec (0.79 µs/op) |
| deliverPayoutWebhook timeoutMs timeout | ~97.3 ops/sec (10278.66 µs/op) |
| deliverPayoutWebhook delivery headers (loopback, 500 then 200) | ~1,329 ops/sec (752.53 µs/op) |
| PayoutEventDedupe checkAndRecord (hit, 1,000 recorded ids) | ~3,811,789 ops/sec (0.26 µs/op) |
| PayoutEventDedupe.has (hit / unseen / expired, 2 recorded ids) | ~2,311,342 ops/sec (0.43 µs/op) |
| PayoutEventDedupe.restore (1,000-entry snapshot) | ~4,654 ops/sec (214.86 µs/op) |
| PayoutEventDedupe.exportSnapshot (5 live entries, 1 expired) | ~1,109,460 ops/sec (0.90 µs/op) |
| PayoutEventDedupe.clear (1,000 recorded ids, fresh fixture) | ~7,340 ops/sec (136.24 µs/op) |
| PayoutEventDedupe.stats (5 live entries, 1 expired) | ~4,252,852 ops/sec (0.24 µs/op) |
| PayoutEventDedupe checkAndRecord (miss/evict, 250 new ids, capacity 100) | ~5,322 ops/sec (187.88 µs/op) |
| PayoutWebhookOutbox recordAttempt (failure, fresh pair) | ~1,342,694 ops/sec (0.74 µs/op) |
| PayoutWebhookOutbox recordAttempt (dead-letter boundary, 3 failures, 1 pair) | ~1,049,035 ops/sec (0.95 µs/op) |
| PayoutWebhookOutbox pending/deadLetter (700 pending + 300 dead-lettered) | ~22,854 ops/sec (43.76 µs/op) |
| PayoutWebhookOutbox acknowledge (pending pair, 2 failures) | ~760,802 ops/sec (1.31 µs/op) |
| PayoutWebhookOutbox exportSnapshot (1,000-pair ledger) | ~18,801 ops/sec (53.19 µs/op) |
| PayoutWebhookOutbox restore (1,000-pair snapshot, JSON round-trip) | ~4,299 ops/sec (232.61 µs/op) |
| PayoutWebhookOutbox redrive + redelivery (dead-lettered pair, fake fetch 200 first attempt) | ~78,821 ops/sec (12.69 µs/op) |
| retryPayoutWebhookOutbox (3 pending pairs, 500→200, maxRounds 2) | ~839.5 ops/sec (1191.18 µs/op) |
| PayoutWebhookOutbox stats (3-pair ledger: 2 pending, 1 dead-lettered) | ~3,947,218 ops/sec (0.25 µs/op) |
| truncateOutboxError (short / at-cap / 10 KB error) | ~1,775,730 ops/sec (0.56 µs/op) |
| PayoutEventDedupe exportSignedSnapshot (1,000-entry snapshot) | ~1,884 ops/sec (530.90 µs/op) |
| PayoutEventDedupe restoreSignedSnapshot (1,000-entry snapshot, JSON round-trip) | ~795.9 ops/sec (1256.51 µs/op) |
| TaskLifecycle exportSignedSnapshot (8-entry history) | ~26,032 ops/sec (38.41 µs/op) |
| TaskLifecycle restoreSignedSnapshot (8-entry history, JSON round-trip) | ~4,676 ops/sec (213.86 µs/op) |
| PayoutWebhookOutbox exportSignedSnapshot (1,000-pair ledger) | ~350.8 ops/sec (2850.71 µs/op) |
| PayoutWebhookOutbox restoreSignedSnapshot (1,000-pair snapshot, JSON round-trip) | ~222.8 ops/sec (4487.44 µs/op) |
| quorum plain approve to threshold (5 of 5) | ~29,863 ops/sec (33.49 µs/op) |
| createQuorum + approveSigned (5 signed votes to threshold) | ~1,322 ops/sec (756.15 µs/op) |
| Quorum exportSignedQuorumSnapshot (5-vote snapshot, fixed expiry) | ~26,200 ops/sec (38.17 µs/op) |
| Quorum restoreSignedQuorumSnapshot (5-vote envelope, JSON round-trip) | ~17,473 ops/sec (57.23 µs/op) |
| Quorum restoreQuorum (5-vote snapshot, JSON round-trip) | ~25,054 ops/sec (39.91 µs/op) |
| Quorum snapshot (5-vote plain snapshot, stepped clock) | ~155,419 ops/sec (6.43 µs/op) |
| Quorum remainingApprovals (2 of 3, 1 approval, 1 to go) | ~5,142,137 ops/sec (0.19 µs/op) |
| approvalStatement (5 of 5 signers, canonical statement bytes) | ~142,603 ops/sec (7.01 µs/op) |
| diffQuorumSnapshots (4-vote vs 5-vote snapshot) | ~38,821 ops/sec (25.76 µs/op) |
| Quorum revoke cycle (5 of 5, revoke + re-approve) | ~99,663 ops/sec (10.03 µs/op) |
| Quorum maxApprovalAgeMs expiry (5 of 5, 60s window) | ~10,132 ops/sec (98.69 µs/op) |
| buildPayoutWebhooks (batch of 12 PAID tasks) | ~6,406 ops/sec (156.11 µs/op) |
| expiredTasks (12 mixed-state tasks) | ~282,312 ops/sec (3.54 µs/op) |
| stuckTasks (40 mixed tasks, 10 stuck) | ~55,715 ops/sec (17.95 µs/op) |
| staleTasks (12 mixed-state tasks) | ~93,988 ops/sec (10.64 µs/op) |
| expireOverdueTasks (12 mixed-state tasks, fresh fixture) | ~2,010 ops/sec (497.57 µs/op) |
| actOnStaleTasks (12 mixed-state tasks, fresh fixture) | ~1,145 ops/sec (873.62 µs/op) |
| actOnStaleTasks notify-only (12 mixed-state tasks, fresh fixture) | ~3,458 ops/sec (289.23 µs/op) |
| actOnStaleTasks x subscribe (12 mixed-state tasks, fresh fixture) | ~1,093 ops/sec (914.64 µs/op) |
| expireOverdueTasks x subscribe (12 mixed-state tasks, fresh fixture) | ~2,169 ops/sec (461.11 µs/op) |
| parsePayoutRetryAfter (11-value corpus) | ~509,990 ops/sec (1.96 µs/op) |
| payoutMismatch (5-task set) | ~74,248 ops/sec (13.47 µs/op) |
| allowedEvents (14 states) | ~468,932 ops/sec (2.13 µs/op) |
| parseHistory (8-entry history) | ~26,877 ops/sec (37.21 µs/op) |
| isTerminal (14 states) | ~1,599,527 ops/sec (0.63 µs/op) |
| transitionTableJson (23 edges) | ~57,975 ops/sec (17.25 µs/op) |
| transitionTable (23 edges) | ~106,082 ops/sec (9.43 µs/op) |
| stateDiagram (23 edges) | ~89,082 ops/sec (11.23 µs/op) |
| readmeDiagramInSync (README file read) | ~1,334 ops/sec (749.73 µs/op) |
| isOverdue (4-task corpus) | ~851,579 ops/sec (1.17 µs/op) |
| subscribe (full lifecycle, 1 collecting listener) | ~15,155 ops/sec (65.99 µs/op) |
| subscribe onError (full lifecycle, 1 throwing listener) | ~534.4 ops/sec (1871.30 µs/op) |
| toJSON + fromJSON snapshot round-trip (8 entries) | ~6,486 ops/sec (154.18 µs/op) |
| toJSON + fromJSON policy snapshot round-trip (10 entries, rolePolicy + budgets) | ~7,198 ops/sec (138.92 µs/op) |
| getSlaDeadline (14 states, 2 set) | ~1,358,182 ops/sec (0.74 µs/op) |
| MAX_NOTE_LENGTH note guard (2-case corpus) | ~2,972 ops/sec (336.45 µs/op) |
| MAX_EVIDENCE_LENGTH evidence guard (2-case corpus) | ~2,043 ops/sec (489.47 µs/op) |
| MAX_PAYOUT_REF_LENGTH payoutRef guard (2-case corpus) | ~2,123 ops/sec (471.01 µs/op) |
| MAX_ACTOR_LENGTH actor guard (2-case corpus) | ~3,274 ops/sec (305.46 µs/op) |
| MAX_IDEMPOTENCY_KEY_LENGTH idempotencyKey guard (2-case corpus) | ~1,686 ops/sec (593.25 µs/op) |
| MAX_TASK_ID_LENGTH taskId guard (2-case corpus) | ~2,063 ops/sec (484.64 µs/op) |
| MAX_EVENT_ID_LENGTH eventId guard (2-case corpus) | ~2,071 ops/sec (482.93 µs/op) |
| setSlaDeadline + clearSlaDeadline (OPEN task write cycle) | ~219,180 ops/sec (4.56 µs/op) |
| benchTransition (single step, snapshot restore) | ~78,253 ops/sec (12.78 µs/op) |
| history getter (defensive copy, 64 entries) | ~18,182 ops/sec (55.00 µs/op) |
| tasksApproachingDeadline (6 mixed tasks, 24h window) | ~625,381 ops/sec (1.60 µs/op) |
| nextSlaDeadline (8 mixed tasks, earliest future deadline) | ~412,844 ops/sec (2.42 µs/op) |
| tasksByState (12 mixed-state tasks, OPEN slice) | ~2,595,865 ops/sec (0.39 µs/op) |
| tasksByActor (6 mixed-actor tasks, moderator slice) | ~331,160 ops/sec (3.02 µs/op) |
| tasksByEvent (6 mixed tasks, RESUBMIT slice) | ~132,966 ops/sec (7.52 µs/op) |
| tasksByFilters (6 mixed tasks, reviewer + IN_REVIEW + REJECT slice) | ~110,190 ops/sec (9.08 µs/op) |
| reconcilePayouts (5 PAID tasks, 4 ledger rows, five groups) | ~64,708 ops/sec (15.45 µs/op) |
| diffTaskSnapshots (25-entry history, 3 appended, payout + SLA change) | ~5,332 ops/sec (187.54 µs/op) |
| payoutAging (10-task batch, four buckets + 7d/30d boundaries) | ~23,146 ops/sec (43.20 µs/op) |
| tasksByPayoutRef (6-task batch, 2 hits under one ref) | ~75,620 ops/sec (13.22 µs/op) |
| formatMinorUnits (12 fixed vectors, pinned strings) | ~535,830 ops/sec (1.87 µs/op) |
| parseMinorUnits (10 fixed vectors, pinned minor units) | ~285,984 ops/sec (3.50 µs/op) |
| toMinorUnits/fromMinorUnits (4-vector conversion + 0.333 rounding) | ~2,554,579 ops/sec (0.39 µs/op) |
| nextTaskDeadline (8 mixed tasks, earliest whole-map deadline) | ~149,167 ops/sec (6.70 µs/op) |
| budget counts (resubmit/dispute/visit, 12-entry task) | ~2,029,649 ops/sec (0.49 µs/op) |
| budget remaining (resubmit/dispute/visit, fresh task) | ~2,959,861 ops/sec (0.34 µs/op) |
Environment: Node v24.22.1, linux/x64, AMD EPYC 9D25 (virtualized;
shared host under load, so numbers vary run to run — several paths
swing widely between runs on this host, so treat each figure as an
order of magnitude, not a precise rate). The PayoutWebhookOutbox stats row above was measured on a
2026-11-18 run; the retryPayoutWebhookOutbox and budget remaining
rows were measured on 2026-11-17 runs; the isSettlementComplete row
was measured on a 2026-11-20 run; the remainingOwed row was measured on a
2026-11-30 run; the stuckTasks row was measured on
a 2026-11-28 run; the verifyPayoutWebhookStrict row was measured on
a 2026-11-29 run; the maxConcurrency rows were measured on a
2026-12-01 run; the dispatchArbitration approve/reject,
createQuorum + approveSigned, and quorum signed-snapshot rows
were measured on a 2026-12-02 run; the verifyPayoutWebhook Ed25519 row
was measured on a 2026-12-04 run; the buildPayoutWebhook Ed25519,
dispatchArbitration split, Quorum restoreQuorum, and Quorum remainingApprovals rows were measured
on a 2026-12-04 run; the approvalStatement, Quorum snapshot, Quorum revoke cycle, and Quorum maxApprovalAgeMs expiry rows were measured on a
2026-12-05 run; the quorum plain approve to threshold row was measured on a
2026-12-05 run; the dispatchArbitration requireVerifiedApprovals row was measured on a
2026-12-05 run; the settleArbitrationSplitCents row was measured on a
2026-12-05 run; the deliverPayoutWebhook Ed25519 row was measured on a
2026-12-07 run; the keyed NDJSON round-trip row was measured on a 2026-12-08 run; the buildTaskSettlementReport row was measured on a
2026-12-09 run; the taskSettlementReportsToNdjson /
taskSettlementReportsFromNdjson rows were measured on a 2026-12-09
run; the dispatch PARTIAL_PAYOUT (single installment) /
dispatch PARTIAL_PAYOUT sequence rows were measured on a 2026-12-10
run; the renderTaskSettlementReportJson /
parseTaskSettlementReportJson / diffTaskSettlementReport rows were
measured on a 2026-12-11 run; the renderTaskSettlementReportCsv /
parseTaskSettlementReportCsv rows were measured on a 2026-12-11
run; the verifyPayoutWebhookStrict future-skew guard row was measured
on a 2026-12-11 run; the totalRemainingOwed row was measured on a
2026-12-12 run; the MAX_EVIDENCE_LENGTH / MAX_PAYOUT_REF_LENGTH
guard rows were measured on a 2026-12-12 run; the MAX_ACTOR_LENGTH /
MAX_IDEMPOTENCY_KEY_LENGTH guard rows were measured on a 2026-12-12
run; the MAX_TASK_ID_LENGTH / MAX_EVENT_ID_LENGTH guard rows
were measured on a 2026-12-12 run; the rest of the table is the
2026-11-16 run. Machine-local
measurements for capacity planning, not guaranteed throughput —
run `npm run bench` on your own hardware.

## License

MIT

Changes are recorded in [CHANGELOG.md](CHANGELOG.md).
