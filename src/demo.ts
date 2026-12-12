/**
 * Demo: drive one task from DRAFT to PAID — its first submission is
 * REJECTed in QA and RESUBMITted before it passes on re-review — print
 * the append-only audit history, verify that history's hash chain
 * with `verifyHistoryChain` (the intact chain passes; a detached
 * copy whose PAYOUT_COMPLETE entry's `payoutAmount` is altered by 1
 * is detected, and the original history re-verifies untouched), run
 * a second task through the SLA
 * watchdog branch (an advisory deadline passes, `expiredTasks()`
 * screening finds the task, and a watchdog explicitly dispatches
 * EXPIRE into the EXPIRED terminal state), run a third task through
 * the DISPUTE appeal branch (a REJECTED task is DISPUTEd into
 * DISPUTED and an arbitrator's ARBITRATE_REJECT lands it back in
 * REJECTED, consuming the task's one demo dispute), then build the
 * signed payout webhook for the settled task and verify it the way
 * a receiver would, print that webhook's complete
 * `PayoutWebhookPayload` JSON — the exact signed body, its field
 * set in canonical key order, and what the signature covers (a
 * one-byte tamper of the JSON fails) — feed its `eventId` through a receiver-side
 * `PayoutEventDedupe` under an injected fixed clock (the first
 * delivery is booked, the redelivery is skipped as a duplicate,
 * and the same id is accepted again once the demo TTL lapses),
 * then probe a fresh dedupe with the read-only `has(eventId)` on
 * a fixed probe id — unseen before any recording, seen after a
 * first `checkAndRecord` with `stats()` unmoved by the probes,
 * still seen on a repeat probe, and unseen again once the demo
 * TTL lapses at exactly its boundary — run the batch builder
 * (`buildPayoutWebhooks`) over all three demo tasks — the
 * settlement-peak pipeline in which each non-PAID task fails only
 * itself and every built webhook is verified in turn — then fan
 * the main task's payout event out with
 * `deliverPayoutWebhookToMany` to three fixed endpoints under one
 * shared fixed `eventId` / `now`, each endpoint signed with its
 * own demo secret and delivered through an injected fake fetch
 * (one endpoint answers 500 on every attempt and exhausts its
 * retries; the other two still succeed — a failing endpoint never
 * blocks the rest), parse a fixed 6-value corpus of would-be
 * `Retry-After` hints with `parsePayoutRetryAfter` under the
 * fan-out segment's shared fixed instant reused as `nowMs`
 * (delay-seconds and HTTP-date forms normalized to milliseconds,
 * a past date clamped to 0, and garbage / absent values falling
 * back to `undefined` — the hint a 429 response would have used
 * to set the risk endpoint's next retry delay) — and finally
 * run a reconciliation screening branch: two more tasks driven to
 * PAID under fixed-literal timestamps, one settled with no
 * `payoutRef` on its `PAYOUT_COMPLETE` entry and one settled for
 * less than its `ACCEPT` quote, screened together with the three
 * earlier tasks by `unreconciledPayouts()` / `mismatchedPayouts()`
 * / `totalPaidOut()` — the post-settlement finance pass a platform
 * runs after payout day — and a quoted-total branch that sums the
 * owed half of the same batch with `totalQuoted()` (plus one more
 * task ACCEPTed with a quote of 9999 and then REJECTed, pinning the
 * owed total 6500 and the quoted-vs-settled gap -9849) — run a sixth
 * task through the dispatch
 * subscription branch (a collecting listener subscribed before any
 * dispatch receives each `(event, from, to)` in order, matching
 * the audit history entry for entry, and — after unsubscribe —
 * receives nothing for one further dispatch), run three more
 * tasks through the stale-task dwell screening branch (each task's
 * history ends at a fixed literal timestamp, so at one fixed
 * screening `now` the dwell in its current state — `now` minus the
 * last history entry's `at` — is exact: one task has sat in OPEN
 * past its dwell budget but its SLA deadline is still ahead, one
 * has sat in IN_REVIEW within its dwell budget but its SLA
 * deadline has passed, and one is within both — so `staleTasks()`
 * and `expiredTasks()` select different subsets of the same batch,
 * printed side by side), run four more tasks through the
 * stale-task batch execution branch (at the same fixed `now`,
 * `actOnStaleTasks()` runs an ABANDON action over the batch: a
 * stale task stuck in SUBMITTED — a state with no ABANDON edge —
 * fails in isolation and is left untouched, the stale ACCEPTED
 * and CAPTURING tasks after it are still abandoned, and a fresh
 * ACCEPTED task is never attempted), run three more tasks through
 * the SLA watchdog batch execution branch (a fresh rebuild of the
 * SLA screening batch's fixed-literal setup under the very same
 * fixed screening `now` — the executor mutates its inputs and the
 * original branch tasks are already settled — on which
 * `expireOverdueTasks()` dispatches EXPIRE for both overdue tasks
 * while the not-yet-overdue task produces no result entry at all,
 * and the screening subset is printed beside the execution's
 * acted set: the two agree), a stuck-task screening branch (three
 * more tasks at the very same fixed screening `now`: an overdue
 * REJECTED task with no EXPIRE edge, an overdue OPEN task the
 * watchdog can expire, and a not-yet-overdue ACCEPTED task —
 * `expiredTasks()` selects the two overdue ones, `stuckTasks()`
 * selects only the REJECTED one, and the two selections partition
 * the overdue set with no overlap and no omission), an
 * event-sourcing replay
 * segment: the main task's audit history is exported with
 * `historyToNdjson()`, printed in full, parsed back with
 * `historyFromNdjson()`, and replayed with
 * `TaskLifecycle.fromHistory()` — the history alone, as the single
 * source of truth, rebuilds the same PAID terminal state — and
 * a time-travel segment: a dedicated task walks PUBLISH ->
 * ACCEPT -> START_CAPTURE at fixed 10:00 / 11:00 / 12:00, and
 * `stateAt()` is queried before the first entry (DRAFT), exactly
 * on the PUBLISH timestamp (OPEN — the boundary is inclusive),
 * between ACCEPT and START_CAPTURE (ACCEPTED), exactly on and
 * after the START_CAPTURE timestamp (CAPTURING), with
 * `stateAtFromHistory()` agreeing over the raw log and an
 * unparseable query time rejected with the pinned error — and
 * finally an allowed-events listing segment: `allowedEvents(state)`
 * is run over all 14 states in transition-table order and printed
 * as a one-line-per-state overview — the query a task-list UI or a
 * watchdog consults to decide what a task can do next — with the
 * four terminal states (PAID / SPLIT_SETTLED / ABANDONED / EXPIRED) returning the
 * empty list, and the main task's own PAID state called out on its
 * own line as that same empty set — and finally a standalone
 * history parsing segment: a fixed JSON text carrying the same
 * five-entry PUBLISH..BEGIN_REVIEW chain that opens the main
 * task (fixed timestamps, hashless legacy form) is parsed with
 * `parseHistory` alone — no `TaskLifecycle` instance involved —
 * printed entry by entry, and compared against the main task's
 * own history prefix on one line; a detached copy whose third
 * entry's `from` is rewritten is rejected, asserted outside the
 * printed parse and reported on one closing line — and finally a
 * transition-table JSON export segment: `transitionTableJson()`
 * exports the whole transition table as canonical JSON for
 * front-end / docs tooling, and the demo prints an export summary
 * (the 22-edge total plus the first, payout, and last edges,
 * hand-pinned in the segment comment and cross-checked against
 * the committed transition-table snapshot by the demo tests) —
 * the machine-readable counterpart of the state diagram a reader
 * has only seen rendered as Mermaid so far — and finally a state
 * diagram generation segment: `stateDiagram()` renders that same
 * table as the Mermaid stateDiagram-v2 block the README embeds
 * verbatim, and the demo prints a generation summary (the
 * 27-line total and 22-edge count plus the first, second,
 * initial, first-edge, last-edge, and last lines, hand-pinned in
 * the segment comment and cross-checked against the full
 * generated block by the demo tests) — the docs-drift guard's
 * own output, shown instead of only asserted — and finally a
 * README diagram sync check segment: `readmeDiagramInSync()`
 * (imported directly from `src/diagram.ts`, as the benchmark
 * does — it is not re-exported from the package entry) reads
 * this repo's README and reports whether it embeds the exact
 * generated block, and the demo prints that verdict (hand-pinned
 * to `true` in the segment comment and cross-checked against
 * the diagram tests) — the sync conclusion itself, shown
 * instead of only asserted by the test suite — and finally a
 * JSON snapshot round-trip segment: the main task is exported
 * with `toJSON()`, serialized with `JSON.stringify` (the demo
 * prints the serialized byte count), parsed back and restored
 * with `TaskLifecycle.fromJSON()`, and the demo asserts outside
 * the printed lines that the restored task's state, full
 * history, and history-derived used RESUBMIT count match the
 * original, and that re-exporting the restored task yields the
 * identical snapshot content at the same serialized length
 * (fromJSON normalizes history-entry key order; values and
 * hashes are unchanged) — the persistence round-trip a
 * document store would rely on, shown instead of only asserted
 * by the serialization tests — and finally a single-task payout
 * reconciliation detail segment: `payoutMismatch()` is called on
 * the reconciliation branch's two settled tasks one at a time —
 * the mismatched task (its `ACCEPT` quote hand-pinned at 4000 in
 * the branch comment, settled 3750.5) prints its full detail
 * `{ quoted, paid, delta }` with delta -249.5, and the task that
 * settled exactly as quoted (2500 against 2500) prints the
 * no-mismatch form, `undefined` — the per-task follow-up finance
 * runs after the batch `mismatchedPayouts()` screen flags a task,
 * shown instead of only asserted by the reconciliation tests —
 * and a snapshot version envelope segment: the main
 * task's snapshot `v` field is printed and asserted equal to
 * the imported `SNAPSHOT_VERSION`, a detached copy retagged
 * `v: 2` is passed to `TaskLifecycle.fromJSON()` and its
 * rejection error is printed (the future format is refused,
 * not silently misread), and the original snapshot is read
 * back afterwards to show it still restores — the version
 * gate a document store relies on when a snapshot format
 * evolves, shown instead of only asserted by the snapshot
 * version tests — and a note length limit segment:
 * a dedicated task is dispatched under a fixed timestamp
 * with a note of exactly `MAX_NOTE_LENGTH` (32768)
 * characters and succeeds (only the note's length is
 * printed, never the note itself), and a following dispatch
 * with a note one character over the limit (32769) is
 * rejected with the length error, leaving the task's state
 * and history untouched — the audit-history anti-bloat
 * guard, shown instead of only asserted by the actor/note
 * hardening tests — and finally a standalone overdue
 * judgement segment: `isOverdue(task, now)` is called on
 * fixed tasks at fixed instants and its five boundary
 * verdicts are printed — before the deadline `false`,
 * exactly at the deadline `true` (the boundary is
 * inclusive), after the deadline `true`, a task with no
 * deadline `false`, and a terminal task past its deadline
 * `false` — the advisory SLA judgement itself, shown
 * instead of only asserted by the SLA tests (the watchdog
 * branches above show the batch screens built on it) —
 * and finally a terminal-state judgement segment:
 * the standalone `isTerminal(state)` is called over all
 * 14 states in transition-table declaration order and
 * every verdict is printed with that state's outgoing-edge
 * count — only PAID / SPLIT_SETTLED / ABANDONED / EXPIRED are terminal —
 * and the printed terminal set is cross-checked against
 * the transition table itself: it is exactly the set of
 * states with no outgoing edges (the branches above only
 * ever showed the instance getter as a `(terminal: …)`
 * aside on a branch's final line, never the full set) —
 * and finally an SLA deadline clearing segment: a dedicated
 * task carries fixed SLA deadlines for three states and is
 * overdue at a fixed instant; `clearSlaDeadline(state)`
 * clears only its current state's deadline (the read-back
 * is `undefined` and the overdue verdict turns `false`),
 * and `clearSlaDeadline()` with no argument then clears
 * the remaining states' deadlines — the renegotiated /
 * cancelled deadline a reader would otherwise never see
 * revoked, shown instead of only asserted by the SLA tests
 * — and a single-target payout webhook delivery
 * segment: the main task's signed webhook (built above) is
 * delivered with `deliverPayoutWebhook` to one fixed endpoint
 * through an injected fake fetch scripted to answer 500 then
 * 200 (backoffMs 0 with a no-op sleep, so the retry never
 * really waits and no network is touched), and the demo
 * prints the delivery result and asserts outside the printed
 * lines that both captured wire calls carry the byte-identical
 * signed body and that the captured signature verifies over
 * that body — the single-endpoint delivery path a reader has
 * only seen fanned out so far — and finally a subscribe
 * onError error routing segment: a dedicated task carries a
 * listener that throws on every notification, subscribed
 * with a collecting `onError` hook; the demo runs a short
 * fixed-timestamp dispatch chain, prints how many errors
 * `onError` received and the first report's dispatch context
 * (event / from / to), and asserts outside the printed lines
 * that every dispatch still succeeded, the audit history is
 * complete, every routed context matches the hand-pinned
 * chain, and — on a separate probe task — that an `onError`
 * hook that itself throws is swallowed too — the
 * listener-failure observability path a reader has only
 * seen with a collecting listener so far — and a
 * payout dedupe snapshot persistence segment: a fresh
 * `PayoutEventDedupe` under an injected fixed clock records
 * two fixed payout `eventId`s (each new on first sight, a
 * duplicate on immediate redelivery), exports them with
 * `exportSnapshot()` (only the snapshot version and entry
 * count are printed, never the full entries), round-trips
 * the snapshot through JSON text, and restores it with
 * `PayoutEventDedupe.restore()` — the restored store's
 * observability counters start at zero, yet both ids still
 * read as duplicates and an unseen id reads as new — and a
 * detached copy of the snapshot with its version rewritten
 * to 2 is rejected with the exact invalid-snapshot error —
 * the receiver-restart persistence path a reader has only
 * seen asserted by the dedupe snapshot tests so far —
 * a payout dedupe stats observability segment:
 * a fresh `PayoutEventDedupe` under an injected fixed clock
 * with a small `maxEntries` runs a pinned script (a new
 * `eventId`, its immediate redelivery, two more new ids that
 * fill the store, and a fourth new id that evicts the least
 * recently seen one), printing `stats()` — the `{ size,
 * hits, misses, evictions }` counters — after every step,
 * and a returned stats object is then mutated to show the
 * snapshot is a detached copy that leaves the store's own
 * counters unchanged — the receiver-operations
 * observability surface a reader has only seen asserted by
 * the dedupe stats tests so far —
 * a payout dedupe clear reset segment: a fresh
 * `PayoutEventDedupe` under an injected fixed clock records
 * one fixed payout `eventId` (new on first sight, a duplicate
 * on immediate redelivery, its stats pinned), then calls
 * `clear()` — printing size and stats back at all zero — and
 * records the same `eventId` again, which reads as a new
 * event (`false`) with the counters re-accumulating from
 * zero — the explicit reset surface (key rotation, test
 * isolation, window reset) a reader has only seen asserted
 * by the dedupe clear test so far, and could otherwise
 * mistake for something only TTL expiry can do —
 * and a payout webhook 429 Retry-After delivery
 * segment: the main task's signed webhook is delivered
 * with `deliverPayoutWebhook` to one fixed endpoint
 * through an injected fake fetch scripted to answer 429
 * with a pinned `Retry-After: 30` header on the first
 * attempt and 200 on the retry, with a recording fake
 * sleep in place of a real wait — the recorded sleep is
 * exactly the parsed hint (30 s = 30000 ms) clamped to
 * the segment's `maxRetryDelayMs` (5000), never the
 * exponential backoff — the actual end-to-end wait a
 * reader has only seen parsed in isolation and asserted
 * by the delivery tests so far —
 * and finally a payout webhook AbortSignal segment:
 * the main task's signed webhook is delivered with
 * `deliverPayoutWebhook` under an external `AbortSignal`
 * in two pinned forms — a signal aborted before the call
 * (zero fetch calls, the result reports
 * `{ ok: false, attempts: 0, error: "payout webhook delivery aborted" }`)
 * and a signal aborted inside the backoff sleep after a
 * first 500 answer (the pending 30000 ms wait is cut
 * short, no second attempt is started, and the result
 * reports the one attempt actually made, with its 500
 * status and the same pinned error) — the caller
 * cancellation path a reader has only seen asserted by
 * the payout webhook abort-signal tests so far —
 * and a payout webhook freshness window segment:
 * a fixed notification built from the main task at a
 * pinned signing time is verified with
 * `verifyPayoutWebhook`'s opt-in freshness window under
 * injected receiver clocks — inside the `maxAgeMs`
 * window it verifies, exactly at the window boundary it
 * still verifies (only `now - at > maxAgeMs` fails), the
 * same body and signature past the window fail closed
 * even though the signature alone still verifies, and a
 * payload lying further ahead of the receiver than
 * `maxFutureSkewMs` allows also fails closed — the
 * replay bound a reader has only seen asserted by the
 * payout webhook freshness and future-skew tests so far —
 * and a payout webhook event-id gate segment:
 * two fixed notifications built from the main task at
 * a pinned signing time — one carrying a fixed
 * `eventId`, one the same payload with `eventId`
 * dropped and re-signed over its own bytes — are
 * verified with `verifyPayoutWebhook`'s opt-in
 * `requireEventId` gate: the keyed notification
 * verifies with and without the gate, the keyless one
 * fails closed under the gate and still verifies
 * without it (the legacy default) — the dedupe-key
 * guard a reader has only seen asserted by the
 * requireEventId tests so far —
 * and a payout webhook strict verification segment:
 * one fixed notification built from the main task at
 * a pinned signing time is verified with
 * `verifyPayoutWebhookStrict` under injected receiver
 * clocks — fresh (1 minute after signing) it verifies,
 * exactly `STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS` after signing
 * it still verifies (the max-age boundary is inclusive)
 * while 1 ms past that boundary it fails closed,
 * with the payload 30 seconds ahead of the receiver it
 * verifies and exactly `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS`
 * ahead it still verifies (the future-skew boundary is
 * inclusive) while 1 ms further ahead it fails closed,
 * 10 minutes after signing it fails closed even though
 * the signature alone still verifies, and the same
 * payload with `eventId` dropped and re-signed over its
 * own bytes fails closed at the fresh clock — the
 * three-gates-on recommended receiver path a reader has
 * only seen asserted by the verifyPayoutWebhookStrict
 * tests so far —
 * and a payout reference enforcement segment:
 * a dedicated task constructed with
 * `requirePayoutRef: true` is driven to PAYOUT_PENDING
 * under fixed timestamps and its `PAYOUT_COMPLETE`
 * without a `payoutRef` is rejected with the pinned
 * `payout reference required: …` error, leaving its
 * state and history untouched; the same dispatch with
 * a pinned `payoutRef` then succeeds and the history's
 * last entry carries that reference verbatim; a second
 * dedicated task under the default (the option unset)
 * completes without a reference — the fail-fast
 * settlement gate a reader has only seen asserted by
 * the requirePayoutRef tests so far —
 * and a payout amount enforcement segment:
 * a dedicated task under the default (the option unset)
 * settles without an amount, while a second dedicated
 * task constructed with `requirePayoutAmount: true` is
 * driven to PAYOUT_PENDING under fixed timestamps and
 * its amount-less `PAYOUT_COMPLETE` is rejected with
 * the pinned `payout amount required: …` error, leaving
 * its state and history untouched; a snapshot round-trip
 * keeps the gate — the restored task rejects an
 * amount-less completion the same way — and the restored
 * task then settles with a pinned `payoutAmount` of 250
 * (an integer-cent amount, $250.00) carried verbatim on
 * its last history entry — the fail-fast settlement gate
 * a reader has only seen asserted by the
 * requirePayoutAmount tests so far —
 * and an actor attribution enforcement segment:
 * a dedicated task under the default (the option unset)
 * dispatches PUBLISH without an actor into OPEN — the
 * advisory default stays backward compatible — while a
 * second dedicated task constructed with
 * `requireActor: true` rejects an actor-less PUBLISH
 * with the pinned `actor required: …` error, leaving
 * its state and history untouched; the same dispatch
 * with actor "researcher" then succeeds, and a snapshot
 * round-trip keeps the gate — the restored task rejects
 * an actor-less ACCEPT the same way before accepting
 * one with an actor — the fail-fast audit-attribution
 * gate a reader has only seen asserted by the
 * requireActor tests so far —
 * and finally a dispatch idempotency key segment:
 * a dedicated task dispatches under fixed timestamps
 * with pinned `idempotencyKey`s — the same key sent
 * twice for the same event appends a single history
 * entry and notifies its listener once; after the task
 * moves on, a retry under the old key still dedupes
 * for the stale original event, returning the current
 * state without throwing `invalid transition`, while
 * the same key under a different event is rejected
 * with the pinned `dispatch conflict: idempotency
 * key … was already used for …` error — the key is
 * bound to the dispatch it first executed, so a
 * redelivered payout and a fresh payout that reused
 * the key are not confused; a second dedicated task
 * first fails a dispatch under a pinned key (an
 * illegal transition), which consumes nothing, so the
 * corrected dispatch under the same key then succeeds,
 * and a final dispatch with no key at all appends
 * normally — the retry-safety valve a reader has
 * only seen asserted by the idempotency key tests
 * so far —
 * and finally a keyed audit hash chain segment:
 * a dedicated task constructed with a pinned
 * `auditSecret` is driven under fixed timestamps, so
 * every audit link is HMAC-SHA256 keyed by that secret
 * instead of plain SHA-256; `verifyHistoryChain` with
 * the correct secret verifies it, with a wrong secret
 * it returns `false`, a detached copy whose middle
 * entry gains a `payoutAmount` it never carried also
 * returns `false` under the correct secret, and the
 * same history verified with no secret at all returns
 * `false` too (fail-closed) — the keyed tamper-evidence
 * mode a reader has only seen on the main task's
 * unkeyed chain and in the keyed hash-chain tests and
 * benchmark so far. The secrets themselves are never
 * printed —
 * and finally an event-level RBAC segment:
 * a dedicated task constructed with a pinned
 * `rolePolicy` (PUBLISH only by researcher, ACCEPT
 * only by contributor, arbitration only by
 * senior-moderator) is driven under fixed timestamps:
 * a covered event dispatched by an actor outside the
 * allowlist — or with no actor at all — is rejected
 * with the pinned `actor not authorized for …` error
 * and leaves state and history untouched, an actor
 * inside the allowlist advances the task, events the
 * policy does not cover are unrestricted (no actor
 * needed), and a second dedicated task constructed
 * without any policy arbitrates with no actor at
 * all — the event-level authorization gate a reader
 * has only seen asserted by the RBAC tests so far.
 * Honest limit, printed in the segment itself: an
 * allowlist is an authorization check on the actor
 * name, not identity authentication —
 * and finally a preseeded idempotency keys segment:
 * a dedicated task constructed with a pinned
 * `idempotencyKeys` seed (one entry duplicated) starts
 * with those dispatch keys already consumed — the
 * re-attachment path for `fromHistory()`, whose audit
 * log cannot carry the key set: the duplicate seed is
 * deduped in order in the snapshot, a dispatch under a
 * seeded key is a complete no-op even for an event that
 * is illegal from the current state (no transition
 * validation, no history append, no listener
 * notification), the same event under a fresh key
 * advances once its turn comes and consumes that key,
 * an empty-string seed throws the pinned
 * `invalid option: idempotencyKeys …` error at
 * construction, and a second dedicated task constructed
 * without any seed dispatches keylessly exactly as
 * before — the exactly-once recovery path a reader has
 * only seen asserted by the idempotency key snapshot
 * tests so far.
 * and finally a payout webhook timeout segment:
 * the main task's signed webhook is delivered with
 * `deliverPayoutWebhook` under a pinned per-attempt
 * `timeoutMs` in three forms — a hanging injected
 * fetch that only settles when its abort signal
 * fires is cut off at the pinned 50 ms and the
 * timeout is reported (never thrown) as the pinned
 * `{ ok: false, attempts: 1, error: "webhook delivery timed out after 50ms" }`
 * under `maxAttempts: 1`, so exactly one fetch is
 * made; an invalid `timeoutMs` of 0 throws the
 * pinned `cannot deliver payout webhook: …`
 * configuration error before any request, so zero
 * fetches are made; and the same endpoint under a
 * loose 5000 ms timeout answers 200 at once and
 * reports the unchanged success shape — the
 * per-attempt deadline a reader has only seen
 * asserted by the payout webhook delivery tests so
 * far. Honest limit: the 50 ms wait is the behaviour
 * under test itself, at its pinned short length —
 * the segment asserts the reported result and the
 * fetch counts, never an elapsed wall-clock
 * duration.
 * and finally a payout webhook fan-out timeout
 * override segment: the main task's payout event is
 * fanned out with `deliverPayoutWebhookToMany` in
 * three pinned forms over the same three fixed
 * endpoints (one shared fixed `now` / `eventId`, each
 * endpoint signed with its own demo secret, all
 * delivery through injected fetches — zero real
 * network, zero randomness) — under a loose
 * call-level `timeoutMs` of 5000, the slow endpoint's
 * per-endpoint override of 50 (with its own hanging
 * injected fetch) cuts every one of its attempts off
 * at 50 ms and its result is exactly the pinned
 * timed-out failure shape after 3 attempts, while the
 * two endpoints without an override still succeed and
 * the results stay in input order; an invalid
 * per-endpoint override of 0 lands as exactly
 * `{ ok: false, attempts: 0, error: <the pinned
 * configuration text> }` for that endpoint alone —
 * reported, never thrown, and no fetch is made to it —
 * while the other endpoints are unchanged; and a
 * fan-out with no per-endpoint override anywhere
 * behaves exactly as the fan-out segment above did.
 * Honest limit, as in the timeout segment: the 50 ms
 * waits are the behaviour under test itself, at their
 * length — the segment asserts the
 * reported results and the fetch counts, never an
 * elapsed wall-clock duration.
 * and finally a dispatch `expectedSeq` optimistic
 * concurrency segment: five dedicated tasks under
 * fixed timestamps (zero network, zero randomness)
 * act out the `dispatch(event, { expectedSeq })`
 * guard a reader has only seen asserted by the
 * expectedSeq tests and timed by the benchmark —
 * DEMO-033 is driven to a pinned 2-entry ACCEPTED
 * history and advances exactly one step under
 * `START_CAPTURE` with `expectedSeq: 2`, its last
 * entry hand-pinned (seq 3, START_CAPTURE,
 * ACCEPTED -> CAPTURING, the pinned instant and
 * actor); DEMO-034 at the same pinned history
 * rejects the same dispatch with a stale
 * `expectedSeq: 1` with the pinned
 * `dispatch conflict: expected seq 1 but task is at seq 2`
 * error and its state and history are byte-identical
 * afterwards (through the canonical NDJSON
 * serializer); a fresh DEMO-035 advances under
 * `expectedSeq: 0`, the guard for an empty history;
 * a DEMO-036 probe rejects `-1` and `1.5` with their
 * pinned `invalid dispatch options: …` configuration
 * errors and appends nothing; and DEMO-037, at the
 * same pinned history, advances under a dispatch
 * with no `expectedSeq` at all, exactly as before
 * the guard existed. Honest limit, as in the
 * DispatchOptions docs: this is a single-process
 * optimistic lock against the in-memory history —
 * cross-process writers still need compare-and-swap
 * in the durable store itself.
 * and an expectedSeq-guarded settlement segment:
 * one more task (DEMO-060) driven to PAYOUT_PENDING
 * under fixed timestamps, whose PAYOUT_COMPLETE
 * with a stale expectedSeq and an idempotency key
 * is rejected with the pinned dispatch-conflict
 * error and consumes nothing — not even the key —
 * so building its payout webhook while it is still
 * PAYOUT_PENDING is refused with the pinned
 * not-PAID error; the same key retried with the
 * fresh seq settles it to PAID, its signed webhook
 * builds and verifies, and a same-key repeat with
 * the fresh seq is a no-op — the successful retry
 * consumed the key, the conflict never did.
 * a stale patrol segment: five further
 * tasks screened by `staleTasks()` alone at the
 * stale branches' fixed `now` under a patrol budget
 * map (the parameter the library calls
 * `maxAgeByState`: DRAFT / OPEN / PAID at 7 days
 * each, IN_REVIEW deliberately absent) — exactly
 * one task is stale; the other four are each
 * excluded for a different pinned reason (exactly
 * at the budget, terminal, no history, unmapped
 * state) — with a notify-only disposition through
 * `actOnStaleTasks()` that dispatches nothing, and
 * a fail-fast check pinning the exact configuration
 * error an unknown state name in the map throws,
 * an Idempotency-Key header segment:
 * one more PAID task whose signed payout webhook is
 * delivered twice to a real loopback receiver — the
 * first delivery and the redelivery of the same
 * webhook object — and both captured requests carry
 * `Idempotency-Key` equal to the payload `eventId`
 * (deliverPayoutWebhook has no separate key option:
 * the eventId IS the idempotency key), with the
 * captured wire body verified under the demo secret
 * as the contrast: the header is an unsigned
 * transport hint, the verified body's `eventId` is
 * the authoritative dedup key, and finally an
 * X-Event-Id header segment: one more PAID task
 * whose signed payout webhook is delivered twice
 * to a real loopback receiver — the first delivery
 * and the redelivery of the same webhook object —
 * and both captured requests carry `X-Event-Id`
 * equal to the payload `eventId`, with the
 * `Idempotency-Key` header on the same requests
 * carrying the same value as the coexistence
 * contrast (one event, two header names for it) —
 * and finally a payout webhook outbox segment:
 * the main task's payout event is delivered to
 * the billing endpoint through a scripted fetch
 * that answers 500 three times — each failure
 * recorded in a `PayoutWebhookOutbox` on a fixed
 * clock — so after two failures the pair is still
 * pending (attempts 2) and after the third it
 * dead-letters at the maxAttempts cap of 3, the
 * one that needs a human; a second event fails
 * once and then delivers 200, so its success
 * clears its own pair and the ledger ends
 * pending 0, dead letter 1. The demo then shows
 * the error cap: a fixed 1500-character failure
 * error is truncated to exactly 1024 characters
 * ending in the `…[truncated]` marker, a short
 * error passes through verbatim, and a fresh
 * outbox stores the capped form as the pair's
 * `lastError`. The demo then shows
 * the dead letter coming back: `redrive()` at a
 * fixed later clock moves the pair back to pending
 * with attempts reset to 0, a second redrive while
 * pending is rejected with the pinned error, and
 * one scripted 200 after the fix clears the pair,
 * so the ledger ends pending 0, dead letter 0.
 * The demo then shows the retry loop over a fresh
 * ledger: `retryPayoutWebhookOutbox` re-delivers
 * the one pending pair — first attempt 500, second
 * 200 — with `maxRounds: 2, backoffMs: 0, jitterMs: 0`,
 * so the summary reports attempted 2, acknowledged 1,
 * still pending 0, dead letter 0; a `dryRun: true`
 * rehearsal over a second pending pair reports
 * wouldRetry 1 with attempted 0 and acknowledged 0
 * and leaves the ledger unchanged.
 * The one deliberate
 * difference from the sibling escrow demo's
 * outbox segment: this repo's delivery reports
 * failures as a result instead of throwing, so
 * the segment records each attempt from the
 * result's `ok` branch, never a try/catch.
 * All sides are asserted outside the printing
 * against hand-pinned expectations.
 *
 * Usage: `npm run demo` (builds with tsc, then runs node on the compiled
 * output). Zero runtime dependencies: this file only imports the state
 * machine itself.
 *
 * The script is structured as an importable `runDemo()` (the same
 * shape as the sibling demos in rfc9421-signing-demo and
 * escrow-state-machine-ts): it returns all nine tasks, the screening
 * results, the built webhook and its verification outcome, the
 * multi-endpoint fan-out delivery result and the wire copies the
 * injected fake fetch received, the Retry-After parsing results
 * for the fixed corpus under the fan-out instant, the
 * NDJSON export of the main task's history and the task replayed
 * from it, the allowed-events listing for all 14 states with the
 * main task's own (empty) allowed set, the standalone-parsed
 * external history entries with their main-prefix match verdict
 * and the invalid copy's rejection message, the transition-table
 * JSON export text with its parsed-back edges, the generated
 * state diagram text with its edge-line count, the README
 * diagram sync check verdict, the main task's JSON snapshot text
 * with its serialized byte length, the task restored from that
 * snapshot, and its history-derived used RESUBMIT count, the
 * single-task payout reconciliation detail for the mismatched
 * task and the exactly-settled task's undefined detail, the
 * snapshot version carried on the main snapshot with the
 * future-version rejection error and the state the original
 * snapshot restores to afterwards, the note-length-limit
 * task with its limit, boundary and over-limit note
 * lengths, rejection error, and post-rejection state and
 * history length, the standalone overdue judgement
 * segment's three tasks with its hand-pinned deadline and
 * its five verdicts (before / at / after the deadline, no
 * deadline, and terminal), the terminal-state judgement
 * segment's per-state verdicts with the terminal set and
 * the transition table's no-outgoing-edge set it is
 * cross-checked against, the SLA deadline clearing
 * segment's dedicated task with its hand-pinned deadlines
 * and its before / after overdue verdicts and read-backs,
 * the single-target delivery segment's endpoint, result,
 * captured wire calls and wire-body verification verdict,
 * the subscribe onError segment's dedicated task with its
 * collected error reports and its throwing-onError probe
 * task, the payout dedupe snapshot persistence segment's
 * source and restored dedupes with their first-sight /
 * duplicate outcomes, the exported snapshot, the restored
 * store's zeroed stats, its still-duplicate and unseen
 * verdicts, and the tampered copy's rejection error,
 * the payout dedupe stats observability segment's dedupe
 * with its pinned-script outcomes, its per-step stats
 * snapshots (the initial reading plus one after each
 * scripted call), and the stats read back after a detached
 * copy is mutated, the payout dedupe clear reset segment's
 * dedupe with its pinned outcomes (new / duplicate / new
 * again after the clear), its stats before the clear, its
 * all-zero size and stats right after the clear, and its
 * stats after the same id is re-recorded, the payout
 * webhook 429 Retry-After delivery segment's endpoint,
 * result, captured wire calls, recorded sleep delays,
 * and wire-body verification verdict, the payout
 * webhook secret rotation segment's two fixed webhooks,
 * its rotation-window and fail-closed edge verdicts, and
 * its mutual-exclusion configuration error, the payout
 * webhook AbortSignal segment's endpoint, its pre-aborted
 * result with its zero fetch-call count, and its
 * backoff-abort result with its fetch-call count and the
 * recorded sleep delays it entered, the payout webhook
 * freshness window segment's fixed notification, its
 * pinned `maxAgeMs` / `maxFutureSkewMs` windows, and its
 * four verdicts (inside the window, at the boundary,
 * past the window, and beyond the future-skew bound)
 * with the stale notification's signature-only verdict,
 * the payout reference enforcement segment's enforced
 * task with its rejection error and its post-rejection
 * state and history length, its pinned accepted
 * `payoutRef`, and its default (unenforced) task,
 * the dispatch idempotency key segment's main task with
 * its pinned publish key, its duplicate return and
 * post-duplicate history length, its notified event
 * list, its cross-event rejection error and stale retry
 * return and its post-retry history length, and its retry
 * task with its failed-dispatch error and its pinned
 * retry key, the keyed audit hash chain segment's
 * dedicated task with its four verdicts (correct
 * secret, wrong secret, tampered copy under the
 * correct secret, and no secret), the event-level
 * RBAC segment's pinned policy with its policy task,
 * its publish and arbitration rejection errors with
 * their post-rejection states and history lengths,
 * and its policy-free default task,
 * the preseeded idempotency keys segment's seeded task
 * with its pinned seed keys, its deduped snapshot key
 * list, its seeded-key no-op return with its
 * post-no-op state, history length and notification
 * count, its notified event list, its post-fresh-key
 * snapshot key list, its empty-seed construction
 * error, and its seed-free default task with its
 * (absent) snapshot key list, the payout webhook
 * outbox segment's ledger with its pending and
 * dead-letter snapshots after two and after three
 * failures, its dead-lettered and recovered
 * webhooks, the recovered delivery result, the
 * scripted-fetch call counts for both pairs, and
 * the ledger's final pending and dead-letter
 * snapshots, the outbox error-cap probe's truncated
 * and short errors with the `lastError` a fresh
 * outbox actually stored for the long error, the
 * payout webhook outbox retry segment's
 * fresh ledger with its live and dry-run summaries,
 * the stub's two calls in order, and the ledger's
 * pending and dead-letter snapshots after each run,
 * the caller string length-limit segment's
 * six guard probes — overlong dispatch actor, webhook
 * `eventId`, task id, dispatch `idempotencyKey`, dispatch
 * `payoutRef` and arbitration `evidence` rejections with
 * their verbatim errors and zero-residue states, each
 * paired with its exactly-at-the-cap acceptance (the
 * boundary key's same-key retry still dedupes, the
 * at-cap evidence ruling lands APPROVED and the at-cap
 * payoutRef settles PAID), the exact-payout gate segment's gate-on task
 * with its refused underpayment (verbatim mismatch error,
 * state and history untouched), its exact settlement with
 * the `remainingOwed()` balance falling to zero, and its
 * gate-off control task with its underpayment landed in
 * PAID, its positive outstanding balance, and its
 * default-complete / strict-incomplete verdict split,
 * the installment payout segment's task (DEMO-119, quoted
 * 100 — 10000 minor units) with its two `PARTIAL_PAYOUT`
 * tranches of 30 each (distinct payoutRefs) shrinking
 * `remainingOwed()` from 10000 to 7000 to 4000 while the
 * task stays `PAYOUT_PENDING`, and its closing
 * `PAYOUT_COMPLETE` of 40 landing PAID with the final
 * settlement report reading paid 10000, remaining 0,
 * complete true — the multi-tranche settlement a reader
 * has only seen asserted by the partial-payout tests so
 * far,
 * the arbitration evidence gate segment's gate-on task
 * with its refused unevidenced ruling (verbatim error,
 * state and history untouched), its evidenced ruling
 * landing with the reference recorded verbatim on the
 * audit entry, and its gate-off probe task with evidence
 * on a non-arbitration event refused verbatim,
 * the signed quorum snapshot segment's task with its
 * ruling landed through the restored quorum, the
 * exported envelope, the restored quorum, the tampered
 * copy's rejection error, and the snapshot diff
 * between the exported and post-restore snapshots,
 * the settlement report transport segment's task
 * (DEMO-120, quoted 100) with its mid-installment
 * report (paid 3000, remaining 7000, complete false)
 * rendered to canonical JSON, parsed back deep-equal
 * with a byte-identical re-render, its closing
 * payment's after report (paid 10000, remaining 0,
 * complete true), the `diffTaskSettlementReport`
 * between the two (state, paid, remaining, payoutRef
 * and complete move; the quote does not), and a
 * three-report NDJSON batch (DEMO-111 / DEMO-119 /
 * DEMO-120) exported, imported back deep-equal and
 * re-exported byte-identically — the report
 * transport a reader has only seen asserted by the
 * report JSON / diff / NDJSON tests so far,
 * the quorum snapshot restore segment's plain
 * `restoreQuorum` round-trip — a 2-of-3 quorum one vote
 * in, snapshotted, JSON round-tripped and restored with
 * the count unchanged, then reaching threshold on the
 * second vote, with a threshold-mismatched restore
 * refused verbatim (the plain form carries no MAC, so
 * only trusted snapshots belong in it),
 * the settlement report CSV segment's task (DEMO-121,
 * quoted 100, settled 90) with its underpaid PAID
 * report (paid 9000, remaining 1000, mismatch delta
 * -10) rendered to the two-line CSV, parsed back
 * deep-equal across all eight fields and re-rendered
 * byte-identically — the spreadsheet form a reader
 * has only seen asserted by the report CSV tests so
 * far,
 * the batch remaining-owed segment's six-task batch
 * (DEMO-122..DEMO-127: exact, underpaid, mid-installment,
 * overpaid, quoted-but-unpaid and quoteless) summed by
 * `totalRemainingOwed` to 14000 minor units — the
 * payer-side reconciliation reading, with the overpayment
 * offsetting and the unobservable balances contributing 0,
 * plus the exact `lines` the CLI prints — so tests assert on structured values
 * in-process instead of only regex-matching a child process's stdout.
 * The CLI entry point at the bottom prints those lines unchanged:
 * `npm run demo` output is line-for-line what the pre-refactor
 * top-level script printed, and byte-identical across runs: every
 * timestamp and event id in the demo is a fixed literal (the
 * golden comparison in `test/demo.test.ts` still normalizes
 * timestamps, event ids, signatures and hash links, so the golden
 * stays readable).
 */

import { createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import {
  PayoutEventDedupe,
  PayoutWebhookOutbox,
  TaskLifecycle,
  actOnStaleTasks,
  allowedEvents,
  approvalStatement,
  buildPayoutWebhook,
  buildPayoutWebhooks,
  buildTaskSettlementReport,
  createQuorum,
  deliverPayoutWebhook,
  deliverPayoutWebhookToMany,
  diffQuorumSnapshots,
  diffTaskSnapshots,
  diffTaskSettlementReport,
  diffTaskSettlementsSummaries,
  dispatchArbitration,
  expireOverdueTasks,
  expiredTasks,
  exportSignedQuorumSnapshot,
  formatMinorUnits,
  fromMinorUnits,
  GENESIS_PREV_HASH,
  historyFromNdjson,
  historyToNdjson,
  isOverdue,
  isSettlementComplete,
  isTerminal,
  MAX_ACTOR_LENGTH,
  MAX_EVENT_ID_LENGTH,
  MAX_EVIDENCE_LENGTH,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_OUTBOX_ERROR_LENGTH,
  MAX_PAYOUT_REF_LENGTH,
  MAX_TASK_ID_LENGTH,
  mismatchedPayouts,
  nextSlaDeadline,
  nextTaskDeadline,
  parseHistory,
  parseMinorUnits,
  parsePayoutRetryAfter,
  parseTaskSettlementsCsv,
  parseTaskSettlementReportCsv,
  parseTaskSettlementReportJson,
  parseTaskSettlementsJson,
  payoutAging,
  payoutMismatch,
  reconcilePayouts,
  remainingOwed,
  renderTaskSettlements,
  renderTaskSettlementsCsv,
  renderTaskSettlementReportCsv,
  renderTaskSettlementReportJson,
  renderTaskSettlementsJson,
  replay,
  restoreQuorum,
  restoreSignedQuorumSnapshot,
  retryPayoutWebhookOutbox,
  settleArbitrationSplitCents,
  SNAPSHOT_VERSION,
  staleTasks,
  stateAtFromHistory,
  stateDiagram,
  stuckTasks,
  taskSettlementReportsFromNdjson,
  taskSettlementReportsToNdjson,
  summarizeTaskSettlements,
  tasksApproachingDeadline,
  tasksByActor,
  tasksByEvent,
  tasksByFilters,
  tasksByPayoutRef,
  tasksByState,
  toMinorUnits,
  totalPaidOut,
  totalQuoted,
  totalRemainingOwed,
  transitionTable,
  transitionTableJson,
  truncateOutboxError,
  unreconciledPayouts,
  verifyHistoryChain,
  STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
  STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
  verifyPayoutWebhook,
  verifyPayoutWebhookStrict,
  type ArbitrationSplitSettlementCents,
  type BuildPayoutWebhooksResult,
  type DeliverPayoutWebhookToManyResult,
  type DeliverWebhookResult,
  type ExpireOverdueResult,
  type LedgerPayout,
  type NextSlaDeadline,
  type NextTaskDeadline,
  type PayoutAgingResult,
  type PayoutEventDedupeSignedSnapshotEnvelope,
  type PayoutEventDedupeSnapshot,
  type PayoutEventDedupeStats,
  type PayoutMismatch,
  type PayoutWebhook,
  type PayoutWebhookPayload,
  type PayoutWebhookFetchImpl,
  type PayoutWebhookOutboxEntry,
  type PayoutWebhookOutboxRetrySummary,
  type Quorum,
  type QuorumSignedSnapshotEnvelope,
  type QuorumSnapshot,
  type QuorumSnapshotDiff,
  type ReconcileAmountMismatch,
  type RemainingOwed,
  type RolePolicy,
  type StaleActionResult,
  type TaskEvent,
  type TaskHistoryEntry,
  type TaskSettlementReport,
  type TaskSettlementReportDiff,
  type TaskSettlementReportResult,
  type TaskSettlementsSummary,
  type TaskSettlementsSummaryDiff,
  type TaskSnapshotDiff,
  type TaskState,
  type TransitionEdge,
} from "./index.js";
import { readmeDiagramInSync } from "./diagram.js";

/**
 * Signing secret for the demo webhook only — a placeholder printed in
 * the source, NOT a real credential. A real deployment loads its
 * secret from its own credential store and never commits it.
 */
export const DEMO_WEBHOOK_SECRET = "demo-secret-do-not-use-in-production";

/**
 * Fixed signing instant and event id for the demo's main payout
 * webhook — the single build at the top of runDemo() carries these
 * pinned values (like every other webhook the demo builds), so its
 * `at`, `eventId` and signature are identical on every run and
 * `npm run demo` output is byte-identical across runs. The signing
 * instant sits just after the main chain's last dispatch
 * (2026-03-09T09:55:00.000Z).
 */
export const DEMO_WEBHOOK_NOW = "2026-03-09T10:00:00.000Z";
export const DEMO_WEBHOOK_EVENT_ID = "evt_demo_main_webhook_001";

/**
 * Ed25519 key for the demo's payout-webhook public-key segment only
 * (backlog #1557) — a fixed demo-only key pair, derived in-process
 * from the pinned 32-byte seed below so the printed signature is
 * identical on every run (the demo's byte-identical-output rule).
 * Only the keyId is printed; no key material is ever printed or
 * persisted. This is a demo fixture, NOT a credential: the seed is
 * published in the source and the key signs nothing outside the
 * demo. A real deployment generates its own key pair and publishes
 * the public key (or its `keyId` → key mapping) to its receivers
 * out of band. The segment's signing instant sits five minutes
 * after the HMAC webhook's, under its own event id.
 */
export const DEMO_PAYOUT_WEBHOOK_ED25519_KEY_ID = "demo-ed25519-key-001";
export const DEMO_PAYOUT_WEBHOOK_ED25519_SEED = "demo-ed25519-webhook-key-seed-01";
export const DEMO_PAYOUT_WEBHOOK_ED25519_NOW = "2026-03-09T10:05:00.000Z";
export const DEMO_PAYOUT_WEBHOOK_ED25519_EVENT_ID = "evt_demo_ed25519_webhook_001";
/** PKCS#8 DER prefix for a raw 32-byte Ed25519 seed (RFC 8410). */
const DEMO_ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/**
 * Signing secrets for the demo's closing secret-rotation segment
 * only — placeholders printed in the source, NOT real credentials.
 * A real deployment loads its secrets from its own credential
 * store and never commits them.
 */
export const DEMO_ROTATION_NEW_SECRET = "demo-payout-webhook-secret-new";
export const DEMO_ROTATION_OLD_SECRET = "demo-payout-webhook-secret-old";

/**
 * Audit secrets for the demo's closing keyed hash-chain segment
 * only — placeholders printed in the source, NOT real credentials.
 * A real deployment loads its audit secret from its own credential
 * store and never commits it.
 */
export const DEMO_AUDIT_SECRET = "demo-audit-secret";
export const DEMO_AUDIT_WRONG_SECRET = "demo-audit-secret-wrong";

/**
 * Event-level RBAC policy for the demo's closing rolePolicy
 * segment only — pinned actor names, not credentials. A real
 * deployment authenticates its actors itself; the policy is
 * only an authorization check on the actor name a dispatch
 * carries.
 */
export const DEMO_ROLE_POLICY: RolePolicy = {
  PUBLISH: ["researcher"],
  ACCEPT: ["contributor"],
  ARBITRATE_APPROVE: ["senior-moderator"],
  ARBITRATE_REJECT: ["senior-moderator"],
};

/**
 * Already-consumed dispatch idempotency keys for the demo's
 * closing preseeded-keys segment only — pinned key names, not
 * credentials. The segment seeds its task with this list plus
 * one duplicate of the first entry; the snapshot must carry
 * exactly this deduped list, in this order.
 */
export const DEMO_SEEDED_IDEMPOTENCY_KEYS: string[] = [
  "demo-seed-publish",
  "demo-seed-accept",
];

/**
 * Stale-patrol fixtures for the demo's closing patrol segment
 * (backlog #510): five further tasks screened by `staleTasks` alone
 * on the SAME fixed `now` as the stale branches above
 * (2026-03-22T09:00:00.000Z) under a patrol budget map that
 * deliberately covers three states — DRAFT, OPEN and PAID, each
 * 7 days — while IN_REVIEW carries no budget at all. The map is
 * the `maxAgeByState` parameter of `staleTasks` /
 * `actOnStaleTasks`; the earlier stale branches pass their own
 * maps under local names, so the parameter name itself never
 * appeared in this demo before this segment. Hand-computed
 * expectations (dwell is `now` minus the last history entry's
 * `at`; stale only when STRICTLY past the budget):
 * - DEMO-038 (stale): OPEN at 2026-03-01T09:00 — dwell 21 days
 *   > the 7-day OPEN budget, so it is the ONLY selection.
 * - DEMO-039 (exactly at budget): OPEN at 2026-03-15T09:00 —
 *   dwell exactly 7 days; exactly at the budget is NOT stale.
 * - DEMO-040 (terminal): PAID, last entry at 2026-02-28T09:00 —
 *   dwell 22 days and PAID even carries a patrol budget, but
 *   terminal states are never stale.
 * - DEMO-041 (no history): a fresh DRAFT task that was never
 *   dispatched — DRAFT carries a patrol budget, but with no
 *   history there is no measurable dwell, so it is never stale.
 * - DEMO-042 (unmapped state): IN_REVIEW, last entry at
 *   2026-02-15T09:00 — dwell 35 days, but IN_REVIEW is absent
 *   from the patrol map (no budget = no staleness), so it is
 *   never stale.
 * The patrol disposition is a notify-only action through
 * `actOnStaleTasks` (recording the notified ids, dispatching
 * nothing), so every patrol task keeps its state and history.
 * A separate fail-fast check calls `staleTasks` with an unknown
 * state name in the map and pins the exact configuration error.
 */
export const DEMO_PATROL_NOW = "2026-03-22T09:00:00.000Z";
export const DEMO_PATROL_DAY_MS = 86_400_000;
export const DEMO_PATROL_MAX_AGE_MS = 7 * DEMO_PATROL_DAY_MS;
export const DEMO_PATROL_STALE_TASK_ID = "DEMO-038";
export const DEMO_PATROL_STALE_PUBLISH_AT = "2026-03-01T09:00:00.000Z";
export const DEMO_PATROL_EXACT_TASK_ID = "DEMO-039";
export const DEMO_PATROL_EXACT_PUBLISH_AT = "2026-03-15T09:00:00.000Z";
export const DEMO_PATROL_TERMINAL_TASK_ID = "DEMO-040";
export const DEMO_PATROL_TERMINAL_PUBLISH_AT = "2026-02-20T09:00:00.000Z";
export const DEMO_PATROL_TERMINAL_ACCEPT_AT = "2026-02-21T09:00:00.000Z";
export const DEMO_PATROL_TERMINAL_CAPTURE_AT = "2026-02-22T09:00:00.000Z";
export const DEMO_PATROL_TERMINAL_SUBMIT_AT = "2026-02-24T09:00:00.000Z";
export const DEMO_PATROL_TERMINAL_REVIEW_AT = "2026-02-25T09:00:00.000Z";
export const DEMO_PATROL_TERMINAL_APPROVE_AT = "2026-02-26T09:00:00.000Z";
export const DEMO_PATROL_TERMINAL_REQUEST_AT = "2026-02-27T09:00:00.000Z";
export const DEMO_PATROL_TERMINAL_COMPLETE_AT = "2026-02-28T09:00:00.000Z";
export const DEMO_PATROL_NO_HISTORY_TASK_ID = "DEMO-041";
export const DEMO_PATROL_UNMAPPED_TASK_ID = "DEMO-042";
export const DEMO_PATROL_UNMAPPED_PUBLISH_AT = "2026-02-10T09:00:00.000Z";
export const DEMO_PATROL_UNMAPPED_ACCEPT_AT = "2026-02-11T09:00:00.000Z";
export const DEMO_PATROL_UNMAPPED_CAPTURE_AT = "2026-02-12T09:00:00.000Z";
export const DEMO_PATROL_UNMAPPED_SUBMIT_AT = "2026-02-14T09:00:00.000Z";
export const DEMO_PATROL_UNMAPPED_REVIEW_AT = "2026-02-15T09:00:00.000Z";
export const DEMO_PATROL_STALE_CONFIG_ERROR =
  'invalid maxAgeByState: unknown state "BOGUS"';

/**
 * Fixtures for the demo's closing Idempotency-Key header segment:
 * the dedicated PAID task id, the pinned payload eventId (which is
 * also the Idempotency-Key header value on both deliveries), and
 * the pinned webhook `at` instant. The loopback port is ephemeral
 * and never printed, so the segment's output is byte-identical
 * across runs.
 */
export const DEMO_IDEMPOTENCY_HEADER_TASK_ID = "DEMO-054";
export const DEMO_IDEMPOTENCY_HEADER_EVENT_ID =
  "evt_demo_idempotency_key_001";
export const DEMO_IDEMPOTENCY_HEADER_NOW = "2026-03-24T10:00:00.000Z";

/**
 * Fixtures for the demo's closing X-Event-Id header segment:
 * the dedicated PAID task id, the pinned payload eventId (which is
 * also the X-Event-Id header value on both deliveries, and the
 * Idempotency-Key header value on the same requests), and the
 * pinned webhook `at` instant. The loopback port is ephemeral
 * and never printed, so the segment's output is byte-identical
 * across runs. Next free DEMO number after DEMO-054.
 */
export const DEMO_EVENT_ID_HEADER_TASK_ID = "DEMO-055";
export const DEMO_EVENT_ID_HEADER_EVENT_ID = "evt_demo_x_event_id_001";
export const DEMO_EVENT_ID_HEADER_NOW = "2026-03-25T10:00:00.000Z";

/**
 * Fixtures for the demo's closing jitter backoff segment:
 * the dedicated PAID task id, the pinned payload eventId, and
 * the pinned webhook `at` instant. The loopback port is
 * ephemeral and never printed, and the jittered waits are
 * never printed either — only the intervals they must fall
 * in — so the segment's output is byte-identical across
 * runs despite the random draw. Next free DEMO number
 * after DEMO-055.
 */
export const DEMO_JITTER_TASK_ID = "DEMO-056";
export const DEMO_JITTER_EVENT_ID = "evt_demo_jitter_backoff_001";
export const DEMO_JITTER_NOW = "2026-03-26T10:00:00.000Z";

/**
 * Fixtures for the demo's closing stale-task watchdog reminder
 * loop (backlog #672): the fixed screening instant shared with
 * the stale branches, the 7-day dwell budgets, and the three
 * mixed-batch tasks — one idle past its budget (DEMO-057),
 * one freshly active (DEMO-058), one terminal despite its
 * dwell (DEMO-059, driven to PAID on the patrol terminal
 * task's dates). Next free DEMO number after DEMO-056.
 */
export const DEMO_REMINDER_NOW = "2026-03-22T09:00:00.000Z";
export const DEMO_REMINDER_DAY_MS = 86_400_000;
export const DEMO_REMINDER_MAX_AGE_MS = 7 * DEMO_REMINDER_DAY_MS;
export const DEMO_REMINDER_STALE_TASK_ID = "DEMO-057";
export const DEMO_REMINDER_STALE_PUBLISH_AT = "2026-03-01T09:00:00.000Z";
export const DEMO_REMINDER_STALE_DEADLINE = "2026-03-30T09:00:00.000Z";
export const DEMO_REMINDER_FRESH_TASK_ID = "DEMO-058";
export const DEMO_REMINDER_FRESH_PUBLISH_AT = "2026-03-21T09:00:00.000Z";
export const DEMO_REMINDER_TERMINAL_TASK_ID = "DEMO-059";
export const DEMO_REMINDER_TERMINAL_PUBLISH_AT = "2026-02-20T09:00:00.000Z";
export const DEMO_REMINDER_TERMINAL_ACCEPT_AT = "2026-02-21T09:00:00.000Z";
export const DEMO_REMINDER_TERMINAL_CAPTURE_AT = "2026-02-22T09:00:00.000Z";
export const DEMO_REMINDER_TERMINAL_SUBMIT_AT = "2026-02-24T09:00:00.000Z";
export const DEMO_REMINDER_TERMINAL_REVIEW_AT = "2026-02-25T09:00:00.000Z";
export const DEMO_REMINDER_TERMINAL_APPROVE_AT = "2026-02-26T09:00:00.000Z";
export const DEMO_REMINDER_TERMINAL_REQUEST_AT = "2026-02-27T09:00:00.000Z";
export const DEMO_REMINDER_TERMINAL_COMPLETE_AT = "2026-02-28T09:00:00.000Z";

/**
 * Exact constructor id rejection wording the constructor guard segment pins.
 * Must stay verbatim-equal to the `assert.match` in test/constructorId.test.ts
 * and the `throw` in the TaskLifecycle constructor (src/taskLifecycle.ts).
 */
export const DEMO_CONSTRUCTOR_ID_ERROR =
  "invalid task: id must be a non-empty string";

/** Task id the constructor guard segment uses for the legal construction. */
export const DEMO_GUARD_TASK_ID = "DEMO-044";

/**
 * Task id the history immutability segment uses for its tamper probes.
 * Next free DEMO number after the constructor-guard task.
 */
export const DEMO_HISTORY_TASK_ID = "DEMO-045";

/**
 * Fixed base instant the history immutability segment dispatches under.
 * PUBLISH / ACCEPT / START_CAPTURE land at base, base + 1s, base + 2s,
 * so the segment's printed lines never need timestamp normalization
 * and double runs are byte-identical.
 */
export const DEMO_HISTORY_BASE_AT = "2026-03-23T10:00:00.000Z";

/**
 * Webhook-outbox fixtures (backlog #1042): the delivery-failure
 * ledger story the earlier delivery segments never show — a
 * receiver that answers 500 three times in a row, and a second
 * event that fails once and then recovers. Both webhooks are
 * built fresh from the main task with pinned `eventId`s and
 * pinned `at` instants (the main task's own webhook carries a
 * random `eventId`, so it cannot be printed byte-identically);
 * the dead-letter pair is delivered to the billing endpoint —
 * the same receiver that answered 200 in the fan-out segment,
 * now down — with `maxAttempts: 1` so each scripted 500 is
 * exactly one recorded attempt, and the outbox runs on a fixed
 * clock (its `lastAt` values are never printed, but no wall
 * clock enters the segment either way). The one deliberate
 * difference from the sibling escrow demo's outbox segment
 * (backlog #1024): this repo's `deliverPayoutWebhook` reports
 * a failed delivery as `{ ok: false, ... }` instead of
 * throwing, so the segment records each attempt from the
 * result's `ok` branch — no try/catch anywhere. Hand-pinned
 * expectations — written from `PayoutWebhookOutbox`'s
 * documented counting rules (default `maxAttempts: 3`,
 * attempts capped at the cap, a success clears the pair)
 * and cross-checked against
 * test/payoutWebhookOutbox.test.ts:
 * - after 2 failures the pair is pending (attempts 2) and the
 *   dead letter is empty — still retryable;
 * - after the 3rd failure the pair leaves pending and lands in
 *   `deadLetter()` at attempts 3 (capped at maxAttempts 3),
 *   its `lastError` the exact delivery error below — the one
 *   that needs a human (fix the endpoint, re-issue the event);
 * - the recovered event (its own fixed eventId, built over the
 *   same task with the demo secret) fails once (pending,
 *   attempts 1) and then delivers 200, so the success record
 *   clears the pair — the ledger ends pending 0, dead letter 1.
 * - the dead-lettered pair is then redriven (backlog #1145): once
 *   the downstream is fixed, `redrive()` at a fixed later clock
 *   (13:30) moves it back to pending with attempts reset to 0 and
 *   `lastAt` stamped with the redrive time; redriving it again
 *   while pending throws the pinned error, and one scripted 200
 *   clears the pair — the ledger ends pending 0, dead letter 0.
 * - the retry loop is then shown on its own fresh ledger
 *   (backlog #1207): one pair fails once (pending, attempts 1),
 *   the stub `deliverOne` answers 500 on the first re-delivery
 *   and 200 on the second, so with `maxRounds: 2` the runner's
 *   summary reports attempted 2, acknowledged 1, still pending 0,
 *   dead letter 0; a `dryRun: true` rehearsal over a second
 *   pending pair reports wouldRetry 1 with attempted 0 and
 *   acknowledged 0 and leaves the ledger untouched.
 * All timestamps fixed; the printed lines carry the endpoint,
 * eventIds, and counts only, so no wall clock enters the output.
 */
export const DEMO_OUTBOX_NOW = "2026-03-27T10:00:00.000Z";
export const DEMO_OUTBOX_ENDPOINT =
  "https://billing.example.com/hooks/payout";
export const DEMO_OUTBOX_MAX_ATTEMPTS = 3;
export const DEMO_OUTBOX_DEAD_EVENT_ID = "evt_demo_outbox_001";
export const DEMO_OUTBOX_DEAD_LAST_ERROR =
  "server responded with status 500";
export const DEMO_OUTBOX_RECOVERED_EVENT_ID = "evt_demo_outbox_002";
export const DEMO_OUTBOX_RECOVERED_AT = "2026-03-27T10:00:00.000Z";
export const DEMO_OUTBOX_REDRIVE_NOW = "2026-03-27T13:30:00.000Z";
export const DEMO_OUTBOX_REDRIVE_PENDING_ERROR =
  "PayoutWebhookOutbox: cannot redrive a pending pair (only dead-lettered pairs can be redriven)";
export const DEMO_OUTBOX_RETRY_EVENT_ID = "evt_demo_outbox_003";
export const DEMO_OUTBOX_RETRY_NOW = "2026-03-27T14:00:00.000Z";
export const DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID = "evt_demo_outbox_004";
/**
 * Outbox error-cap fixtures (backlog #1306): the 1024-character
 * ceiling on a stored `lastError` is a fixed literal in the
 * library (`MAX_OUTBOX_ERROR_LENGTH`), so the probe uses a fixed
 * 1500-character error (over the cap) and the pinned marker the
 * library appends to a truncated error (mirroring
 * `src/settlementWebhook.ts`'s `OUTBOX_ERROR_TRUNCATION_MARKER`,
 * which is not exported — the demo's in-process assertions fail
 * loudly if the library ever changes it). The short error reuses
 * {@link DEMO_OUTBOX_DEAD_LAST_ERROR}. All fixed literals, no
 * wall clock.
 */
export const DEMO_OUTBOX_ERROR_CAP_EVENT_ID = "evt_demo_outbox_005";
export const DEMO_OUTBOX_LONG_ERROR = "E".repeat(1500);
export const DEMO_OUTBOX_ERROR_MARKER = "…[truncated]";

/**
 * Caller string length-limit segment (backlog #1068,
 * extended #1693) — the guard family the demo closes
 * with: the dispatch actor probe task, the dispatch
 * idempotencyKey probe task, the arbitration evidence
 * probe task (driven to DISPUTED) and the dispatch
 * payoutRef probe task (driven to PAYOUT_PENDING), plus
 * the fixed `at` for the boundary webhook `eventId`
 * probe (built over the main task, which is PAID by then).
 * The overlong / exactly-at-the-cap strings themselves are
 * `"a" | "e" | "t" | "k" | "v" | "r"` repeated to
 * `MAX_*_LENGTH + 1` / `MAX_*_LENGTH` inside the segment —
 * fixed literals, no randomness, no wall clock. The
 * evidence cap is 32,768 characters; the other five caps
 * are 256.
 */
export const DEMO_LIMIT_ACTOR_TASK_ID = "DEMO-097";
export const DEMO_LIMIT_IDEMPOTENCY_TASK_ID = "DEMO-098";
export const DEMO_LIMIT_EVIDENCE_TASK_ID = "DEMO-128";
export const DEMO_LIMIT_PAYOUT_REF_TASK_ID = "DEMO-129";
export const DEMO_LIMIT_EVENT_ID_NOW = "2026-03-27T10:00:00.000Z";

/**
 * Exact-payout gate segment (backlog #1486) — the gate-on task
 * (DEMO-111, `requireExactPayout: true`) and the gate-off control
 * task (DEMO-112, default options), both quoted 6000 and driven
 * to PAYOUT_PENDING under the same fixed timestamps; the gate-on
 * task first tries to settle 5900 (rejected) and then settles
 * exactly 6000, while the control task settles 5900 and lands
 * PAID. The payout references are pinned literals, every amount
 * a fixed literal — no network, no randomness, no wall clock.
 * Next free DEMO number after DEMO-110.
 */
export const DEMO_EXACT_PAYOUT_TASK_ID = "DEMO-111";
export const DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID = "DEMO-112";
export const DEMO_EXACT_PAYOUT_QUOTED = 6000;
export const DEMO_EXACT_PAYOUT_UNDERPAY = 5900;
export const DEMO_EXACT_PAYOUT_REF = "xfer-demo-exact-111";
export const DEMO_EXACT_PAYOUT_DEFAULT_REF = "xfer-demo-exact-112";

/**
 * Installment payout segment (backlog #1653) — the partial-payout
 * task (DEMO-119, the next free DEMO number after DEMO-118) is
 * quoted 100 (10000 minor units) and driven to PAYOUT_PENDING
 * under fixed literal timestamps, then settles in two
 * `PARTIAL_PAYOUT` tranches of 30 each (distinct payoutRefs)
 * and closes with a `PAYOUT_COMPLETE` of 40 — the cumulative
 * settled amount (30 + 30 + 40) equals the quote, so the final
 * `buildTaskSettlementReport` reads paid 10000, remaining 0,
 * complete true. Every amount a fixed literal — no network, no
 * randomness, no wall clock.
 */
export const DEMO_PARTIAL_PAYOUT_TASK_ID = "DEMO-119";
export const DEMO_PARTIAL_PAYOUT_QUOTED = 100;
export const DEMO_PARTIAL_PAYOUT_FIRST = 30;
export const DEMO_PARTIAL_PAYOUT_SECOND = 30;
export const DEMO_PARTIAL_PAYOUT_FINAL = 40;
export const DEMO_PARTIAL_PAYOUT_FIRST_REF = "xfer-demo-part-1";
export const DEMO_PARTIAL_PAYOUT_SECOND_REF = "xfer-demo-part-2";
export const DEMO_PARTIAL_PAYOUT_FINAL_REF = "xfer-demo-part-final";

/**
 * Settlement report transport segment (backlog #1666) — the
 * report-transport task (DEMO-120, the next free DEMO number
 * after DEMO-119) is quoted 100 (10000 minor units) and driven
 * to PAYOUT_PENDING under fixed literal timestamps, pays one
 * `PARTIAL_PAYOUT` installment of 30, and its mid-installment
 * settlement report is rendered to JSON, parsed back and
 * re-rendered; the closing `PAYOUT_COMPLETE` of 70 then lands
 * PAID, `diffTaskSettlementReport` reports what moved between
 * the two reports, and a three-report batch (the exact-payout
 * DEMO-111, the installment DEMO-119 and this task) round-trips
 * through NDJSON. Every amount a fixed literal — no network,
 * no randomness, no wall clock.
 */
export const DEMO_REPORT_TRANSPORT_TASK_ID = "DEMO-120";
export const DEMO_REPORT_TRANSPORT_QUOTED = 100;
export const DEMO_REPORT_TRANSPORT_INSTALLMENT = 30;
export const DEMO_REPORT_TRANSPORT_FINAL = 70;
export const DEMO_REPORT_TRANSPORT_INSTALLMENT_REF = "xfer-demo-report-part";
export const DEMO_REPORT_TRANSPORT_FINAL_REF = "xfer-demo-report-final";

/**
 * Quorum snapshot restore segment (backlog #1675) — a 2-of-3
 * moderator quorum collects one plain approval under a fixed
 * clock, snapshots, and is restored from the snapshot after a
 * JSON round-trip through the plain `restoreQuorum` (the
 * unauthenticated sibling of the signed-envelope restore the
 * signed quorum segment shows); the restored quorum then
 * collects the second vote and reaches threshold. A restore
 * under a mismatched threshold is refused verbatim. Fixed
 * clock, fixed signer ids — no network, no randomness, no
 * wall clock.
 */
export const DEMO_RESTORE_QUORUM_NOW = "2026-04-06T09:00:00.000Z";
export const DEMO_RESTORE_QUORUM_THRESHOLD = 2;
export const DEMO_RESTORE_QUORUM_SIGNERS = [
  "mod-1",
  "mod-2",
  "mod-3",
] as const;

/**
 * Settlement report CSV segment (backlog #1684) — the task
 * (DEMO-121, next free DEMO number after DEMO-120) is quoted
 * 100 (10000 minor units) and settled underpaid at 90 under
 * fixed literal timestamps, so its PAID settlement report
 * carries the full field set including the nested mismatch;
 * the report is rendered to the two-line CSV (header plus one
 * data row, mismatch flattened into three cells), parsed
 * back deep-equal, and re-rendered byte-identically. Every
 * amount a fixed literal — no network, no randomness, no
 * wall clock.
 */
export const DEMO_REPORT_CSV_TASK_ID = "DEMO-121";
export const DEMO_REPORT_CSV_QUOTED = 100;
export const DEMO_REPORT_CSV_SETTLED = 90;
export const DEMO_REPORT_CSV_PAYOUT_REF = "xfer-demo-report-csv";

/**
 * Batch remaining-owed segment (backlog #1687) — six tasks
 * (DEMO-122..DEMO-127, next free DEMO numbers after
 * DEMO-121) under fixed literal timestamps: exact-paid,
 * underpaid, mid-installment, overpaid, quoted-but-unpaid
 * and quoteless-paid. `totalRemainingOwed` sums the
 * per-task `remainingOwed` balances in minor units
 * (0 + 1000 + 15000 - 2000 + 0 + 0 = 14000): the
 * overpayment offsets, and the two tasks whose balance
 * cannot be observed (no payment recorded, no quote
 * recorded) contribute 0. Every amount a fixed literal —
 * no network, no randomness, no wall clock.
 */
export const DEMO_BATCH_OWED_INPUTS = [
  { taskId: "DEMO-122", quoted: 120, settle: "complete", paid: 120 },
  { taskId: "DEMO-123", quoted: 100, settle: "complete", paid: 90 },
  { taskId: "DEMO-124", quoted: 200, settle: "partial", paid: 50 },
  { taskId: "DEMO-125", quoted: 80, settle: "complete", paid: 100 },
  { taskId: "DEMO-126", quoted: 60, settle: "none", paid: 0 },
  { taskId: "DEMO-127", quoted: undefined, settle: "complete", paid: 45 },
] as const;

/**
 * Payout-amount cap segment (backlog #1530) — the cap task
 * (DEMO-115, `maxPayoutAmount: 5000`) settles 4000 below the cap
 * into PAID, and the cap-reject task (DEMO-116, the same cap)
 * first tries to settle 6000 (refused with the pinned cap error,
 * state and history untouched) and then settles exactly 5000 —
 * the boundary is inclusive. Both tasks are driven to
 * PAYOUT_PENDING under the same fixed timestamps; the payout
 * references are pinned literals, every amount a fixed literal —
 * no network, no randomness, no wall clock.
 * Next free DEMO number after DEMO-114.
 */
export const DEMO_PAYOUT_CAP_TASK_ID = "DEMO-115";
export const DEMO_PAYOUT_CAP_REJECT_TASK_ID = "DEMO-116";
export const DEMO_PAYOUT_CAP = 5000;
export const DEMO_PAYOUT_CAP_BELOW = 4000;
export const DEMO_PAYOUT_CAP_OVER = 6000;
export const DEMO_PAYOUT_CAP_REF = "xfer-demo-cap-115";
export const DEMO_PAYOUT_CAP_REJECT_REF = "xfer-demo-cap-116";

/**
 * Arbitration evidence gate segment (backlog #1498) — the gate-on
 * task (DEMO-113, `requireArbitrationEvidence: true`) driven to
 * DISPUTED under fixed timestamps, whose unevidenced ruling is
 * refused and whose evidenced ruling lands with the reference
 * recorded verbatim, plus the gate-off probe task (DEMO-114)
 * showing evidence on a non-arbitration event refused with the
 * verbatim arbitration-only error. The evidence reference is a
 * pinned literal — no network, no randomness, no wall clock.
 * Next free DEMO number after DEMO-112.
 */
export const DEMO_ARBITRATION_EVIDENCE_TASK_ID = "DEMO-113";
export const DEMO_ARBITRATION_EVIDENCE_OTHER_EVENT_TASK_ID = "DEMO-114";
export const DEMO_ARBITRATION_EVIDENCE = "review-notes#42";

/**
 * Signed quorum snapshot segment (backlog #1539) — a dedicated
 * task (DEMO-117) driven to DISPUTED under fixed timestamps, whose
 * arbitration is gated on a signature-verified quorum persisted
 * through a signed snapshot envelope and restored before the
 * ruling. The quorum clock and the envelope expiry are fixed
 * literals; the moderator Ed25519 keys are generated per run
 * (demo-only keys — the signatures never leave the quorum: only
 * the `verified: true` flags enter the snapshot, so the printed
 * envelope is identical every run). No network, no wall clock.
 * Next free DEMO number after DEMO-116.
 */
export const DEMO_SIGNED_QUORUM_TASK_ID = "DEMO-117";
export const DEMO_SIGNED_QUORUM_SECRET = "demo-signed-quorum-secret";
export const DEMO_SIGNED_QUORUM_NOW = "2026-04-04T09:35:00.000Z";
export const DEMO_SIGNED_QUORUM_EXPIRES_AT = "2026-04-05T09:35:00.000Z";
export const DEMO_SIGNED_QUORUM_EVIDENCE = "review-notes#117";

/**
 * Arbitrated split segment (backlog #1583) — a dedicated task
 * (DEMO-118) quoted 106.30 and driven to DISPUTED under fixed
 * timestamps, whose 5-of-5 moderator quorum splits the quote 70/30
 * under a fixed quorum clock. The ruling instant, the evidence
 * reference, and the two shares are pinned literals — the split
 * is the #1541 golden 70/30 division (worker 7441 / refund 3189
 * cents, summing to the 10630-cent quote), cross-checked in the
 * segment against `settleArbitrationSplitCents`. No network, no
 * randomness, no wall clock. Next free DEMO number after DEMO-117.
 */
export const DEMO_ARBITRATION_SPLIT_TASK_ID = "DEMO-118";
export const DEMO_ARBITRATION_SPLIT_QUOTED = 106.3;
export const DEMO_ARBITRATION_SPLIT_GROSS_CENTS = 10630;
export const DEMO_ARBITRATION_SPLIT_WORKER_CENTS = 7441;
export const DEMO_ARBITRATION_SPLIT_REFUND_CENTS = 3189;
export const DEMO_ARBITRATION_SPLIT_EVIDENCE = "review-notes#118";
export const DEMO_ARBITRATION_SPLIT_NOW = "2026-04-05T09:35:00.000Z";

/**
 * Time-travel segment (backlog #1146) — a dedicated task walks
 * PUBLISH -> ACCEPT -> START_CAPTURE at fixed clocks, and
 * `stateAt()` is queried at five moments around that chain. All
 * timestamps fixed; no network, no randomness, no wall clock.
 * The invalid query time and its pinned rejection are constants
 * too, so the segment and its tests share one spelling.
 */
export const DEMO_STATE_AT_TASK_ID = "DEMO-099";
export const DEMO_STATE_AT_PUBLISH = "2026-03-01T10:00:00.000Z";
export const DEMO_STATE_AT_ACCEPT = "2026-03-01T11:00:00.000Z";
export const DEMO_STATE_AT_CAPTURE = "2026-03-01T12:00:00.000Z";
export const DEMO_STATE_AT_BEFORE = "2026-03-01T09:00:00.000Z";
export const DEMO_STATE_AT_BETWEEN = "2026-03-01T11:30:00.000Z";
export const DEMO_STATE_AT_AFTER = "2026-03-01T13:00:00.000Z";
export const DEMO_STATE_AT_INVALID = "not-a-date";
export const DEMO_STATE_AT_INVALID_ERROR =
  "invalid stateAt time: expected a canonical ISO-8601 string or a valid Date, got not-a-date";

const steps: Array<{
  event: TaskEvent;
  actor: string;
  note: string;
  /** Fixed dispatch instant: the main chain never reads the wall clock. */
  at: string;
  payoutRef?: string;
  payoutAmount?: number;
}> = [
  { event: "PUBLISH", actor: "system", note: "Researcher publishes the data-collection task", at: "2026-03-09T09:00:00.000Z" },
  { event: "ACCEPT", actor: "contributor", note: "Contributor picks up the task", at: "2026-03-09T09:05:00.000Z" },
  { event: "START_CAPTURE", actor: "contributor", note: "Data capture begins", at: "2026-03-09T09:10:00.000Z" },
  { event: "SUBMIT", actor: "contributor", note: "Batch uploaded for QA", at: "2026-03-09T09:15:00.000Z" },
  { event: "BEGIN_REVIEW", actor: "reviewer", note: "QA specialist starts review", at: "2026-03-09T09:20:00.000Z" },
  { event: "REJECT", actor: "reviewer", note: "Sample fails QA: gaps in the capture", at: "2026-03-09T09:25:00.000Z" },
  {
    event: "RESUBMIT",
    actor: "contributor",
    note: "Contributor fixes the batch and resubmits (uses 1 of the demo's 2 allowed RESUBMITs)",
    at: "2026-03-09T09:30:00.000Z",
  },
  { event: "SUBMIT", actor: "contributor", note: "Revised batch uploaded for QA", at: "2026-03-09T09:35:00.000Z" },
  { event: "BEGIN_REVIEW", actor: "reviewer", note: "QA specialist re-reviews the revised batch", at: "2026-03-09T09:40:00.000Z" },
  { event: "APPROVE", actor: "reviewer", note: "Revised sample passes QA", at: "2026-03-09T09:45:00.000Z" },
  { event: "REQUEST_PAYOUT", actor: "contributor", note: "Contributor requests payout", at: "2026-03-09T09:50:00.000Z" },
  {
    event: "PAYOUT_COMPLETE",
    actor: "system",
    note: "Finance settles the payout",
    at: "2026-03-09T09:55:00.000Z",
    // Settlement evidence carried on the audit entry (same fixture
    // values the webhook tests use): the payout webhook payload below
    // derives payoutRef/payoutAmount from exactly this entry.
    payoutRef: "xfer-88f2",
    payoutAmount: 10098.5,
  },
];

/** One wire call recorded by the demo fan-out segment's fake fetch. */
export interface FanoutCall {
  url: string;
  body: string;
  signature: string;
}

/** One listener error routed to the demo's collecting `onError` hook. */
export interface ListenerErrorReport {
  message: string;
  event: TaskEvent;
  from: TaskState;
  to: TaskState;
}

/** One notification collected by the demo's subscription listener. */
export interface SubscriptionNotification {
  event: TaskEvent;
  from: TaskState;
  to: TaskState;
  seq: number;
}

/** Pinned verdicts of the history-getter immutability segment (DEMO-045). */
export interface HistoryImmutabilityChecks {
  /** Error name the snapshot `push` probe threw ("TypeError"). */
  pushError: string;
  /** Error name the snapshot `splice` probe threw ("TypeError"). */
  spliceError: string;
  /** Error name the snapshot entry-field-write probe threw ("TypeError"). */
  entryWriteError: string;
  /** Internal history length after all three probes (2, unchanged). */
  internalLengthAfterProbes: number;
  /** Whether the two getter snapshots are deep-equal but reference-independent. */
  snapshotsDeepEqualButIndependent: boolean;
  /** Entries in the snapshot taken before the later dispatch (2, detached). */
  detachedSnapshotLengthAfterDispatch: number;
  /** Entries in the live history after the later dispatch (3). */
  liveLengthAfterDispatch: number;
}

/**
 * The three budget-remaining readings of the budget-remaining
 * segment (DEMO-100/DEMO-101): RESUBMITs left, DISPUTE rounds
 * left, and entries into CAPTURING left — each `Math.max(0,
 * budget - used)` from the same history-derived counts the
 * budget checks read, or `Infinity` with no budget configured.
 */
export interface RemainingBudgetReadings {
  /** `remainingResubmits` at the checkpoint. */
  resubmits: number;
  /** `remainingDisputes` at the checkpoint. */
  disputes: number;
  /** `remainingVisits("CAPTURING")` at the checkpoint. */
  capturingVisits: number;
}

/**
 * The three budget-used readings of the budget-used segment
 * (DEMO-102/DEMO-103): RESUBMITs used, DISPUTE rounds used, and
 * entries into CAPTURING used — the used side of the same three
 * budgets the remaining readings mirror, so used + remaining
 * always equals the configured budget (or Infinity remaining
 * with no budget configured, where the used counts still step).
 */
export interface BudgetUsedReadings {
  /** `resubmitCount` at the checkpoint. */
  resubmits: number;
  /** `disputeCount` at the checkpoint. */
  disputes: number;
  /** `visitCount("CAPTURING")` at the checkpoint. */
  capturingVisits: number;
}

export interface DemoResult {
  task: TaskLifecycle;
  /** `verifyHistoryChain` verdict on the main task's intact history. */
  historyChainVerified: boolean;
  /** `verifyHistoryChain` verdict on the detached tampered copy. */
  tamperedChainVerified: boolean;
  /** The tampered copy's altered PAYOUT_COMPLETE `payoutAmount`. */
  tamperedPayoutAmount: number;
  overdueTask: TaskLifecycle;
  overdueFound: TaskLifecycle[];
  disputeTask: TaskLifecycle;
  webhook: PayoutWebhook;
  webhookVerified: boolean;
  /** The main webhook's payload typed as `PayoutWebhookPayload` (#1717). */
  payoutPayload: PayoutWebhookPayload;
  /** `JSON.stringify(payoutPayload)` — the exact signed body bytes. */
  payoutPayloadJson: string;
  /** Payload keys in canonical (signed) order. */
  payoutPayloadKeys: string[];
  /** `verifyPayoutWebhook` verdict on the payload JSON string itself (true). */
  payoutPayloadJsonVerified: boolean;
  /** Verdict on the JSON with `payoutAmount` moved by 1 (false). */
  payoutPayloadTamperedJsonVerified: boolean;
  /** Ed25519-signed payout webhook built in the public-key segment (#1557). */
  ed25519Webhook: PayoutWebhook;
  /** `verifyPayoutWebhook` verdict on it under the matching public key (true). */
  ed25519WebhookVerified: boolean;
  /** Verdict on the one-byte-tampered copy under the same public key (false). */
  ed25519WebhookTamperedVerified: boolean;
  /** Verdict under a `keyResolver` asked for an unknown keyId (false, fail-closed). */
  ed25519WebhookWrongKeyIdVerified: boolean;
  dedupeFirst: boolean;
  dedupeRedelivery: boolean;
  dedupeAfterTtl: boolean;
  /** `PayoutEventDedupe.has` verdict on the fixed probe id before any recording. */
  dedupeProbeHasUnseen: boolean;
  /** `checkAndRecord` verdict on the fixed probe id (first sighting). */
  dedupeProbeFirst: boolean;
  /** `stats()` right after the probe id's first recording. */
  dedupeProbeStatsAfterRecord: PayoutEventDedupeStats;
  /** `has` verdict on the probe id after its first recording. */
  dedupeProbeHasSeen: boolean;
  /** `stats()` after the two `has` probes — identical to the post-record stats. */
  dedupeProbeStatsAfterHas: PayoutEventDedupeStats;
  /** Second `has` verdict on the probe id (probing never consumes). */
  dedupeProbeHasAgain: boolean;
  /** `has` verdict on the probe id after the clock advanced by exactly the TTL. */
  dedupeProbeHasExpired: boolean;
  batchResults: BuildPayoutWebhooksResult[];
  batchVerified: Array<boolean | undefined>;
  fanoutResult: DeliverPayoutWebhookToManyResult;
  fanoutCalls: FanoutCall[];
  /** Fixed endpoint of the closing single-target delivery segment. */
  singleDeliveryEndpoint: string;
  /** `deliverPayoutWebhook` result for the closing segment. */
  singleDeliveryResult: DeliverWebhookResult;
  /** Wire calls the closing segment's fake fetch received (2). */
  singleDeliveryCalls: FanoutCall[];
  /** Whether the captured wire body verifies under the demo secret. */
  singleDeliveryBodyVerifies: boolean;
  /** Dedicated task for the closing subscribe onError segment (DEMO-022). */
  onErrorTask: TaskLifecycle;
  /** Errors the closing segment's collecting `onError` hook received. */
  onErrorReports: ListenerErrorReport[];
  /** Probe task whose own `onError` hook throws (DEMO-023). */
  onErrorProbeTask: TaskLifecycle;
  /** Source dedupe for the closing snapshot persistence segment. */
  dedupeSnapshotSource: PayoutEventDedupe;
  /** First-sight `checkAndRecord` outcomes for the segment's two ids. */
  dedupeSnapshotFirst: boolean[];
  /** Immediate-redelivery outcomes for the same two ids. */
  dedupeSnapshotDuplicate: boolean[];
  /** Snapshot exported by the source dedupe ({ v: 1, entries }). */
  dedupeSnapshot: PayoutEventDedupeSnapshot;
  /** Dedupe restored from the snapshot after a JSON round-trip. */
  dedupeSnapshotRestored: PayoutEventDedupe;
  /** Restored store's stats read before any probe (counters at zero). */
  dedupeSnapshotStatsAfterRestore: PayoutEventDedupeStats;
  /** Restored store's outcomes for the two recorded ids (duplicates). */
  dedupeSnapshotRestoredSeen: boolean[];
  /** Restored store's outcome for a never-recorded id (new). */
  dedupeSnapshotRestoredUnseen: boolean;
  /** Rejection for the detached `v: 2` copy ("" if it was accepted). */
  dedupeSnapshotTamperedError: string;
  /** Source dedupe for the closing signed snapshot segment. */
  dedupeSignedSnapshotSource: PayoutEventDedupe;
  /** First-sight `checkAndRecord` outcomes for the segment's two ids. */
  dedupeSignedSnapshotFirst: boolean[];
  /** Immediate-redelivery outcomes for the same two ids. */
  dedupeSignedSnapshotDuplicate: boolean[];
  /** Signed envelope exported by the source dedupe ({ v: 1, snapshot, mac }). */
  dedupeSignedSnapshot: PayoutEventDedupeSignedSnapshotEnvelope;
  /** Rejection for the one-byte-tampered envelope copy ("" if accepted). */
  dedupeSignedSnapshotTamperedError: string;
  /** Dedupe restored from the signed envelope after a JSON round-trip. */
  dedupeSignedSnapshotRestored: PayoutEventDedupe;
  /** Restored store's stats read before any probe (counters at zero). */
  dedupeSignedSnapshotStatsAfterRestore: PayoutEventDedupeStats;
  /** `has` probe outcomes for the two recorded ids (both true). */
  dedupeSignedSnapshotHasSeen: boolean[];
  /** `has` probe outcome for a never-recorded id (false). */
  dedupeSignedSnapshotHasUnseen: boolean;
  /** Stats after the `has` probes (unchanged: probes record nothing). */
  dedupeSignedSnapshotStatsAfterHas: PayoutEventDedupeStats;
  /** Restored store's outcomes for the two recorded ids (duplicates). */
  dedupeSignedSnapshotRestoredSeen: boolean[];
  /** Restored store's outcome for a never-recorded id (new). */
  dedupeSignedSnapshotRestoredUnseen: boolean;
  /** Dedupe for the closing stats observability segment. */
  dedupeStatsDedupe: PayoutEventDedupe;
  /** `checkAndRecord` outcomes for the segment's pinned script. */
  dedupeStatsOutcomes: boolean[];
  /** `stats()` after the initial read and each scripted call (6). */
  dedupeStatsSnapshots: PayoutEventDedupeStats[];
  /** Stats read back after a detached copy was mutated (unchanged). */
  dedupeStatsAfterMutation: PayoutEventDedupeStats;
  /** Dedupe for the closing clear reset segment. */
  dedupeClearDedupe: PayoutEventDedupe;
  /** The segment's single pinned `eventId`. */
  dedupeClearEventId: string;
  /** Outcomes: first sight, redelivery, same id after `clear()` (3). */
  dedupeClearOutcomes: boolean[];
  /** Stats pinned before the clear ({ size: 1, hits: 1, misses: 1, evictions: 0 }). */
  dedupeClearStatsBefore: PayoutEventDedupeStats;
  /** Stats right after `clear()` — every counter back at zero. */
  dedupeClearStatsAfterClear: PayoutEventDedupeStats;
  /** Stats after the cleared id is recorded again as a new event. */
  dedupeClearStatsAfterReRecord: PayoutEventDedupeStats;
  /** Fixed endpoint of the closing 429 Retry-After delivery segment. */
  retryAfterDeliveryEndpoint: string;
  /** `deliverPayoutWebhook` result for the 429 Retry-After segment. */
  retryAfterDeliveryResult: DeliverWebhookResult;
  /** Wire calls the segment's fake fetch received (2). */
  retryAfterDeliveryCalls: FanoutCall[];
  /** Delays the segment's recording sleep received ([5000]). */
  retryAfterDeliverySleeps: number[];
  /** Whether the captured wire body verifies under the demo secret. */
  retryAfterDeliveryBodyVerifies: boolean;
  /** New-secret webhook of the closing secret rotation segment. */
  rotationNewWebhook: PayoutWebhook;
  /** Old-secret webhook of the closing secret rotation segment. */
  rotationOldWebhook: PayoutWebhook;
  /** New-signed verdict under `{ secrets: [new, old] }` (true). */
  rotationNewUnderRotation: boolean;
  /** Old-signed verdict under `{ secrets: [new, old] }` (true). */
  rotationOldUnderRotation: boolean;
  /** New-signed verdict under the old secret alone (false). */
  rotationNewUnderOldOnly: boolean;
  /** New-/old-signed verdicts under an unrelated list ([false, false]). */
  rotationUnderUnrelatedList: boolean[];
  /** Error from passing positional secret + `secrets` ("" if none). */
  rotationBothError: string;
  /** Fixed endpoint of the closing AbortSignal delivery segment. */
  abortDeliveryEndpoint: string;
  /** `deliverPayoutWebhook` result for the pre-aborted form. */
  abortPreResult: DeliverWebhookResult;
  /** Fetch calls the pre-aborted form made (0). */
  abortPreFetchCalls: number;
  /** `deliverPayoutWebhook` result for the backoff-abort form. */
  abortWaitResult: DeliverWebhookResult;
  /** Fetch calls the backoff-abort form made (1). */
  abortWaitFetchCalls: number;
  /** Delays the backoff-abort form's hanging sleep entered ([30000]). */
  abortWaitSleeps: number[];
  /** Fixed notification of the closing freshness window segment. */
  freshnessWebhook: PayoutWebhook;
  /** The segment's pinned `maxAgeMs` window (3600000). */
  freshnessMaxAgeMs: number;
  /** The segment's pinned `maxFutureSkewMs` bound (3600000). */
  freshnessMaxFutureSkewMs: number;
  /** Verdict 30 minutes after signing, inside the window (true). */
  freshnessWithinWindow: boolean;
  /** Verdict exactly `maxAgeMs` after signing (true, inclusive). */
  freshnessAtBoundary: boolean;
  /** Verdict 2 hours after signing, past the window (false). */
  freshnessBeyondWindow: boolean;
  /** The stale verdict's signature-only counterpart (true). */
  freshnessBeyondWindowSignatureOnly: boolean;
  /** Verdict when the payload lies 2 hours ahead of the receiver (false). */
  freshnessFutureBeyondSkew: boolean;
  /** Fixed keyed notification of the event-id gate segment. */
  requireEventIdWebhook: PayoutWebhook;
  /** Verdict for the keyed notification under the gate (true). */
  requireEventIdKeyedWithGate: boolean;
  /** Verdict for the keyed notification without the gate (true). */
  requireEventIdKeyedWithoutGate: boolean;
  /** Verdict for the keyless notification under the gate (false). */
  requireEventIdKeylessWithGate: boolean;
  /** Verdict for the keyless notification without the gate (true). */
  requireEventIdKeylessWithoutGate: boolean;
  /** Fixed notification of the closing strict payout webhook segment. */
  strictWebhook: PayoutWebhook;
  /** Strict verdict on the fresh notification, 1 minute after signing (true). */
  strictFresh: boolean;
  /** Strict verdict on the same notification 10 minutes after signing (false). */
  strictStale: boolean;
  /** Signature-only verdict on the stale notification (true). */
  strictStaleSignatureOnly: boolean;
  /** Strict verdict on the fresh keyless notification (false). */
  strictKeyless: boolean;
  /** `STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS` as imported by the demo (300000). */
  strictMaxAgeMs: number;
  /** Strict verdict exactly at the max-age boundary (true, inclusive). */
  strictAtMaxAgeBoundary: boolean;
  /** Strict verdict 1 ms past the max-age boundary (false). */
  strictPastMaxAgeBoundary: boolean;
  /** `STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS` as imported by the demo (60000). */
  strictMaxFutureSkewMs: number;
  /** Strict verdict with the payload 30 seconds ahead (true). */
  strictWithinFutureSkew: boolean;
  /** Strict verdict exactly at the future-skew boundary (true, inclusive). */
  strictAtFutureSkewBoundary: boolean;
  /** Strict verdict 1 ms past the future-skew boundary (false). */
  strictPastFutureSkewBoundary: boolean;
  /** Enforced task of the closing requirePayoutRef segment (DEMO-024). */
  requirePayoutRefTask: TaskLifecycle;
  /** Error from DEMO-024's ref-less PAYOUT_COMPLETE ("" if accepted). */
  requirePayoutRefError: string;
  /** DEMO-024's state right after the rejection (PAYOUT_PENDING). */
  requirePayoutRefStateAfterReject: TaskState;
  /** DEMO-024's history length right after the rejection (7). */
  requirePayoutRefHistoryLengthAfterReject: number;
  /** Pinned `payoutRef` DEMO-024 then settled under (xfer-demo-require-ref). */
  requirePayoutRefPayoutRef: string;
  /** Default task of the closing requirePayoutRef segment (DEMO-025). */
  requirePayoutRefDefaultTask: TaskLifecycle;
  /** Default task of the payout amount enforcement segment (DEMO-104). */
  requirePayoutAmountDefaultTask: TaskLifecycle;
  /** Enforced task of the payout amount enforcement segment (DEMO-105). */
  requirePayoutAmountTask: TaskLifecycle;
  /** Error from DEMO-105's amount-less PAYOUT_COMPLETE ("" if accepted). */
  requirePayoutAmountError: string;
  /** DEMO-105's state right after the rejection (PAYOUT_PENDING). */
  requirePayoutAmountStateAfterReject: TaskState;
  /** DEMO-105's history length right after the rejection (7). */
  requirePayoutAmountHistoryLengthAfterReject: number;
  /** Pinned `payoutAmount` the restored task then settles under (250). */
  requirePayoutAmountPayoutAmount: number;
  /** DEMO-105 restored from its snapshot (settles with the pinned amount). */
  requirePayoutAmountRestoredTask: TaskLifecycle;
  /** Error from the restored task's amount-less PAYOUT_COMPLETE. */
  requirePayoutAmountRestoredError: string;
  /** Default task of the actor attribution enforcement segment (DEMO-106). */
  requireActorDefaultTask: TaskLifecycle;
  /** Enforced task of the actor attribution enforcement segment (DEMO-107). */
  requireActorTask: TaskLifecycle;
  /** Error from DEMO-107's actor-less PUBLISH ("" if accepted). */
  requireActorError: string;
  /** DEMO-107's state right after the rejection (DRAFT). */
  requireActorStateAfterReject: TaskState;
  /** DEMO-107's history length right after the rejection (0). */
  requireActorHistoryLengthAfterReject: number;
  /** DEMO-107 restored from its snapshot (rejects actor-less ACCEPT, then accepts one with an actor). */
  requireActorRestoredTask: TaskLifecycle;
  /** Error from the restored task's actor-less ACCEPT. */
  requireActorRestoredError: string;
  /** Restored task's state right after the rejection (OPEN). */
  requireActorRestoredStateAfterReject: TaskState;
  /** Restored task's history length right after the rejection (1). */
  requireActorRestoredHistoryLengthAfterReject: number;
  /** Main task of the closing dispatch idempotency segment (DEMO-026). */
  idempotencyTask: TaskLifecycle;
  /** Pinned key DEMO-026's PUBLISH consumes ("demo-idem-publish"). */
  idempotencyPublishKey: string;
  /** Return of DEMO-026's same-key duplicate PUBLISH (OPEN). */
  idempotencyDuplicateReturn: TaskState;
  /** DEMO-026's history length right after the duplicate (1). */
  idempotencyHistoryLengthAfterDuplicate: number;
  /** Events DEMO-026's listener was notified of ([PUBLISH, ACCEPT]). */
  idempotencyNotificationEvents: TaskEvent[];
  /** Error from DEMO-026's cross-event retry under the old key ("" if it succeeded). */
  idempotencyCrossEventError: string;
  /** Return of the stale-event retry under the old key (ACCEPTED). */
  idempotencyStaleReturn: TaskState;
  /** DEMO-026's history length after both old-key retries (2). */
  idempotencyHistoryLengthAfterRetries: number;
  /** Retry task of the closing dispatch idempotency segment (DEMO-027). */
  idempotencyRetryTask: TaskLifecycle;
  /** Error from DEMO-027's failed first dispatch ("" if it succeeded). */
  idempotencyFailedError: string;
  /** Pinned key DEMO-027 fails under, then succeeds under. */
  idempotencyRetryKey: string;
  /** Keyed task of the closing auditSecret segment (DEMO-028). */
  auditSecretTask: TaskLifecycle;
  /** Correct-secret verdict on DEMO-028's keyed history (true). */
  auditSecretVerified: boolean;
  /** Wrong-secret verdict on DEMO-028's keyed history (false). */
  auditSecretWrongVerified: boolean;
  /** Correct-secret verdict on the tampered copy (false). */
  auditSecretTamperedVerified: boolean;
  /** No-secret verdict on DEMO-028's keyed history (false). */
  auditSecretUnkeyedVerified: boolean;
  /** Policy task of the closing rolePolicy segment (DEMO-029). */
  rolePolicyTask: TaskLifecycle;
  /** The segment's pinned policy (DEMO_ROLE_POLICY). */
  rolePolicy: RolePolicy;
  /** Error from DEMO-029's PUBLISH by contributor ("" if accepted). */
  rolePolicyPublishUnauthorizedError: string;
  /** Error from DEMO-029's actor-less PUBLISH ("" if accepted). */
  rolePolicyPublishMissingActorError: string;
  /** DEMO-029's state after both PUBLISH rejections (DRAFT). */
  rolePolicyStateAfterPublishRejects: TaskState;
  /** DEMO-029's history length after both PUBLISH rejections (0). */
  rolePolicyHistoryLengthAfterPublishRejects: number;
  /** Error from DEMO-029's ARBITRATE_APPROVE by contributor. */
  rolePolicyArbitrateUnauthorizedError: string;
  /** Error from DEMO-029's actor-less ARBITRATE_APPROVE. */
  rolePolicyArbitrateMissingActorError: string;
  /** DEMO-029's state after both arbitration rejections (DISPUTED). */
  rolePolicyStateAfterArbitrateRejects: TaskState;
  /** DEMO-029's history length after both arbitration rejections (7). */
  rolePolicyHistoryLengthAfterArbitrateRejects: number;
  /** Default task of the closing rolePolicy segment (DEMO-030). */
  rolePolicyDefaultTask: TaskLifecycle;
  /** Seeded task of the closing preseeded idempotency keys segment (DEMO-031). */
  seededIdempotencyTask: TaskLifecycle;
  /** The segment's pinned deduped seed keys (DEMO_SEEDED_IDEMPOTENCY_KEYS). */
  seededIdempotencyKeys: string[];
  /** DEMO-031's snapshot key list right after construction (deduped, in seed order). */
  seededIdempotencySnapshotKeysAfterSeed: string[];
  /** Return of DEMO-031's seeded-key ACCEPT from DRAFT (DRAFT — a no-op). */
  seededIdempotencyNoopReturn: TaskState;
  /** DEMO-031's state after the seeded-key no-op (DRAFT). */
  seededIdempotencyStateAfterNoop: TaskState;
  /** DEMO-031's history length after the seeded-key no-op (0). */
  seededIdempotencyHistoryLengthAfterNoop: number;
  /** Listener notifications DEMO-031 had after the seeded-key no-op (0). */
  seededIdempotencyNotificationCountAfterNoop: number;
  /** Events DEMO-031's listener was notified of ([PUBLISH, ACCEPT]). */
  seededIdempotencyNotificationEvents: TaskEvent[];
  /** DEMO-031's snapshot key list after both fresh-key dispatches (seed keys, then fresh keys). */
  seededIdempotencySnapshotKeysAfterFreshKeys: string[];
  /** Error from constructing a task with an empty-string seed ("" if accepted). */
  seededIdempotencyEmptySeedError: string;
  /** Default task of the closing preseeded idempotency keys segment (DEMO-032). */
  seededIdempotencyDefaultTask: TaskLifecycle;
  /** DEMO-032's snapshot key list — undefined (the field is omitted while empty). */
  seededIdempotencyDefaultSnapshotKeys: string[] | undefined;
  /** Fixed endpoint of the closing payout webhook timeout segment. */
  timeoutDeliveryEndpoint: string;
  /** The segment's pinned per-attempt `timeoutMs` (50). */
  timeoutDeliveryTimeoutMs: number;
  /** Reported result of the hanging-fetch delivery (timed out). */
  timeoutDeliveryResult: DeliverWebhookResult;
  /** Fetch calls the hanging-fetch delivery made (1). */
  timeoutDeliveryFetchCalls: number;
  /** Error from the segment's `timeoutMs: 0` call ("" if accepted). */
  timeoutDeliveryInvalidError: string;
  /** Fetch calls the invalid-timeout call made (0). */
  timeoutDeliveryInvalidFetchCalls: number;
  /** Result of the loose-timeout immediate-200 delivery. */
  timeoutDeliveryLooseResult: DeliverWebhookResult;
  /** Fetch calls the loose-timeout delivery made (1). */
  timeoutDeliveryLooseFetchCalls: number;
  /** Call-level `timeoutMs` of the fan-out timeout override segment (5000). */
  fanoutTimeoutCallTimeoutMs: number;
  /** The slow endpoint's pinned per-endpoint `timeoutMs` override (50). */
  fanoutTimeoutOverrideMs: number;
  /** Aggregate result of the override fan-out call (2 delivered, 1 failed). */
  fanoutTimeoutResult: DeliverPayoutWebhookToManyResult;
  /** Fetch calls the hanging per-endpoint fetch made (3 — one per attempt). */
  fanoutTimeoutHangFetchCalls: number;
  /** Call-level fetch calls the override fan-out call made (2 — billing + notifications). */
  fanoutTimeoutFastFetchCalls: number;
  /** Aggregate result of the invalid-override fan-out call (2 delivered, 1 failed). */
  fanoutTimeoutInvalidResult: DeliverPayoutWebhookToManyResult;
  /** Fetch calls made to the invalid-override endpoint in its call (0). */
  fanoutTimeoutInvalidFetchCalls: number;
  /** Aggregate result of the no-override fan-out call (3 delivered, 0 failed). */
  fanoutTimeoutPlainResult: DeliverPayoutWebhookToManyResult;
  /** The fan-out limits segment's pinned `maxEndpoints` cap (2). */
  fanoutLimitsMaxEndpoints: number;
  /** The fan-out limits segment's pinned `overallDeadlineMs` budget (50). */
  fanoutLimitsOverallDeadlineMs: number;
  /** Error thrown by the over-cap fan-out call ("" if it delivered). */
  fanoutLimitsOverCapError: string;
  /** Fetch calls the over-cap fan-out call made (0 — fail-fast). */
  fanoutLimitsOverCapFetchCalls: number;
  /** Aggregate result of the deadline fan-out call (2 delivered, 1 deadline-stopped). */
  fanoutLimitsDeadlineResult: DeliverPayoutWebhookToManyResult;
  /** Fetch calls the deadline fan-out call made (3 — one per endpoint). */
  fanoutLimitsDeadlineFetchCalls: number;
  /** The fan-out concurrency segment's pinned `maxConcurrency` cap (2). */
  fanoutConcurrencyMaxConcurrency: number;
  /** In-flight peak of the capped fan-out call (2 — never 5). */
  fanoutConcurrencyPeak: number;
  /** Aggregate result of the capped fan-out call (5 delivered, 0 failed). */
  fanoutConcurrencyResult: DeliverPayoutWebhookToManyResult;
  /** Fetch calls the capped fan-out call made (5 — one per endpoint). */
  fanoutConcurrencyFetchCalls: number;
  /** Endpoint names in the order the capped call invoked fetch. */
  fanoutConcurrencyCallOrder: string[];
  /** In-flight peak of the strictly serial fan-out call (1). */
  fanoutSerialPeak: number;
  /** Aggregate result of the serial fan-out call (5 delivered, 0 failed). */
  fanoutSerialResult: DeliverPayoutWebhookToManyResult;
  /** Fetch calls the serial fan-out call made (5 — one per endpoint). */
  fanoutSerialFetchCalls: number;
  /** Endpoint names in the order the serial call invoked fetch. */
  fanoutSerialCallOrder: string[];
  /** Guarded task of the closing expectedSeq segment (DEMO-033, CAPTURING, 3 entries). */
  expectedSeqTask: TaskLifecycle;
  /** Return of DEMO-033's guarded START_CAPTURE (CAPTURING). */
  expectedSeqGuardedReturn: TaskState;
  /** Conflict task of the closing expectedSeq segment (DEMO-034). */
  expectedSeqConflictTask: TaskLifecycle;
  /** Error from DEMO-034's stale expectedSeq dispatch ("" if accepted). */
  expectedSeqConflictError: string;
  /** DEMO-034's state after the conflict (ACCEPTED). */
  expectedSeqConflictStateAfter: TaskState;
  /** DEMO-034's history length after the conflict (2). */
  expectedSeqConflictHistoryLengthAfter: number;
  /** Empty-history task of the closing expectedSeq segment (DEMO-035). */
  expectedSeqEmptyTask: TaskLifecycle;
  /** Return of DEMO-035's PUBLISH under expectedSeq 0 (OPEN). */
  expectedSeqEmptyReturn: TaskState;
  /** Probe task of the closing expectedSeq segment (DEMO-036, DRAFT, 0 entries). */
  expectedSeqIllegalTask: TaskLifecycle;
  /** Error from DEMO-036's expectedSeq -1 dispatch ("" if accepted). */
  expectedSeqNegativeError: string;
  /** Error from DEMO-036's expectedSeq 1.5 dispatch ("" if accepted). */
  expectedSeqFractionError: string;
  /** Unguarded task of the closing expectedSeq segment (DEMO-037, CAPTURING, 3 entries). */
  expectedSeqUnguardedTask: TaskLifecycle;
  /** Return of DEMO-037's START_CAPTURE with no expectedSeq (CAPTURING). */
  expectedSeqUnguardedReturn: TaskState;
  /** Guarded-settlement task of the expectedSeq settlement segment (DEMO-060, PAID, 8 entries). */
  settlementGuardTask: TaskLifecycle;
  /** Error from DEMO-060's stale expectedSeq PAYOUT_COMPLETE ("" if accepted). */
  settlementGuardConflictError: string;
  /** DEMO-060's state after the conflict (PAYOUT_PENDING). */
  settlementGuardStateAfterConflict: TaskState;
  /** DEMO-060's history length after the conflict (7). */
  settlementGuardHistoryLengthAfterConflict: number;
  /** Error from building DEMO-060's payout webhook while PAYOUT_PENDING ("" if built). */
  settlementGuardWebhookRefusalError: string;
  /** Return of DEMO-060's fresh-seq PAYOUT_COMPLETE retry (PAID). */
  settlementGuardPaidReturn: TaskState;
  /** Idempotency key DEMO-060's settlement retry consumes ("demo-seq-settle"). */
  settlementGuardKey: string;
  /** Signed payout webhook built for DEMO-060 once PAID. */
  settlementGuardWebhook: PayoutWebhook;
  /** Verdict of verifying DEMO-060's webhook over its payload (true). */
  settlementGuardWebhookVerified: boolean;
  /** Return of DEMO-060's same-key fresh-seq repeat PAYOUT_COMPLETE (PAID). */
  settlementGuardRepeatReturn: TaskState;
  /** DEMO-060's history length after the repeat (8). */
  settlementGuardHistoryLengthAfterRepeat: number;
  /** The closing stale patrol segment's five tasks, in patrol order. */
  patrolTasks: TaskLifecycle[];
  /** `staleTasks` selection over {@link DemoResult.patrolTasks} (only DEMO-038). */
  patrolStaleSelected: TaskLifecycle[];
  /** Per-task outcomes of `actOnStaleTasks` running the notify-only patrol action. */
  patrolStaleActionResults: StaleActionResult[];
  /** Ids the patrol's notify-only action recorded, in action order. */
  patrolStaleNotifiedIds: string[];
  /** Exact error of `staleTasks` called with an unknown state name in the patrol map. */
  patrolStaleConfigError: string;
  /** Rejection verdicts for the constructor guard segment's bad ids (3), in tried order. */
  constructorGuardChecks: Array<{ input: string; error: string }>;
  /** Legal task of the closing constructor guard segment (DEMO-044). */
  constructorGuardTask: TaskLifecycle;
  /** Pinned probe verdicts of the history immutability segment (DEMO-045). */
  historyImmutabilityChecks: HistoryImmutabilityChecks;
  /** `parsePayoutRetryAfter` results for the fixed corpus, in corpus order. */
  retryAfterParsed: Array<number | undefined>;
  unreconciledTask: TaskLifecycle;
  mismatchedTask: TaskLifecycle;
  /** PAID task with a payoutRef but no payoutAmount (DEMO-006): the ref-without-amount screen case. */
  refNoAmountTask: TaskLifecycle;
  /** Rejected task carrying a quote (DEMO-085): ACCEPT quoted 9999, then REJECTED. */
  quotedRejectedTask: TaskLifecycle;
  unreconciledFound: TaskLifecycle[];
  mismatchedFound: TaskLifecycle[];
  /** `isSettlementComplete` verdicts over the screened batch, in batch order (DEMO-001 and DEMO-005 complete, the rest incomplete). */
  settlementCompleteVerdicts: Array<{ id: string; complete: boolean }>;
  totalPaid: number;
  /** `totalQuoted()` over the screened batch plus the rejected quoted task (6500). */
  totalQuoted: number;
  /** `formatMinorUnits` fixed vectors for the settlement display segment, in printed order. */
  formatMinorUnitsCases: Array<{ input: number; formatted: string }>;
  /** The finance-pass total rendered with `formatMinorUnits` ("16349.00"). */
  formatMinorUnitsTotal: string;
  /** `toMinorUnits`/`fromMinorUnits` round-trip over the finance-pass total. */
  minorUnitsConversion: { major: number; minor: number; roundTrip: number };
  /** Error message from the fractional-minor-unit rejection in the conversion segment. */
  minorUnitsFractionalError: string;
  /** `parseMinorUnits` fixed vectors for the string-parsing segment, in printed order. */
  parseMinorUnitsCases: Array<{ input: string; minor: number }>;
  /** The finance-pass total parsed from its string form ("16349.00" -> 1634900). */
  parseMinorUnitsTotal: number;
  /** The quoted total parsed from its string form ("6500.00" -> 650000). */
  parseMinorUnitsQuotedTotal: number;
  /** Error messages from the rejected shapes in the string-parsing segment, in tried order. */
  parseMinorUnitsRejected: Array<{ input: string; error: string }>;
  /** `summarizeTaskSettlements` over the screened batch, as recorded (6 tasks, 4 PAID). */
  settlementSummaryBefore: TaskSettlementsSummary;
  /** The same batch re-summarized with DEMO-001's payout corrected to 100.00. */
  settlementSummaryAfter: TaskSettlementsSummary;
  /** Field-level diff between the two summaries (exactly the three payout-linked fields). */
  settlementSummaryDiff: TaskSettlementsSummaryDiff;
  /** DEMO-001's chain re-driven with the corrected payout (DEMO-087). */
  settlementSummaryCorrectedTask: TaskLifecycle;
  /** Plain-text rendering of the recorded summary (gap -9849.00, overpaid). */
  settlementSummaryRenderedBefore: string;
  /** Plain-text rendering of the recomputed summary (gap 149.50, underpaid). */
  settlementSummaryRenderedAfter: string;
  /** CSV export of the recorded settlement summary (header + one data row). */
  settlementSummaryCsv: string;
  /** JSON export of the recorded settlement summary (canonical field order). */
  settlementSummaryJson: string;
  /** The CSV export parsed back — deep-equal to the recorded summary. */
  settlementSummaryCsvRoundTrip: TaskSettlementsSummary;
  /** The CSV round-trip re-rendered — byte-identical to the export. */
  settlementSummaryCsvReRendered: string;
  /** The JSON export parsed back — deep-equal to the recorded summary. */
  settlementSummaryJsonRoundTrip: TaskSettlementsSummary;
  /** The JSON round-trip re-rendered — byte-identical to the export. */
  settlementSummaryJsonReRendered: string;
  /** Rejection for the header-tampered CSV ("" if it was accepted). */
  settlementSummaryRejectedCsvError: string;
  subscriptionTask: TaskLifecycle;
  subscriptionNotifications: SubscriptionNotification[];
  subscriptionMatchesHistory: boolean;
  subscriptionCountAfterUnsubscribe: number;
  /** Dedicated task for the listenerCount lifecycle branch (DEMO-043). */
  listenerCountTask: TaskLifecycle;
  /** Pinned listenerCount readings: [0, 2, 1, 0, 0]. */
  listenerCountTimeline: number[];
  /** Notifications the surviving collector received (exactly one PUBLISH). */
  listenerCountKept: SubscriptionNotification[];
  /** Notifications the unsubscribed collector received (none). */
  listenerCountDropped: SubscriptionNotification[];
  staleDwellTasks: TaskLifecycle[];
  staleFound: TaskLifecycle[];
  staleExpiredFound: TaskLifecycle[];
  /** The approaching-deadline screening branch's four tasks, in screening order. */
  approachingTasks: TaskLifecycle[];
  /** `tasksApproachingDeadline` selection over {@link DemoResult.approachingTasks} (DEMO-046, DEMO-047). */
  approachingFound: TaskLifecycle[];
  /** `expiredTasks` selection over {@link DemoResult.approachingTasks} (DEMO-048, DEMO-049). */
  approachingOverdueFound: TaskLifecycle[];
  /** The next-SLA-deadline scheduler branch's five tasks, in screening order. */
  nextSlaTasks: TaskLifecycle[];
  /** `nextSlaDeadline` pick over {@link DemoResult.nextSlaTasks} (DEMO-061). */
  nextSlaNext: NextSlaDeadline | undefined;
  /** The next-SLA-deadline scheduler branch's two tie tasks, in screening order. */
  nextSlaTieTasks: TaskLifecycle[];
  /** `nextSlaDeadline` pick over {@link DemoResult.nextSlaTieTasks} (DEMO-066, input order wins). */
  nextSlaTieNext: NextSlaDeadline | undefined;
  /** `nextTaskDeadline` pick over {@link DemoResult.nextSlaTasks} (DEMO-062, departed-state OPEN deadline) — the whole-map contrast to {@link DemoResult.nextSlaNext}. */
  nextTaskNext: NextTaskDeadline | undefined;
  /** The actor-filter branch's four tasks, in filter order. */
  actorFilterTasks: TaskLifecycle[];
  /** `tasksByActor` selection over {@link DemoResult.actorFilterTasks} (DEMO-050, DEMO-051, DEMO-053). */
  actorFilterModerator: TaskLifecycle[];
  /** `tasksByActor` selection over {@link DemoResult.actorFilterTasks} (DEMO-051). */
  actorFilterContributor: TaskLifecycle[];
  /** `tasksByState` contrast selection over {@link DemoResult.actorFilterTasks} (DEMO-050, DEMO-052). */
  actorFilterOpenState: TaskLifecycle[];
  /** The event-filter branch's four tasks, in filter order. */
  eventFilterTasks: TaskLifecycle[];
  /** `tasksByEvent` selection over {@link DemoResult.eventFilterTasks} for "DISPUTE" (DEMO-086). */
  eventFilterDisputed: TaskLifecycle[];
  /** `tasksByEvent` selection over {@link DemoResult.eventFilterTasks} for "RESUBMIT" (DEMO-087, once despite two RESUBMIT entries). */
  eventFilterResubmitted: TaskLifecycle[];
  /** `tasksByEvent` selection over {@link DemoResult.eventFilterTasks} for "EXPIRE" (DEMO-088). */
  eventFilterExpired: TaskLifecycle[];
  /** The combined-filter branch's six tasks, in filter order. */
  combinedFilterTasks: TaskLifecycle[];
  /** `tasksByFilters` selection over {@link DemoResult.combinedFilterTasks} for reviewer + IN_REVIEW + REJECT (DEMO-092). */
  combinedFilterReviewedRejected: TaskLifecycle[];
  /** `tasksByFilters` selection over {@link DemoResult.combinedFilterTasks} for reviewer + IN_REVIEW, no event condition (DEMO-090, DEMO-092). */
  combinedFilterReviewed: TaskLifecycle[];
  /** The payout-reference reverse-lookup branch's six tasks, in filter order. */
  payoutRefTasks: TaskLifecycle[];
  /** `tasksByPayoutRef` selection over {@link DemoResult.payoutRefTasks} for "xfer-88f2" (DEMO-077, DEMO-078). */
  payoutRefFound: TaskLifecycle[];
  /** `tasksByPayoutRef` selection over {@link DemoResult.payoutRefTasks} for "xfer-99g3" (DEMO-079). */
  payoutRefOtherFound: TaskLifecycle[];
  /** Dedicated task for the closing state visit budget segment (DEMO-083). */
  visitBudgetTask: TaskLifecycle;
  /** The segment's pinned CAPTURING visit cap (2). */
  visitBudgetCap: number;
  /** Error from DEMO-083's second RESUBMIT ("" if it was accepted). */
  visitBudgetError: string;
  /** DEMO-083's state right after the rejection (REJECTED). */
  visitBudgetStateAfterReject: TaskState;
  /** DEMO-083's history length right after the rejection (10). */
  visitBudgetHistoryLengthAfterReject: number;
  /** Default task of the closing state visit budget segment (DEMO-084). */
  visitBudgetDefaultTask: TaskLifecycle;
  /** RESUBMIT rounds DEMO-084 completed without a budget (2). */
  visitBudgetDefaultResubmitRounds: number;
  /** Dedicated task for the budget-remaining read-only API segment (DEMO-100). */
  remainingBudgetTask: TaskLifecycle;
  /** The three remaining values at construction (1 resubmit, 1 dispute, 2 CAPTURING visits). */
  remainingBudgetInitial: RemainingBudgetReadings;
  /** The three remaining values in REJECTED after the first pass (1, 1, 1). */
  remainingBudgetInRejected: RemainingBudgetReadings;
  /** The three remaining values after one RESUBMIT round (0, 1, 0). */
  remainingBudgetAfterResubmit: RemainingBudgetReadings;
  /** Error from DEMO-100's second RESUBMIT ("" if it was accepted). */
  remainingBudgetResubmitError: string;
  /** DEMO-100's state right after the resubmit rejection (REJECTED). */
  remainingBudgetStateAfterResubmitReject: TaskState;
  /** DEMO-100's history length right after the resubmit rejection (10). */
  remainingBudgetHistoryLengthAfterResubmitReject: number;
  /** The three remaining values after one DISPUTE round (0, 0, 0). */
  remainingBudgetAfterDispute: RemainingBudgetReadings;
  /** Error from DEMO-100's second DISPUTE ("" if it was accepted). */
  remainingBudgetDisputeError: string;
  /** DEMO-100's state right after the dispute rejection (REJECTED). */
  remainingBudgetStateAfterDisputeReject: TaskState;
  /** DEMO-100's history length right after the dispute rejection (12). */
  remainingBudgetHistoryLengthAfterDisputeReject: number;
  /** Default task of the budget-remaining segment (DEMO-101). */
  remainingBudgetDefaultTask: TaskLifecycle;
  /** The three remaining values of the unbudgeted task (Infinity, Infinity, Infinity). */
  remainingBudgetDefaultReadings: RemainingBudgetReadings;
  /** Dedicated task for the budget-used read-only API segment (DEMO-102). */
  budgetUsedTask: TaskLifecycle;
  /** The three used values at construction (0 resubmits, 0 disputes, 0 CAPTURING visits). */
  budgetUsedInitial: BudgetUsedReadings;
  /** The three used values in REJECTED after the first pass (0, 0, 1). */
  budgetUsedInRejected: BudgetUsedReadings;
  /** The three used values after one RESUBMIT round (1, 0, 2). */
  budgetUsedAfterResubmit: BudgetUsedReadings;
  /** The three remaining values after one RESUBMIT round (0, 1, 0) — the cross-check side. */
  budgetUsedAfterResubmitRemaining: RemainingBudgetReadings;
  /** The three used values after one DISPUTE round (1, 1, 2). */
  budgetUsedAfterDispute: BudgetUsedReadings;
  /** Default task of the budget-used segment (DEMO-103). */
  budgetUsedDefaultTask: TaskLifecycle;
  /** The three used values of the unbudgeted task at construction (0, 0, 0). */
  budgetUsedDefaultInitial: BudgetUsedReadings;
  /** The three used values of the unbudgeted task in REJECTED (0, 0, 1). */
  budgetUsedDefaultReadings: BudgetUsedReadings;
  staleActionTasks: TaskLifecycle[];
  staleActionResults: StaleActionResult[];
  expireExecutionTasks: TaskLifecycle[];
  expireExecutionFound: TaskLifecycle[];
  expireExecutionResults: ExpireOverdueResult[];
  /** Entry citations for the successful `expireExecutionResults` — one `{ taskId, entry }` per expired task, in batch order; failed results carry no entry. */
  expireExecutionEntryRefs: Array<{ taskId: string; entry: TaskHistoryEntry }>;
  /** Fixed mixed batch for the stuck-task screening segment (DEMO-108, DEMO-109, DEMO-110). */
  stuckBatchTasks: TaskLifecycle[];
  /** `expiredTasks` selection over {@link DemoResult.stuckBatchTasks} (DEMO-108, DEMO-109). */
  stuckBatchOverdue: TaskLifecycle[];
  /** `stuckTasks` selection over {@link DemoResult.stuckBatchTasks} (only DEMO-108). */
  stuckBatchStuck: TaskLifecycle[];
  /** Overdue-but-expirable remainder: overdue minus stuck (only DEMO-109). */
  stuckBatchExpirable: TaskLifecycle[];
  /** Whether stuck + expirable partition the overdue set exactly (no overlap, no omission). */
  stuckBatchPartitionHolds: boolean;
  ndjsonText: string;
  replayedTask: TaskLifecycle;
  /**
   * The terminal state the pure `replay()` function derives from the
   * NDJSON round-tripped history — no instance, no snapshot envelope.
   */
  replayDerivedState: TaskState;
  /** Dedicated task for the time-travel segment (DEMO-099). */
  stateAtTask: TaskLifecycle;
  /** `stateAt` one hour before the first entry (DRAFT). */
  stateAtBeforeFirst: TaskState;
  /** `stateAt` exactly on the PUBLISH timestamp (OPEN — inclusive boundary). */
  stateAtAtPublish: TaskState;
  /** `stateAt` between ACCEPT and START_CAPTURE (ACCEPTED). */
  stateAtBetweenAcceptAndCapture: TaskState;
  /** `stateAt` exactly on the START_CAPTURE timestamp (CAPTURING). */
  stateAtAtCapture: TaskState;
  /** `stateAt` one hour after the last entry (CAPTURING — the final state holds). */
  stateAtAfterCapture: TaskState;
  /** `stateAtFromHistory` over the raw log at the START_CAPTURE timestamp (CAPTURING). */
  stateAtFromHistoryAtCapture: TaskState;
  /** Error from `stateAt` on an unparseable query time ("" if it was accepted). */
  stateAtInvalidError: string;
  /** `allowedEvents(state)` for every state, in transition-table order. */
  allowedEventsByState: Array<{ state: TaskState; events: TaskEvent[] }>;
  /** `allowedEvents` for the main task's PAID state — the empty list. */
  mainTaskAllowedEvents: TaskEvent[];
  /** Entries `parseHistory` returns for the fixed external JSON text. */
  parsedHistoryEntries: TaskHistoryEntry[];
  /** Whether the parsed chain equals the main history's first-5 chain. */
  parsedHistoryMatchesMainPrefix: boolean;
  /** Whether the detached chain-broken copy was rejected. */
  parsedHistoryInvalidRejected: boolean;
  /** The rejection message for the invalid copy ("" if it parsed). */
  parsedHistoryInvalidError: string;
  /** Raw `transitionTableJson()` export text (trailing newline included). */
  transitionTableJsonText: string;
  /** Edges parsed back from `transitionTableJsonText`. */
  transitionTableEdges: TransitionEdge[];
  /** Full `stateDiagram()` Mermaid block text (no trailing newline). */
  stateDiagramText: string;
  /** Edge lines inside `stateDiagramText` (the 22 transition edges). */
  stateDiagramEdgeCount: number;
  /** `readmeDiagramInSync()` verdict on this repo's README. */
  readmeDiagramInSync: boolean;
  /** `JSON.stringify(task.toJSON())` text for the main task. */
  snapshotJsonText: string;
  /** UTF-8 byte length of `snapshotJsonText`. */
  snapshotBytes: number;
  /** Main task restored from the snapshot via `TaskLifecycle.fromJSON()`. */
  restoredTask: TaskLifecycle;
  /** RESUBMIT entries in the main task's history (its used budget count). */
  snapshotResubmitUsed: number;
  /** `payoutMismatch()` detail for the mismatched task DEMO-005. */
  payoutMismatchDetail: PayoutMismatch;
  /** `payoutMismatch()` for the exactly-settled task DEMO-004 — undefined. */
  payoutMismatchSettled: PayoutMismatch | undefined;
  /** `v` carried on the main snapshot — equals `SNAPSHOT_VERSION`. */
  snapshotVersion: number;
  /** Error from `fromJSON()` on the detached `v: 2` copy ("" if accepted). */
  snapshotVersionFutureError: string;
  /** State the original snapshot restores to after the rejection. */
  snapshotVersionRestoredState: TaskState;
  /** Dedicated task for the note-length-limit segment (DEMO-017). */
  noteLimitTask: TaskLifecycle;
  /** `MAX_NOTE_LENGTH` — the hand-pinned dispatch note ceiling. */
  noteLengthLimit: number;
  /** Length of the boundary note that was accepted (32768). */
  noteLimitBoundaryLength: number;
  /** Length of the over-limit note that was rejected (32769). */
  noteLimitOverLength: number;
  /** Error from the over-limit dispatch ("" if it was accepted). */
  noteLimitError: string;
  /** State of the note-limit task after the rejection (OPEN). */
  noteLimitStateAfter: TaskState;
  /** History length of the note-limit task after the rejection (1). */
  noteLimitHistoryLengthAfter: number;
  /** Dedicated deadline task for the isOverdue segment (DEMO-018). */
  overdueStandaloneTask: TaskLifecycle;
  /** Dedicated no-deadline task for the isOverdue segment (DEMO-019). */
  overdueStandaloneNoDeadlineTask: TaskLifecycle;
  /** Dedicated terminal task for the isOverdue segment (DEMO-020). */
  overdueStandaloneTerminalTask: TaskLifecycle;
  /** SLA deadline carried by DEMO-018 (and DEMO-020's ABANDONED state). */
  overdueStandaloneDeadline: string;
  /** `isOverdue` verdicts in case order: before, at, after, no-deadline, terminal. */
  overdueStandaloneVerdicts: boolean[];
  /** `isTerminal(state)` for every state, in transition-table order. */
  terminalByState: Array<{ state: TaskState; terminal: boolean }>;
  /** States where `isTerminal(state)` is true, in transition-table order. */
  terminalStates: TaskState[];
  /** States with no outgoing edges in `transitionTable()`, same order. */
  noOutEdgeStates: TaskState[];
  /** Dedicated task for the clearSlaDeadline segment (DEMO-021). */
  slaClearTask: TaskLifecycle;
  /** ACCEPTED-state SLA deadline carried by DEMO-021. */
  slaClearDeadline: string;
  /** CAPTURING / SUBMITTED deadlines carried by DEMO-021, in that order. */
  slaClearOtherDeadlines: string[];
  /** `isOverdue` verdict for DEMO-021 before any clearing (true). */
  slaClearOverdueBefore: boolean;
  /** `isOverdue` verdict after clearing only ACCEPTED (false). */
  slaClearOverdueAfterStateClear: boolean;
  /** ACCEPTED read-back after the per-state clear — undefined. */
  slaClearAcceptedAfterStateClear: string | undefined;
  /** CAPTURING / SUBMITTED read-backs after the per-state clear. */
  slaClearOthersAfterStateClear: Array<string | undefined>;
  /** ACCEPTED / CAPTURING / SUBMITTED read-backs after the no-arg clear. */
  slaClearAfterAllClear: Array<string | undefined>;
  /** Dedicated PAID task for the closing Idempotency-Key header segment (DEMO-054). */
  idempotencyHeaderTask: TaskLifecycle;
  /** Signed payout webhook delivered twice in the Idempotency-Key header segment. */
  idempotencyHeaderWebhook: PayoutWebhook;
  /** Pinned payload eventId of the Idempotency-Key header segment's webhook. */
  idempotencyHeaderEventId: string;
  /** `Idempotency-Key` header captured on the first delivery. */
  idempotencyHeaderFirst: string;
  /** `Idempotency-Key` header captured on the redelivery. */
  idempotencyHeaderRetry: string;
  /** Number of requests the loopback receiver captured (2). */
  idempotencyHeaderCalls: number;
  /** `deliverPayoutWebhook` result for the first delivery. */
  idempotencyHeaderFirstResult: DeliverWebhookResult;
  /** `deliverPayoutWebhook` result for the redelivery. */
  idempotencyHeaderRetryResult: DeliverWebhookResult;
  /** Whether the captured wire body verifies under the demo secret. */
  idempotencyHeaderBodyVerifies: boolean;
  /** Dedicated PAID task for the closing X-Event-Id header segment (DEMO-055). */
  eventIdHeaderTask: TaskLifecycle;
  /** Signed payout webhook delivered twice in the X-Event-Id header segment. */
  eventIdHeaderWebhook: PayoutWebhook;
  /** Pinned payload eventId of the X-Event-Id header segment's webhook. */
  eventIdHeaderEventId: string;
  /** `X-Event-Id` header captured on the first delivery. */
  eventIdHeaderFirst: string;
  /** `X-Event-Id` header captured on the redelivery. */
  eventIdHeaderRetry: string;
  /** `Idempotency-Key` header captured on the first delivery (coexistence). */
  eventIdHeaderIdempotencyFirst: string;
  /** `Idempotency-Key` header captured on the redelivery (coexistence). */
  eventIdHeaderIdempotencyRetry: string;
  /** Number of requests the loopback receiver captured (2). */
  eventIdHeaderCalls: number;
  /** `deliverPayoutWebhook` result for the first delivery. */
  eventIdHeaderFirstResult: DeliverWebhookResult;
  /** `deliverPayoutWebhook` result for the redelivery. */
  eventIdHeaderRetryResult: DeliverWebhookResult;
  /** Whether the captured wire body verifies under the demo secret. */
  eventIdHeaderBodyVerifies: boolean;
  /** Jitter backoff segment's PAID task (DEMO-056). */
  jitterTask: TaskLifecycle;
  /** Signed payout webhook the jitter segment delivers three times. */
  jitterWebhook: PayoutWebhook;
  /** Pinned payload eventId of the jitter segment's webhook. */
  jitterEventId: string;
  /** `deliverPayoutWebhook` result for the jittered 500/500/200 delivery. */
  jitterResult: DeliverWebhookResult;
  /** Waits the recording sleep captured for the jittered delivery (2, interval-pinned). */
  jitterSleeps: number[];
  /** Requests the loopback receiver captured for the jittered script (3). */
  jitterCalls: number;
  /** `deliverPayoutWebhook` result for the jitterMs 0 control delivery. */
  exactResult: DeliverWebhookResult;
  /** Waits the recording sleep captured for the control delivery (exactly [100, 200]). */
  exactSleeps: number[];
  /** Requests the loopback receiver captured for the control script (3). */
  exactCalls: number;
  /** `deliverPayoutWebhook` result for the 429 Retry-After delivery. */
  hintResult: DeliverWebhookResult;
  /** Waits the recording sleep captured for the 429 delivery (exactly [30000]). */
  hintSleeps: number[];
  /** Requests the loopback receiver captured for the 429 script (2). */
  hintCalls: number;
  /** Whether the jittered script's wire bodies verify under the demo secret. */
  jitterBodyVerifies: boolean;
  /** The watchdog reminder loop's mixed batch, in batch order. */
  watchdogReminderTasks: TaskLifecycle[];
  /** `staleTasks` selection over the reminder batch (only DEMO-057). */
  watchdogReminderSelected: TaskLifecycle[];
  /** Per-task outcomes of `actOnStaleTasks` running the notify-only reminder action. */
  watchdogReminderResults: StaleActionResult[];
  /** Ids the reminder loop's notify-only action recorded, in action order. */
  watchdogReminderNotifiedIds: string[];
  /** The external-ledger reconciliation segment's four PAID tasks, in batch order. */
  reconcileTasks: TaskLifecycle[];
  /** The reconciliation segment's external ledger rows, in ledger order. */
  reconcileLedger: LedgerPayout[];
  /** `reconcilePayouts` matched group over the segment batch (only DEMO-068). */
  reconcileMatched: TaskLifecycle[];
  /** `reconcilePayouts` taskOnly group over the segment batch (only DEMO-069). */
  reconcileTaskOnly: TaskLifecycle[];
  /** `reconcilePayouts` ledgerOnly group over the segment batch (only xfer-rec-04). */
  reconcileLedgerOnly: LedgerPayout[];
  /** `reconcilePayouts` amountMismatch group over the segment batch (only DEMO-070). */
  reconcileAmountMismatch: ReconcileAmountMismatch[];
  /** `reconcilePayouts` unreconciled group over the segment batch (only DEMO-071). */
  reconcileUnreconciled: TaskLifecycle[];
  /** Dedicated task for the snapshot-diff segment (DEMO-072). */
  snapshotDiffTask: TaskLifecycle;
  /** `diffTaskSnapshots` result between DEMO-072's before/after snapshots. */
  snapshotDiff: TaskSnapshotDiff;
  /** `diffTaskSnapshots` result between two equal snapshots of DEMO-072 ({}). */
  snapshotDiffIdentical: TaskSnapshotDiff;
  /** The payout-aging segment's batch: three driven PAID tasks plus the DEMO-076 unknown stand-in. */
  payoutAgingTasks: TaskLifecycle[];
  /** `payoutAging` result over the segment batch at the fixed now (DEMO-073/074/075/076, one per bucket). */
  payoutAging: PayoutAgingResult;
  /**
   * The payout webhook outbox ledger after the demo's dead-letter run:
   * the billing endpoint's failure record for the dead-lettered
   * eventId, after three scripted 500s. Exposed so tests can assert
   * on the ledger itself, not just on the printed counts. This is
   * the live ledger, so the redrive segment that follows drains it —
   * its final state is pending 0, dead letter 0 (see
   * `outboxPendingAfterRedrive` / `outboxDeadAfterRedrive`).
   */
  outbox: PayoutWebhookOutbox;
  /**
   * `outbox.pending()` after the first two recorded failures of
   * the dead-letter pair: exactly one entry — the billing
   * endpoint, the dead event's eventId, attempts 2 — while
   * `deadLetter()` is still empty.
   */
  outboxPendingAfterTwo: PayoutWebhookOutboxEntry[];
  /**
   * `outbox.deadLetter()` after the first two recorded failures:
   * empty — the pair is still retryable at attempts 2.
   */
  outboxDeadAfterTwo: PayoutWebhookOutboxEntry[];
  /**
   * `outbox.pending()` after the third recorded failure: empty — the
   * pair has left the retryable set.
   */
  outboxPendingAfterThree: PayoutWebhookOutboxEntry[];
  /**
   * `outbox.deadLetter()` after the third recorded failure: exactly
   * one entry — attempts 3, capped at
   * {@link DEMO_OUTBOX_MAX_ATTEMPTS}, `lastError` the exact
   * delivery error {@link DEMO_OUTBOX_DEAD_LAST_ERROR}.
   */
  outboxDeadAfterThree: PayoutWebhookOutboxEntry[];
  /**
   * The dead-lettered event's own signed webhook (built from the
   * main task with the demo secret, fixed `at`
   * {@link DEMO_OUTBOX_NOW} and eventId
   * {@link DEMO_OUTBOX_DEAD_EVENT_ID}): it fails three times.
   */
  outboxDeadWebhook: PayoutWebhook;
  /**
   * The recovered event's own signed webhook (built from the main
   * task with the demo secret, fixed `at`
   * {@link DEMO_OUTBOX_RECOVERED_AT} and eventId
   * {@link DEMO_OUTBOX_RECOVERED_EVENT_ID}): it fails once, then
   * delivers 200.
   */
  outboxRecoveredWebhook: PayoutWebhook;
  /**
   * `deliverPayoutWebhook` result for the recovered event's
   * successful attempt: `{ ok: true, attempts: 1, status: 200 }` —
   * the success the outbox records to clear the pair.
   */
  outboxRecoveredDelivery: DeliverWebhookResult;
  /**
   * Scripted-fetch call counts for the outbox segment: 3 calls
   * against the dead-letter pair (one per recorded failure, no
   * retries) and 2 against the recovered pair (one failed, one
   * successful).
   */
  outboxDeadFetchCalls: number;
  outboxRecoveredFetchCalls: number;
  /**
   * `outbox.pending()` at the end of the segment: empty — the
   * dead-lettered pair is not pending, and the recovered pair
   * was cleared by its success.
   */
  outboxPendingFinal: PayoutWebhookOutboxEntry[];
  /**
   * `outbox.deadLetter()` at the end of the segment: still exactly
   * the one dead-lettered pair — the recovery cleared only its own
   * pair, never the dead letter.
   */
  outboxDeadFinal: PayoutWebhookOutboxEntry[];
  /**
   * `outbox.deadLetter()` just before the redrive: exactly the
   * one dead-lettered pair — attempts 3, capped at
   * {@link DEMO_OUTBOX_MAX_ATTEMPTS}, `lastError` the exact
   * delivery error {@link DEMO_OUTBOX_DEAD_LAST_ERROR}.
   */
  outboxRedriveDeadBefore: PayoutWebhookOutboxEntry[];
  /**
   * `outbox.pending()` just after the redrive: exactly one entry
   * — the same pair, `attempts` reset to 0, `lastAt` stamped with
   * the redrive time {@link DEMO_OUTBOX_REDRIVE_NOW}, no
   * `lastError` — the old error belonged to the exhausted round.
   */
  outboxRedrivePendingAfter: PayoutWebhookOutboxEntry[];
  /**
   * `outbox.deadLetter()` just after the redrive: empty — the
   * pair left the dead letter.
   */
  outboxRedriveDeadAfter: PayoutWebhookOutboxEntry[];
  /**
   * The exact error redriving the just-redriven (now pending)
   * pair threw ({@link DEMO_OUTBOX_REDRIVE_PENDING_ERROR}):
   * only a dead-lettered pair can be redriven.
   */
  outboxRedrivePendingError: string;
  /**
   * `deliverPayoutWebhook` result for the redelivery after
   * the fix: `{ ok: true, attempts: 1, status: 200 }` — the
   * success the outbox records to clear the pair.
   */
  outboxRedriveDelivery: DeliverWebhookResult;
  /**
   * Scripted-fetch call count for the redrive segment: 1 call
   * against the redriven pair (the single 200 redelivery, no
   * retries).
   */
  outboxRedriveFetchCalls: number;
  /**
   * `outbox.pending()` at the end of the redrive segment: empty
   * — the redriven pair was cleared by its successful
   * redelivery.
   */
  outboxPendingAfterRedrive: PayoutWebhookOutboxEntry[];
  /**
   * `outbox.deadLetter()` at the end of the redrive segment:
   * empty — the dead letter is fully drained.
   */
  outboxDeadAfterRedrive: PayoutWebhookOutboxEntry[];
  /**
   * The retry segment's own ledger (backlog #1207): a fresh
   * `PayoutWebhookOutbox` the runner re-delivers from, so
   * the retry story never disturbs the main outbox's drained
   * ledger above.
   */
  outboxRetryOutbox: PayoutWebhookOutbox;
  /**
   * The live run's summary: attempted 2 (one failed
   * re-delivery, one successful), acknowledged 1, still
   * pending 0, dead letter 0 — the pair is cleared by its 200.
   */
  outboxRetrySummary: PayoutWebhookOutboxRetrySummary;
  /**
   * The stub `deliverOne` calls the live run made, in order:
   * first `{ endpoint, eventId, ok: false }` (the scripted
   * 500), then `{ endpoint, eventId, ok: true }` (the scripted
   * 200). The dry run below adds none.
   */
  outboxRetryDeliverCalls: Array<{
    endpoint: string;
    eventId: string;
    ok: boolean;
  }>;
  /**
   * `outboxRetryOutbox.pending()` right after the live run:
   * empty — the retried pair was acknowledged.
   */
  outboxRetryPendingAfterLive: PayoutWebhookOutboxEntry[];
  /**
   * `outboxRetryOutbox.deadLetter()` right after the live run:
   * empty — no pair exhausted its retries.
   */
  outboxRetryDeadAfterLive: PayoutWebhookOutboxEntry[];
  /**
   * The dry-run rehearsal's summary: attempted 0,
   * acknowledged 0, still pending 1, dead letter 0, with
   * `wouldRetry` listing the one pending pair — the rehearsal
   * delivers nothing and writes nothing.
   */
  outboxRetryDryRunSummary: PayoutWebhookOutboxRetrySummary;
  /**
   * `outboxRetryOutbox.pending()` after the dry run: still
   * exactly the rehearsed pair — attempts 1, `lastError` the
   * exact delivery error — the dry run changed nothing.
   */
  outboxRetryDryRunPendingAfter: PayoutWebhookOutboxEntry[];
  /**
   * The outbox error-cap probe (backlog #1306): the fixed
   * 1500-character error through `truncateOutboxError`
   * (exactly {@link MAX_OUTBOX_ERROR_LENGTH} characters,
   * ending in the `…[truncated]` marker), the short delivery
   * error through verbatim, and the `lastError` a fresh
   * outbox actually stored for the long error — the capped
   * form, never the 1500-character original.
   */
  outboxErrorTruncation: {
    longErrorLength: number;
    truncatedError: string;
    shortError: string;
    ledgerLastError: string;
  };
  /** Task for the caller string length-limit segment's actor probe (DEMO-097). */
  limitActorTask: TaskLifecycle;
  /** Error from DEMO-097's 257-character actor PUBLISH ("" if accepted). */
  limitActorError: string;
  /** DEMO-097's state right after the rejection (DRAFT). */
  limitActorStateAfterReject: TaskState;
  /** DEMO-097's history length right after the rejection (0). */
  limitActorHistoryLengthAfterReject: number;
  /** DEMO-097's state after the exactly-256-character actor PUBLISH (OPEN). */
  limitActorBoundaryState: TaskState;
  /** DEMO-097's history length after the boundary PUBLISH (1). */
  limitActorBoundaryHistoryLength: number;
  /** Error from building a payout webhook with a 257-character eventId ("" if accepted). */
  limitEventIdError: string;
  /** Webhook built over the main task with an eventId of exactly 256 characters. */
  limitEventIdWebhook: PayoutWebhook;
  /** Whether the boundary eventId webhook verifies under the demo secret (true). */
  limitEventIdVerified: boolean;
  /** Error from constructing a task with a 257-character id ("" if accepted). */
  limitTaskIdError: string;
  /** Task constructed with an id of exactly 256 characters (DRAFT, empty history). */
  limitTaskIdBoundaryTask: TaskLifecycle;
  /** Task for the caller string length-limit segment's idempotencyKey probe (DEMO-098). */
  limitIdempotencyTask: TaskLifecycle;
  /** Error from DEMO-098's 257-character idempotencyKey PUBLISH ("" if accepted). */
  limitIdempotencyError: string;
  /** DEMO-098's state right after the rejection (DRAFT). */
  limitIdempotencyStateAfterReject: TaskState;
  /** DEMO-098's history length right after the rejection (0). */
  limitIdempotencyHistoryLengthAfterReject: number;
  /** Return of DEMO-098's same-key duplicate PUBLISH (OPEN — a no-op). */
  limitIdempotencyDuplicateReturn: TaskState;
  /** DEMO-098's history length after the duplicate (1). */
  limitIdempotencyHistoryLengthAfterDuplicate: number;
  /** Task for the length-limit segment's evidence probe (DEMO-128, APPROVED after the at-cap ruling). */
  limitEvidenceTask: TaskLifecycle;
  /** Error from DEMO-128's 32769-character evidence ruling ("" if accepted). */
  limitEvidenceError: string;
  /** DEMO-128's state right after the rejection (DISPUTED). */
  limitEvidenceStateAfterReject: TaskState;
  /** DEMO-128's history length right after the rejection (7). */
  limitEvidenceHistoryLengthAfterReject: number;
  /** Task for the length-limit segment's payoutRef probe (DEMO-129, PAID after the at-cap settlement). */
  limitPayoutRefTask: TaskLifecycle;
  /** Error from DEMO-129's 257-character payoutRef settlement ("" if accepted). */
  limitPayoutRefError: string;
  /** DEMO-129's state right after the rejection (PAYOUT_PENDING). */
  limitPayoutRefStateAfterReject: TaskState;
  /** DEMO-129's history length right after the rejection (7). */
  limitPayoutRefHistoryLengthAfterReject: number;
  /** Task for the exact-payout gate segment (DEMO-111, `requireExactPayout: true`). */
  exactPayoutTask: TaskLifecycle;
  /** Error from DEMO-111's underpaid PAYOUT_COMPLETE ("" if accepted). */
  exactPayoutMismatchError: string;
  /** DEMO-111's state right after the rejection (PAYOUT_PENDING). */
  exactPayoutStateAfterReject: TaskState;
  /** DEMO-111's history length right after the rejection (7). */
  exactPayoutHistoryLengthAfterReject: number;
  /** `remainingOwed` on DEMO-111 before any payment (undefined — no PAYOUT_COMPLETE recorded yet). */
  exactPayoutOwedBefore: RemainingOwed | undefined;
  /** `remainingOwed` on DEMO-111 after the rejected underpayment (still undefined). */
  exactPayoutOwedAfterReject: RemainingOwed | undefined;
  /** `remainingOwed` on DEMO-111 after the exact settlement ({ quoted: 600000, paid: 600000, remaining: 0 }). */
  exactPayoutOwedAfterExact: RemainingOwed | undefined;
  /** `isSettlementComplete` on DEMO-111 after the exact settlement (true). */
  exactPayoutComplete: boolean;
  /** `isSettlementComplete` on DEMO-111 with `{ exact: true }` (true). */
  exactPayoutCompleteExact: boolean;
  /** Control task of the exact-payout gate segment (DEMO-112, gate off). */
  exactPayoutDefaultTask: TaskLifecycle;
  /** `remainingOwed` on DEMO-112 after its underpayment lands ({ quoted: 600000, paid: 590000, remaining: 10000 }). */
  exactPayoutDefaultOwed: RemainingOwed | undefined;
  /** `isSettlementComplete` on DEMO-112 (true — the default reading only needs a recorded amount). */
  exactPayoutDefaultComplete: boolean;
  /** `isSettlementComplete` on DEMO-112 with `{ exact: true }` (false — 5900 is not the quoted 6000). */
  exactPayoutDefaultCompleteExact: boolean;
  /** Task for the installment payout segment (DEMO-119, quoted 100). */
  partialPayoutTask: TaskLifecycle;
  /** `remainingOwed` on DEMO-119 before any payment (undefined — no installment recorded yet). */
  partialPayoutOwedBefore: RemainingOwed | undefined;
  /** `remainingOwed` on DEMO-119 after the first tranche ({ quoted: 10000, paid: 3000, remaining: 7000 }). */
  partialPayoutOwedAfterFirst: RemainingOwed | undefined;
  /** `remainingOwed` on DEMO-119 after the second tranche ({ quoted: 10000, paid: 6000, remaining: 4000 }). */
  partialPayoutOwedAfterSecond: RemainingOwed | undefined;
  /** `isSettlementComplete` on DEMO-119 after the second tranche (false — installments alone never close a settlement). */
  partialPayoutCompleteAfterSecond: boolean;
  /** `remainingOwed` on DEMO-119 after the closing payment ({ quoted: 10000, paid: 10000, remaining: 0 }). */
  partialPayoutOwedAfterClose: RemainingOwed | undefined;
  /** Final settlement report on DEMO-119 (paid 10000, remaining 0, complete true). */
  partialPayoutReport: TaskSettlementReport;
  /** `isSettlementComplete` on DEMO-119 after the closing payment (true). */
  partialPayoutComplete: boolean;
  /** `isSettlementComplete` on DEMO-119 with `{ exact: true }` (true — the cumulative amount matches the quote). */
  partialPayoutCompleteExact: boolean;
  /** Task for the payout-amount cap segment (DEMO-115, `maxPayoutAmount: 5000`). */
  payoutCapTask: TaskLifecycle;
  /** The cap both payout-cap tasks carry (5000). */
  payoutCap: number;
  /** Below-cap settlement on DEMO-115 (4000). */
  payoutCapBelowAmount: number;
  /** Task for the payout-amount cap rejection (DEMO-116, the same cap). */
  payoutCapRejectTask: TaskLifecycle;
  /** Error from DEMO-116's over-cap PAYOUT_COMPLETE ("" if accepted). */
  payoutCapRejectError: string;
  /** DEMO-116's state right after the rejection (PAYOUT_PENDING). */
  payoutCapStateAfterReject: TaskState;
  /** DEMO-116's history length right after the rejection (7). */
  payoutCapHistoryLengthAfterReject: number;
  /** At-cap settlement on DEMO-116 (5000 — the boundary is inclusive). */
  payoutCapBoundaryAmount: number;
  /** Task for the arbitration evidence gate segment (DEMO-113, `requireArbitrationEvidence: true`). */
  arbitrationEvidenceTask: TaskLifecycle;
  /** Error from DEMO-113's unevidenced ARBITRATE_APPROVE ("" if accepted). */
  arbitrationEvidenceMissingError: string;
  /** DEMO-113's state right after the rejection (DISPUTED). */
  arbitrationEvidenceStateAfterReject: TaskState;
  /** DEMO-113's history length right after the rejection (7). */
  arbitrationEvidenceHistoryLengthAfterReject: number;
  /** Evidence recorded verbatim on DEMO-113's ruling entry ("review-notes#42"). */
  arbitrationEvidenceRecorded: string | undefined;
  /** Probe task for the arbitration-only rule (DEMO-114, gate off). */
  arbitrationEvidenceOtherEventTask: TaskLifecycle;
  /** Error from DEMO-114's PUBLISH carrying evidence ("" if accepted). */
  arbitrationEvidenceOtherEventError: string;
  /** DEMO-114's state right after the rejection (DRAFT). */
  arbitrationEvidenceOtherEventStateAfterReject: TaskState;
  /** DEMO-114's history length right after the rejection (0). */
  arbitrationEvidenceOtherEventHistoryLengthAfterReject: number;
  /** Task for the signed quorum snapshot segment (DEMO-117, driven to DISPUTED then arbitrated through the restored quorum). */
  signedQuorumTask: TaskLifecycle;
  /** Signed envelope exported from the quorum ({ v: 1, snapshot, expiresAt, mac }). */
  signedQuorumEnvelope: QuorumSignedSnapshotEnvelope;
  /** Quorum restored from the signed envelope after a JSON round-trip. */
  signedQuorumRestored: Quorum;
  /** Rejection for the tampered envelope copy ("" if it was accepted). */
  signedQuorumTamperedError: string;
  /** diffQuorumSnapshots() between the exported snapshot and the restored quorum's snapshot. */
  signedQuorumDiff: QuorumSnapshotDiff;
  /** Task for the arbitrated split segment (DEMO-118, quoted 106.30, driven to DISPUTED then split 70/30 by a 5-of-5 quorum). */
  arbitrationSplitTask: TaskLifecycle;
  /** settleArbitrationSplitCents() recomputation of the ruling's division (gross 10630, worker 7441, refund 3189, balanced). */
  arbitrationSplitSettlement: ArbitrationSplitSettlementCents;
  /** Task for the settlement report transport segment (DEMO-120, quoted 100). */
  reportTransportTask: TaskLifecycle;
  /** Mid-installment report on DEMO-120 (PAYOUT_PENDING, paid 3000, remaining 7000, complete false). */
  reportTransportBefore: TaskSettlementReport;
  /** Canonical JSON rendering of the mid-installment report. */
  reportTransportJson: string;
  /** Mid-installment report parsed back from its JSON rendering. */
  reportTransportParsed: TaskSettlementReport;
  /** Re-rendering of the parsed report (byte-identical to `reportTransportJson`). */
  reportTransportReRendered: string;
  /** Final report on DEMO-120 after the closing payment (PAID, paid 10000, remaining 0, complete true). */
  reportTransportAfter: TaskSettlementReport;
  /** diffTaskSettlementReport(before, after) — state, paid, remaining, payoutRef and complete move; the quote does not. */
  reportTransportDiff: TaskSettlementReportDiff;
  /** Three-report batch exported as NDJSON (DEMO-111, DEMO-119, DEMO-120). */
  reportTransportBatch: TaskSettlementReportResult[];
  /** NDJSON export of the three-report batch (one canonical JSON object per line). */
  reportTransportNdjson: string;
  /** Batch imported back from the NDJSON export. */
  reportTransportImported: TaskSettlementReportResult[];
  /** Re-export of the imported batch (byte-identical to `reportTransportNdjson`). */
  reportTransportReExported: string;
  /** Plain quorum snapshot taken one vote into the 2-of-3 collection. */
  restoreQuorumSnapshot: QuorumSnapshot;
  /** Quorum restored from the snapshot after a JSON round-trip (then driven to threshold). */
  restoreQuorumRestored: Quorum;
  /** approvalCount/hasQuorum before the snapshot, right after the restore, and after the second vote. */
  restoreQuorumReadings: {
    beforeCount: number;
    beforeHasQuorum: boolean;
    afterRestoreCount: number;
    afterRestoreHasQuorum: boolean;
    afterSecondVoteCount: number;
    afterSecondVoteHasQuorum: boolean;
  };
  /** Verbatim error from restoring the snapshot under a mismatched threshold. */
  restoreQuorumMismatchError: string;
  /** Task for the settlement report CSV segment (DEMO-121, quoted 100, settled 90). */
  reportCsvTask: TaskLifecycle;
  /** Underpaid PAID report on DEMO-121 (paid 9000, remaining 1000, mismatch delta -10, complete true). */
  reportCsvReport: TaskSettlementReport;
  /** Two-line CSV rendering of the report (header plus one data row). */
  reportCsvText: string;
  /** Report parsed back from its CSV rendering (deep-equal to `reportCsvReport`). */
  reportCsvParsed: TaskSettlementReport;
  /** Re-rendering of the parsed report (byte-identical to `reportCsvText`). */
  reportCsvReRendered: string;
  /** Six tasks of the batch remaining-owed segment (DEMO-122..DEMO-127). */
  batchOwedTasks: TaskLifecycle[];
  /** Per-task readings: state plus `remainingOwed` remaining in minor units (null when unobservable). */
  batchOwedReadings: { taskId: string; state: string; remaining: number | null }[];
  /** `totalRemainingOwed(batchOwedTasks)` in minor units (14000). */
  batchOwedTotal: number;
  lines: string[];
}

/**
 * Run the demo lifecycle without printing anything, and return the
 * sixteen tasks, the audit hash-chain verification verdicts for
 * the main task's history (intact, and a detached tampered copy),
 * the watchdog screening result, the built + verified
 * payout webhook, the receiver-side dedupe outcomes for its
 * `eventId`, the read-only `has` probe outcomes for a fixed probe
 * `eventId` (unseen, then seen after a first recording with the
 * stats unmoved by the probes, and unseen again at the TTL
 * boundary), the batch webhook results with their per-item
 * verification outcomes, the fan-out delivery result with the wire
 * calls the injected fake fetch received, the reconciliation
 * screening results with the paid-out total, the subscription branch's collected
 * notifications with their history-match verdict and the
 * post-unsubscribe notification count, the stale-task dwell
 * screening branch's three tasks with its stale and overdue
 * subsets, the stale-task batch execution branch's four tasks
 * with their per-task action results, the SLA watchdog batch
 * execution branch's three rebuilt tasks with its screening
 * subset and per-task expiry results, the NDJSON export of the main task's history
 * and the task replayed from that export, the allowed-events
 * listing for all 14 states with the main task's own (empty)
 * allowed set, the standalone-parsed external history entries
 * with their main-prefix match verdict and the invalid copy's
 * rejection message, the transition-table JSON export text with
 * its parsed-back edges, the generated state diagram text with
 * its edge-line count, the README diagram sync check verdict,
 * the main task's JSON snapshot text with its serialized byte
 * length, the task restored from that snapshot, and its
 * history-derived used RESUBMIT count, the single-task payout
 * reconciliation detail for the mismatched task and the
 * exactly-settled task's undefined detail, the snapshot version
 * carried on the main snapshot with the future-version
 * rejection error and the state the original snapshot restores
 * to afterwards, the payout webhook secret rotation
 * segment's two fixed webhooks with its rotation-window
 * and fail-closed edge verdicts and its mutual-exclusion
 * configuration error, the payout webhook freshness
 * window segment's fixed notification with its pinned
 * windows and its inside / boundary / stale / future-skew
 * verdicts, the payout reference enforcement segment's
 * enforced and default tasks with its rejection error,
 * post-rejection state and history length, and pinned
 * accepted reference, the dispatch idempotency key
 * segment's main and retry tasks with its pinned keys,
 * its duplicate return, cross-event rejection error and stale retry return,
 * its post-duplicate and post-retry history lengths,
 * its notified event list, and its failed-dispatch
 * error, the keyed audit hash chain segment's dedicated
 * task with its correct-secret, wrong-secret, tampered
 * and no-secret verdicts, the event-level RBAC segment's
 * pinned policy with its policy and default tasks, its
 * publish and arbitration rejection errors, and its
 * post-rejection states and history lengths, the preseeded
 * idempotency keys segment's seeded and default tasks
 * with its deduped and post-fresh-key snapshot key
 * lists, its seeded-key no-op return and post-no-op
 * state, history length and notification count, its
 * notified event list, and its empty-seed construction
 * error, the payout webhook timeout segment's endpoint
 * with its pinned `timeoutMs`, its timed-out reported
 * result and fetch-call count, its invalid-timeout
 * configuration error and zero fetch-call count, and
 * its loose-timeout success result and fetch-call
 * count, the payout webhook fan-out timeout override
 * segment's call-level and per-endpoint pinned
 * `timeoutMs` values with its override, invalid-override
 * and no-override aggregate results and its hanging,
 * fast and invalid-endpoint fetch-call counts, the
 * dispatch expectedSeq optimistic concurrency
 * segment's guarded, conflict, empty-history,
 * illegal-value and unguarded tasks with its pinned
 * conflict and configuration errors and its
 * post-rejection states and history lengths, and the exact lines
 * `main()` prints — so tests can assert on the demo itself, not
 * just on the library.
 */
export async function runDemo(): Promise<DemoResult> {
  // The demo sets an explicit resubmit budget of 2 so the REJECT ->
  // RESUBMIT loop below shows the budget being consumed (this script
  // uses 1 of the 2). The library default for `maxResubmits` is
  // unlimited — the budget here is a demo policy choice, not a
  // built-in cap, and a third RESUBMIT on this task would throw
  // "resubmit budget exhausted".
  const task = new TaskLifecycle("DEMO-001", { maxResubmits: 2 });
  const lines: string[] = [`Task ${task.id}: ${task.state}`];

  for (const { event, actor, note, at, payoutRef, payoutAmount } of steps) {
    const from = task.state;
    const to = task.dispatch(event, {
      actor,
      note,
      at,
      ...(payoutRef !== undefined ? { payoutRef } : {}),
      ...(payoutAmount !== undefined ? { payoutAmount } : {}),
    });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }

  lines.push("", `Final state: ${task.state} (terminal: ${task.isTerminal})`);
  lines.push("History (append-only audit trail):");
  lines.push("  seq  event            from          -> to             actor        at");
  for (const h of task.history) {
    lines.push(
      `  ${String(h.seq).padStart(3)}  ${h.event.padEnd(16)} ${h.from.padEnd(13)} -> ${h.to.padEnd(13)} ${String(h.actor ?? "-").padEnd(12)} ${h.at}`,
    );
  }

  // Audit hash-chain segment: the history just printed is
  // hash-chained (each entry links to its predecessor's hash,
  // genesis-linked to GENESIS_PREV_HASH), and everything later in
  // this demo — the payout webhook, the replay segment at the
  // end — is derived from it, so the audit workflow verifies the
  // chain before trusting the history ("verify before replay").
  // verifyHistoryChain recomputes every link and returns a plain
  // boolean — true for the intact chain. To show what a rewrite
  // looks like, build a detached copy (fresh entry objects — the
  // task's history getter hands out frozen copies), alter the
  // PAYOUT_COMPLETE entry's payoutAmount by 1, and verify again:
  // the stored hash no longer recomputes from the altered
  // canonical content, so the verdict flips to false. This demo's
  // main task carries an unkeyed chain (no auditSecret), so no
  // secret argument is passed; a keyed chain would need its
  // secret here and would fail closed without it. The task's own
  // history is never touched, and re-verifying it after the
  // tamper check still passes. The segment adds no new
  // nondeterminism: it only reads the main task's existing
  // history and prints no timestamps or hashes.
  const historyChainVerified = verifyHistoryChain(task.history);
  const tamperedHistory = task.history.map((entry) => ({ ...entry }));
  const tamperedEntry = tamperedHistory.find(
    (entry) => entry.event === "PAYOUT_COMPLETE",
  );
  if (tamperedEntry === undefined || tamperedEntry.payoutAmount === undefined) {
    throw new Error("demo fixture broken: main history has no PAYOUT_COMPLETE payoutAmount");
  }
  const originalPayoutAmount = tamperedEntry.payoutAmount;
  tamperedEntry.payoutAmount = originalPayoutAmount + 1;
  const tamperedPayoutAmount = tamperedEntry.payoutAmount;
  const tamperedChainVerified = verifyHistoryChain(tamperedHistory);
  lines.push(
    "",
    "Audit hash chain (verifyHistoryChain on the main task history):",
    `  intact history: verifyHistoryChain: ${historyChainVerified} (${task.history.length} entries, genesis-linked, every hash recomputes)`,
    `  tampered copy: PAYOUT_COMPLETE payoutAmount ${originalPayoutAmount} -> ${tamperedPayoutAmount} — verifyHistoryChain: ${tamperedChainVerified} (tamper detected: the stored hash no longer recomputes)`,
    `  original history after the tamper check: verifyHistoryChain: ${verifyHistoryChain(task.history)} (detached copy — the task's own history is untouched)`,
  );

  // SLA watchdog branch: a second task whose ACCEPTED-state SLA
  // deadline has already passed at the screening instant. The deadline
  // is advisory only — it never moves the task by itself — so the
  // branch first screens the batch with expiredTasks() under a fixed
  // `now`, shows the task is still ACCEPTED, and only then does the
  // watchdog explicitly dispatch EXPIRE, exactly the wiring the README
  // FAQ describes. Every timestamp in this branch is a fixed literal
  // or the injected screening `now`: no wall clock is read here.
  const SLA_BRANCH_NOW = new Date("2026-03-06T09:00:00.000Z");
  const overdueTask = new TaskLifecycle("DEMO-002");
  lines.push("", "SLA watchdog branch (second task, advisory deadline):");
  lines.push(`Task ${overdueTask.id}: ${overdueTask.state}`);
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-01T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-01T09:05:00.000Z"],
  ] as const) {
    const from = overdueTask.state;
    const to = overdueTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  overdueTask.setSlaDeadline("2026-03-03T09:00:00.000Z");
  lines.push(
    `  SLA deadline (ACCEPTED): ${overdueTask.getSlaDeadline("ACCEPTED")}`,
  );
  const overdueFound = expiredTasks([task, overdueTask], SLA_BRANCH_NOW);
  lines.push(
    `  expiredTasks([${task.id}, ${overdueTask.id}], ${SLA_BRANCH_NOW.toISOString()}): ${overdueFound.map((t) => t.id).join(", ")} (${overdueFound.length} overdue)`,
  );
  lines.push(
    `  ${overdueTask.id} still ${overdueTask.state}: the deadline alone never expires a task`,
  );
  for (const found of overdueFound) {
    const from = found.state;
    const to = found.dispatch("EXPIRE", {
      actor: "watchdog",
      at: SLA_BRANCH_NOW.toISOString(),
    });
    lines.push(`  ${"EXPIRE".padEnd(15)} ${from.padEnd(12)} -> ${to}  (watchdog)`);
  }
  lines.push(
    "",
    `Final state (SLA branch): ${overdueTask.state} (terminal: ${overdueTask.isTerminal})`,
  );
  lines.push("History (SLA branch, append-only audit trail):");
  lines.push("  seq  event            from          -> to             actor        at");
  for (const h of overdueTask.history) {
    lines.push(
      `  ${String(h.seq).padStart(3)}  ${h.event.padEnd(16)} ${h.from.padEnd(13)} -> ${h.to.padEnd(13)} ${String(h.actor ?? "-").padEnd(12)} ${h.at}`,
    );
  }

  // DISPUTE appeal branch: a third task that is REJECTED in QA and
  // then appealed instead of resubmitted. The contributor DISPUTEs
  // the rejection (REJECTED -> DISPUTED) and a moderator arbitrates
  // against the appeal (ARBITRATE_REJECT -> REJECTED), so the branch
  // ends back in REJECTED — not a terminal state. The demo sets an
  // explicit dispute budget of 1 so the appeal shows the budget
  // being consumed (this script uses 1 of the 1). The library
  // default for `maxDisputes` is unlimited — the budget here is a
  // demo policy choice, not a built-in cap, and a second DISPUTE on
  // this task would throw "dispute budget exhausted". Every
  // timestamp in this branch is a fixed literal: no wall clock is
  // read here.
  const disputeTask = new TaskLifecycle("DEMO-003", { maxDisputes: 1 });
  lines.push("", "DISPUTE appeal branch (third task, dispute budget):");
  lines.push(`Task ${disputeTask.id}: ${disputeTask.state}`);
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-10T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-10T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-10T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-11T09:00:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-11T09:05:00.000Z"],
    ["REJECT", "reviewer", "2026-03-11T09:10:00.000Z"],
    ["DISPUTE", "contributor", "2026-03-11T10:00:00.000Z"],
    ["ARBITRATE_REJECT", "moderator", "2026-03-12T09:00:00.000Z"],
  ] as const) {
    const from = disputeTask.state;
    const to = disputeTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  lines.push(
    "  dispute budget: 1 of 1 DISPUTEs used (demo sets maxDisputes: 1; the library default is unlimited)",
  );
  lines.push(
    "",
    `Final state (DISPUTE branch): ${disputeTask.state} (terminal: ${disputeTask.isTerminal})`,
  );
  lines.push("History (DISPUTE branch, append-only audit trail):");
  lines.push("  seq  event            from          -> to             actor        at");
  for (const h of disputeTask.history) {
    lines.push(
      `  ${String(h.seq).padStart(3)}  ${h.event.padEnd(16)} ${h.from.padEnd(13)} -> ${h.to.padEnd(13)} ${String(h.actor ?? "-").padEnd(12)} ${h.at}`,
    );
  }

  // The PAID state is where PAYOUT_COMPLETE settlement webhooks fire:
  // build the signed notification from the audit history, print what a
  // receiver would get, then verify it with the same secret. The build
  // pins the fixed demo signing instant and event id
  // (DEMO_WEBHOOK_NOW / DEMO_WEBHOOK_EVENT_ID), so the payload `at`,
  // `eventId` and signature are identical on every run — the main
  // webhook used to take the wall clock and a random UUID here.
  const webhook = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    now: DEMO_WEBHOOK_NOW,
    eventId: DEMO_WEBHOOK_EVENT_ID,
  });
  const { payload, signature } = webhook;
  lines.push("", "Payout webhook (signed PAYOUT_COMPLETE notification):");
  lines.push(`  event:        ${payload.event}`);
  lines.push(`  taskId:       ${payload.taskId}`);
  lines.push(`  payoutRef:    ${payload.payoutRef}`);
  lines.push(`  payoutAmount: ${payload.payoutAmount}`);
  lines.push(`  at:           ${payload.at}`);
  lines.push(`  eventId:      ${payload.eventId}`);
  lines.push(`  signature:    ${signature}`);
  const webhookVerified = verifyPayoutWebhook(payload, signature, DEMO_WEBHOOK_SECRET);
  lines.push(`  verifyPayoutWebhook: ${webhookVerified ? "ok" : "FAILED"}`);

  // PayoutWebhookPayload shape segment (backlog #1717): the segment
  // above prints the payload field by field, but a receiver
  // integrating against this webhook copies the wire body, not a
  // field list — and the exported `PayoutWebhookPayload` type had
  // no demo appearance at all. This segment prints the complete
  // payload JSON of the same fixed signed webhook. The builder
  // constructs the payload literal in canonical (sorted) key
  // order, so `JSON.stringify(payload)` is exactly the signed
  // bytes: the HMAC-SHA256 signature covers every payload field
  // (and nothing else — not the signature itself, not delivery
  // headers). The hand-pinned checks below pin the field set, the
  // key order, every value and its JSON type, and the exact JSON
  // text, so a drifted payload shape fails the demo itself. The
  // main task's ACCEPT entry carries no quote, so `quotedAmount`
  // is omitted (the advisory omission rule), which the printed
  // field-set line states. Verification runs on the JSON string
  // itself — the raw-body path a receiver actually uses — and a
  // one-byte tamper of the amount inside that string fails.
  const payoutPayload: PayoutWebhookPayload = payload;
  const payoutPayloadJson = JSON.stringify(payoutPayload);
  const payoutPayloadKeys = Object.keys(payoutPayload);
  const expectedPayoutPayloadJson =
    `{"at":"${DEMO_WEBHOOK_NOW}","event":"PAYOUT_COMPLETE",` +
    `"eventId":"${DEMO_WEBHOOK_EVENT_ID}","payoutAmount":10098.5,` +
    `"payoutRef":"xfer-88f2","taskId":"DEMO-001"}`;
  if (
    payoutPayloadKeys.join(",") !==
      "at,event,eventId,payoutAmount,payoutRef,taskId" ||
    payoutPayload.event !== "PAYOUT_COMPLETE" ||
    payoutPayload.taskId !== "DEMO-001" ||
    payoutPayload.payoutRef !== "xfer-88f2" ||
    payoutPayload.payoutAmount !== 10098.5 ||
    typeof payoutPayload.payoutAmount !== "number" ||
    payoutPayload.quotedAmount !== undefined ||
    payoutPayload.at !== DEMO_WEBHOOK_NOW ||
    payoutPayload.eventId !== DEMO_WEBHOOK_EVENT_ID ||
    payoutPayloadJson !== expectedPayoutPayloadJson
  ) {
    throw new Error(
      "demo fixture broken: PayoutWebhookPayload shape drifted from the pinned field set / JSON",
    );
  }
  const payoutPayloadJsonVerified = verifyPayoutWebhook(
    payoutPayloadJson,
    signature,
    DEMO_WEBHOOK_SECRET,
  );
  const payoutPayloadTamperedJson = payoutPayloadJson.replace(
    "10098.5",
    "10099.5",
  );
  if (payoutPayloadTamperedJson === payoutPayloadJson) {
    throw new Error("demo fixture broken: payload JSON tamper did not change a byte");
  }
  const payoutPayloadTamperedJsonVerified = verifyPayoutWebhook(
    payoutPayloadTamperedJson,
    signature,
    DEMO_WEBHOOK_SECRET,
  );
  if (!payoutPayloadJsonVerified || payoutPayloadTamperedJsonVerified) {
    throw new Error(
      "demo fixture broken: payload JSON must verify and its one-byte tamper must not",
    );
  }
  lines.push("", "Payout webhook payload shape (PayoutWebhookPayload — the signed body):");
  lines.push(`  payload JSON: ${payoutPayloadJson}`);
  lines.push(
    `  field set (canonical key order): ${payoutPayloadKeys.join(", ")} (${payoutPayloadKeys.length} fields; quotedAmount omitted — the main task's ACCEPT entry carries no quote)`,
  );
  lines.push(
    `  signature coverage: the HMAC-SHA256 signature signs exactly the payload JSON bytes above — every payload field, and nothing else (not the signature itself, not delivery headers); verifyPayoutWebhook(payload JSON, signature, secret): ${payoutPayloadJsonVerified}; the same JSON with payoutAmount 10098.5 -> 10099.5: ${payoutPayloadTamperedJsonVerified} (one changed byte breaks it)`,
  );

  // Ed25519 public-key webhook segment (backlog #1557): the same
  // settled task, the same PAYOUT_COMPLETE payload — signed the
  // other way. The HMAC segment above is the shared-secret path;
  // this one is the opt-in public-key path #1547 added: the sender
  // signs with an Ed25519 private key and the receiver verifies
  // against the published public key, with the keyId travelling as
  // the X-Key-Id header. The key pair is derived in-process from
  // the fixed demo seed (DEMO_PAYOUT_WEBHOOK_ED25519_SEED), so the
  // signature is identical on every run; only the keyId is printed,
  // never key material, and only the first 16 base64 characters of
  // the signature are printed (the full signature is 88 base64
  // characters — the truncation is marked with an ellipsis, so the
  // printed shape can never be mistaken for the signature itself).
  // The segment pins its own signing instant and event id, so the
  // payload differs from the HMAC one only in `at` / `eventId`:
  //   build — `buildPayoutWebhook(task, undefined, { signingKey })`
  //     returns `ed25519=<base64>` plus the keyId;
  //   verify — `verifyPayoutWebhook(payload, signature, undefined,
  //     { publicKey })` passes;
  //   tamper — the same call on a copy whose payoutAmount moved by
  //     one unit (10098.5 -> 10099.5, exactly one byte of the
  //     canonical signed body) returns false;
  //   wrong keyId — the same signature under a `keyResolver` asked
  //     for an unknown keyId returns false (fail-closed: the
  //     resolver has nothing to return for that id).
  if (DEMO_PAYOUT_WEBHOOK_ED25519_SEED.length !== 32) {
    throw new Error(
      "demo fixture broken: DEMO_PAYOUT_WEBHOOK_ED25519_SEED must be exactly 32 bytes",
    );
  }
  const ed25519PrivateKey = createPrivateKey({
    key: Buffer.concat([
      DEMO_ED25519_PKCS8_PREFIX,
      Buffer.from(DEMO_PAYOUT_WEBHOOK_ED25519_SEED, "utf8"),
    ]),
    format: "der",
    type: "pkcs8",
  });
  const ed25519PublicKey = createPublicKey(ed25519PrivateKey);
  const ed25519Webhook = buildPayoutWebhook(task, undefined, {
    signingKey: {
      keyId: DEMO_PAYOUT_WEBHOOK_ED25519_KEY_ID,
      privateKey: ed25519PrivateKey,
    },
    now: DEMO_PAYOUT_WEBHOOK_ED25519_NOW,
    eventId: DEMO_PAYOUT_WEBHOOK_ED25519_EVENT_ID,
  });
  const ed25519Signature = ed25519Webhook.signature;
  if (ed25519Webhook.keyId !== DEMO_PAYOUT_WEBHOOK_ED25519_KEY_ID) {
    throw new Error("demo fixture broken: Ed25519 webhook must carry the demo keyId");
  }
  if (!/^ed25519=[A-Za-z0-9+/]{86}==$/.test(ed25519Signature)) {
    throw new Error(
      "demo fixture broken: Ed25519 webhook signature must be ed25519=<88 base64 chars>",
    );
  }
  const ed25519WebhookVerified = verifyPayoutWebhook(
    ed25519Webhook.payload,
    ed25519Signature,
    undefined,
    { publicKey: ed25519PublicKey },
  );
  if (!ed25519WebhookVerified) {
    throw new Error(
      "demo fixture broken: Ed25519 webhook must verify under its public key",
    );
  }
  const ed25519PayoutAmount = ed25519Webhook.payload.payoutAmount;
  if (typeof ed25519PayoutAmount !== "number") {
    throw new Error(
      "demo fixture broken: Ed25519 webhook payload must carry a payoutAmount",
    );
  }
  const ed25519TamperedPayload = {
    ...ed25519Webhook.payload,
    payoutAmount: ed25519PayoutAmount + 1,
  };
  const ed25519WebhookTamperedVerified = verifyPayoutWebhook(
    ed25519TamperedPayload,
    ed25519Signature,
    undefined,
    { publicKey: ed25519PublicKey },
  );
  if (ed25519WebhookTamperedVerified) {
    throw new Error("demo fixture broken: tampered Ed25519 webhook must not verify");
  }
  const ed25519WebhookWrongKeyIdVerified = verifyPayoutWebhook(
    ed25519Webhook.payload,
    ed25519Signature,
    undefined,
    {
      keyResolver: (keyId) =>
        keyId === DEMO_PAYOUT_WEBHOOK_ED25519_KEY_ID ? ed25519PublicKey : undefined,
      keyId: "demo-unknown-key-999",
    },
  );
  if (ed25519WebhookWrongKeyIdVerified) {
    throw new Error("demo fixture broken: unknown keyId must fail closed");
  }
  lines.push("", "Payout webhook, Ed25519 public-key path (signed PAYOUT_COMPLETE notification):");
  lines.push(`  keyId:       ${ed25519Webhook.keyId} (sent as the X-Key-Id header)`);
  lines.push(`  signature:   ${ed25519Signature.slice(0, 8 + 16)}…`);
  lines.push(
    `  verifyPayoutWebhook with publicKey: ${ed25519WebhookVerified ? "ok" : "FAILED"}`,
  );
  lines.push(
    `  tampered payload (payoutAmount ${ed25519PayoutAmount} -> ${ed25519PayoutAmount + 1}, one byte of the signed body): verifyPayoutWebhook: ${ed25519WebhookTamperedVerified ? "ok" : "false"}`,
  );
  lines.push(
    `  unknown keyId via keyResolver: verifyPayoutWebhook: ${ed25519WebhookWrongKeyIdVerified ? "ok" : "false"} (fail-closed)`,
  );

  // Receiver-side dedupe segment: the other half of the webhook
  // story. Everything above is the sender's view — build, sign,
  // verify. A receiver that stopped at verification would still
  // book the payout twice when the sender (or a fan-out retry)
  // re-delivers the same event, so deduplication on `eventId` is
  // the receiver's own duty (the other half of the at-least-once
  // delivery semantics the README describes). The main webhook's
  // eventId is fed to a PayoutEventDedupe under an injected fixed
  // clock — starting at 2026-03-18T09:00:00.000Z and advanced by
  // hand, so no wall clock is read here:
  //   delivery 1 — first sighting: checkAndRecord returns false,
  //     the receiver books the payout;
  //   delivery 2 — the same eventId again within the TTL:
  //     checkAndRecord returns true (duplicate), the receiver
  //     acknowledges the delivery and skips it, booking nothing
  //     twice;
  //   delivery 3 — the clock is advanced by exactly the TTL
  //     (60_000 ms; the demo shortens the library default of
  //     3_600_000 ms so the expiry act fits the script): at
  //     exactly ttlMs the first-seen record has expired (the
  //     boundary rule in PayoutEventDedupe's docs), so the same
  //     id counts as unseen again and checkAndRecord returns
  //     false — accepted again.
  const DEDUPE_TTL_MS = 60_000;
  let dedupeNowMs = Date.parse("2026-03-18T09:00:00.000Z");
  const dedupe = new PayoutEventDedupe({
    ttlMs: DEDUPE_TTL_MS,
    now: () => dedupeNowMs,
  });
  lines.push("", "Receiver-side dedupe (PayoutEventDedupe on the webhook's eventId):");
  lines.push(
    `  dedupe ttl: ${DEDUPE_TTL_MS} ms (demo policy; the library default is 3600000 ms) — clock injected and fixed at ${new Date(dedupeNowMs).toISOString()}`,
  );
  const dedupeFirst = dedupe.checkAndRecord(payload.eventId);
  lines.push(
    `  delivery 1: eventId ${payload.eventId} -> checkAndRecord ${dedupeFirst} (new event, payout booked)`,
  );
  const dedupeRedelivery = dedupe.checkAndRecord(payload.eventId);
  lines.push(
    `  delivery 2: same eventId redelivered -> checkAndRecord ${dedupeRedelivery} (duplicate, skipped — no second booking)`,
  );
  dedupeNowMs += DEDUPE_TTL_MS;
  const dedupeAfterTtl = dedupe.checkAndRecord(payload.eventId);
  lines.push(
    `  delivery 3: clock advanced by exactly the ttl to ${new Date(dedupeNowMs).toISOString()} -> checkAndRecord ${dedupeAfterTtl} (record expired at the ttl boundary, accepted again)`,
  );

  // Read-only probe segment: the check-before-verify flow the
  // receiver-side dedupe segment above never showed. A receiver
  // that wants to log or meter "have I seen this eventId?" before
  // spending the signature verification must ask without recording:
  // probing a forged delivery through `checkAndRecord` would make
  // the later genuine delivery look like a duplicate. A fresh
  // `PayoutEventDedupe` under its own injected fixed clock —
  // starting at 2026-03-18T09:02:00.000Z, the same 60_000 ms demo
  // TTL — probes one fixed eventId:
  //   has before any recording — false (unseen; nothing recorded);
  //   checkAndRecord — false (first sighting, now recorded);
  //   has — true, and stats() is identical to the post-record
  //     snapshot (size 1, hits 0, misses 1, evictions 0);
  //   has again — still true (probing never consumes the record);
  //   clock advanced by exactly the TTL — has is false again (the
  //     record expired at the ttl boundary and is not revived).
  const DEDUPE_PROBE_EVENT_ID = "evt_demo_probe_001";
  let dedupeProbeNowMs = Date.parse("2026-03-18T09:02:00.000Z");
  const dedupeProbe = new PayoutEventDedupe({
    ttlMs: DEDUPE_TTL_MS,
    now: () => dedupeProbeNowMs,
  });
  lines.push("", "Dedupe read-only probe (PayoutEventDedupe.has(eventId) before verify):");
  const dedupeProbeHasUnseen = dedupeProbe.has(DEDUPE_PROBE_EVENT_ID);
  lines.push(
    `  probe dedupe (fixed clock ${new Date(dedupeProbeNowMs).toISOString()}, TTL 60000 ms): eventId ${DEDUPE_PROBE_EVENT_ID} — has: ${dedupeProbeHasUnseen} (unseen, records nothing)`,
  );
  const dedupeProbeFirst = dedupeProbe.checkAndRecord(DEDUPE_PROBE_EVENT_ID);
  const dedupeProbeStatsAfterRecord = dedupeProbe.stats();
  lines.push(
    `  checkAndRecord: ${dedupeProbeFirst} (first sighting, recorded) — stats size ${dedupeProbeStatsAfterRecord.size}, hits ${dedupeProbeStatsAfterRecord.hits}, misses ${dedupeProbeStatsAfterRecord.misses}, evictions ${dedupeProbeStatsAfterRecord.evictions}`,
  );
  const dedupeProbeHasSeen = dedupeProbe.has(DEDUPE_PROBE_EVENT_ID);
  const dedupeProbeHasAgain = dedupeProbe.has(DEDUPE_PROBE_EVENT_ID);
  const dedupeProbeStatsAfterHas = dedupeProbe.stats();
  lines.push(
    `  has: ${dedupeProbeHasSeen} (seen — the probe moved nothing, stats still size ${dedupeProbeStatsAfterHas.size}, hits ${dedupeProbeStatsAfterHas.hits}, misses ${dedupeProbeStatsAfterHas.misses}, evictions ${dedupeProbeStatsAfterHas.evictions})`,
  );
  lines.push(
    `  has again: ${dedupeProbeHasAgain} (probing never consumes the record)`,
  );
  dedupeProbeNowMs += DEDUPE_TTL_MS;
  const dedupeProbeHasExpired = dedupeProbe.has(DEDUPE_PROBE_EVENT_ID);
  lines.push(
    `  clock advanced by exactly the ttl to ${new Date(dedupeProbeNowMs).toISOString()} -> has: ${dedupeProbeHasExpired} (record expired at the ttl boundary, not revived)`,
  );

  // Batch payout webhook segment: the settlement-peak pipeline. A
  // single build handles one settled task; at settlement time the
  // norm is a batch — every demo task at once — built with
  // buildPayoutWebhooks under the shared demo secret, one shared
  // fixed `now`, and a deterministic eventId factory, so this whole
  // segment is byte-identical on every run (no network, no
  // randomness, no wall clock). The batch deliberately mixes the
  // PAID main task with the two non-PAID branch tasks: each non-PAID
  // task lands as `{ taskId, error }` only, fails only itself, and
  // never blocks the tasks after it — DEMO-003 is still attempted
  // after DEMO-002 errors. Every built webhook is then verified
  // with the demo secret, exactly as in the single-build section.
  const BATCH_NOW = new Date("2026-03-13T09:00:00.000Z");
  let batchSeq = 0;
  const batchResults = buildPayoutWebhooks(
    [task, overdueTask, disputeTask],
    DEMO_WEBHOOK_SECRET,
    {
      now: BATCH_NOW,
      eventIdFactory: () =>
        `evt_demo_batch_${String(++batchSeq).padStart(3, "0")}`,
    },
  );
  const batchVerified: Array<boolean | undefined> = batchResults.map((r) =>
    r.webhook
      ? verifyPayoutWebhook(r.webhook.payload, r.webhook.signature, DEMO_WEBHOOK_SECRET)
      : undefined,
  );
  lines.push("", "Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):");
  lines.push(
    `  shared now: ${BATCH_NOW.toISOString()} (eventIds from a deterministic factory)`,
  );
  batchResults.forEach((r, i) => {
    if (r.webhook) {
      lines.push(
        `  ${r.taskId}: webhook eventId=${r.webhook.payload.eventId} payoutRef=${r.webhook.payload.payoutRef} payoutAmount=${r.webhook.payload.payoutAmount} verifyPayoutWebhook: ${batchVerified[i] ? "ok" : "FAILED"}`,
      );
    } else {
      lines.push(`  ${r.taskId}: error: ${r.error}`);
    }
  });
  const batchBuilt = batchResults.filter((r) => r.webhook).length;
  lines.push(
    `  batch: ${batchBuilt} webhook(s) built, ${batchResults.length - batchBuilt} error(s) — a non-PAID task fails only itself and never blocks later tasks`,
  );

  // Multi-endpoint fan-out delivery segment: building a webhook is
  // not delivering it. The batch segment above stops at signed
  // payloads; here the main task's payout event is actually
  // delivered with deliverPayoutWebhookToMany — ONE logical event
  // (shared fixed `now` 2026-03-20T09:00:00.000Z, shared fixed
  // eventId "evt_demo_fanout_001") fanned out to three fixed
  // endpoints, each signed with its OWN demo secret (placeholder
  // values in this source, not real credentials). All delivery
  // goes through an injected fake fetchImpl that records every
  // wire call and answers from a fixed script — billing 200, risk
  // 500 on every attempt, notifications 200 — so the segment
  // performs zero real network I/O; an injected no-op sleepImpl
  // plus backoffMs 0 mean the risk endpoint's retries (the default
  // maxAttempts of 3) never really sleep, so no wall clock is
  // waited on either. Hand-written expectations: results stay in
  // input order — billing ok (1 attempt, status 200), risk FAILED
  // (3 attempts, status 500, error "server responded with status
  // 500"), notifications ok (1 attempt, status 200) — delivered 2,
  // failed 1: the failing endpoint neither blocks nor fails the
  // others. The fake fetch sees 5 calls in total (1 + 3 + 1); the
  // first call per endpoint carries a byte-identical body (the
  // shared eventId / at) under three different signatures, each
  // verifying only under its own endpoint's secret.
  const FANOUT_NOW = new Date("2026-03-20T09:00:00.000Z");
  const FANOUT_EVENT_ID = "evt_demo_fanout_001";
  const fanoutEndpoints = [
    {
      name: "billing",
      url: "https://billing.example.com/hooks/payout",
      secret: "demo-fanout-billing-secret-do-not-use-in-production",
    },
    {
      name: "risk",
      url: "https://risk.example.com/hooks/payout",
      secret: "demo-fanout-risk-secret-do-not-use-in-production",
    },
    {
      name: "notifications",
      url: "https://notifications.example.com/hooks/payout",
      secret: "demo-fanout-notifications-secret-do-not-use-in-production",
    },
  ] as const;
  const fanoutCalls: FanoutCall[] = [];
  const fanoutFetch: PayoutWebhookFetchImpl = async (url, init) => {
    fanoutCalls.push({
      url,
      body: String(init.body ?? ""),
      signature: String(
        new Headers(init.headers).get("x-hub-signature-256") ?? "",
      ),
    });
    return new Response("{}", {
      status: url === fanoutEndpoints[1].url ? 500 : 200,
    });
  };
  const fanoutResult = await deliverPayoutWebhookToMany(
    task,
    fanoutEndpoints.map(({ url, secret }) => ({ url, secret })),
    {
      fetchImpl: fanoutFetch,
      sleepImpl: async () => {},
      backoffMs: 0,
      now: FANOUT_NOW,
      eventId: FANOUT_EVENT_ID,
    },
  );
  lines.push(
    "",
    "Payout webhook fan-out delivery (deliverPayoutWebhookToMany to 3 endpoints, fake fetch — no real network):",
  );
  lines.push(
    `  shared eventId: ${FANOUT_EVENT_ID}, shared at: ${FANOUT_NOW.toISOString()} (one logical event for all endpoints)`,
  );
  fanoutResult.results.forEach((r, i) => {
    const ep = fanoutEndpoints[i]!;
    lines.push(
      r.ok
        ? `  ${ep.name} (${ep.url}): ok attempts=${r.attempts} status=${r.status}`
        : `  ${ep.name} (${ep.url}): FAILED attempts=${r.attempts} status=${r.status} error=${r.error}`,
    );
  });
  lines.push(
    `  fan-out: ${fanoutResult.delivered} delivered, ${fanoutResult.failed} failed — the failing endpoint did not block the others`,
  );
  const fanoutFirstCalls = fanoutEndpoints.map(
    (ep) => fanoutCalls.find((c) => c.url === ep.url)!,
  );
  const fanoutSharedEvent =
    fanoutFirstCalls.every((c) => c.body === fanoutFirstCalls[0]!.body) &&
    fanoutFirstCalls.every(
      (c) =>
        (JSON.parse(c.body) as { eventId?: string }).eventId ===
        FANOUT_EVENT_ID,
    );
  lines.push(
    `  shared event check: all endpoints received the same eventId ${FANOUT_EVENT_ID}: ${fanoutSharedEvent} (identical payload bytes, signed per endpoint with its own secret)`,
  );

  // Payout Retry-After parsing segment: the sender-side half of
  // the retry story the fan-out segment acted out. The risk
  // endpoint answered 500 on every attempt, so its retries fell
  // back to exponential backoff — a Retry-After hint is only
  // honored on a 429. This segment shows how such a hint would
  // be read: a fixed 6-value corpus parsed with
  // parsePayoutRetryAfter under the fan-out segment's shared
  // fixed instant reused as `nowMs` (2026-03-20T09:00:00.000Z —
  // no new instant, no network, no randomness, no wall clock).
  // The HTTP-date strings are built with toUTCString() from that
  // instant; toUTCString() has one-second precision and the
  // instant sits exactly on a whole second, so the date
  // expectations below are exact, not ranges. Hand-written
  // expectations — written out here from the documented
  // semantics of parsePayoutRetryAfter, never derived by
  // calling it:
  //   "2"                                -> 2000 (delay-seconds:
  //                                          2 s x 1,000)
  //   "  30 "                            -> 30000 (the value is
  //                                          trimmed, then
  //                                          30 s x 1,000)
  //   HTTP-date at FANOUT_NOW + 5,000 ms -> 5000 (future date
  //                                          delta)
  //   HTTP-date at FANOUT_NOW - 1,000 ms -> 0 (a past date
  //                                          clamps to zero,
  //                                          never negative)
  //   "banana"                           -> undefined
  //                                          (unparsable; the
  //                                          caller falls back
  //                                          to backoff)
  //   null                               -> undefined (absent
  //                                          header; same
  //                                          fallback)
  const retryAfterCorpus: Array<{
    value: string | null;
    expected: number | undefined;
  }> = [
    { value: "2", expected: 2000 },
    { value: "  30 ", expected: 30_000 },
    {
      value: new Date(FANOUT_NOW.getTime() + 5_000).toUTCString(),
      expected: 5_000,
    },
    {
      value: new Date(FANOUT_NOW.getTime() - 1_000).toUTCString(),
      expected: 0,
    },
    { value: "banana", expected: undefined },
    { value: null, expected: undefined },
  ];
  const retryAfterParsed = retryAfterCorpus.map(({ value }) =>
    parsePayoutRetryAfter(value, FANOUT_NOW.getTime()),
  );
  lines.push(
    "",
    "Payout Retry-After parsing (parsePayoutRetryAfter under a fixed now):",
    `  fixed now: ${FANOUT_NOW.toISOString()} (the fan-out segment's shared instant, reused as nowMs; no wall clock)`,
  );
  retryAfterCorpus.forEach(({ value }, i) => {
    const display = value === null ? "null" : `"${value}"`;
    const parsed = retryAfterParsed[i];
    lines.push(
      `  parsePayoutRetryAfter(${display}) -> ${parsed === undefined ? "undefined" : `${parsed} ms`}`,
    );
  });
  lines.push(
    "  retry context: the fan-out risk endpoint answered 500, so its retries used exponential backoff; had it answered 429 with a Retry-After header, the parsed wait above (clamped to maxRetryDelayMs) would have set the next attempt's delay — an absent or unparsable header (undefined) falls back to that backoff",
  );

  // Reconciliation screening branch: payout day is not the end of
  // the story — finance then screens the settled tasks for the ones
  // whose settlement lacks external evidence or disagrees with the
  // quote. Three more tasks are driven to PAID here, each with one
  // deliberate flaw, every timestamp a fixed literal (no network,
  // no randomness, no wall clock):
  //   DEMO-004 settles exactly as quoted (ACCEPT quotedAmount 2500,
  //     PAYOUT_COMPLETE payoutAmount 2500) but its PAYOUT_COMPLETE
  //     entry carries NO payoutRef — paid, yet unevidenced, so
  //     unreconciledPayouts() must flag it and mismatchedPayouts()
  //     must not.
  //   DEMO-005 settles under payoutRef "xfer-91c7" but for 3750.5
  //     against an ACCEPT quote of 4000 (delta -249.5) — evidenced,
  //     yet short, so mismatchedPayouts() must flag it and
  //     unreconciledPayouts() must not.
  //   DEMO-096 settles under payoutRef "xfer-91c8" but records NO
  //     payoutAmount and no ACCEPT quote — the reference alone is
  //     not evidence the money can be checked by amount, so
  //     unreconciledPayouts() must flag it, mismatchedPayouts()
  //     must not (no amounts to compare), and totalPaidOut must
  //     not move (a task without an amount contributes 0).
  // The main task DEMO-001 (payoutRef "xfer-88f2", payoutAmount
  // 10098.5, no recorded quote) must be flagged by neither screen.
  // Hand-computed expectations for the screening over all six demo
  // tasks: unreconciled = [DEMO-004, DEMO-096], mismatched = [DEMO-005],
  // totalPaidOut = 10098.5 + 2500 + 3750.5 = 16349 (the EXPIRED and
  // REJECTED tasks contribute nothing, and DEMO-096 contributes 0).
  const drivePaidTask = (
    id: string,
    spec: Array<{
      event: TaskEvent;
      actor: string;
      at: string;
      quotedAmount?: number;
      payoutRef?: string;
      payoutAmount?: number;
    }>,
  ): TaskLifecycle => {
    const driven = new TaskLifecycle(id);
    lines.push(`Task ${driven.id}: ${driven.state}`);
    for (const { event, actor, at, quotedAmount, payoutRef, payoutAmount } of spec) {
      const from = driven.state;
      const to = driven.dispatch(event, {
        actor,
        at,
        ...(quotedAmount !== undefined ? { quotedAmount } : {}),
        ...(payoutRef !== undefined ? { payoutRef } : {}),
        ...(payoutAmount !== undefined ? { payoutAmount } : {}),
      });
      lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
    }
    return driven;
  };
  lines.push("", "Reconciliation screening branch (three more PAID tasks, then the finance pass):");
  const unreconciledTask = drivePaidTask("DEMO-004", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-14T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-14T09:05:00.000Z", quotedAmount: 2500 },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-14T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-15T09:00:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-15T09:05:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-15T09:10:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-15T09:15:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-15T09:20:00.000Z", payoutAmount: 2500 },
  ]);
  lines.push(
    "  note: PAYOUT_COMPLETE records payoutAmount=2500 and no payoutRef (the ACCEPT quote was also 2500, so the amount itself agrees)",
  );
  const mismatchedTask = drivePaidTask("DEMO-005", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-16T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-16T09:05:00.000Z", quotedAmount: 4000 },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-16T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-17T09:00:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-17T09:05:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-17T09:10:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-17T09:15:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-17T09:20:00.000Z", payoutRef: "xfer-91c7", payoutAmount: 3750.5 },
  ]);
  lines.push(
    "  note: ACCEPT quoted 4000 but PAYOUT_COMPLETE settled 3750.5 under payoutRef xfer-91c7 (the amount, not the evidence, is the problem)",
  );
  const refNoAmountTask = drivePaidTask("DEMO-096", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-18T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-18T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-18T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-19T09:00:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-19T09:05:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-19T09:10:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-19T09:15:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-19T09:20:00.000Z", payoutRef: "xfer-91c8" },
  ]);
  lines.push(
    "  note: PAYOUT_COMPLETE records payoutRef xfer-91c8 but no payoutAmount and no ACCEPT quote (a reference with no recorded amount cannot be checked against a ledger by amount)",
  );
  const screenedTasks = [task, overdueTask, disputeTask, unreconciledTask, mismatchedTask, refNoAmountTask];
  const unreconciledFound = unreconciledPayouts(screenedTasks);
  const mismatchedFound = mismatchedPayouts(screenedTasks);
  const totalPaid = totalPaidOut(screenedTasks);
  lines.push(`  screened: ${screenedTasks.map((t) => t.id).join(", ")} (all six demo tasks)`);
  lines.push(
    `  unreconciledPayouts: ${unreconciledFound.map((t) => t.id).join(", ")} (${unreconciledFound.length} hits: PAID but the PAYOUT_COMPLETE entry lacks a payoutRef or a payoutAmount)`,
  );
  lines.push(
    `  mismatchedPayouts: ${mismatchedFound
      .map((t) => {
        const m = payoutMismatch(t)!;
        return `${t.id} (quoted ${m.quoted}, paid ${m.paid}, delta ${m.delta})`;
      })
      .join(", ")} (${mismatchedFound.length} hit: settled amount differs from the ACCEPT quote)`,
  );
  lines.push(
    `  totalPaidOut: ${totalPaid} (10098.5 + 2500 + 3750.5 across the PAID tasks; DEMO-096 settled with no recorded amount and contributes 0, the EXPIRED and REJECTED tasks contribute nothing)`,
  );

  // Settlement-complete verdict branch: the finance pass above
  // screens by set (which tasks are unreconciled, which are
  // mismatched), but a dashboard usually asks the per-task question
  // first — is this one task's settlement complete?
  // `isSettlementComplete(task)` is the screen itself (PAID + a
  // PAYOUT_COMPLETE entry carrying both a payoutRef and a
  // payoutAmount), and the same six demo tasks pin all four
  // verdicts:
  //   DEMO-001 complete (ref xfer-88f2 + amount 10098.5)
  //   DEMO-005 complete (ref xfer-91c7 + amount 3750.5)
  //   DEMO-004 PAID but no payoutRef
  //   DEMO-096 PAID but no payoutAmount
  //   DEMO-002/DEMO-003 not PAID at all (EXPIRED / REJECTED)
  // Cross-checked against the screens just printed: the complete
  // tasks must be absent from unreconciledPayouts, and every PAID
  // task the predicate rejects must be in it. Any drift fails fast
  // (non-zero demo exit), exactly like the screening expectations
  // above. Every value here is a fixed fixture, so the segment is
  // byte-identical across runs.
  const settlementCompleteVerdicts = screenedTasks.map((t) => ({
    id: t.id,
    complete: isSettlementComplete(t),
  }));
  const expectedSettlementComplete: Array<{ id: string; complete: boolean }> = [
    { id: "DEMO-001", complete: true },
    { id: "DEMO-002", complete: false },
    { id: "DEMO-003", complete: false },
    { id: "DEMO-004", complete: false },
    { id: "DEMO-005", complete: true },
    { id: "DEMO-096", complete: false },
  ];
  const unreconciledIds = new Set(unreconciledFound.map((t) => t.id));
  if (
    JSON.stringify(settlementCompleteVerdicts) !==
      JSON.stringify(expectedSettlementComplete) ||
    settlementCompleteVerdicts.some(
      ({ id, complete }) =>
        (complete && unreconciledIds.has(id)) ||
        (!complete &&
          screenedTasks.find((t) => t.id === id)?.state === "PAID" &&
          !unreconciledIds.has(id)),
    )
  ) {
    throw new Error(
      `demo settlement-complete segment broken: isSettlementComplete verdicts are ${JSON.stringify(settlementCompleteVerdicts)}, expected ${JSON.stringify(expectedSettlementComplete)}, and must agree with unreconciledPayouts (${unreconciledFound.map((t) => t.id).join(", ")})`,
    );
  }
  const settlementCompleteReasons: Record<string, string> = {
    "DEMO-001": "PAID, payoutRef xfer-88f2 + payoutAmount 10098.5",
    "DEMO-002": "EXPIRED, not PAID",
    "DEMO-003": "REJECTED, not PAID",
    "DEMO-004": "PAID, PAYOUT_COMPLETE lacks a payoutRef",
    "DEMO-005": "PAID, payoutRef xfer-91c7 + payoutAmount 3750.5",
    "DEMO-096": "PAID, PAYOUT_COMPLETE lacks a payoutAmount",
  };
  lines.push(
    "",
    "Settlement-complete verdicts (isSettlementComplete over the screened batch):",
    ...settlementCompleteVerdicts.map(
      ({ id, complete }) =>
        `  ${id}: ${complete ? "complete" : "incomplete"} (${settlementCompleteReasons[id]})`,
    ),
    "  cross-check: the complete tasks (DEMO-001, DEMO-005) are absent from unreconciledPayouts, and every PAID task the predicate rejects (DEMO-004, DEMO-096) is in it",
  );

  // Quoted-total branch: the finance pass above totals what was
  // actually settled; the other half of the reconciliation is what
  // was owed. `totalQuoted()` sums the last ACCEPT quote across
  // PAID tasks only, so the same five-task batch pins a different
  // total — and one more task proves the exclusion. DEMO-085 is
  // ACCEPTed with a quote of 9999 and then REJECTed in review, so
  // its quote is a promise that never settled and must not enter
  // the owed total. It is built silently (bare dispatches, no
  // printed drive — the patrol segments build their probe tasks
  // the same way), so the subscription branch below keeps its
  // "sixth task" label: no extra `Task:` header is printed here.
  // Hand-computed expectations over the six-task batch:
  // totalQuoted = 2500 (DEMO-004) + 4000 (DEMO-005) = 6500
  // (DEMO-001 has no quote, DEMO-002/DEMO-003 are not PAID,
  // DEMO-085 was quoted 9999 but rejected — adding it leaves the
  // five-task total unchanged); the quoted-vs-settled gap
  // totalQuoted - totalPaidOut = 6500 - 16349 = -9849 — the batch
  // settled more than it was quoted, because DEMO-001 settled
  // 10098.5 with no recorded quote. Any drift fails fast,
  // exactly like the screening expectations above. Every
  // timestamp here is a fixed literal: no wall clock is read.
  const quotedRejectedTask = new TaskLifecycle("DEMO-085");
  for (const { event, actor, at, quotedAmount } of [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-18T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-18T09:05:00.000Z", quotedAmount: 9999 },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-18T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-18T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-18T09:20:00.000Z" },
    { event: "REJECT", actor: "reviewer", at: "2026-03-18T09:25:00.000Z" },
  ] as Array<{ event: TaskEvent; actor: string; at: string; quotedAmount?: number }>) {
    quotedRejectedTask.dispatch(event, {
      actor,
      at,
      ...(quotedAmount !== undefined ? { quotedAmount } : {}),
    });
  }
  const totalQuotedValue = totalQuoted([...screenedTasks, quotedRejectedTask]);
  const quotedSettledGap = totalQuotedValue - totalPaid;
  if (
    totalQuotedValue !== 6500 ||
    totalQuoted(screenedTasks) !== 6500 ||
    quotedSettledGap !== -9849 ||
    quotedRejectedTask.state !== "REJECTED" ||
    quotedRejectedTask.history.find((h) => h.event === "ACCEPT")?.quotedAmount !== 9999
  ) {
    throw new Error(
      "demo fixture broken: totalQuoted segment does not have the pinned shape (screened batch + DEMO-085 quoted 9999 then rejected; totalQuoted must be 2500 + 4000 = 6500 with or without DEMO-085, and the quoted-vs-settled gap 6500 - 16349 = -9849)",
    );
  }
  lines.push(
    "",
    "Quoted-total branch (totalQuoted over the screened batch + one rejected task with a quote):",
    "  DEMO-085: ACCEPT quoted 9999, then REJECTED in review (a quote on a non-PAID task must not enter the owed total)",
    `  totalQuoted: ${totalQuotedValue} (2500 + 4000 across the 2 quoted PAID tasks; DEMO-001 has no quote, DEMO-002 and DEMO-003 are not PAID, DEMO-085 was quoted 9999 but rejected)`,
    `  quoted-vs-settled gap: totalQuoted - totalPaidOut = ${totalQuotedValue} - ${totalPaid} = ${quotedSettledGap} (negative: the batch settled more than it was quoted — DEMO-001 settled 10098.5 with no recorded quote)`,
  );

  // Minor-unit display segment: the finance pass above sums major-unit
  // numbers, but a statement prints cents. `formatMinorUnits` pins one
  // bare format — exactly two decimals, no thousands separator, no
  // currency symbol — so the same amount never renders two ways.
  // The vectors are taken from the #577 test fixtures (positive,
  // zero, negative, large), plus the finance-pass total itself:
  // totalPaidOut 16349 major units is 1634900 minor units, rendered
  // "16349.00". Any drift fails fast (non-zero demo exit), exactly
  // like the approaching-deadline segment's hand-written
  // expectations. The -0 vector prints as formatMinorUnits(-0) even
  // though String(-0) is "0": the sign handling is the point.
  const FORMAT_MINOR_UNITS_CASES: Array<{
    input: number;
    display: string;
    formatted: string;
  }> = [
    { input: 10098, display: "10098", formatted: "100.98" },
    { input: 1, display: "1", formatted: "0.01" },
    { input: 100, display: "100", formatted: "1.00" },
    { input: 0, display: "0", formatted: "0.00" },
    { input: -0, display: "-0", formatted: "0.00" },
    { input: -100, display: "-100", formatted: "-1.00" },
    { input: -10098, display: "-10098", formatted: "-100.98" },
    { input: 250000, display: "250000", formatted: "2500.00" },
    { input: 1000000000, display: "1000000000", formatted: "10000000.00" },
    { input: 1234567890123, display: "1234567890123", formatted: "12345678901.23" },
    {
      input: Number.MAX_SAFE_INTEGER,
      display: "9007199254740991",
      formatted: "90071992547409.91",
    },
  ];
  const formatMinorUnitsCases = FORMAT_MINOR_UNITS_CASES.map(
    ({ input, formatted }) => {
      const rendered = formatMinorUnits(input);
      if (rendered !== formatted) {
        throw new Error(
          `demo formatMinorUnits segment broken: formatMinorUnits(${input}) is ${rendered}, expected ${formatted}`,
        );
      }
      return { input, formatted: rendered };
    },
  );
  const formatMinorUnitsTotal = formatMinorUnits(1634900);
  if (
    formatMinorUnitsTotal !== "16349.00" ||
    Number(formatMinorUnitsTotal) !== totalPaid
  ) {
    throw new Error(
      `demo formatMinorUnits segment broken: finance-pass total renders as ${formatMinorUnitsTotal}, expected "16349.00" for totalPaidOut ${totalPaid}`,
    );
  }
  lines.push("", "Minor-unit display branch (formatMinorUnits over the settlement amounts):");
  for (let i = 0; i < FORMAT_MINOR_UNITS_CASES.length; i++) {
    lines.push(
      `  formatMinorUnits(${FORMAT_MINOR_UNITS_CASES[i]!.display}) = "${formatMinorUnitsCases[i]!.formatted}"`,
    );
  }
  lines.push(
    `  finance-pass total: formatMinorUnits(1634900) = "${formatMinorUnitsTotal}" (totalPaidOut ${totalPaid} rendered for a statement)`,
    "  format: exactly two decimals, no thousands separator, no currency symbol — -0 renders without a minus sign, large amounts stay exact (integer arithmetic)",
  );

  // Minor-unit conversion segment: the finance pass above sums
  // major-unit numbers and the display segment renders minor units,
  // but nothing yet showed the conversion itself. `toMinorUnits`
  // turns the finance-pass total (16349 major units) into integer
  // cents (1634900), `fromMinorUnits` turns it back, and a
  // fractional minor unit is rejected fail-fast — a fractional
  // "cent" is a caller error, not a representable amount (the same
  // error the #558 unit tests pin). Any drift fails fast (non-zero
  // demo exit), exactly like the display segment's hand-written
  // expectations. The conversion is cross-checked against the
  // finance-pass total itself, not a second hard-coded copy: the
  // minor total must equal toMinorUnits(totalPaid), and the
  // round-trip must return totalPaid.
  const minorUnitsMinor = toMinorUnits(totalPaid);
  if (minorUnitsMinor !== 1634900) {
    throw new Error(
      `demo minor-unit conversion segment broken: toMinorUnits(${totalPaid}) is ${minorUnitsMinor}, expected 1634900`,
    );
  }
  const minorUnitsRoundTrip = fromMinorUnits(minorUnitsMinor);
  if (minorUnitsRoundTrip !== totalPaid) {
    throw new Error(
      `demo minor-unit conversion segment broken: fromMinorUnits(${minorUnitsMinor}) is ${minorUnitsRoundTrip}, expected ${totalPaid}`,
    );
  }
  let minorUnitsFractionalError = "";
  try {
    fromMinorUnits(1634900.5);
  } catch (err) {
    minorUnitsFractionalError = (err as Error).message;
  }
  if (
    minorUnitsFractionalError !==
    "minor units must be an integer, got 1634900.5"
  ) {
    throw new Error(
      `demo minor-unit conversion segment broken: fromMinorUnits(1634900.5) was not rejected as expected, got ${minorUnitsFractionalError || "no error"}`,
    );
  }
  lines.push("", "Minor-unit conversion branch (toMinorUnits/fromMinorUnits over the finance-pass total):");
  lines.push(
    `  toMinorUnits(${totalPaid}) = ${minorUnitsMinor} (finance-pass totalPaidOut in integer cents)`,
    `  fromMinorUnits(${minorUnitsMinor}) = ${minorUnitsRoundTrip} (round-trip back to totalPaidOut, no float drift)`,
    `  fromMinorUnits(1634900.5) rejected: "${minorUnitsFractionalError}" (a fractional minor unit is a caller error, not a representable amount)`,
  );

  // Minor-unit parsing segment: the conversion branch above turns
  // numbers into cents, but reconciliation and CSV-import callers
  // receive amounts as text — and going through `Number()` first
  // silently accepted "12.345" (sub-cent, then rounded), "1,234.56"
  // (thousands separator), and "1.2e3" (scientific notation) with no
  // single answer for any of them. `parseMinorUnits` is the one
  // strict answer: optional minus, at most 2 decimal places, no
  // separator, no notation, exact integer arithmetic. The vectors
  // are the #853 test fixtures (positive, zero, negative, trimmed,
  // -0.00), plus the finance-pass total itself as a string —
  // "16349.00" must parse to the same 1634900 the conversion branch
  // computed — and the quoted total itself as a string: "6500.00"
  // must parse to the same 650000 `toMinorUnits(totalQuotedValue)`
  // computes, so a drift in either direction fails fast. Rejected
  // shapes are pinned to their exact fail-fast wording. Any drift
  // fails fast (non-zero demo exit), exactly like the display and
  // conversion segments' hand-written expectations.
  const PARSE_MINOR_UNITS_CASES: Array<{ input: string; minor: number }> = [
    { input: "12.34", minor: 1234 },
    { input: "-0.50", minor: -50 },
    { input: "0", minor: 0 },
    { input: "0.00", minor: 0 },
    { input: "12.3", minor: 1230 },
    { input: "2500", minor: 250000 },
    { input: "-10098.50", minor: -1009850 },
    { input: "  12.34  ", minor: 1234 },
    { input: "-0.00", minor: 0 },
  ];
  const parseMinorUnitsCases = PARSE_MINOR_UNITS_CASES.map(
    ({ input, minor }) => {
      const parsed = parseMinorUnits(input);
      if (parsed !== minor || (minor === 0 && Object.is(parsed, -0))) {
        throw new Error(
          `demo minor-unit parsing segment broken: parseMinorUnits(${JSON.stringify(input)}) is ${parsed}, expected ${minor}`,
        );
      }
      return { input, minor: parsed };
    },
  );
  const parseMinorUnitsTotal = parseMinorUnits("16349.00");
  if (parseMinorUnitsTotal !== minorUnitsMinor) {
    throw new Error(
      `demo minor-unit parsing segment broken: parseMinorUnits("16349.00") is ${parseMinorUnitsTotal}, expected the conversion branch's ${minorUnitsMinor}`,
    );
  }
  const parseMinorUnitsQuotedTotal = parseMinorUnits("6500.00");
  const quotedTotalMinor = toMinorUnits(totalQuotedValue);
  if (parseMinorUnitsQuotedTotal !== quotedTotalMinor) {
    throw new Error(
      `demo minor-unit parsing segment broken: parseMinorUnits("6500.00") is ${parseMinorUnitsQuotedTotal}, expected the quoted-total branch's ${quotedTotalMinor}`,
    );
  }
  const PARSE_MINOR_UNITS_REJECTED: Array<{ input: string; error: string }> =
    [
      {
        input: "12.345",
        error:
          'invalid minor units amount: "12.345" is not a strict decimal amount (optional minus, at most 2 decimal places, no thousands separator, no scientific notation)',
      },
      {
        input: "1,234.56",
        error:
          'invalid minor units amount: "1,234.56" is not a strict decimal amount (optional minus, at most 2 decimal places, no thousands separator, no scientific notation)',
      },
      {
        input: "1.2e3",
        error:
          'invalid minor units amount: "1.2e3" is not a strict decimal amount (optional minus, at most 2 decimal places, no thousands separator, no scientific notation)',
      },
    ];
  const parseMinorUnitsRejected = PARSE_MINOR_UNITS_REJECTED.map(
    ({ input, error }) => {
      let caught = "";
      try {
        parseMinorUnits(input);
      } catch (err) {
        caught = (err as Error).message;
      }
      if (caught !== error) {
        throw new Error(
          `demo minor-unit parsing segment broken: parseMinorUnits(${JSON.stringify(input)}) was not rejected as expected, got ${caught || "no error"}`,
        );
      }
      return { input, error: caught };
    },
  );
  lines.push("", "Minor-unit parsing branch (parseMinorUnits over the reconciliation strings):");
  for (const { input, minor } of parseMinorUnitsCases) {
    lines.push(`  parseMinorUnits(${JSON.stringify(input)}) = ${minor}`);
  }
  lines.push(
    `  finance-pass total: parseMinorUnits("16349.00") = ${parseMinorUnitsTotal} (the same ${minorUnitsMinor} integer cents the conversion branch computed from totalPaidOut ${totalPaid})`,
  );
  lines.push(
    `  quoted total: parseMinorUnits("6500.00") = ${parseMinorUnitsQuotedTotal} (the same ${quotedTotalMinor} integer cents toMinorUnits(totalQuotedValue) computed from totalQuoted ${totalQuotedValue})`,
  );
  const PARSE_MINOR_UNITS_REJECTION_NOTES = [
    "sub-cent precision is a caller error, not a rounded amount",
    "a thousands separator is not a strict decimal amount",
    "scientific notation is not a strict decimal amount",
  ];
  for (let i = 0; i < parseMinorUnitsRejected.length; i++) {
    lines.push(
      `  parseMinorUnits(${JSON.stringify(parseMinorUnitsRejected[i]!.input)}) rejected: ${parseMinorUnitsRejected[i]!.error} (${PARSE_MINOR_UNITS_REJECTION_NOTES[i]})`,
    );
  }
  lines.push(
    "  parse: strict decimal only — optional minus, at most 2 decimal places, no thousands separator, no scientific notation; -0.00 parses to 0, never -0",
  );

  // Settlement summary diff + rendering branch: the finance pass
  // above totals the batch in major units and the minor-unit
  // branches pin the display/conversion/parsing of those amounts,
  // but nothing yet showed the one-call batch summary itself.
  // `summarizeTaskSettlements(screenedTasks)` is the summary the
  // reconciliation sections describe — with one honest difference
  // from the README's pinned shape: the README's reconstruction
  // swaps DEMO-096 for the rejected DEMO-085, so it reads 3 PAID
  // and 1 unquoted PAID task, while the screened batch actually
  // carries DEMO-096 as a fourth PAID task (settled under a
  // payoutRef with no recorded amount, so it contributes 0 to
  // paidTotal but counts as a second unquoted PAID task): 6 tasks,
  // 4 PAID, quoted 650000, paid 1634900, gap -984900, 1 mismatched,
  // 2 unquoted PAID tasks holding 1009850. A re-run over the same
  // batch answers the reconciliation question ("what moved since
  // the summary I stored?"): DEMO-087 re-drives DEMO-001's chain
  // with the payout corrected from 10098.5 to 100.00 — the
  // unquoted settlement was re-issued at the correct amount — and
  // the second summary is computed over the same six tasks with
  // the corrected copy in DEMO-001's place. `diffTaskSettlementsSummaries`
  // reports exactly the three moved fields, with `gap` as its own
  // entry (quotedTotal did not move, so no quotedTotalChanged;
  // tasks, paid, mismatched and unquotedPaid did not move
  // either), and `renderTaskSettlements` prints both summaries as
  // plain text: the first reads -9849.00 (overpaid), the second
  // 149.50 (underpaid) — the same batch flips its gap marker when
  // one payout is corrected. Every value below is pinned; the
  // corrected task is built silently (bare dispatches, no printed
  // drive — the quoted-total branch builds DEMO-085 the same way)
  // with fixed `at` literals, so no wall clock is read and the
  // segment prints only fixed literals.
  const settlementSummaryBefore = summarizeTaskSettlements(screenedTasks);
  const SETTLEMENT_SUMMARY_BEFORE: TaskSettlementsSummary = {
    tasks: 6,
    paid: 4,
    quotedTotal: 650000,
    paidTotal: 1634900,
    gap: -984900,
    mismatched: 1,
    unquotedPaid: 2,
    unquotedPaidTotal: 1009850,
  };
  if (
    JSON.stringify(settlementSummaryBefore) !==
    JSON.stringify(SETTLEMENT_SUMMARY_BEFORE)
  ) {
    throw new Error(
      `demo settlement summary segment broken: summarizeTaskSettlements(screenedTasks) is ${JSON.stringify(settlementSummaryBefore)}, expected ${JSON.stringify(SETTLEMENT_SUMMARY_BEFORE)}`,
    );
  }
  const settlementSummaryCorrectedTask = new TaskLifecycle("DEMO-087", {
    maxResubmits: 2,
  });
  steps.forEach((step, i) => {
    const correctedPayoutAmount =
      step.event === "PAYOUT_COMPLETE" ? 100 : step.payoutAmount;
    settlementSummaryCorrectedTask.dispatch(step.event, {
      actor: step.actor,
      note: step.note,
      at: `2026-03-20T09:${String(i).padStart(2, "0")}:00.000Z`,
      ...(step.payoutRef !== undefined ? { payoutRef: step.payoutRef } : {}),
      ...(correctedPayoutAmount !== undefined
        ? { payoutAmount: correctedPayoutAmount }
        : {}),
    });
  });
  const correctedPayoutAmount =
    settlementSummaryCorrectedTask.history.find(
      (entry) => entry.event === "PAYOUT_COMPLETE",
    )?.payoutAmount;
  if (
    settlementSummaryCorrectedTask.state !== "PAID" ||
    correctedPayoutAmount !== 100
  ) {
    throw new Error(
      `demo settlement summary segment broken: DEMO-087 must end PAID with payoutAmount 100, got ${settlementSummaryCorrectedTask.state} / ${correctedPayoutAmount}`,
    );
  }
  const settlementSummaryAfter = summarizeTaskSettlements([
    settlementSummaryCorrectedTask,
    overdueTask,
    disputeTask,
    unreconciledTask,
    mismatchedTask,
    refNoAmountTask,
  ]);
  const SETTLEMENT_SUMMARY_AFTER: TaskSettlementsSummary = {
    tasks: 6,
    paid: 4,
    quotedTotal: 650000,
    paidTotal: 635050,
    gap: 14950,
    mismatched: 1,
    unquotedPaid: 2,
    unquotedPaidTotal: 10000,
  };
  if (
    JSON.stringify(settlementSummaryAfter) !==
    JSON.stringify(SETTLEMENT_SUMMARY_AFTER)
  ) {
    throw new Error(
      `demo settlement summary segment broken: recomputed summary is ${JSON.stringify(settlementSummaryAfter)}, expected ${JSON.stringify(SETTLEMENT_SUMMARY_AFTER)}`,
    );
  }
  const settlementSummaryDiff = diffTaskSettlementsSummaries(
    settlementSummaryBefore,
    settlementSummaryAfter,
  );
  const SETTLEMENT_SUMMARY_DIFF: TaskSettlementsSummaryDiff = {
    paidTotalChanged: { from: 1634900, to: 635050 },
    gapChanged: { from: -984900, to: 14950 },
    unquotedPaidTotalChanged: { from: 1009850, to: 10000 },
  };
  if (
    JSON.stringify(settlementSummaryDiff) !==
    JSON.stringify(SETTLEMENT_SUMMARY_DIFF)
  ) {
    throw new Error(
      `demo settlement summary segment broken: diff is ${JSON.stringify(settlementSummaryDiff)}, expected ${JSON.stringify(SETTLEMENT_SUMMARY_DIFF)}`,
    );
  }
  const settlementSummaryRenderedBefore = renderTaskSettlements(
    settlementSummaryBefore,
  );
  const settlementSummaryRenderedAfter = renderTaskSettlements(
    settlementSummaryAfter,
  );
  if (
    !settlementSummaryRenderedBefore.includes("Gap: -9849.00 (overpaid)")
  ) {
    throw new Error(
      `demo settlement summary segment broken: recorded render must carry "Gap: -9849.00 (overpaid)", got ${JSON.stringify(settlementSummaryRenderedBefore)}`,
    );
  }
  if (
    !settlementSummaryRenderedAfter.includes("Gap: 149.50 (underpaid)")
  ) {
    throw new Error(
      `demo settlement summary segment broken: recomputed render must carry "Gap: 149.50 (underpaid)", got ${JSON.stringify(settlementSummaryRenderedAfter)}`,
    );
  }
  lines.push(
    "",
    "Settlement summary diff + rendering branch (summarizeTaskSettlements over the screened batch, twice):",
    "  corrected: DEMO-087 re-drives DEMO-001's chain with payoutAmount 100 (the unquoted settlement was corrected from 10098.5 to 100.00)",
    `  diff: ${JSON.stringify(settlementSummaryDiff)} (only the payout-linked fields moved — tasks, paid, quotedTotal, mismatched and unquotedPaid did not; gap is its own entry)`,
    "  rendered before (renderTaskSettlements, as recorded):",
  );
  for (const line of settlementSummaryRenderedBefore.split("\n")) {
    lines.push(`    ${line}`);
  }
  lines.push("  rendered after (renderTaskSettlements, payout corrected):");
  for (const line of settlementSummaryRenderedAfter.split("\n")) {
    lines.push(`    ${line}`);
  }

  // Settlement summary CSV/JSON export + import branch: the diff +
  // rendering branch above showed the summary as a value and as
  // plain text, but a reconciliation handoff needs the summary as a
  // file — a CSV row for a spreadsheet or a JSON document for an
  // API/storage hop — and the receiving end must get the same
  // summary back. `renderTaskSettlementsCsv`/`renderTaskSettlementsJson`
  // export the recorded summary (the same `settlementSummaryBefore`
  // the diff branch pinned), `parseTaskSettlementsCsv`/`parseTaskSettlementsJson`
  // parse it back, and both re-render byte-identically; a
  // header-tampered CSV is rejected fail-fast with its exact wording,
  // so a shifted column can never silently become a money figure.
  // Every value below is pinned; no wall clock, network, or
  // randomness is read.
  const settlementSummaryCsv = renderTaskSettlementsCsv(
    settlementSummaryBefore,
  );
  const SETTLEMENT_SUMMARY_CSV =
    "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal\n6,4,650000,1634900,-984900,1,2,1009850";
  if (settlementSummaryCsv !== SETTLEMENT_SUMMARY_CSV) {
    throw new Error(
      `demo settlement summary segment broken: CSV export is ${JSON.stringify(settlementSummaryCsv)}, expected ${JSON.stringify(SETTLEMENT_SUMMARY_CSV)}`,
    );
  }
  const settlementSummaryJson = renderTaskSettlementsJson(
    settlementSummaryBefore,
  );
  const SETTLEMENT_SUMMARY_JSON =
    '{"tasks":6,"paid":4,"quotedTotal":650000,"paidTotal":1634900,"gap":-984900,"mismatched":1,"unquotedPaid":2,"unquotedPaidTotal":1009850}';
  if (settlementSummaryJson !== SETTLEMENT_SUMMARY_JSON) {
    throw new Error(
      `demo settlement summary segment broken: JSON export is ${JSON.stringify(settlementSummaryJson)}, expected ${JSON.stringify(SETTLEMENT_SUMMARY_JSON)}`,
    );
  }
  const settlementSummaryCsvRoundTrip = parseTaskSettlementsCsv(
    settlementSummaryCsv,
  );
  const settlementSummaryCsvReRendered = renderTaskSettlementsCsv(
    settlementSummaryCsvRoundTrip,
  );
  const settlementSummaryCsvRoundTripOk =
    JSON.stringify(settlementSummaryCsvRoundTrip) ===
      JSON.stringify(settlementSummaryBefore) &&
    settlementSummaryCsvReRendered === settlementSummaryCsv;
  if (!settlementSummaryCsvRoundTripOk) {
    throw new Error(
      `demo settlement summary segment broken: CSV round-trip is ${JSON.stringify(settlementSummaryCsvRoundTrip)} re-rendered as ${JSON.stringify(settlementSummaryCsvReRendered)}, expected the recorded summary re-rendered byte-identically`,
    );
  }
  const settlementSummaryJsonRoundTrip = parseTaskSettlementsJson(
    settlementSummaryJson,
  );
  const settlementSummaryJsonReRendered = renderTaskSettlementsJson(
    settlementSummaryJsonRoundTrip,
  );
  const settlementSummaryJsonRoundTripOk =
    JSON.stringify(settlementSummaryJsonRoundTrip) ===
      JSON.stringify(settlementSummaryBefore) &&
    settlementSummaryJsonReRendered === settlementSummaryJson;
  if (!settlementSummaryJsonRoundTripOk) {
    throw new Error(
      `demo settlement summary segment broken: JSON round-trip is ${JSON.stringify(settlementSummaryJsonRoundTrip)} re-rendered as ${JSON.stringify(settlementSummaryJsonReRendered)}, expected the recorded summary re-rendered byte-identically`,
    );
  }
  let settlementSummaryRejectedCsvError = "";
  try {
    parseTaskSettlementsCsv(settlementSummaryCsv.replace("tasks,", "task,"));
  } catch (err) {
    settlementSummaryRejectedCsvError =
      err instanceof Error ? err.message : String(err);
  }
  const SETTLEMENT_SUMMARY_REJECTED_CSV_ERROR =
    'cannot parse task settlements CSV: header must be exactly "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal"';
  if (
    settlementSummaryRejectedCsvError !==
    SETTLEMENT_SUMMARY_REJECTED_CSV_ERROR
  ) {
    throw new Error(
      `demo settlement summary segment broken: header-tampered CSV rejection is ${JSON.stringify(settlementSummaryRejectedCsvError)}, expected ${JSON.stringify(SETTLEMENT_SUMMARY_REJECTED_CSV_ERROR)}`,
    );
  }
  lines.push(
    "",
    "Settlement summary CSV/JSON export + import branch (renderTaskSettlementsCsv/Json over the recorded summary, then parse back):",
    "  exported CSV (renderTaskSettlementsCsv, as recorded):",
  );
  for (const line of settlementSummaryCsv.split("\n")) {
    lines.push(`    ${line}`);
  }
  lines.push("  exported JSON (renderTaskSettlementsJson, as recorded):");
  lines.push(`    ${settlementSummaryJson}`);
  lines.push(
    `  CSV round-trip: parsed back deep-equal and re-rendered byte-identical: ${settlementSummaryCsvRoundTripOk}`,
    `  JSON round-trip: parsed back deep-equal and re-rendered byte-identical: ${settlementSummaryJsonRoundTripOk}`,
    `  rejected CSV (header tampered): ${settlementSummaryRejectedCsvError}`,
  );

  // Dispatch subscription branch: the demo's only in-process
  // notification fan-out point, acted out on a sixth task. A
  // collecting listener is subscribed BEFORE any dispatch, so it
  // receives every successful dispatch in order — each notification
  // is the (event, from, to) triple plus the seq of the audit entry
  // appended just before the listener ran. The branch then
  // unsubscribes and dispatches one further step: the task moves,
  // the listener hears nothing. Every timestamp in this branch is
  // a fixed literal (2026-03-19): no network, no randomness, no
  // wall clock. Hand-written expectations: the listener collects
  // exactly 3 notifications (PUBLISH DRAFT -> OPEN seq 1, ACCEPT
  // OPEN -> ACCEPTED seq 2, START_CAPTURE ACCEPTED -> CAPTURING
  // seq 3), each equal to the history entry with the same seq;
  // after unsubscribe the count stays 3 while the task lands in
  // SUBMITTED with 4 history entries.
  const subscriptionTask = new TaskLifecycle("DEMO-006");
  const subscriptionNotifications: SubscriptionNotification[] = [];
  const unsubscribeSubscription = subscriptionTask.subscribe(
    (event, from, to, entry) => {
      subscriptionNotifications.push({ event, from, to, seq: entry.seq });
    },
  );
  lines.push("", "Dispatch subscription branch (sixth task, in-process fan-out):");
  lines.push(`Task ${subscriptionTask.id}: ${subscriptionTask.state}`);
  lines.push(
    "  subscribed: 1 collecting listener (notified after each audit append, in subscription order)",
  );
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-19T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-19T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-19T09:10:00.000Z"],
  ] as const) {
    subscriptionTask.dispatch(event, { actor, at });
  }
  lines.push(
    `  listener received ${subscriptionNotifications.length} notification(s), in dispatch order:`,
  );
  subscriptionNotifications.forEach((n, i) => {
    lines.push(
      `    notification ${i + 1}: ${n.event} ${n.from} -> ${n.to} (entry seq ${n.seq})`,
    );
  });
  const subscriptionMatchesHistory = subscriptionNotifications.every((n) => {
    const entry = subscriptionTask.history[n.seq - 1];
    return (
      entry !== undefined &&
      entry.seq === n.seq &&
      entry.event === n.event &&
      entry.from === n.from &&
      entry.to === n.to
    );
  });
  lines.push(
    `  notifications match the task history: ${subscriptionMatchesHistory} (each (event, from, to) equals the history entry with the same seq)`,
  );
  unsubscribeSubscription();
  lines.push(`  unsubscribed: listenerCount ${subscriptionTask.listenerCount}`);
  const subscriptionFrom = subscriptionTask.state;
  const subscriptionTo = subscriptionTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: "2026-03-19T09:15:00.000Z",
  });
  lines.push(
    `  ${"SUBMIT".padEnd(15)} ${subscriptionFrom.padEnd(12)} -> ${subscriptionTo}  (contributor)`,
  );
  const subscriptionCountAfterUnsubscribe = subscriptionNotifications.length;
  lines.push(
    `  listener received after unsubscribe: ${subscriptionCountAfterUnsubscribe} notification(s) (unchanged — SUBMIT produced no new notification)`,
  );
  lines.push(
    "",
    `Final state (subscription branch): ${subscriptionTask.state} (terminal: ${subscriptionTask.isTerminal})`,
  );

  // listenerCount lifecycle branch: `listenerCount` is the
  // subscription registry's observable surface — the only way a
  // caller debugging a listener leak can see subscribe/unsubscribe
  // actually move the registry. Acted out on a seventh task. The
  // pinned lifecycle is 0 -> 2 -> 1 -> 0: no subscriptions, two
  // collectors subscribed, one of them unsubscribed, the survivor
  // unsubscribed, then a second call of the same unsubscribe
  // (idempotent — still 0). Between the two unsubscribes, one
  // PUBLISH dispatch proves the survivor still hears it while the
  // departed collector stays silent. Every value below is pinned;
  // the dispatch uses a fixed `at` and no wall clock, network, or
  // randomness is touched.
  const listenerCountTask = new TaskLifecycle("DEMO-043");
  const listenerCountKept: SubscriptionNotification[] = [];
  const listenerCountDropped: SubscriptionNotification[] = [];
  const listenerCountTimeline: number[] = [listenerCountTask.listenerCount];
  const unsubscribeKeptListener = listenerCountTask.subscribe(
    (event, from, to, entry) => {
      listenerCountKept.push({ event, from, to, seq: entry.seq });
    },
  );
  const unsubscribeDroppedListener = listenerCountTask.subscribe(
    (event, from, to, entry) => {
      listenerCountDropped.push({ event, from, to, seq: entry.seq });
    },
  );
  lines.push("", "listenerCount lifecycle (subscription registry observability):");
  lines.push(`Task ${listenerCountTask.id}: ${listenerCountTask.state}`);
  lines.push(
    `  listenerCount with no subscriptions: ${listenerCountTimeline[0]}`,
  );
  lines.push(
    `  subscribed: 2 collecting listeners (listenerCount ${listenerCountTask.listenerCount})`,
  );
  listenerCountTimeline.push(listenerCountTask.listenerCount);
  unsubscribeDroppedListener();
  lines.push(
    `  unsubscribed one listener (listenerCount ${listenerCountTask.listenerCount})`,
  );
  listenerCountTimeline.push(listenerCountTask.listenerCount);
  const listenerCountFrom = listenerCountTask.state;
  const listenerCountTo = listenerCountTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-19T09:30:00.000Z",
  });
  lines.push(
    `  ${"PUBLISH".padEnd(15)} ${listenerCountFrom.padEnd(12)} -> ${listenerCountTo}  (researcher)`,
  );
  lines.push(
    `  surviving listener heard ${listenerCountKept.length} notification(s): PUBLISH ${listenerCountKept[0]!.from} -> ${listenerCountKept[0]!.to} (entry seq ${listenerCountKept[0]!.seq}); departed listener heard ${listenerCountDropped.length}`,
  );
  unsubscribeKeptListener();
  lines.push(
    `  unsubscribed the survivor (listenerCount ${listenerCountTask.listenerCount})`,
  );
  listenerCountTimeline.push(listenerCountTask.listenerCount);
  unsubscribeKeptListener();
  lines.push(
    `  second call of the same unsubscribe is idempotent (listenerCount ${listenerCountTask.listenerCount})`,
  );
  listenerCountTimeline.push(listenerCountTask.listenerCount);
  lines.push(
    "",
    `Final state (listenerCount branch): ${listenerCountTask.state} (listenerCount ${listenerCountTask.listenerCount})`,
  );

  // Stale-task dwell screening branch: the watchdog's second
  // screening lens, acted out on three more tasks. The SLA branch
  // near the top screens by absolute deadline (`expiredTasks()`:
  // "past the deadline attached to the current state"); this branch
  // screens the same way a "stuck task" watchdog does — by dwell
  // (`staleTasks()`: "in the current state longer than the
  // per-state budget", measured from the last history entry's
  // `at`). The two lenses are independent, and this batch is built so
  // they disagree: every timestamp is a fixed literal and the
  // screening `now` is fixed at 2026-03-22T09:00:00.000Z, so every
  // dwell below is exact (no network, no randomness, no wall
  // clock). Hand-written expectations:
  //   DEMO-007 sits in OPEN since 2026-03-01T09:00:00.000Z —
  //     dwell 1814400000 ms (21 days) > the OPEN budget of
  //     604800000 ms (7 days), so stale; its OPEN SLA deadline is
  //     2026-03-25T09:00:00.000Z, still ahead, so NOT overdue.
  //   DEMO-008 sits in IN_REVIEW since 2026-03-21T09:00:00.000Z —
  //     dwell 86400000 ms (1 day) < the IN_REVIEW budget of
  //     432000000 ms (5 days), so NOT stale; its IN_REVIEW SLA
  //     deadline is 2026-03-21T12:00:00.000Z, already past, so
  //     overdue.
  //   DEMO-009 sits in OPEN since 2026-03-21T09:00:00.000Z —
  //     dwell 86400000 ms (1 day) < the OPEN budget, and it
  //     carries no SLA deadline at all, so neither stale nor
  //     overdue.
  // Screening is pure: staleTasks()/expiredTasks() never dispatch
  // or mutate, so all three tasks keep their states and history
  // lengths (the demo tests pin this).
  const STALE_BRANCH_NOW = new Date("2026-03-22T09:00:00.000Z");
  const STALE_BUDGETS = {
    OPEN: 7 * 24 * 3600_000,
    IN_REVIEW: 5 * 24 * 3600_000,
  } as const;
  const DAY_MS = 24 * 3600_000;
  const driveStaleTask = (
    id: string,
    spec: Array<{ event: TaskEvent; actor: string; at: string }>,
  ): TaskLifecycle => {
    const driven = new TaskLifecycle(id);
    lines.push(`Task ${driven.id}: ${driven.state}`);
    for (const { event, actor, at } of spec) {
      const from = driven.state;
      const to = driven.dispatch(event, { actor, at });
      lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
    }
    return driven;
  };
  lines.push("", "Stale-task dwell screening branch (three more tasks, dwell vs deadline):");
  lines.push(
    `  screened at: ${STALE_BRANCH_NOW.toISOString()} (fixed now; no wall clock)`,
  );
  lines.push(
    `  budgets: OPEN ${STALE_BUDGETS.OPEN} ms (7 days), IN_REVIEW ${STALE_BUDGETS.IN_REVIEW} ms (5 days) — dwell is now minus the last history entry's at`,
  );
  const staleOpenTask = driveStaleTask("DEMO-007", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-01T09:00:00.000Z" },
  ]);
  staleOpenTask.setSlaDeadline("2026-03-25T09:00:00.000Z", "OPEN");
  lines.push(
    `  SLA deadline (OPEN): ${staleOpenTask.getSlaDeadline("OPEN")}`,
  );
  const staleReviewTask = driveStaleTask("DEMO-008", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-20T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-20T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-20T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-21T08:55:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-21T09:00:00.000Z" },
  ]);
  staleReviewTask.setSlaDeadline("2026-03-21T12:00:00.000Z", "IN_REVIEW");
  lines.push(
    `  SLA deadline (IN_REVIEW): ${staleReviewTask.getSlaDeadline("IN_REVIEW")}`,
  );
  const staleFreshTask = driveStaleTask("DEMO-009", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-21T09:00:00.000Z" },
  ]);
  lines.push("  SLA deadline (OPEN): none");
  const staleDwellTasks = [staleOpenTask, staleReviewTask, staleFreshTask];
  const staleFound = staleTasks(staleDwellTasks, STALE_BUDGETS, STALE_BRANCH_NOW);
  const staleExpiredFound = expiredTasks(staleDwellTasks, STALE_BRANCH_NOW);
  for (const t of staleDwellTasks) {
    const enteredAt = t.history[t.history.length - 1]!.at;
    const dwellMs = STALE_BRANCH_NOW.getTime() - Date.parse(enteredAt);
    const dwellDays = dwellMs / DAY_MS;
    const budget = STALE_BUDGETS[t.state as keyof typeof STALE_BUDGETS];
    lines.push(
      `  ${t.id}: state ${t.state}, entered at ${enteredAt}, dwell ${dwellMs} ms (${dwellDays} ${dwellDays === 1 ? "day" : "days"}) vs ${t.state} budget ${budget} ms -> stale: ${staleFound.includes(t)}, overdue: ${isOverdue(t, STALE_BRANCH_NOW)}`,
    );
  }
  lines.push(
    `  staleTasks([${staleDwellTasks.map((t) => t.id).join(", ")}], budgets, ${STALE_BRANCH_NOW.toISOString()}): ${staleFound.map((t) => t.id).join(", ")} (${staleFound.length} stale)`,
  );
  lines.push(
    `  expiredTasks([${staleDwellTasks.map((t) => t.id).join(", ")}], ${STALE_BRANCH_NOW.toISOString()}): ${staleExpiredFound.map((t) => t.id).join(", ")} (${staleExpiredFound.length} overdue)`,
  );
  lines.push(
    "  contrast: the two screens disagree on the same batch — DEMO-007 is stale but not overdue (dwell past budget, deadline still ahead), DEMO-008 is overdue but not stale (deadline passed, dwell within budget), DEMO-009 is neither",
  );
  lines.push(
    "  screening is pure: no task was dispatched or mutated by either screen",
  );

  // Approaching-deadline screening branch: the watchdog's third
  // screening lens. `expiredTasks()` answers "already past the
  // deadline" and `staleTasks()` answers "stuck in this state too
  // long"; neither warns before the deadline arrives. This branch
  // screens at the SAME fixed `now` as the stale branch above
  // (2026-03-22T09:00:00.000Z) with a 24-hour warning window, so
  // every deadline below is exact (no network, no randomness, no
  // wall clock). Hand-written expectations under the half-open
  // window `(now, now + withinMs]`:
  //   DEMO-046 sits in OPEN with an OPEN deadline 12 hours out
  //     (2026-03-22T21:00:00.000Z) — inside the window, so
  //     approaching.
  //   DEMO-047 sits in OPEN with an OPEN deadline exactly 24
  //     hours out (2026-03-23T09:00:00.000Z) — the upper bound
  //     is inclusive, so approaching.
  //   DEMO-048 sits in OPEN with an OPEN deadline exactly at
  //     `now` (2026-03-22T09:00:00.000Z) — the lower bound is
  //     exclusive, so NOT approaching; it is already overdue
  //     (`isOverdue` treats deadline-at-now as past), so it
  //     belongs to `expiredTasks`, not here.
  //   DEMO-049 sits in OPEN with an OPEN deadline a day past
  //     (2026-03-21T09:00:00.000Z) — overdue, not approaching.
  // Screening is pure: tasksApproachingDeadline()/expiredTasks()
  // never dispatch or mutate, so all four tasks keep their states
  // and history lengths (the demo tests pin this).
  const APPROACHING_BRANCH_NOW = new Date("2026-03-22T09:00:00.000Z");
  const APPROACHING_WINDOW_MS = 24 * 3600_000;
  const driveApproachingTask = (
    id: string,
    deadline: string,
  ): TaskLifecycle => {
    const driven = new TaskLifecycle(id);
    lines.push(`Task ${driven.id}: ${driven.state}`);
    const from = driven.state;
    const to = driven.dispatch("PUBLISH", {
      actor: "researcher",
      at: "2026-03-21T09:00:00.000Z",
    });
    lines.push(`  ${"PUBLISH".padEnd(15)} ${from.padEnd(12)} -> ${to}  (researcher)`);
    driven.setSlaDeadline(deadline, "OPEN");
    lines.push(`  SLA deadline (OPEN): ${driven.getSlaDeadline("OPEN")}`);
    return driven;
  };
  lines.push("", "Approaching-deadline screening branch (four more tasks, warning window vs deadline):");
  lines.push(
    `  screened at: ${APPROACHING_BRANCH_NOW.toISOString()} (fixed now; no wall clock)`,
  );
  lines.push(
    `  window: (now, now + ${APPROACHING_WINDOW_MS} ms] (24 hours) — lower bound exclusive, upper bound inclusive`,
  );
  const approachingInWindowTask = driveApproachingTask(
    "DEMO-046",
    "2026-03-22T21:00:00.000Z",
  );
  const approachingUpperTask = driveApproachingTask(
    "DEMO-047",
    "2026-03-23T09:00:00.000Z",
  );
  const approachingLowerTask = driveApproachingTask(
    "DEMO-048",
    "2026-03-22T09:00:00.000Z",
  );
  const approachingOverdueTask = driveApproachingTask(
    "DEMO-049",
    "2026-03-21T09:00:00.000Z",
  );
  const approachingTasks = [
    approachingInWindowTask,
    approachingUpperTask,
    approachingLowerTask,
    approachingOverdueTask,
  ];
  const approachingFound = tasksApproachingDeadline(
    approachingTasks,
    APPROACHING_WINDOW_MS,
    APPROACHING_BRANCH_NOW,
  );
  const approachingOverdueFound = expiredTasks(
    approachingTasks,
    APPROACHING_BRANCH_NOW,
  );
  if (
    approachingFound.map((t) => t.id).join(",") !== "DEMO-046,DEMO-047" ||
    approachingOverdueFound.map((t) => t.id).join(",") !== "DEMO-048,DEMO-049"
  ) {
    throw new Error(
      "demo approaching-deadline segment broken: expected approaching [DEMO-046,DEMO-047] and overdue [DEMO-048,DEMO-049]",
    );
  }
  for (const t of approachingTasks) {
    lines.push(
      `  ${t.id}: state ${t.state}, deadline ${t.getSlaDeadline("OPEN")} -> approaching: ${approachingFound.includes(t)}, overdue: ${isOverdue(t, APPROACHING_BRANCH_NOW)}`,
    );
  }
  lines.push(
    `  tasksApproachingDeadline([${approachingTasks.map((t) => t.id).join(", ")}], ${APPROACHING_WINDOW_MS}, ${APPROACHING_BRANCH_NOW.toISOString()}): ${approachingFound.map((t) => t.id).join(", ")} (${approachingFound.length} approaching)`,
  );
  lines.push(
    `  expiredTasks([${approachingTasks.map((t) => t.id).join(", ")}], ${APPROACHING_BRANCH_NOW.toISOString()}): ${approachingOverdueFound.map((t) => t.id).join(", ")} (${approachingOverdueFound.length} overdue)`,
  );
  lines.push(
    "  contrast: the window's bounds decide membership — DEMO-047 lands exactly on now + 24 hours and is approaching (upper bound inclusive), DEMO-048 lands exactly on now and is overdue instead (lower bound exclusive), DEMO-049 is overdue, DEMO-046 is approaching from inside the window",
  );
  lines.push(
    "  screening is pure: no task was dispatched or mutated by either screen",
  );

  // Next-SLA-deadline scheduler branch: the watchdog screens above
  // answer "already past" and "inside a warning window"; neither
  // tells a scheduler which task expires FIRST. This branch shows
  // `nextSlaDeadline()` on five more tasks at the SAME fixed now
  // as the approaching branch (2026-03-22T09:00:00.000Z), plus a
  // two-task tie batch. Hand-written expectations:
  //   DEMO-061 sits in OPEN with an OPEN deadline 12 hours out
  //     (2026-03-22T21:00:00.000Z) — the only candidate, so the
  //     winner, even though it is not the earliest timestamp in
  //     the batch.
  //   DEMO-062 sits in ACCEPTED with an OPEN deadline 3 hours out
  //     (2026-03-22T12:00:00.000Z) — earlier, but on a state the
  //     task has already left, so it never counts.
  //   DEMO-063 sits in ABANDONED (terminal) with an ABANDONED
  //     deadline 1 hour out (2026-03-22T10:00:00.000Z) — the
  //     earliest timestamp of all, but a terminal task's deadline
  //     never counts.
  //   DEMO-064 sits in OPEN with an OPEN deadline a day past
  //     (2026-03-21T09:00:00.000Z) — overdue, so it belongs to
  //     `expiredTasks`, not here.
  //   DEMO-065 sits in OPEN with no deadline at all — nothing
  //     to schedule.
  //   DEMO-066 and DEMO-067 share the same OPEN deadline 6 hours
  //     out (2026-03-22T15:00:00.000Z); input order wins, so
  //     DEMO-066 is next. Both calls are pure: neither dispatches
  //     nor mutates, so all seven tasks keep their states and
  //     history lengths (the demo tests pin this).
  const NEXT_SLA_BRANCH_NOW = new Date("2026-03-22T09:00:00.000Z");
  const driveNextSlaTask = (
    id: string,
    events: Array<{ event: TaskEvent; at: string }>,
    deadline: string | undefined,
    deadlineState?: TaskState,
  ): TaskLifecycle => {
    const driven = new TaskLifecycle(id);
    lines.push(`Task ${driven.id}: ${driven.state}`);
    for (const { event, at } of events) {
      const from = driven.state;
      const to = driven.dispatch(event, { actor: "researcher", at });
      lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (researcher)`);
    }
    if (deadline !== undefined) {
      const state = deadlineState ?? driven.state;
      driven.setSlaDeadline(deadline, state);
      lines.push(`  SLA deadline (${state}): ${driven.getSlaDeadline(state)}`);
    } else {
      lines.push(`  SLA deadline (${driven.state}): none`);
    }
    return driven;
  };
  lines.push("", "Next-SLA-deadline scheduler branch (seven more tasks, earliest future current-state deadline):");
  lines.push(
    `  screened at: ${NEXT_SLA_BRANCH_NOW.toISOString()} (fixed now; no wall clock)`,
  );
  const nextSlaWinnerTask = driveNextSlaTask(
    "DEMO-061",
    [{ event: "PUBLISH", at: "2026-03-21T09:00:00.000Z" }],
    "2026-03-22T21:00:00.000Z",
    "OPEN",
  );
  const nextSlaLeftStateTask = driveNextSlaTask(
    "DEMO-062",
    [
      { event: "PUBLISH", at: "2026-03-21T09:00:00.000Z" },
      { event: "ACCEPT", at: "2026-03-21T10:00:00.000Z" },
    ],
    "2026-03-22T12:00:00.000Z",
    "OPEN",
  );
  const nextSlaTerminalTask = driveNextSlaTask(
    "DEMO-063",
    [
      { event: "PUBLISH", at: "2026-03-21T09:00:00.000Z" },
      { event: "ACCEPT", at: "2026-03-21T10:00:00.000Z" },
      { event: "ABANDON", at: "2026-03-21T11:00:00.000Z" },
    ],
    "2026-03-22T10:00:00.000Z",
    "ABANDONED",
  );
  const nextSlaOverdueTask = driveNextSlaTask(
    "DEMO-064",
    [{ event: "PUBLISH", at: "2026-03-21T09:00:00.000Z" }],
    "2026-03-21T09:00:00.000Z",
    "OPEN",
  );
  const nextSlaNoDeadlineTask = driveNextSlaTask(
    "DEMO-065",
    [{ event: "PUBLISH", at: "2026-03-21T09:00:00.000Z" }],
    undefined,
  );
  const nextSlaTieFirstTask = driveNextSlaTask(
    "DEMO-066",
    [{ event: "PUBLISH", at: "2026-03-21T09:00:00.000Z" }],
    "2026-03-22T15:00:00.000Z",
    "OPEN",
  );
  const nextSlaTieSecondTask = driveNextSlaTask(
    "DEMO-067",
    [{ event: "PUBLISH", at: "2026-03-21T09:00:00.000Z" }],
    "2026-03-22T15:00:00.000Z",
    "OPEN",
  );
  const nextSlaTasks = [
    nextSlaWinnerTask,
    nextSlaLeftStateTask,
    nextSlaTerminalTask,
    nextSlaOverdueTask,
    nextSlaNoDeadlineTask,
  ];
  const nextSlaTieTasks = [nextSlaTieFirstTask, nextSlaTieSecondTask];
  const nextSlaNext = nextSlaDeadline(nextSlaTasks, NEXT_SLA_BRANCH_NOW);
  const nextSlaTieNext = nextSlaDeadline(nextSlaTieTasks, NEXT_SLA_BRANCH_NOW);
  if (
    nextSlaNext === undefined ||
    nextSlaNext.task.id !== "DEMO-061" ||
    nextSlaNext.deadline !== "2026-03-22T21:00:00.000Z" ||
    nextSlaTieNext === undefined ||
    nextSlaTieNext.task.id !== "DEMO-066" ||
    nextSlaTieNext.deadline !== "2026-03-22T15:00:00.000Z"
  ) {
    throw new Error(
      "demo next-SLA-deadline segment broken: expected DEMO-061 @ 2026-03-22T21:00:00.000Z and tie DEMO-066 @ 2026-03-22T15:00:00.000Z",
    );
  }
  const nextSlaVerdicts = [
    "candidate (future deadline on the current state)",
    "excluded: its 2026-03-22T12:00:00.000Z deadline sits on OPEN, a state already left",
    "excluded: terminal task (ABANDONED)",
    "excluded: overdue (belongs to expiredTasks)",
    "excluded: no deadline on any state",
  ];
  for (let i = 0; i < nextSlaTasks.length; i++) {
    const t = nextSlaTasks[i]!;
    lines.push(
      `  ${t.id}: state ${t.state}, current-state deadline ${t.getSlaDeadline(t.state) ?? "none"} -> ${nextSlaVerdicts[i]}`,
    );
  }
  lines.push(
    `  nextSlaDeadline([${nextSlaTasks.map((t) => t.id).join(", ")}], ${NEXT_SLA_BRANCH_NOW.toISOString()}): ${nextSlaNext.task.id} @ ${nextSlaNext.deadline}`,
  );
  lines.push(
    `  tie-break: nextSlaDeadline([${nextSlaTieTasks.map((t) => t.id).join(", ")}], ${NEXT_SLA_BRANCH_NOW.toISOString()}): ${nextSlaTieNext.task.id} @ ${nextSlaTieNext.deadline} (same deadline — input order wins)`,
  );
  lines.push(
    "  contrast: the earliest timestamp in the batch does not win — DEMO-063's 1-hour-out deadline is terminal and DEMO-062's 3-hour-out deadline is on a left state, so the scheduler wakes for DEMO-061 at 12 hours out, and DEMO-064's past deadline stays with expiredTasks",
  );
  lines.push(
    "  scheduling is pure: no task was dispatched or mutated by either call",
  );

  // Whole-map next-deadline scheduler branch: the same five tasks
  // as the next-SLA branch, screened at the same fixed now — but
  // the question is different: "what is the earliest SLA date
  // attached to any of these tasks, in any state", not "which task
  // becomes overdue first". Hand-written expectations:
  //   DEMO-061 sits in OPEN with an OPEN deadline 12 hours out
  //     — a candidate here too, but it loses on lateness.
  //   DEMO-062 sits in ACCEPTED with an OPEN deadline 3 hours out
  //     — on a state it has already left, so `nextSlaDeadline`
  //     ignored it, but the whole-map scan counts it, and it wins.
  //   DEMO-063 sits in ABANDONED (terminal) with an ABANDONED
  //     deadline 1 hour out — the earliest timestamp of all, but
  //     a terminal task's deadline never counts in either lens.
  //   DEMO-064 sits in OPEN with an overdue deadline — excluded
  //     in both lenses.
  //   DEMO-065 sits in OPEN with no deadline at all — excluded
  //     in both lenses.
  // So the two lenses disagree on this batch on purpose: the
  // scheduler pick is DEMO-061, the planning pick is DEMO-062.
  // The call is pure: it neither dispatches nor mutates, so all
  // five tasks keep their states and history lengths (the demo
  // tests pin this).
  const nextTaskNext = nextTaskDeadline(nextSlaTasks, NEXT_SLA_BRANCH_NOW);
  if (
    nextTaskNext === undefined ||
    nextTaskNext.task.id !== "DEMO-062" ||
    nextTaskNext.state !== "OPEN" ||
    nextTaskNext.deadline !== "2026-03-22T12:00:00.000Z"
  ) {
    throw new Error(
      "demo whole-map next-deadline segment broken: expected DEMO-062 (OPEN) @ 2026-03-22T12:00:00.000Z",
    );
  }
  lines.push("", "Whole-map next-deadline scheduler branch (same five tasks, earliest future deadline anywhere in the SLA map):");
  lines.push(
    `  screened at: ${NEXT_SLA_BRANCH_NOW.toISOString()} (fixed now; no wall clock)`,
  );
  const nextTaskVerdicts = [
    "candidate, loses on lateness (its 2026-03-22T21:00:00.000Z OPEN deadline is not the earliest)",
    "winner: its 2026-03-22T12:00:00.000Z deadline sits on OPEN, a state already left — counted here, ignored by nextSlaDeadline",
    "excluded: terminal task (ABANDONED)",
    "excluded: overdue (belongs to expiredTasks)",
    "excluded: no deadline on any state",
  ];
  for (let i = 0; i < nextSlaTasks.length; i++) {
    const t = nextSlaTasks[i]!;
    const wholeMap = nextTaskDeadline([t], NEXT_SLA_BRANCH_NOW);
    lines.push(
      `  ${t.id}: state ${t.state}, earliest whole-map deadline ${wholeMap === undefined ? "none" : `${wholeMap.deadline} (${wholeMap.state})`} -> ${nextTaskVerdicts[i]}`,
    );
  }
  lines.push(
    `  nextTaskDeadline([${nextSlaTasks.map((t) => t.id).join(", ")}], ${NEXT_SLA_BRANCH_NOW.toISOString()}): ${nextTaskNext.task.id} (${nextTaskNext.state}) @ ${nextTaskNext.deadline}`,
  );
  lines.push(
    `  contrast: nextSlaDeadline over the same batch picks ${nextSlaNext.task.id} @ ${nextSlaNext.deadline} — the earliest deadline on a CURRENT state — while nextTaskDeadline picks ${nextTaskNext.task.id} @ ${nextTaskNext.deadline}, because a departed-state deadline counts in the whole map and not in the current-state lens; the terminal deadline counts in neither`,
  );
  lines.push(
    "  planning is pure: no task was dispatched or mutated by the call",
  );

  // Actor-filter branch: the state lens and the actor lens slice
  // the same batch differently, and the demo shows both at once
  // on four more tasks under fixed-literal timestamps (no wall
  // clock, no network). Hand-written expectations:
  //   DEMO-050 PUBLISHes as "moderator" and stays OPEN —
  //     moderator-touched, and in the OPEN slice.
  //   DEMO-051 PUBLISHes as "contributor", then ACCEPTs as
  //     "moderator", landing in ACCEPTED — touched by both
  //     actors, but in neither actor's slice twice, and outside
  //     the OPEN slice.
  //   DEMO-052 PUBLISHes with no actor (anonymous) and stays
  //     OPEN — in the OPEN slice, but in no actor's slice:
  //     anonymous work is never attributed to anyone.
  //   DEMO-053 PUBLISHes as "moderator" and ACCEPTs as
  //     "moderator", landing in ACCEPTED — two moderator
  //     entries, yet it matches the moderator filter exactly
  //     once.
  // So `tasksByActor(batch, "moderator")` is DEMO-050, DEMO-051,
  // DEMO-053; `tasksByActor(batch, "contributor")` is DEMO-051
  // alone; and the contrast row `tasksByState(batch, "OPEN")`
  // is DEMO-050, DEMO-052 — the two slices are orthogonal, and
  // both are pure: neither filter dispatches or mutates.
  const driveActorTask = (
    id: string,
    spec: Array<{ event: TaskEvent; actor?: string; at: string }>,
  ): TaskLifecycle => {
    const driven = new TaskLifecycle(id);
    lines.push(`Task ${driven.id}: ${driven.state}`);
    for (const { event, actor, at } of spec) {
      const from = driven.state;
      const to = driven.dispatch(event, {
        ...(actor === undefined ? {} : { actor }),
        at,
      });
      lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor ?? "anonymous"})`);
    }
    return driven;
  };
  lines.push("", "Actor-filter branch (tasksByActor over four more tasks, audit history vs state):");
  const actorModeratorTask = driveActorTask("DEMO-050", [
    { event: "PUBLISH", actor: "moderator", at: "2026-03-20T09:00:00.000Z" },
  ]);
  const actorBothTask = driveActorTask("DEMO-051", [
    { event: "PUBLISH", actor: "contributor", at: "2026-03-20T09:00:00.000Z" },
    { event: "ACCEPT", actor: "moderator", at: "2026-03-20T10:00:00.000Z" },
  ]);
  const actorAnonymousTask = driveActorTask("DEMO-052", [
    { event: "PUBLISH", at: "2026-03-20T09:00:00.000Z" },
  ]);
  const actorTwiceTask = driveActorTask("DEMO-053", [
    { event: "PUBLISH", actor: "moderator", at: "2026-03-20T09:00:00.000Z" },
    { event: "ACCEPT", actor: "moderator", at: "2026-03-20T10:00:00.000Z" },
  ]);
  const actorFilterTasks = [
    actorModeratorTask,
    actorBothTask,
    actorAnonymousTask,
    actorTwiceTask,
  ];
  const actorFilterModerator = tasksByActor(actorFilterTasks, "moderator");
  const actorFilterContributor = tasksByActor(actorFilterTasks, "contributor");
  const actorFilterOpenState = tasksByState(actorFilterTasks, "OPEN");
  if (
    actorFilterModerator.map((t) => t.id).join(",") !== "DEMO-050,DEMO-051,DEMO-053" ||
    actorFilterContributor.map((t) => t.id).join(",") !== "DEMO-051" ||
    actorFilterOpenState.map((t) => t.id).join(",") !== "DEMO-050,DEMO-052"
  ) {
    throw new Error(
      "demo actor-filter segment broken: expected moderator [DEMO-050,DEMO-051,DEMO-053], contributor [DEMO-051], OPEN [DEMO-050,DEMO-052]",
    );
  }
  for (const t of actorFilterTasks) {
    const actors = [...new Set(t.history.map((entry) => entry.actor ?? "anonymous"))];
    lines.push(`  ${t.id}: state ${t.state}, actors ${actors.join(", ")}`);
  }
  lines.push(
    `  tasksByActor([${actorFilterTasks.map((t) => t.id).join(", ")}], "moderator"): ${actorFilterModerator.map((t) => t.id).join(", ")} (${actorFilterModerator.length} tasks)`,
  );
  lines.push(
    `  tasksByActor([${actorFilterTasks.map((t) => t.id).join(", ")}], "contributor"): ${actorFilterContributor.map((t) => t.id).join(", ")} (${actorFilterContributor.length} task)`,
  );
  lines.push(
    `  contrast: tasksByState([${actorFilterTasks.map((t) => t.id).join(", ")}], "OPEN"): ${actorFilterOpenState.map((t) => t.id).join(", ")} (${actorFilterOpenState.length} tasks) — the two slices are orthogonal: DEMO-052 is OPEN but anonymous so no actor filter claims it, DEMO-051 and DEMO-053 are ACCEPTED yet moderator-touched, and DEMO-053 matches once despite two moderator entries`,
  );
  lines.push(
    "  filtering is pure: no task was dispatched or mutated by either filter",
  );

  // Event-filter branch: the same batch shape sliced by what
  // happened to a task, not by who touched it or what state it
  // sits in. Four more tasks under fixed-literal timestamps
  // (2026-03-22, no network, no randomness, no wall clock).
  // Hand-written expectations:
  //   DEMO-086 PUBLISHes, is ACCEPTed, CAPTUREs, SUBMITs,
  //     is BEGIN_REVIEWed, REJECTed, then DISPUTEs — DISPUTED,
  //     the only task whose history carries DISPUTE.
  //   DEMO-087 goes through the reject -> resubmit loop twice:
  //     PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW,
  //     REJECT, RESUBMIT, SUBMIT, BEGIN_REVIEW, REJECT,
  //     RESUBMIT — back in CAPTURING with two RESUBMIT entries,
  //     yet it matches the RESUBMIT filter exactly once.
  //   DEMO-088 PUBLISHes then EXPIREs — EXPIRED, the only task
  //     whose history carries EXPIRE.
  //   DEMO-089 is never dispatched — a fresh DRAFT task with no
  //     history at all, which no event can match.
  // So `tasksByEvent(batch, "DISPUTE")` is DEMO-086,
  // `tasksByEvent(batch, "RESUBMIT")` is DEMO-087, and
  // `tasksByEvent(batch, "EXPIRE")` is DEMO-088 — and all three
  // calls are pure: no filter dispatches or mutates.
  lines.push("", "Event-filter branch (tasksByEvent over four more tasks, audit history vs state):");
  const eventDisputedTask = driveActorTask("DEMO-086", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-22T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-22T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-22T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-22T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-22T09:20:00.000Z" },
    { event: "REJECT", actor: "reviewer", at: "2026-03-22T09:25:00.000Z" },
    { event: "DISPUTE", actor: "contributor", at: "2026-03-22T09:30:00.000Z" },
  ]);
  const eventResubmittedTask = driveActorTask("DEMO-087", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-22T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-22T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-22T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-22T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-22T09:20:00.000Z" },
    { event: "REJECT", actor: "reviewer", at: "2026-03-22T09:25:00.000Z" },
    { event: "RESUBMIT", actor: "contributor", at: "2026-03-22T09:30:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-22T09:35:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-22T09:40:00.000Z" },
    { event: "REJECT", actor: "reviewer", at: "2026-03-22T09:45:00.000Z" },
    { event: "RESUBMIT", actor: "contributor", at: "2026-03-22T09:50:00.000Z" },
  ]);
  const eventExpiredTask = driveActorTask("DEMO-088", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-22T09:00:00.000Z" },
    { event: "EXPIRE", actor: "system", at: "2026-03-22T09:05:00.000Z" },
  ]);
  const eventFreshTask = new TaskLifecycle("DEMO-089");
  lines.push(`Task ${eventFreshTask.id}: ${eventFreshTask.state}`);
  const eventFilterTasks = [
    eventDisputedTask,
    eventResubmittedTask,
    eventExpiredTask,
    eventFreshTask,
  ];
  const eventFilterDisputed = tasksByEvent(eventFilterTasks, "DISPUTE");
  const eventFilterResubmitted = tasksByEvent(eventFilterTasks, "RESUBMIT");
  const eventFilterExpired = tasksByEvent(eventFilterTasks, "EXPIRE");
  if (
    eventFilterDisputed.map((t) => t.id).join(",") !== "DEMO-086" ||
    eventFilterResubmitted.map((t) => t.id).join(",") !== "DEMO-087" ||
    eventFilterExpired.map((t) => t.id).join(",") !== "DEMO-088"
  ) {
    throw new Error(
      "demo event-filter segment broken: expected DISPUTE [DEMO-086], RESUBMIT [DEMO-087], EXPIRE [DEMO-088]",
    );
  }
  for (const t of eventFilterTasks) {
    const events = [...new Set(t.history.map((entry) => entry.event))];
    lines.push(
      `  ${t.id}: state ${t.state}, events ${events.length === 0 ? "none" : events.join(", ")}`,
    );
  }
  lines.push(
    `  tasksByEvent([${eventFilterTasks.map((t) => t.id).join(", ")}], "DISPUTE"): ${eventFilterDisputed.map((t) => t.id).join(", ")} (${eventFilterDisputed.length} task)`,
  );
  lines.push(
    `  tasksByEvent([${eventFilterTasks.map((t) => t.id).join(", ")}], "RESUBMIT"): ${eventFilterResubmitted.map((t) => t.id).join(", ")} (${eventFilterResubmitted.length} task)`,
  );
  lines.push(
    `  tasksByEvent([${eventFilterTasks.map((t) => t.id).join(", ")}], "EXPIRE"): ${eventFilterExpired.map((t) => t.id).join(", ")} (${eventFilterExpired.length} task)`,
  );
  lines.push(
    "  contrast: the event slice cuts across states — DEMO-086 is DISPUTED, DEMO-087 is CAPTURING after its second resubmit, DEMO-088 is EXPIRED, and DEMO-089 has no history, so no state filter could reproduce any of the three slices",
  );
  lines.push(
    "  filtering is pure: no task was dispatched or mutated by any filter",
  );

  // Payout-reference reverse-lookup branch: the finance pass
  // screens for missing evidence, but the reverse question —
  // "which tasks settled under this transfer?" — needs the same
  // evidence rule in the other direction. Six more tasks under
  // fixed-literal timestamps (2026-03-21, no network, no
  // randomness, no wall clock):
  //   DEMO-077 settles under payoutRef "xfer-88f2".
  //   DEMO-078 settles under the same "xfer-88f2" — one transfer,
  //     two settlements, both must match.
  //   DEMO-079 settles under a different ref "xfer-99g3".
  //   DEMO-080 settles with no payoutRef at all.
  //   DEMO-081 stops at PAYOUT_PENDING: its REQUEST_PAYOUT names
  //     "xfer-88f2", but the request is not the settlement, so the
  //     reverse lookup must not claim it.
  //   DEMO-082 is never dispatched — a fresh DRAFT task with no
  //     history at all, which no reference can match.
  // So `tasksByPayoutRef(batch, "xfer-88f2")` is DEMO-077, DEMO-078
  // and `tasksByPayoutRef(batch, "xfer-99g3")` is DEMO-079 alone —
  // and both calls are pure: neither filter dispatches or mutates.
  const payoutRefPaid = (
    id: string,
    payoutRef: string | undefined,
  ): TaskLifecycle =>
    drivePaidTask(id, [
      { event: "PUBLISH", actor: "researcher", at: "2026-03-21T09:00:00.000Z" },
      { event: "ACCEPT", actor: "contributor", at: "2026-03-21T09:05:00.000Z" },
      { event: "START_CAPTURE", actor: "contributor", at: "2026-03-21T09:10:00.000Z" },
      { event: "SUBMIT", actor: "contributor", at: "2026-03-21T09:15:00.000Z" },
      { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-21T09:20:00.000Z" },
      { event: "APPROVE", actor: "reviewer", at: "2026-03-21T09:25:00.000Z" },
      { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-21T09:30:00.000Z" },
      {
        event: "PAYOUT_COMPLETE",
        actor: "system",
        at: "2026-03-21T09:35:00.000Z",
        ...(payoutRef === undefined ? {} : { payoutRef }),
      },
    ]);
  lines.push("", "Payout-reference reverse-lookup branch (tasksByPayoutRef over six more tasks, settlement evidence vs request):");
  const payoutRefTaskA = payoutRefPaid("DEMO-077", "xfer-88f2");
  const payoutRefTaskB = payoutRefPaid("DEMO-078", "xfer-88f2");
  const payoutRefTaskC = payoutRefPaid("DEMO-079", "xfer-99g3");
  const payoutRefTaskD = payoutRefPaid("DEMO-080", undefined);
  const payoutRefTaskE = drivePaidTask("DEMO-081", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-21T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-21T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-21T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-21T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-21T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-21T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-21T09:30:00.000Z", payoutRef: "xfer-88f2" },
  ]);
  const payoutRefTaskF = new TaskLifecycle("DEMO-082");
  const payoutRefTasks = [
    payoutRefTaskA,
    payoutRefTaskB,
    payoutRefTaskC,
    payoutRefTaskD,
    payoutRefTaskE,
    payoutRefTaskF,
  ];
  const payoutRefFound = tasksByPayoutRef(payoutRefTasks, "xfer-88f2");
  const payoutRefOtherFound = tasksByPayoutRef(payoutRefTasks, "xfer-99g3");
  if (
    payoutRefFound.map((t) => t.id).join(",") !== "DEMO-077,DEMO-078" ||
    payoutRefOtherFound.map((t) => t.id).join(",") !== "DEMO-079"
  ) {
    throw new Error(
      "demo payout-reference reverse-lookup segment broken: expected xfer-88f2 [DEMO-077,DEMO-078], xfer-99g3 [DEMO-079]",
    );
  }
  for (const t of payoutRefTasks) {
    const completionRef =
      t.history.find((entry) => entry.event === "PAYOUT_COMPLETE")?.payoutRef ??
      "none";
    const requestRef =
      t.history.find((entry) => entry.event === "REQUEST_PAYOUT")?.payoutRef;
    const suffix =
      t.id === "DEMO-081"
        ? ` (REQUEST_PAYOUT names ${requestRef}, but the request is not the settlement)`
        : t.id === "DEMO-082"
          ? " (no history at all)"
          : "";
    lines.push(
      `  ${t.id}: state ${t.state}, PAYOUT_COMPLETE payoutRef ${completionRef}${suffix}`,
    );
  }
  lines.push(
    `  tasksByPayoutRef([${payoutRefTasks.map((t) => t.id).join(", ")}], "xfer-88f2"): ${payoutRefFound.map((t) => t.id).join(", ")} (${payoutRefFound.length} tasks)`,
  );
  lines.push(
    `  tasksByPayoutRef([${payoutRefTasks.map((t) => t.id).join(", ")}], "xfer-99g3"): ${payoutRefOtherFound.map((t) => t.id).join(", ")} (${payoutRefOtherFound.length} task)`,
  );
  lines.push(
    "  contrast: only a PAYOUT_COMPLETE entry counts — DEMO-080 settled ref-less, DEMO-081 only names xfer-88f2 on its REQUEST_PAYOUT, and DEMO-082 has no history, so none of the three matches either lookup",
  );
  lines.push(
    "  reverse lookup is pure: no task was dispatched or mutated by either call",
  );

  // Combined-filter branch: the four single-axis selectors above
  // each answer one question; a board usually asks all four at
  // once — "the tasks this reviewer rejected that are back in
  // review". Chaining the single-axis filters and intersecting
  // re-scans every history per filter; `tasksByFilters` does the
  // same intersection in one pass. Six more tasks under
  // fixed-literal timestamps (2026-03-23, no network, no
  // randomness, no wall clock), the same mixed batch shape as the
  // `tasksByFilters` tests:
  //   DEMO-090 is plain IN_REVIEW: the reviewer BEGIN_REVIEWed
  //     it, but it was never rejected.
  //   DEMO-091 was REJECTed by the reviewer and DISPUTEd by the
  //     moderator — the right actor and event, the wrong state.
  //   DEMO-092 went through a full dispute round and is back in
  //     IN_REVIEW: REJECTed by the reviewer, DISPUTEd by the
  //     moderator, arbitrated back to REJECTED, resubmitted and
  //     re-reviewed — the only task matching all three conditions.
  //   DEMO-093 settles under payoutRef "xfer-88f2" (PAID).
  //   DEMO-094 settles under payoutRef "xfer-99g3" (PAID).
  //   DEMO-095 is never dispatched — a fresh DRAFT task with no
  //     history at all, which no condition can match.
  // So `tasksByFilters(batch, { state: "IN_REVIEW", actor:
  // "reviewer", event: "REJECT" })` is DEMO-092 alone, while
  // dropping the event condition widens the slice to DEMO-090
  // and DEMO-092 — each condition narrows, and all four calls
  // are pure: no filter dispatches or mutates.
  lines.push("", "Combined-filter branch (tasksByFilters over six more tasks, one pass, all four axes):");
  const combinedPlainReviewTask = driveActorTask("DEMO-090", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-23T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-23T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-23T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-23T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-23T09:20:00.000Z" },
  ]);
  const combinedDisputedTask = driveActorTask("DEMO-091", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-23T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-23T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-23T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-23T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-23T09:20:00.000Z" },
    { event: "REJECT", actor: "reviewer", at: "2026-03-23T09:25:00.000Z" },
    { event: "DISPUTE", actor: "moderator", at: "2026-03-23T09:30:00.000Z" },
  ]);
  const combinedReviewedRejectedTask = driveActorTask("DEMO-092", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-23T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-23T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-23T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-23T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-23T09:20:00.000Z" },
    { event: "REJECT", actor: "reviewer", at: "2026-03-23T09:25:00.000Z" },
    { event: "DISPUTE", actor: "moderator", at: "2026-03-23T09:30:00.000Z" },
    { event: "ARBITRATE_REJECT", actor: "moderator", at: "2026-03-23T09:35:00.000Z" },
    { event: "RESUBMIT", actor: "contributor", at: "2026-03-23T09:40:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-23T09:45:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-23T09:50:00.000Z" },
  ]);
  const combinedPaidTaskA = drivePaidTask("DEMO-093", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-23T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-23T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-23T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-23T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-23T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-23T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-23T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-23T09:35:00.000Z", payoutRef: "xfer-88f2" },
  ]);
  const combinedPaidTaskB = drivePaidTask("DEMO-094", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-23T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-23T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-23T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-23T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-23T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-23T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-23T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-23T09:35:00.000Z", payoutRef: "xfer-99g3" },
  ]);
  const combinedFreshTask = new TaskLifecycle("DEMO-095");
  lines.push(`Task ${combinedFreshTask.id}: ${combinedFreshTask.state}`);
  const combinedFilterTasks = [
    combinedPlainReviewTask,
    combinedDisputedTask,
    combinedReviewedRejectedTask,
    combinedPaidTaskA,
    combinedPaidTaskB,
    combinedFreshTask,
  ];
  const combinedFilterReviewedRejected = tasksByFilters(combinedFilterTasks, {
    state: "IN_REVIEW",
    actor: "reviewer",
    event: "REJECT",
  });
  const combinedFilterReviewed = tasksByFilters(combinedFilterTasks, {
    state: "IN_REVIEW",
    actor: "reviewer",
  });
  if (
    combinedFilterReviewedRejected.map((t) => t.id).join(",") !== "DEMO-092" ||
    combinedFilterReviewed.map((t) => t.id).join(",") !== "DEMO-090,DEMO-092"
  ) {
    throw new Error(
      "demo combined-filter segment broken: expected reviewer+IN_REVIEW+REJECT [DEMO-092], reviewer+IN_REVIEW [DEMO-090,DEMO-092]",
    );
  }
  for (const t of combinedFilterTasks) {
    const actors = [...new Set(t.history.map((entry) => entry.actor ?? "anonymous"))];
    const events = [...new Set(t.history.map((entry) => entry.event))];
    lines.push(
      `  ${t.id}: state ${t.state}, actors ${actors.length === 0 ? "none" : actors.join(", ")}, events ${events.length === 0 ? "none" : events.join(", ")}`,
    );
  }
  lines.push(
    `  tasksByFilters([${combinedFilterTasks.map((t) => t.id).join(", ")}], { state: "IN_REVIEW", actor: "reviewer", event: "REJECT" }): ${combinedFilterReviewedRejected.map((t) => t.id).join(", ")} (${combinedFilterReviewedRejected.length} task)`,
  );
  lines.push(
    `  tasksByFilters([${combinedFilterTasks.map((t) => t.id).join(", ")}], { state: "IN_REVIEW", actor: "reviewer" }): ${combinedFilterReviewed.map((t) => t.id).join(", ")} (${combinedFilterReviewed.length} tasks)`,
  );
  lines.push(
    "  contrast: each condition narrows the slice — DEMO-090 is IN_REVIEW and reviewer-touched but was never rejected, DEMO-091 was rejected by the reviewer yet sits DISPUTED, DEMO-093 and DEMO-094 are PAID, and DEMO-095 has no history, so only DEMO-092 survives all three conditions; dropping the REJECT condition widens the hit list to DEMO-090 and DEMO-092",
  );
  lines.push(
    "  filtering is pure: no task was dispatched or mutated by either call",
  );

  // State visit budget branch: `maxVisitsByState` caps how many
  // times a task may ENTER each listed state — total visits, not
  // re-entries on top of the first visit. The count is derived
  // from the history (initial visit plus one per entry landing
  // there), so a CAPTURING budget of 2 is already half spent by
  // the first pass through CAPTURING on the way to REJECTED. Two
  // fixed tasks on 2026-03-22 (no network, no randomness, no wall
  // clock):
  //   DEMO-083 carries maxVisitsByState { CAPTURING: 2 }: driven
  //     to REJECTED (CAPTURING visited 1 of 2), one RESUBMIT
  //     round back through CAPTURING (2 of 2), then a second
  //     RESUBMIT is rejected with the pinned budget error and
  //     leaves state and history untouched.
  //   DEMO-084 carries no budget: the same two RESUBMIT rounds
  //     both pass, showing the unlimited default.
  const VISIT_BUDGET_CAP = 2;
  const visitBudgetTask = new TaskLifecycle("DEMO-083", {
    maxVisitsByState: { CAPTURING: VISIT_BUDGET_CAP },
  });
  lines.push(
    "",
    "State visit budget branch (maxVisitsByState caps re-entries into a state — the budget counts total visits, not re-entries):",
  );
  lines.push(`Task ${visitBudgetTask.id}: ${visitBudgetTask.state}`);
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-22T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-22T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-22T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-22T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-22T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-03-22T09:25:00.000Z"],
  ] as const) {
    const from = visitBudgetTask.state;
    const to = visitBudgetTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  // One RESUBMIT round inside the budget: REJECTED -> CAPTURING
  // is the second CAPTURING visit (2 of 2), then SUBMIT ->
  // BEGIN_REVIEW -> REJECT back to REJECTED.
  for (const [event, actor, at] of [
    ["RESUBMIT", "contributor", "2026-03-22T10:00:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-22T10:05:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-22T10:10:00.000Z"],
    ["REJECT", "reviewer", "2026-03-22T10:15:00.000Z"],
  ] as const) {
    const from = visitBudgetTask.state;
    const to = visitBudgetTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  lines.push(
    `  CAPTURING visits: 2 of 2 used (demo sets maxVisitsByState: { CAPTURING: ${VISIT_BUDGET_CAP} }; the first pass spent 1, this RESUBMIT round spent the second)`,
  );
  // The second RESUBMIT would re-enter CAPTURING a third time:
  // the budget is spent, so dispatch throws the pinned error and
  // appends nothing.
  let visitBudgetError = "";
  let visitBudgetRejected = false;
  try {
    visitBudgetTask.dispatch("RESUBMIT", {
      actor: "contributor",
      at: "2026-03-22T11:00:00.000Z",
    });
  } catch (err) {
    visitBudgetRejected = true;
    visitBudgetError = err instanceof Error ? err.message : String(err);
  }
  if (!visitBudgetRejected) {
    throw new Error(
      "demo fixture broken: second RESUBMIT past the visit budget was expected to throw",
    );
  }
  const expectedVisitBudgetError = `state visit budget exhausted: CAPTURING already visited ${VISIT_BUDGET_CAP} of ${VISIT_BUDGET_CAP} times`;
  if (visitBudgetError !== expectedVisitBudgetError) {
    throw new Error(
      `demo fixture broken: second RESUBMIT rejected with unexpected message: ${visitBudgetError}`,
    );
  }
  const visitBudgetStateAfterReject = visitBudgetTask.state;
  const visitBudgetHistoryLengthAfterReject = visitBudgetTask.history.length;
  if (
    visitBudgetStateAfterReject !== "REJECTED" ||
    visitBudgetHistoryLengthAfterReject !== 10
  ) {
    throw new Error(
      `demo fixture broken: visit-budget rejection left the task at ${visitBudgetStateAfterReject} with ${visitBudgetHistoryLengthAfterReject} history entries (expected REJECTED, 10)`,
    );
  }
  lines.push(
    `  second RESUBMIT -> rejected: "${visitBudgetError}"; state after rejection: ${visitBudgetStateAfterReject}, history entries: ${visitBudgetHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
  );
  // The same two RESUBMIT rounds without a budget both pass: the
  // library default is unlimited, so the cap above is a demo
  // policy choice, not a built-in limit.
  const visitBudgetDefaultTask = new TaskLifecycle("DEMO-084");
  lines.push(`Task ${visitBudgetDefaultTask.id}: ${visitBudgetDefaultTask.state}`);
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-22T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-22T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-22T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-22T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-22T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-03-22T09:25:00.000Z"],
    ["RESUBMIT", "contributor", "2026-03-22T10:00:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-22T10:05:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-22T10:10:00.000Z"],
    ["REJECT", "reviewer", "2026-03-22T10:15:00.000Z"],
    ["RESUBMIT", "contributor", "2026-03-22T11:00:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-22T11:05:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-22T11:10:00.000Z"],
    ["REJECT", "reviewer", "2026-03-22T11:15:00.000Z"],
  ] as const) {
    const from = visitBudgetDefaultTask.state;
    const to = visitBudgetDefaultTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const visitBudgetDefaultResubmitRounds = 2;
  if (
    visitBudgetDefaultTask.state !== "REJECTED" ||
    visitBudgetDefaultTask.history.length !== 14
  ) {
    throw new Error(
      `demo fixture broken: default (unbudgeted) task ended at ${visitBudgetDefaultTask.state} with ${visitBudgetDefaultTask.history.length} history entries (expected REJECTED, 14)`,
    );
  }
  lines.push(
    `  default task ${visitBudgetDefaultTask.id} (no maxVisitsByState — the library default is unlimited): ${visitBudgetDefaultResubmitRounds} RESUBMIT rounds both pass, state ${visitBudgetDefaultTask.state}, history entries: ${visitBudgetDefaultTask.history.length}`,
  );

  // Budget-remaining read-only API branch: the three budgets
  // above (maxResubmits / maxDisputes / maxVisitsByState) each
  // have a read-only remaining value — `remainingResubmits` /
  // `remainingDisputes` getters and `remainingVisits(state)` —
  // derived from the same history-derived counts the budget
  // checks read, so the numbers can never drift from the
  // budget-exhausted errors: 0 here means the next dispatch of
  // that kind is rejected, and the error names the same used and
  // budget numbers. One fixed task on 2026-03-23 (no network,
  // no randomness, no wall clock):
  //   DEMO-100 carries maxResubmits 1 + maxDisputes 1 +
  //     maxVisitsByState { CAPTURING: 2 }: the three remaining
  //     values start at 1 / 1 / 2, step to 0 / 1 / 0 after one
  //     RESUBMIT round (the CAPTURING second visit is spent),
  //     and to 0 / 0 / 0 after one DISPUTE round; a second
  //     RESUBMIT / DISPUTE is then rejected with the pinned
  //     budget error naming the same numbers.
  //   DEMO-101 carries no budget: the same drive to REJECTED
  //     still reads Infinity for all three — unlimited is not
  //     uncounted, the used counts still step.
  const remainingBudgetTask = new TaskLifecycle("DEMO-100", {
    maxResubmits: 1,
    maxDisputes: 1,
    maxVisitsByState: { CAPTURING: 2 },
  });
  const readRemainingBudget = (t: TaskLifecycle): RemainingBudgetReadings => ({
    resubmits: t.remainingResubmits,
    disputes: t.remainingDisputes,
    capturingVisits: t.remainingVisits("CAPTURING"),
  });
  const remainingBudgetInitial = readRemainingBudget(remainingBudgetTask);
  if (
    remainingBudgetInitial.resubmits !== 1 ||
    remainingBudgetInitial.disputes !== 1 ||
    remainingBudgetInitial.capturingVisits !== 2
  ) {
    throw new Error(
      `demo fixture broken: budget-remaining task starts at ${remainingBudgetInitial.resubmits}/${remainingBudgetInitial.disputes}/${remainingBudgetInitial.capturingVisits} (expected 1/1/2)`,
    );
  }
  lines.push(
    "",
    "Budget-remaining read-only API branch (remainingResubmits / remainingDisputes / remainingVisits(state) — the read side of the three budgets):",
    `Task ${remainingBudgetTask.id}: ${remainingBudgetTask.state}`,
    `  remaining at construction: resubmits ${remainingBudgetInitial.resubmits}, disputes ${remainingBudgetInitial.disputes}, CAPTURING visits ${remainingBudgetInitial.capturingVisits} (budgets: maxResubmits 1, maxDisputes 1, maxVisitsByState { CAPTURING: 2 })`,
  );
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-23T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-23T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-23T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-23T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-23T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-03-23T09:25:00.000Z"],
  ] as const) {
    const from = remainingBudgetTask.state;
    const to = remainingBudgetTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const remainingBudgetInRejected = readRemainingBudget(remainingBudgetTask);
  if (
    remainingBudgetInRejected.resubmits !== 1 ||
    remainingBudgetInRejected.disputes !== 1 ||
    remainingBudgetInRejected.capturingVisits !== 1
  ) {
    throw new Error(
      `demo fixture broken: budget-remaining task in REJECTED reads ${remainingBudgetInRejected.resubmits}/${remainingBudgetInRejected.disputes}/${remainingBudgetInRejected.capturingVisits} (expected 1/1/1 — the first pass spent 1 of the 2 CAPTURING visits)`,
    );
  }
  lines.push(
    `  remaining in REJECTED: resubmits ${remainingBudgetInRejected.resubmits}, disputes ${remainingBudgetInRejected.disputes}, CAPTURING visits ${remainingBudgetInRejected.capturingVisits} (the first pass spent 1 of the 2 CAPTURING visits)`,
  );
  // One RESUBMIT round inside the resubmit budget: REJECTED ->
  // CAPTURING is the second CAPTURING visit (2 of 2), then
  // SUBMIT -> BEGIN_REVIEW -> REJECT back to REJECTED. The
  // resubmit budget and the CAPTURING visit budget are spent by
  // the same round, so both readings hit 0 together.
  for (const [event, actor, at] of [
    ["RESUBMIT", "contributor", "2026-03-23T10:00:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-23T10:05:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-23T10:10:00.000Z"],
    ["REJECT", "reviewer", "2026-03-23T10:15:00.000Z"],
  ] as const) {
    const from = remainingBudgetTask.state;
    const to = remainingBudgetTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const remainingBudgetAfterResubmit = readRemainingBudget(remainingBudgetTask);
  if (
    remainingBudgetAfterResubmit.resubmits !== 0 ||
    remainingBudgetAfterResubmit.disputes !== 1 ||
    remainingBudgetAfterResubmit.capturingVisits !== 0 ||
    remainingBudgetTask.visitCount("CAPTURING") !== 2
  ) {
    throw new Error(
      `demo fixture broken: budget-remaining task after one RESUBMIT round reads ${remainingBudgetAfterResubmit.resubmits}/${remainingBudgetAfterResubmit.disputes}/${remainingBudgetAfterResubmit.capturingVisits} with ${remainingBudgetTask.visitCount("CAPTURING")} CAPTURING visits (expected 0/1/0 with 2 visits — the round spent the resubmit budget and the second CAPTURING visit together)`,
    );
  }
  lines.push(
    `  remaining after one RESUBMIT round: resubmits ${remainingBudgetAfterResubmit.resubmits}, disputes ${remainingBudgetAfterResubmit.disputes}, CAPTURING visits ${remainingBudgetAfterResubmit.capturingVisits} (CAPTURING visits used: ${remainingBudgetTask.visitCount("CAPTURING")} of 2 — the same numbers the visit-budget rejection above names)`,
  );
  // The second RESUBMIT is rejected by the spent resubmit
  // budget — the error names the same used/budget numbers the
  // remaining reading just reported (1 of 1 used, 0 left).
  let remainingBudgetResubmitError = "";
  try {
    remainingBudgetTask.dispatch("RESUBMIT", {
      actor: "contributor",
      at: "2026-03-23T11:00:00.000Z",
    });
  } catch (err) {
    remainingBudgetResubmitError =
      err instanceof Error ? err.message : String(err);
  }
  if (
    remainingBudgetResubmitError !==
    "resubmit budget exhausted: 1 of 1 RESUBMITs already used"
  ) {
    throw new Error(
      `demo fixture broken: second RESUBMIT rejected with unexpected message: ${remainingBudgetResubmitError}`,
    );
  }
  const remainingBudgetStateAfterResubmitReject = remainingBudgetTask.state;
  const remainingBudgetHistoryLengthAfterResubmitReject =
    remainingBudgetTask.history.length;
  if (
    remainingBudgetStateAfterResubmitReject !== "REJECTED" ||
    remainingBudgetHistoryLengthAfterResubmitReject !== 10
  ) {
    throw new Error(
      `demo fixture broken: resubmit-budget rejection left the task at ${remainingBudgetStateAfterResubmitReject} with ${remainingBudgetHistoryLengthAfterResubmitReject} history entries (expected REJECTED, 10)`,
    );
  }
  lines.push(
    `  second RESUBMIT -> rejected: "${remainingBudgetResubmitError}"; state after rejection: ${remainingBudgetStateAfterResubmitReject}, history entries: ${remainingBudgetHistoryLengthAfterResubmitReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
  );
  // One DISPUTE round from REJECTED: DISPUTE -> DISPUTED, then
  // ARBITRATE_REJECT back to REJECTED. Only the dispute budget
  // moves; the resubmit and visit readings stay at 0.
  for (const [event, actor, at] of [
    ["DISPUTE", "contributor", "2026-03-23T12:00:00.000Z"],
    ["ARBITRATE_REJECT", "moderator", "2026-03-23T12:05:00.000Z"],
  ] as const) {
    const from = remainingBudgetTask.state;
    const to = remainingBudgetTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const remainingBudgetAfterDispute = readRemainingBudget(remainingBudgetTask);
  if (
    remainingBudgetAfterDispute.resubmits !== 0 ||
    remainingBudgetAfterDispute.disputes !== 0 ||
    remainingBudgetAfterDispute.capturingVisits !== 0
  ) {
    throw new Error(
      `demo fixture broken: budget-remaining task after one DISPUTE round reads ${remainingBudgetAfterDispute.resubmits}/${remainingBudgetAfterDispute.disputes}/${remainingBudgetAfterDispute.capturingVisits} (expected 0/0/0)`,
    );
  }
  lines.push(
    `  remaining after one DISPUTE round: resubmits ${remainingBudgetAfterDispute.resubmits}, disputes ${remainingBudgetAfterDispute.disputes}, CAPTURING visits ${remainingBudgetAfterDispute.capturingVisits} (appeal rejected — back in REJECTED, the other two budgets untouched)`,
  );
  // The second DISPUTE is rejected by the spent dispute budget,
  // naming the same 1-of-1 numbers the reading just reported.
  let remainingBudgetDisputeError = "";
  try {
    remainingBudgetTask.dispatch("DISPUTE", {
      actor: "contributor",
      at: "2026-03-23T13:00:00.000Z",
    });
  } catch (err) {
    remainingBudgetDisputeError =
      err instanceof Error ? err.message : String(err);
  }
  if (
    remainingBudgetDisputeError !==
    "dispute budget exhausted: 1 of 1 DISPUTEs already used"
  ) {
    throw new Error(
      `demo fixture broken: second DISPUTE rejected with unexpected message: ${remainingBudgetDisputeError}`,
    );
  }
  const remainingBudgetStateAfterDisputeReject = remainingBudgetTask.state;
  const remainingBudgetHistoryLengthAfterDisputeReject =
    remainingBudgetTask.history.length;
  if (
    remainingBudgetStateAfterDisputeReject !== "REJECTED" ||
    remainingBudgetHistoryLengthAfterDisputeReject !== 12
  ) {
    throw new Error(
      `demo fixture broken: dispute-budget rejection left the task at ${remainingBudgetStateAfterDisputeReject} with ${remainingBudgetHistoryLengthAfterDisputeReject} history entries (expected REJECTED, 12)`,
    );
  }
  lines.push(
    `  second DISPUTE -> rejected: "${remainingBudgetDisputeError}"; state after rejection: ${remainingBudgetStateAfterDisputeReject}, history entries: ${remainingBudgetHistoryLengthAfterDisputeReject} (nothing was appended)`,
  );
  // The unbudgeted control: the same drive to REJECTED with no
  // budgets configured still reads Infinity for all three —
  // unlimited is not uncounted (the used counts still step), so
  // a watchdog can read "left" without branching on whether a
  // budget was configured at all.
  const remainingBudgetDefaultTask = new TaskLifecycle("DEMO-101");
  lines.push(`Task ${remainingBudgetDefaultTask.id}: ${remainingBudgetDefaultTask.state}`);
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-23T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-23T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-23T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-23T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-23T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-03-23T09:25:00.000Z"],
  ] as const) {
    const from = remainingBudgetDefaultTask.state;
    const to = remainingBudgetDefaultTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const remainingBudgetDefaultReadings = readRemainingBudget(
    remainingBudgetDefaultTask,
  );
  if (
    remainingBudgetDefaultReadings.resubmits !== Infinity ||
    remainingBudgetDefaultReadings.disputes !== Infinity ||
    remainingBudgetDefaultReadings.capturingVisits !== Infinity
  ) {
    throw new Error(
      `demo fixture broken: unbudgeted task in REJECTED reads ${remainingBudgetDefaultReadings.resubmits}/${remainingBudgetDefaultReadings.disputes}/${remainingBudgetDefaultReadings.capturingVisits} (expected Infinity/Infinity/Infinity)`,
    );
  }
  lines.push(
    `  default task ${remainingBudgetDefaultTask.id} (no maxResubmits / maxDisputes / maxVisitsByState — the library defaults are unlimited): remaining resubmits ${remainingBudgetDefaultReadings.resubmits}, disputes ${remainingBudgetDefaultReadings.disputes}, CAPTURING visits ${remainingBudgetDefaultReadings.capturingVisits}`,
  );

  // The budget-used read-only API branch: the used side of the
  // same three budgets — `resubmitCount` / `disputeCount` /
  // `visitCount(state)` — read from the same history-derived
  // counts the budget checks read, so used + remaining always
  // equals the configured budget and a watchdog can ask "how
  // much is spent" before dispatching instead of waiting for
  // the budget-exhausted error. Same fixed task shape as the
  // remaining branch above (2026-03-23, no network, no
  // randomness, no wall clock):
  //   DEMO-102 carries maxResubmits 1 + maxDisputes 1 +
  //     maxVisitsByState { CAPTURING: 2 }: the three used
  //     values start at 0 / 0 / 0, step to 0 / 0 / 1 in
  //     REJECTED after the first pass (the CAPTURING visit),
  //     to 1 / 0 / 2 after one RESUBMIT round — where the
  //     cross-check pins used + remaining = budget on all
  //     three (1 + 0 = 1, 0 + 1 = 1, 2 + 0 = 2) — and to
  //     1 / 1 / 2 after one DISPUTE round, the dispute count
  //     stepping while the other two stay put.
  //   DEMO-103 carries no budget: the used values read 0 / 0 / 0
  //     at construction and 0 / 0 / 1 after the same drive to
  //     REJECTED — unlimited is not uncounted, the visit
  //     counter still steps, while the remaining values stay
  //     Infinity.
  const budgetUsedTask = new TaskLifecycle("DEMO-102", {
    maxResubmits: 1,
    maxDisputes: 1,
    maxVisitsByState: { CAPTURING: 2 },
  });
  const readBudgetUsed = (t: TaskLifecycle): BudgetUsedReadings => ({
    resubmits: t.resubmitCount,
    disputes: t.disputeCount,
    capturingVisits: t.visitCount("CAPTURING"),
  });
  const budgetUsedInitial = readBudgetUsed(budgetUsedTask);
  if (
    budgetUsedInitial.resubmits !== 0 ||
    budgetUsedInitial.disputes !== 0 ||
    budgetUsedInitial.capturingVisits !== 0
  ) {
    throw new Error(
      `demo fixture broken: budget-used task starts at ${budgetUsedInitial.resubmits}/${budgetUsedInitial.disputes}/${budgetUsedInitial.capturingVisits} (expected 0/0/0)`,
    );
  }
  lines.push(
    "",
    "Budget-used read-only API branch (resubmitCount / disputeCount / visitCount(state) — the used side of the three budgets):",
    `Task ${budgetUsedTask.id}: ${budgetUsedTask.state}`,
    `  used at construction: resubmits ${budgetUsedInitial.resubmits}, disputes ${budgetUsedInitial.disputes}, CAPTURING visits ${budgetUsedInitial.capturingVisits} (budgets: maxResubmits 1, maxDisputes 1, maxVisitsByState { CAPTURING: 2 })`,
  );
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-23T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-23T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-23T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-23T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-23T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-03-23T09:25:00.000Z"],
  ] as const) {
    const from = budgetUsedTask.state;
    const to = budgetUsedTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const budgetUsedInRejected = readBudgetUsed(budgetUsedTask);
  const budgetUsedInRejectedRemaining = readRemainingBudget(budgetUsedTask);
  if (
    budgetUsedInRejected.resubmits !== 0 ||
    budgetUsedInRejected.disputes !== 0 ||
    budgetUsedInRejected.capturingVisits !== 1 ||
    budgetUsedInRejectedRemaining.resubmits !== 1 ||
    budgetUsedInRejectedRemaining.disputes !== 1 ||
    budgetUsedInRejectedRemaining.capturingVisits !== 1
  ) {
    throw new Error(
      `demo fixture broken: budget-used task in REJECTED reads used ${budgetUsedInRejected.resubmits}/${budgetUsedInRejected.disputes}/${budgetUsedInRejected.capturingVisits} with remaining ${budgetUsedInRejectedRemaining.resubmits}/${budgetUsedInRejectedRemaining.disputes}/${budgetUsedInRejectedRemaining.capturingVisits} (expected used 0/0/1 with remaining 1/1/1 — the first pass spent 1 of the 2 CAPTURING visits)`,
    );
  }
  lines.push(
    `  used in REJECTED: resubmits ${budgetUsedInRejected.resubmits}, disputes ${budgetUsedInRejected.disputes}, CAPTURING visits ${budgetUsedInRejected.capturingVisits} (the first pass spent 1 of the 2 CAPTURING visits — remaining reads 1 / 1 / 1, so used + remaining = budget on all three)`,
  );
  // One RESUBMIT round inside the resubmit budget: the resubmit
  // count and the CAPTURING visit count step together, the
  // dispute count stays at 0, and the cross-check pins used +
  // remaining = budget on all three (1 + 0 = 1, 0 + 1 = 1,
  // 2 + 0 = 2).
  for (const [event, actor, at] of [
    ["RESUBMIT", "contributor", "2026-03-23T10:00:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-23T10:05:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-23T10:10:00.000Z"],
    ["REJECT", "reviewer", "2026-03-23T10:15:00.000Z"],
  ] as const) {
    const from = budgetUsedTask.state;
    const to = budgetUsedTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const budgetUsedAfterResubmit = readBudgetUsed(budgetUsedTask);
  const budgetUsedAfterResubmitRemaining = readRemainingBudget(budgetUsedTask);
  if (
    budgetUsedAfterResubmit.resubmits !== 1 ||
    budgetUsedAfterResubmit.disputes !== 0 ||
    budgetUsedAfterResubmit.capturingVisits !== 2 ||
    budgetUsedAfterResubmitRemaining.resubmits !== 0 ||
    budgetUsedAfterResubmitRemaining.disputes !== 1 ||
    budgetUsedAfterResubmitRemaining.capturingVisits !== 0
  ) {
    throw new Error(
      `demo fixture broken: budget-used task after one RESUBMIT round reads used ${budgetUsedAfterResubmit.resubmits}/${budgetUsedAfterResubmit.disputes}/${budgetUsedAfterResubmit.capturingVisits} with remaining ${budgetUsedAfterResubmitRemaining.resubmits}/${budgetUsedAfterResubmitRemaining.disputes}/${budgetUsedAfterResubmitRemaining.capturingVisits} (expected used 1/0/2 with remaining 0/1/0 — the round spent the resubmit budget and the second CAPTURING visit together)`,
    );
  }
  lines.push(
    `  used after one RESUBMIT round: resubmits ${budgetUsedAfterResubmit.resubmits}, disputes ${budgetUsedAfterResubmit.disputes}, CAPTURING visits ${budgetUsedAfterResubmit.capturingVisits} (used 1 + remaining 0 = budget 1; disputes 0 + remaining 1 = budget 1; CAPTURING visits used 2 + remaining 0 = budget 2)`,
  );
  // One DISPUTE round from REJECTED: DISPUTE -> DISPUTED, then
  // ARBITRATE_REJECT back to REJECTED. Only the dispute count
  // steps; the resubmit and visit counts stay put.
  for (const [event, actor, at] of [
    ["DISPUTE", "contributor", "2026-03-23T12:00:00.000Z"],
    ["ARBITRATE_REJECT", "moderator", "2026-03-23T12:05:00.000Z"],
  ] as const) {
    const from = budgetUsedTask.state;
    const to = budgetUsedTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const budgetUsedAfterDispute = readBudgetUsed(budgetUsedTask);
  if (
    budgetUsedAfterDispute.resubmits !== 1 ||
    budgetUsedAfterDispute.disputes !== 1 ||
    budgetUsedAfterDispute.capturingVisits !== 2
  ) {
    throw new Error(
      `demo fixture broken: budget-used task after one DISPUTE round reads ${budgetUsedAfterDispute.resubmits}/${budgetUsedAfterDispute.disputes}/${budgetUsedAfterDispute.capturingVisits} (expected 1/1/2)`,
    );
  }
  lines.push(
    `  used after one DISPUTE round: resubmits ${budgetUsedAfterDispute.resubmits}, disputes ${budgetUsedAfterDispute.disputes}, CAPTURING visits ${budgetUsedAfterDispute.capturingVisits} (the dispute count stepped — the other two are untouched; remaining reads 0 / 0 / 0)`,
  );
  // The unbudgeted control: the same drive to REJECTED with no
  // budgets configured reads 0 / 0 / 0 at construction and
  // 0 / 0 / 1 afterwards — unlimited is not uncounted (the
  // visit counter still steps), while the remaining values
  // stay Infinity, as the branch above shows.
  const budgetUsedDefaultTask = new TaskLifecycle("DEMO-103");
  const budgetUsedDefaultInitial = readBudgetUsed(budgetUsedDefaultTask);
  if (
    budgetUsedDefaultInitial.resubmits !== 0 ||
    budgetUsedDefaultInitial.disputes !== 0 ||
    budgetUsedDefaultInitial.capturingVisits !== 0
  ) {
    throw new Error(
      `demo fixture broken: unbudgeted task starts at ${budgetUsedDefaultInitial.resubmits}/${budgetUsedDefaultInitial.disputes}/${budgetUsedDefaultInitial.capturingVisits} (expected 0/0/0)`,
    );
  }
  lines.push(
    `Task ${budgetUsedDefaultTask.id}: ${budgetUsedDefaultTask.state}`,
    `  used at construction: resubmits ${budgetUsedDefaultInitial.resubmits}, disputes ${budgetUsedDefaultInitial.disputes}, CAPTURING visits ${budgetUsedDefaultInitial.capturingVisits} (no maxResubmits / maxDisputes / maxVisitsByState — the library defaults are unlimited)`,
  );
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-23T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-23T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-23T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-23T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-23T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-03-23T09:25:00.000Z"],
  ] as const) {
    const from = budgetUsedDefaultTask.state;
    const to = budgetUsedDefaultTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const budgetUsedDefaultReadings = readBudgetUsed(budgetUsedDefaultTask);
  if (
    budgetUsedDefaultReadings.resubmits !== 0 ||
    budgetUsedDefaultReadings.disputes !== 0 ||
    budgetUsedDefaultReadings.capturingVisits !== 1
  ) {
    throw new Error(
      `demo fixture broken: unbudgeted task in REJECTED reads ${budgetUsedDefaultReadings.resubmits}/${budgetUsedDefaultReadings.disputes}/${budgetUsedDefaultReadings.capturingVisits} (expected 0/0/1 — the first pass spent 1 CAPTURING visit, and unlimited is not uncounted)`,
    );
  }
  lines.push(
    `  default task ${budgetUsedDefaultTask.id} (no budget configured): used resubmits ${budgetUsedDefaultReadings.resubmits}, disputes ${budgetUsedDefaultReadings.disputes}, CAPTURING visits ${budgetUsedDefaultReadings.capturingVisits} (unlimited is not uncounted — the visit counter still steps; remaining reads Infinity for all three)`,
  );

  // Stale-task batch execution branch: screening alone does not
  // move anything — this branch is the execution half of the
  // watchdog story, acted out on four more tasks at the SAME fixed
  // now as the screening branch above (2026-03-22T09:00:00.000Z;
  // no network, no randomness, no wall clock). The executor is
  // `actOnStaleTasks()` with its default action (dispatch ABANDON
  // with actor "system") and the fixed execution instant pinned
  // as `at`, so the audit entries carry the fixed instant instead
  // of a wall-clock stamp and the segment stays byte-deterministic.
  // Hand-written expectations under budgets of 7 days for ACCEPTED,
  // CAPTURING and SUBMITTED:
  //   DEMO-010 sits in SUBMITTED since 2026-03-10T09:00:00.000Z —
  //     dwell 12 days, so stale — but SUBMITTED has no ABANDON
  //     edge, so its action fails with
  //     "invalid transition: ABANDON from SUBMITTED" and the task
  //     is left untouched in SUBMITTED. It is placed FIRST in the
  //     batch on purpose: its failure must not block the rest.
  //   DEMO-011 sits in ACCEPTED since 2026-03-05T09:00:00.000Z —
  //     dwell 17 days, so stale — and ABANDON is legal there, so
  //     it lands in ABANDONED.
  //   DEMO-012 sits in CAPTURING since 2026-03-08T09:00:00.000Z —
  //     dwell 14 days, so stale — and ABANDON is legal there too,
  //     so it also lands in ABANDONED.
  //   DEMO-013 sits in ACCEPTED since 2026-03-21T09:00:00.000Z —
  //     dwell 1 day, within budget, so it is not stale: the
  //     executor never attempts it and it produces no result
  //     entry, staying untouched in ACCEPTED.
  // Results therefore read: 3 attempted, 2 acted, 1 failed — one
  // unactionable stale task never blocks the rest of the batch.
  const STALE_ACTION_NOW = STALE_BRANCH_NOW;
  const STALE_ACTION_BUDGETS = {
    ACCEPTED: 7 * DAY_MS,
    CAPTURING: 7 * DAY_MS,
    SUBMITTED: 7 * DAY_MS,
  } as const;
  const driveActionTask = driveStaleTask;
  lines.push("", "Stale-task batch execution branch (actOnStaleTasks over four more tasks):");
  lines.push(
    `  executed at: ${STALE_ACTION_NOW.toISOString()} (fixed now; no wall clock)`,
  );
  lines.push(
    `  budgets: ACCEPTED ${STALE_ACTION_BUDGETS.ACCEPTED} ms (7 days), CAPTURING ${STALE_ACTION_BUDGETS.CAPTURING} ms (7 days), SUBMITTED ${STALE_ACTION_BUDGETS.SUBMITTED} ms (7 days) — action dispatches ABANDON with the fixed execution instant as its audit timestamp`,
  );
  const actionSubmittedTask = driveActionTask("DEMO-010", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-02T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-02T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-02T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-10T09:00:00.000Z" },
  ]);
  const actionAcceptedTask = driveActionTask("DEMO-011", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-01T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-05T09:00:00.000Z" },
  ]);
  const actionCapturingTask = driveActionTask("DEMO-012", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-01T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-01T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-08T09:00:00.000Z" },
  ]);
  const actionFreshTask = driveActionTask("DEMO-013", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-21T08:55:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-21T09:00:00.000Z" },
  ]);
  const staleActionTasks = [
    actionSubmittedTask,
    actionAcceptedTask,
    actionCapturingTask,
    actionFreshTask,
  ];
  const staleActionResults = actOnStaleTasks(
    staleActionTasks,
    undefined,
    STALE_ACTION_BUDGETS,
    STALE_ACTION_NOW,
    STALE_ACTION_NOW,
  );
  for (const r of staleActionResults) {
    lines.push(
      r.acted
        ? `  ${r.task.id}: acted=true -> state ${r.task.state} (ABANDON dispatched; the batch kept going)`
        : `  ${r.task.id}: acted=false error="${r.error}" -> state ${r.task.state} (left untouched — the failure is isolated)`,
    );
  }
  lines.push(
    `  ${actionFreshTask.id}: not stale at the fixed now (dwell 86400000 ms (1 day) within the ACCEPTED budget) -> no result entry, untouched in ${actionFreshTask.state}`,
  );
  const staleActed = staleActionResults.filter((r) => r.acted).length;
  lines.push(
    `  execution: ${staleActionResults.length} attempted, ${staleActed} acted, ${staleActionResults.length - staleActed} failed — one unactionable stale task never blocks the rest of the batch`,
  );

  // SLA watchdog batch execution branch: the execution half of
  // the SLA story at the top of this demo, acted out on three
  // more tasks. The SLA branch near the top only screens
  // (`expiredTasks()` finds DEMO-002) and then expires that one
  // task with a hand-written dispatch loop; the batch executor
  // `expireOverdueTasks()` never appeared in the demo, so a
  // reader could not see screening and execution as two steps,
  // nor what the executor's per-task result entries look like.
  // The executor mutates its inputs, and the original SLA batch
  // is already settled (DEMO-001 is PAID, DEMO-002 is EXPIRED),
  // so this branch rebuilds the batch fresh from the same
  // fixed literals and reuses the very same fixed screening
  // instant (SLA_BRANCH_NOW, 2026-03-06T09:00:00.000Z — no new
  // screening instant, no network, no randomness):
  //   DEMO-014 is a byte-for-byte rebuild of DEMO-002's setup —
  //     PUBLISH 2026-03-01T09:00, ACCEPT 2026-03-01T09:05, SLA
  //     deadline (ACCEPTED) 2026-03-03T09:00 — so overdue at the
  //     fixed now, and EXPIRE is legal from ACCEPTED.
  //   DEMO-015 sits in OPEN since 2026-03-02T09:00 with an OPEN
  //     SLA deadline of 2026-03-04T09:00 — also overdue, and
  //     EXPIRE is legal from OPEN.
  //   DEMO-016 sits in ACCEPTED like DEMO-014 but its deadline
  //     is 2026-03-10T09:00, still ahead of the fixed now — not
  //     overdue, so the executor never attempts it and it
  //     produces no result entry, staying untouched in ACCEPTED.
  // Hand-written expectations: the screening subset is
  // [DEMO-014, DEMO-015]; the executor returns exactly one entry
  // per screened task, both expired=true and now EXPIRED, so the
  // screening subset and the execution's acted set agree.
  // The fixed screening now is also pinned as the executor's `at`,
  // exactly like the stale-action branch pins its execution
  // instant: the EXPIRE audit entries carry SLA_BRANCH_NOW instead
  // of the library-default wall-clock stamp, so the segment — and
  // the whole demo — stays byte-deterministic. (The library default
  // without a pin is still the wall clock; changing that default is
  // a separate backlog item, not this demo segment.) The segment
  // below now prints each successful result's entry citation
  // (seq/event/from/to/at) so a reader can see the audit record
  // without re-reading task.history; the printed `at` is the pinned
  // screening now, so the demo tests pin it as a fixed literal.
  const driveExpireTask = driveStaleTask;
  lines.push("", "SLA watchdog batch execution branch (expireOverdueTasks over a rebuilt SLA batch):");
  lines.push(
    `  executed at: ${SLA_BRANCH_NOW.toISOString()} (the SLA branch's fixed screening now, reused; no new screening instant)`,
  );
  lines.push(
    "  rebuilt batch: the executor mutates its inputs and the original SLA tasks are already settled, so the batch is rebuilt fresh from the same fixed literals (DEMO-014 mirrors DEMO-002's setup exactly)",
  );
  const expireMirrorTask = driveExpireTask("DEMO-014", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-01T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-01T09:05:00.000Z" },
  ]);
  expireMirrorTask.setSlaDeadline("2026-03-03T09:00:00.000Z");
  lines.push(
    `  SLA deadline (ACCEPTED): ${expireMirrorTask.getSlaDeadline("ACCEPTED")}`,
  );
  const expireOpenTask = driveExpireTask("DEMO-015", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-02T09:00:00.000Z" },
  ]);
  expireOpenTask.setSlaDeadline("2026-03-04T09:00:00.000Z", "OPEN");
  lines.push(
    `  SLA deadline (OPEN): ${expireOpenTask.getSlaDeadline("OPEN")}`,
  );
  const expireFreshTask = driveExpireTask("DEMO-016", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-01T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-01T09:05:00.000Z" },
  ]);
  expireFreshTask.setSlaDeadline("2026-03-10T09:00:00.000Z");
  lines.push(
    `  SLA deadline (ACCEPTED): ${expireFreshTask.getSlaDeadline("ACCEPTED")}`,
  );
  const expireExecutionTasks = [
    expireMirrorTask,
    expireOpenTask,
    expireFreshTask,
  ];
  const expireExecutionFound = expiredTasks(
    expireExecutionTasks,
    SLA_BRANCH_NOW,
  );
  lines.push(
    `  expiredTasks([${expireExecutionTasks.map((t) => t.id).join(", ")}], ${SLA_BRANCH_NOW.toISOString()}): ${expireExecutionFound.map((t) => t.id).join(", ")} (${expireExecutionFound.length} overdue)`,
  );
  const expireExecutionResults = expireOverdueTasks(
    expireExecutionTasks,
    SLA_BRANCH_NOW,
    SLA_BRANCH_NOW,
  );
  for (const r of expireExecutionResults) {
    lines.push(
      r.expired
        ? `  ${r.task.id}: expired=true -> state ${r.task.state} (EXPIRE dispatched by the executor)`
        : `  ${r.task.id}: expired=false error="${r.error}" -> state ${r.task.state} (left untouched — the failure is isolated)`,
    );
  }
  // Backlog #616 self-check: a successful result's `entry` must be
  // exactly the task history's last entry (the EXPIRE record just
  // appended, stamped with the pinned screening now — the executor's
  // `at` pin, not the wall clock); a failed result must carry no
  // entry, because a failed dispatch appends nothing. Any drift fails
  // the demo outright, so the printed entry citations below can never
  // disagree with the audit log.
  const expireExecutionEntryRefs: Array<{
    taskId: string;
    entry: TaskHistoryEntry;
  }> = [];
  for (const r of expireExecutionResults) {
    const lastEntry = r.task.history[r.task.history.length - 1]!;
    if (r.expired) {
      if (
        r.entry === undefined ||
        r.entry.seq !== lastEntry.seq ||
        r.entry.event !== "EXPIRE" ||
        r.entry.from !== lastEntry.from ||
        r.entry.to !== lastEntry.to ||
        r.entry.at !== lastEntry.at ||
        r.entry.actor !== "system"
      ) {
        throw new Error(
          `demo fixture broken: expireOverdueTasks entry for ${r.task.id} does not match the task history's last entry`,
        );
      }
      expireExecutionEntryRefs.push({ taskId: r.task.id, entry: r.entry });
    } else if (r.entry !== undefined) {
      throw new Error(
        `demo fixture broken: failed expireOverdueTasks outcome for ${r.task.id} must carry no entry`,
      );
    }
  }
  lines.push(
    "  expireOverdueTasks audit entries (result.entry — the EXPIRE audit record, cited without re-reading task.history):",
  );
  for (const r of expireExecutionResults) {
    lines.push(
      r.entry === undefined
        ? `  ${r.task.id}: no entry — failed dispatch appends nothing`
        : `  ${r.task.id}: entry seq ${r.entry.seq} EXPIRE ${r.entry.from} -> ${r.entry.to} at ${r.entry.at} — matches ${r.task.id} history last entry`,
    );
  }
  lines.push(
    `  ${expireFreshTask.id}: not overdue at the fixed now (deadline ${expireFreshTask.getSlaDeadline("ACCEPTED")} still ahead) -> no result entry, untouched in ${expireFreshTask.state}`,
  );
  const expireActedIds = expireExecutionResults
    .filter((r) => r.expired)
    .map((r) => r.task.id);
  const expireSetsAgree =
    expireActedIds.length === expireExecutionFound.length &&
    expireActedIds.every((id, i) => id === expireExecutionFound[i]!.id);
  lines.push(
    `  screening vs execution: expiredTasks subset [${expireExecutionFound.map((t) => t.id).join(", ")}] == expireOverdueTasks acted set [${expireActedIds.join(", ")}]: ${expireSetsAgree} (same tasks, same batch order)`,
  );
  const expireFailed = expireExecutionResults.length - expireActedIds.length;
  lines.push(
    `  execution: ${expireExecutionResults.length} attempted, ${expireActedIds.length} expired, ${expireFailed} failed — the not-yet-overdue task was never attempted`,
  );

  // Stuck-task screening branch: the screening half the SLA
  // execution branch could not show. `expireOverdueTasks()` only
  // ever sees expirable tasks — its rebuilt batch held two overdue
  // tasks that both had an EXPIRE edge — so a reader could not see
  // what an operator does with the overdue tasks the watchdog can
  // never expire. This branch screens a fresh three-task batch at
  // the very same fixed screening now (SLA_BRANCH_NOW,
  // 2026-03-06T09:00:00.000Z — no new screening instant):
  //   DEMO-108 is driven to REJECTED (PUBLISH 2026-03-01T09:00,
  //     ACCEPT 2026-03-02T09:00, START_CAPTURE 2026-03-03T09:00,
  //     SUBMIT 2026-03-04T09:00, BEGIN_REVIEW 2026-03-05T09:00,
  //     REJECT 2026-03-05T10:00) with an SLA deadline of
  //     2026-01-01T00:00:00.000Z — overdue, and REJECTED has no
  //     EXPIRE edge (backlog #1428 gave IN_REVIEW one), so it is
  //     stuck: it needs a human decision, not another expiry
  //     attempt. Same fixed literals as the STUCK-ENTRY fixture the
  //     demo tests used to pin the failed-result entry invariant
  //     before this segment existed.
  //   DEMO-109 sits in OPEN since 2026-03-02T09:00 with an OPEN
  //     SLA deadline of 2026-03-04T09:00 — overdue, and EXPIRE is
  //     legal from OPEN, so it is expirable.
  //   DEMO-110 sits in ACCEPTED like DEMO-014 but its deadline is
  //     2026-03-10T09:00, still ahead of the fixed now — not
  //     overdue, so neither selector picks it.
  // Hand-written expectations: `expiredTasks()` selects
  // [DEMO-108, DEMO-109]; `stuckTasks()` selects only [DEMO-108];
  // the expirable remainder is [DEMO-109]; stuck + expirable
  // partition the overdue set — every overdue task is in exactly
  // one of the two, never both, never neither — so an operator
  // screening `stuckTasks()` routes exactly the tasks expiry can
  // never clear. The segment is pure screening: it dispatches
  // nothing and mutates nothing, so the batch stays in its driven
  // states for the printed lines.
  const driveStuckTask = driveStaleTask;
  lines.push("", "Stuck-task screening branch (stuckTasks partitions the overdue set):");
  lines.push(
    `  screened at: ${SLA_BRANCH_NOW.toISOString()} (the SLA branch's fixed screening now, reused; no new screening instant)`,
  );
  const stuckRejectedTask = driveStuckTask("DEMO-108", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-01T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-02T09:00:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-03T09:00:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-04T09:00:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-05T09:00:00.000Z" },
    { event: "REJECT", actor: "reviewer", at: "2026-03-05T10:00:00.000Z" },
  ]);
  stuckRejectedTask.setSlaDeadline("2026-01-01T00:00:00.000Z");
  lines.push(
    `  SLA deadline (REJECTED): ${stuckRejectedTask.getSlaDeadline("REJECTED")}`,
  );
  const stuckOpenTask = driveStuckTask("DEMO-109", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-02T09:00:00.000Z" },
  ]);
  stuckOpenTask.setSlaDeadline("2026-03-04T09:00:00.000Z", "OPEN");
  lines.push(
    `  SLA deadline (OPEN): ${stuckOpenTask.getSlaDeadline("OPEN")}`,
  );
  const stuckFreshTask = driveStuckTask("DEMO-110", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-01T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-01T09:05:00.000Z" },
  ]);
  stuckFreshTask.setSlaDeadline("2026-03-10T09:00:00.000Z");
  lines.push(
    `  SLA deadline (ACCEPTED): ${stuckFreshTask.getSlaDeadline("ACCEPTED")}`,
  );
  const stuckBatchTasks = [
    stuckRejectedTask,
    stuckOpenTask,
    stuckFreshTask,
  ];
  const stuckBatchOverdue = expiredTasks(stuckBatchTasks, SLA_BRANCH_NOW);
  lines.push(
    `  expiredTasks([${stuckBatchTasks.map((t) => t.id).join(", ")}], ${SLA_BRANCH_NOW.toISOString()}): ${stuckBatchOverdue.map((t) => t.id).join(", ")} (${stuckBatchOverdue.length} overdue)`,
  );
  const stuckBatchStuck = stuckTasks(stuckBatchTasks, SLA_BRANCH_NOW);
  lines.push(
    `  stuckTasks([${stuckBatchTasks.map((t) => t.id).join(", ")}], ${SLA_BRANCH_NOW.toISOString()}): ${stuckBatchStuck.map((t) => t.id).join(", ")} (${stuckBatchStuck.length} stuck)`,
  );
  const stuckBatchExpirable = stuckBatchOverdue.filter(
    (t) => !stuckBatchStuck.includes(t),
  );
  lines.push(
    `  expirable overdue: ${stuckBatchExpirable.map((t) => t.id).join(", ")} (${stuckBatchExpirable.length}) — overdue minus stuck, the tasks the watchdog can expire`,
  );
  const stuckBatchPartitionHolds =
    stuckBatchStuck.length + stuckBatchExpirable.length ===
      stuckBatchOverdue.length &&
    stuckBatchStuck.every((t) => stuckBatchOverdue.includes(t)) &&
    stuckBatchExpirable.every((t) => stuckBatchOverdue.includes(t)) &&
    stuckBatchStuck.every((t) => !stuckBatchExpirable.includes(t));
  if (!stuckBatchPartitionHolds) {
    throw new Error(
      "demo fixture broken: stuckTasks + expirable-overdue must partition the overdue set",
    );
  }
  lines.push(
    `  partition: stuck [${stuckBatchStuck.map((t) => t.id).join(", ")}] + expirable [${stuckBatchExpirable.map((t) => t.id).join(", ")}] == overdue [${stuckBatchOverdue.map((t) => t.id).join(", ")}]: ${stuckBatchPartitionHolds} (no overlap, no omission — every overdue task is in exactly one side)`,
  );
  lines.push(
    `  ${stuckFreshTask.id}: not overdue at the fixed now (deadline ${stuckFreshTask.getSlaDeadline("ACCEPTED")} still ahead) -> selected by neither, untouched in ${stuckFreshTask.state}`,
  );
  lines.push(
    `  routing: stuck [${stuckBatchStuck.map((t) => t.id).join(", ")}] -> a human decision; expirable [${stuckBatchExpirable.map((t) => t.id).join(", ")}] -> the watchdog's next expiry round`,
  );

  // Event-sourcing replay segment (closing): the demo's thesis —
  // the audit history is the single source of truth — acted out on
  // the main task. Its 12-entry history is exported as NDJSON
  // (one canonical JSON entry per line, trailing newline), printed
  // in full, parsed back with historyFromNdjson(), and replayed
  // with TaskLifecycle.fromHistory(). Hand-written expectations:
  // the export has exactly 12 lines; the parsed entries are the
  // original history entry for entry; the replayed task is in
  // state PAID with 12 history entries whose last entry is
  // seq 12 PAYOUT_COMPLETE PAYOUT_PENDING -> PAID, identical to
  // the original's last entry (the demo tests pin all of this,
  // including a full deep equality of the two histories). The
  // segment adds no new nondeterminism: it only serializes the
  // main task's existing history — whose timestamps are fixed
  // literals — and reads no network, no randomness, and no
  // new wall clock.
  const ndjsonText = historyToNdjson(task);
  const ndjsonLines = ndjsonText.trimEnd().split("\n");
  lines.push("", "Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):");
  lines.push(
    `  historyToNdjson(${task.id}): ${ndjsonLines.length} lines (one JSON entry per line, trailing newline)`,
  );
  for (const line of ndjsonLines) {
    lines.push(`  ${line}`);
  }
  const parsedEntries = historyFromNdjson(ndjsonText);
  lines.push(`  historyFromNdjson: ${parsedEntries.length} entries parsed back`);
  const replayedTask = TaskLifecycle.fromHistory(task.id, parsedEntries);
  lines.push(
    `  TaskLifecycle.fromHistory(${task.id}, entries): state ${replayedTask.state}, ${replayedTask.history.length} history entries`,
  );
  const replayedLast = replayedTask.history.at(-1)!;
  const replayMatches =
    replayedTask.state === task.state &&
    historyToNdjson(replayedTask) === ndjsonText;
  lines.push(
    `  replay matches the original (state + full history): ${replayMatches} — last entry seq ${replayedLast.seq} ${replayedLast.event} ${replayedLast.from} -> ${replayedLast.to}`,
  );
  // Pure replay derivation: the same NDJSON round-tripped history
  // feeds the stateless replay() function — no instance, no snapshot
  // envelope — and the derived terminal state is cross-checked three
  // ways: replay() vs the live task's state vs the fromHistory
  // instance's state. The empty-history call pins the DRAFT
  // sentinel: a history with no events replays to DRAFT. The segment
  // adds no new nondeterminism: replay() reads only the entries
  // above, and the empty call is a constant.
  const replayDerivedState = replay(parsedEntries);
  const replayDerivedMatches =
    replayDerivedState === task.state &&
    replayDerivedState === replayedTask.state;
  lines.push(
    `  replay(parsedEntries): pure function derives final state ${replayDerivedState} — matches task.state (${task.state}) and fromHistory state (${replayedTask.state}): ${replayDerivedMatches}`,
  );
  const replayEmptyState = replay([]);
  lines.push(
    `  replay([]): empty history replays to the ${replayEmptyState} sentinel (no events yet)`,
  );

  // Time-travel segment (closing): the replay above rebuilds the
  // task at its final state, but an auditor often asks what state
  // the task was in at a moment — `stateAt()` answers that from
  // the same append-only history, without rebuilding anything.
  // A dedicated task (DEMO-099) walks PUBLISH -> ACCEPT ->
  // START_CAPTURE at fixed 10:00 / 11:00 / 12:00 (no network, no
  // randomness, no wall clock), and the query is run at five
  // moments around that chain. Hand-written expectations —
  // written out here from the stateAtFromEntries source and the
  // stateAt tests, never derived by calling stateAt itself:
  //   - one hour before the first entry (09:00): DRAFT — the
  //     task had not moved yet;
  //   - exactly on the PUBLISH timestamp (10:00): OPEN — the
  //     boundary is inclusive, the same boundary `isOverdue`
  //     uses;
  //   - between ACCEPT (11:00) and START_CAPTURE (12:00):
  //     ACCEPTED;
  //   - exactly on the START_CAPTURE timestamp (12:00):
  //     CAPTURING;
  //   - one hour after the last entry (13:00): CAPTURING — the
  //     final state holds;
  //   - `stateAtFromHistory()` over the raw log at 12:00
  //     agrees (CAPTURING) — the module-level query needs no
  //     instance;
  //   - an unparseable query time is rejected with exactly
  //     "invalid stateAt time: expected a canonical ISO-8601
  //     string or a valid Date, got not-a-date", before any history
  //     is read — and the task is untouched afterwards (still
  //     CAPTURING, 3 entries).
  // The segment asserts all of this here, outside the printed
  // lines: a boundary that drifted would fail the demo itself,
  // not just a test.
  const stateAtTask = new TaskLifecycle(DEMO_STATE_AT_TASK_ID);
  stateAtTask.dispatch("PUBLISH", {
    actor: "researcher",
    note: "Researcher publishes the data-collection task",
    at: DEMO_STATE_AT_PUBLISH,
  });
  stateAtTask.dispatch("ACCEPT", {
    actor: "contributor",
    note: "Contributor picks up the task",
    at: DEMO_STATE_AT_ACCEPT,
  });
  stateAtTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    note: "Data capture begins",
    at: DEMO_STATE_AT_CAPTURE,
  });
  const stateAtBeforeFirst = stateAtTask.stateAt(DEMO_STATE_AT_BEFORE);
  const stateAtAtPublish = stateAtTask.stateAt(DEMO_STATE_AT_PUBLISH);
  const stateAtBetweenAcceptAndCapture = stateAtTask.stateAt(
    DEMO_STATE_AT_BETWEEN,
  );
  const stateAtAtCapture = stateAtTask.stateAt(DEMO_STATE_AT_CAPTURE);
  const stateAtAfterCapture = stateAtTask.stateAt(DEMO_STATE_AT_AFTER);
  const stateAtFromHistoryAtCapture = stateAtFromHistory(
    stateAtTask.history,
    DEMO_STATE_AT_CAPTURE,
  );
  let stateAtInvalidError = "";
  try {
    stateAtTask.stateAt(DEMO_STATE_AT_INVALID);
  } catch (err) {
    stateAtInvalidError = err instanceof Error ? err.message : String(err);
  }
  if (
    stateAtTask.state !== "CAPTURING" ||
    stateAtTask.history.length !== 3 ||
    stateAtBeforeFirst !== "DRAFT" ||
    stateAtAtPublish !== "OPEN" ||
    stateAtBetweenAcceptAndCapture !== "ACCEPTED" ||
    stateAtAtCapture !== "CAPTURING" ||
    stateAtAfterCapture !== "CAPTURING" ||
    stateAtFromHistoryAtCapture !== "CAPTURING" ||
    stateAtInvalidError !== DEMO_STATE_AT_INVALID_ERROR
  ) {
    throw new Error(
      "demo fixture broken: stateAt time-travel does not match the hand-pinned contract (09:00 DRAFT, 10:00 OPEN, 11:30 ACCEPTED, 12:00 CAPTURING, 13:00 CAPTURING, stateAtFromHistory agrees at 12:00, and an unparseable query time is rejected with the pinned error leaving the task untouched)",
    );
  }
  lines.push(
    "",
    "Time travel (stateAt over DEMO-099: PUBLISH -> ACCEPT -> START_CAPTURE at fixed 10:00 / 11:00 / 12:00):",
    `  ${stateAtTask.id}: PUBLISH at ${DEMO_STATE_AT_PUBLISH}, ACCEPT at ${DEMO_STATE_AT_ACCEPT}, START_CAPTURE at ${DEMO_STATE_AT_CAPTURE} — final state ${stateAtTask.state}, history ${stateAtTask.history.length}`,
    `  stateAt(${DEMO_STATE_AT_BEFORE}): ${stateAtBeforeFirst} — before the first entry, the task had not moved yet`,
    `  stateAt(${DEMO_STATE_AT_PUBLISH}): ${stateAtAtPublish} — exactly on the PUBLISH timestamp (the boundary is inclusive)`,
    `  stateAt(${DEMO_STATE_AT_BETWEEN}): ${stateAtBetweenAcceptAndCapture} — between ACCEPT (11:00) and START_CAPTURE (12:00)`,
    `  stateAt(${DEMO_STATE_AT_CAPTURE}): ${stateAtAtCapture} — exactly on the START_CAPTURE timestamp`,
    `  stateAt(${DEMO_STATE_AT_AFTER}): ${stateAtAfterCapture} — after the last entry, the final state holds`,
    `  stateAtFromHistory(history, ${DEMO_STATE_AT_CAPTURE}): ${stateAtFromHistoryAtCapture} — the module-level query over the raw log agrees, no instance needed`,
    `  stateAt("${DEMO_STATE_AT_INVALID}"): ${stateAtInvalidError} (an unparseable query time fails closed before any history is read)`,
  );

  // Allowed-events listing segment (closing): every segment above
  // dispatches a fixed script, so a reader never sees the query a
  // task-list UI or a watchdog consults BEFORE dispatching —
  // "what can this task do next?" `allowedEvents(state)` answers
  // it from the transition table alone: pure, no task instance, no
  // dispatch, no mutation (no network, no randomness, no wall
  // clock). All 14 states are listed in transition-table
  // declaration order. Hand-written expectations — written out
  // here from the transition table in src/taskLifecycle.ts, never
  // derived by calling allowedEvents itself (the demo tests
  // cross-check the printed listing against the committed
  // transition-table snapshot as well):
  //   DRAFT          -> [PUBLISH]
  //   OPEN           -> [ACCEPT, EXPIRE]
  //   ACCEPTED       -> [START_CAPTURE, ABANDON, EXPIRE]
  //   CAPTURING      -> [SUBMIT, ABANDON, EXPIRE]
  //   SUBMITTED      -> [BEGIN_REVIEW, EXPIRE]
  //   IN_REVIEW      -> [APPROVE, REJECT]
  //   APPROVED       -> [REQUEST_PAYOUT]
  //   PAYOUT_PENDING -> [PAYOUT_COMPLETE]
  //   PAID           -> [] (terminal)
  //   REJECTED       -> [DISPUTE, RESUBMIT]
  //   DISPUTED       -> [ARBITRATE_APPROVE, ARBITRATE_REJECT, ARBITRATE_SPLIT]
  //   SPLIT_SETTLED  -> [] (terminal)
  //   ABANDONED      -> [] (terminal)
  //   EXPIRED        -> [] (terminal)
  const ALL_STATES: TaskState[] = [
    "DRAFT",
    "OPEN",
    "ACCEPTED",
    "CAPTURING",
    "SUBMITTED",
    "IN_REVIEW",
    "APPROVED",
    "PAYOUT_PENDING",
    "PAID",
    "REJECTED",
    "DISPUTED",
    "SPLIT_SETTLED",
    "ABANDONED",
    "EXPIRED",
  ];
  const allowedEventsByState = ALL_STATES.map((state) => ({
    state,
    events: allowedEvents(state),
  }));
  const mainTaskAllowedEvents = allowedEvents(task.state);
  lines.push(
    "",
    "Allowed events by state (allowedEvents over all 14 states):",
  );
  for (const { state, events } of allowedEventsByState) {
    lines.push(
      `  ${state.padEnd(15)} -> ${events.length > 0 ? events.join(", ") : "(none — terminal)"}`,
    );
  }
  lines.push(
    `  main task ${task.id} (${task.state}): allowedEvents -> ${mainTaskAllowedEvents.length > 0 ? mainTaskAllowedEvents.join(", ") : "(none)"} — a terminal task offers no further events, so a task-list UI renders no actions for it`,
  );

  // Standalone history parsing segment (closing): every segment
  // above either drives a TaskLifecycle or parses text back
  // through one (the replay segment's historyFromNdjson feeds
  // TaskLifecycle.fromHistory). An import / migration / audit
  // review tool often holds only a bare history value — a JSON
  // text from a snapshot file or another store — and needs it
  // validated on its own, with no task instance at all. That is
  // `parseHistory(history)`: strict structural validation
  // (unknown fields fail closed, gapless seq, from/to chain
  // continuity, legal transitions, canonical timestamps, and a
  // full hash-chain re-verification when the entries carry
  // hashes) returning fresh sanitized entries. The corpus here
  // is a fixed JSON text (no network, no randomness, no wall
  // clock) carrying the same five-entry chain that opens the
  // main task, in hashless legacy form with fixed timestamps.
  // Hand-written expectations — written out here from the main
  // task's opening steps above, never derived by calling
  // parseHistory itself:
  //   seq 1 PUBLISH       DRAFT     -> OPEN      (system)
  //   seq 2 ACCEPT        OPEN      -> ACCEPTED  (contributor)
  //   seq 3 START_CAPTURE ACCEPTED  -> CAPTURING (contributor)
  //   seq 4 SUBMIT        CAPTURING -> SUBMITTED (contributor)
  //   seq 5 BEGIN_REVIEW  SUBMITTED -> IN_REVIEW (reviewer)
  // so the parse returns exactly 5 entries and the final state
  // (the last entry's `to`) is IN_REVIEW; the parsed seq/event/
  // from/to chain equals the main task history's first 5 entries.
  // The invalid check runs outside the printed parse: a detached
  // copy whose third entry's `from` is rewritten from ACCEPTED
  // to OPEN breaks the chain, so parseHistory must throw
  // "invalid history: entry[2]: from OPEN does not continue
  // previous to ACCEPTED" — and the original parse is untouched.
  const PARSE_HISTORY_TEXT = JSON.stringify([
    { seq: 1, event: "PUBLISH", from: "DRAFT", to: "OPEN", at: "2026-03-23T09:00:00.000Z", actor: "system", note: "Researcher publishes the data-collection task" },
    { seq: 2, event: "ACCEPT", from: "OPEN", to: "ACCEPTED", at: "2026-03-23T09:05:00.000Z", actor: "contributor", note: "Contributor picks up the task" },
    { seq: 3, event: "START_CAPTURE", from: "ACCEPTED", to: "CAPTURING", at: "2026-03-23T09:10:00.000Z", actor: "contributor", note: "Data capture begins" },
    { seq: 4, event: "SUBMIT", from: "CAPTURING", to: "SUBMITTED", at: "2026-03-23T09:15:00.000Z", actor: "contributor", note: "Batch uploaded for QA" },
    { seq: 5, event: "BEGIN_REVIEW", from: "SUBMITTED", to: "IN_REVIEW", at: "2026-03-23T09:20:00.000Z", actor: "reviewer", note: "QA specialist starts review" },
  ]);
  const parsedHistoryEntries = parseHistory(
    JSON.parse(PARSE_HISTORY_TEXT) as unknown,
  );
  const parsedHistoryMatchesMainPrefix =
    parsedHistoryEntries.length === 5 &&
    parsedHistoryEntries.every((entry, i) => {
      const main = task.history[i];
      return (
        main !== undefined &&
        entry.seq === main.seq &&
        entry.event === main.event &&
        entry.from === main.from &&
        entry.to === main.to
      );
    });
  let parsedHistoryInvalidRejected = false;
  let parsedHistoryInvalidError = "";
  const parsedHistoryInvalidCopy = parsedHistoryEntries.map((entry) => ({
    ...entry,
  }));
  parsedHistoryInvalidCopy[2] = {
    ...parsedHistoryInvalidCopy[2]!,
    from: "OPEN",
  };
  try {
    parseHistory(parsedHistoryInvalidCopy);
  } catch (err) {
    parsedHistoryInvalidError = err instanceof Error ? err.message : String(err);
    parsedHistoryInvalidRejected = parsedHistoryInvalidError.includes(
      "does not continue previous to",
    );
  }
  lines.push(
    "",
    "Standalone history parsing (parseHistory on a fixed external history):",
    "  source: fixed JSON text with 5 hashless entries (the PUBLISH..BEGIN_REVIEW chain that opens DEMO-001, fixed timestamps; no TaskLifecycle instance involved)",
  );
  for (const entry of parsedHistoryEntries) {
    lines.push(
      `  entry seq ${entry.seq}: ${entry.event} ${entry.from} -> ${entry.to} (actor ${entry.actor}, at ${entry.at})`,
    );
  }
  const parsedHistoryLast = parsedHistoryEntries.at(-1)!;
  lines.push(
    `  parsed: ${parsedHistoryEntries.length} entries, final state ${parsedHistoryLast.to} (last entry seq ${parsedHistoryLast.seq} ${parsedHistoryLast.event} ${parsedHistoryLast.from} -> ${parsedHistoryLast.to})`,
    `  matches DEMO-001 prefix: ${parsedHistoryMatchesMainPrefix} (the parsed seq/event/from/to chain equals the main task history's first 5 entries)`,
    `  invalid copy: parseHistory FAILED — ${parsedHistoryInvalidError} (a broken chain is rejected and the original parse is untouched)`,
  );

  // Transition-table JSON export segment (closing): every segment
  // above either runs tasks through the table or renders it as a
  // Mermaid diagram, but a front-end or docs tool consumes the
  // table itself — as JSON. `transitionTableJson()` is that
  // export: the whole table in declaration order, canonical
  // 2-space JSON with a trailing newline (the exact text the
  // committed snapshot in test/__snapshots__ pins). The demo
  // prints a summary, not the 97-line document: the edge total
  // plus the first, payout, and last edges parsed back from the
  // export text. Hand-written expectations — written out here
  // from the transition table in src/taskLifecycle.ts, never
  // derived by calling transitionTableJson itself (the demo
  // tests cross-check the full parsed edge list against the
  // committed snapshot as well):
  //   24 edges in total
  //   index 0  (first):  DRAFT --PUBLISH--> OPEN
  //   index 16 (payout): PAYOUT_PENDING --PAYOUT_COMPLETE--> PAID
  //   index 23 (last):   DISPUTED --ARBITRATE_SPLIT--> SPLIT_SETTLED
  //   every edge carries its keys in from, event, to order
  // The segment is pure: no task instance, no dispatch, no
  // network, no randomness, no wall clock.
  const transitionTableJsonText = transitionTableJson();
  const transitionTableEdges = JSON.parse(
    transitionTableJsonText,
  ) as TransitionEdge[];
  const transitionTableFirst = transitionTableEdges[0]!;
  const transitionTablePayout = transitionTableEdges[16]!;
  const transitionTableLast = transitionTableEdges.at(-1)!;
  const transitionTableKeyOrder = transitionTableEdges.every(
    (edge) => Object.keys(edge).join(",") === "from,event,to",
  );
  lines.push(
    "",
    "Transition table JSON export (transitionTableJson for front-end / docs tooling):",
    `  transitionTableJson(): ${transitionTableEdges.length} edges as canonical JSON (2-space indent, trailing newline; parsed back: ${transitionTableEdges.length} edges)`,
    `  first edge (index 0): ${transitionTableFirst.from} --${transitionTableFirst.event}--> ${transitionTableFirst.to}`,
    `  payout edge (index 16): ${transitionTablePayout.from} --${transitionTablePayout.event}--> ${transitionTablePayout.to}`,
    `  last edge (index ${transitionTableEdges.length - 1}): ${transitionTableLast.from} --${transitionTableLast.event}--> ${transitionTableLast.to}`,
    `  key order per edge: from, event, to on every edge: ${transitionTableKeyOrder} (the canonical field order a consumer can rely on)`,
  );

  // State diagram generation segment (closing): the segment above
  // exports the table as JSON for tooling; this one renders it the
  // way a reader actually sees it — `stateDiagram()` generates the
  // Mermaid stateDiagram-v2 block from transitionTable() (the
  // single source of truth), the exact block the README embeds
  // verbatim and test/stateDiagram.test.ts guards against drift.
  // The demo prints a summary, not the 24-line block: the line
  // total and edge count plus the first, second, initial,
  // first-edge, last-edge, and last lines. Hand-written
  // expectations — written out here from src/taskLifecycle.ts,
  // never derived by calling stateDiagram itself (the demo tests
  // cross-check the full generated block line by line as well):
  //   29 lines in total, 24 of them edge lines
  //   line 1:  ```mermaid (the opening fence)
  //   line 2:  stateDiagram-v2
  //   line 4:      [*] --> DRAFT (the initial transition)
  //   line 5:      DRAFT --> OPEN : PUBLISH (the first edge)
  //   line 28:     DISPUTED --> SPLIT_SETTLED : ARBITRATE_SPLIT (last edge)
  //   line 29: ``` (the closing fence)
  // The edge-line count must equal the transition table's edge
  // count — the same 24 the committed snapshot pins — and the
  // segment asserts that here, outside the printed summary: a
  // diagram whose shape broke would fail the demo itself, not
  // just a test. The segment is pure: no task instance, no
  // dispatch, no network, no randomness, no wall clock.
  const stateDiagramText = stateDiagram();
  const stateDiagramLines = stateDiagramText.split("\n");
  const stateDiagramEdgeLines = stateDiagramLines.slice(4, -1);
  const stateDiagramEdgeCount = stateDiagramEdgeLines.length;
  if (
    stateDiagramLines[0] !== "```mermaid" ||
    !stateDiagramText.includes("stateDiagram-v2") ||
    stateDiagramEdgeCount !== transitionTable().length
  ) {
    throw new Error(
      "demo fixture broken: stateDiagram() output does not have the pinned shape (mermaid fence, stateDiagram-v2 header, one edge line per transition-table edge)",
    );
  }
  lines.push(
    "",
    "State diagram generation (stateDiagram from the transition table):",
    `  stateDiagram(): ${stateDiagramLines.length} lines, ${stateDiagramEdgeCount} edges (generated from transitionTable() — the Mermaid block the README embeds verbatim)`,
    `  first line: ${stateDiagramLines[0]}`,
    `  second line: ${stateDiagramLines[1]}`,
    `  initial transition (line 4): ${stateDiagramLines[3]!.trim()}`,
    `  first edge (line 5): ${stateDiagramEdgeLines[0]!.trim()}`,
    `  last edge (line ${stateDiagramLines.length - 1}): ${stateDiagramEdgeLines.at(-1)!.trim()}`,
    `  last line: ${stateDiagramLines.at(-1)}`,
  );

  // README diagram sync check segment (closing): the segment
  // above generates the diagram block; this one reports the
  // conclusion the whole docs-drift guard exists for —
  // `readmeDiagramInSync()` (imported directly from
  // src/diagram.ts, as the benchmark does — it is not
  // re-exported from the package entry) reads this repo's
  // README.md and returns true iff it embeds the exact
  // generated block. Hand-written expectation — written out
  // here from the state the test suite pins, never derived by
  // calling readmeDiagramInSync itself:
  //   - the return value is exactly true: test/diagram.test.ts
  //     runs the CLI `--check` form of this same function and
  //     requires the in-sync outcome, and
  //     test/stateDiagram.test.ts asserts the README embeds
  //     the exact generated diagram (no drift). A drifted
  //     README would fail the test suite before it could fail
  //     here, so true is the only expectation consistent with
  //     a green suite.
  // The segment asserts that here, outside the printed
  // verdict: a drifted README would fail the demo itself, not
  // just a test. The only file read is this repo's README.md;
  // no network, no randomness, no wall clock.
  const readmeDiagramInSyncValue = readmeDiagramInSync();
  if (readmeDiagramInSyncValue !== true) {
    throw new Error(
      "demo fixture broken: readmeDiagramInSync() returned false — README.md diagram drifted from stateDiagram()",
    );
  }
  lines.push(
    "",
    "README diagram sync check (readmeDiagramInSync on this repo's README):",
    `  readmeDiagramInSync(): ${readmeDiagramInSyncValue} (README.md embeds the exact stateDiagram() block generated above — no diagram drift)`,
    "  checked file: README.md (this repo only — the sole file read by the check; no network, no wall clock)",
    "  CLI equivalent: node dist/src/diagram.js --check (exit 0 in sync, exit 1 on drift — the same check test/diagram.test.ts runs)",
  );

  // JSON snapshot round-trip segment (closing): every segment
  // above either drives the main task or reads its history back
  // through the NDJSON / history-only paths; the persistence
  // path a real deployment uses — the snapshot envelope — never
  // appeared. Here the main task is exported with `toJSON()`,
  // serialized with `JSON.stringify` (the exact detached
  // plain-JSON text a document store would persist), parsed
  // back, and restored with `TaskLifecycle.fromJSON()` — the
  // untrusted-snapshot reader, which re-validates the envelope
  // (schema version, seq continuity, from/to chain, legal
  // edges, canonical timestamps, hash chain) before rebuilding.
  // Hand-written expectations — written out here from the main
  // task's construction at the top of this demo, never derived
  // by calling toJSON/fromJSON themselves:
  //   - the snapshot carries v 1, id DEMO-001, state PAID, and
  //     exactly 12 history entries;
  //   - maxResubmits 2 is stored in the envelope (the demo set
  //     a finite budget of 2); the used count is NOT stored —
  //     it is derived from the history on both sides, and the
  //     main history holds exactly 1 RESUBMIT entry, so the
  //     used count reads 1 of 2 before and after the trip;
  //   - the restored task's state and full history equal the
  //     original's entry for entry (compared through the
  //     canonical NDJSON serialization, hashes included);
  //   - re-exporting the restored task yields the identical
  //     snapshot content at the same serialized byte length —
  //     the round-trip is a fixed point. (The JSON text is not
  //     string-identical: fromJSON's sanitizer rebuilds each
  //     history entry in canonical field order, so `prevHash`
  //     moves after `note`; every value and hash is unchanged,
  //     which the demo tests pin with a deep equality check.)
  // The serialized byte count is exact on every run: the timestamps
  // and the hashes computed over them are fixed-length (and, since
  // the main chain's timestamps were pinned, fixed literals), so the
  // total never moves. The segment
  // asserts all of this here, outside the printed lines: a
  // snapshot that lost fidelity would fail the demo itself,
  // not just a test. No network, no randomness, and no new
  // wall clock is read — the segment only serializes the main
  // task's existing state.
  const snapshot = task.toJSON();
  const snapshotJsonText = JSON.stringify(snapshot);
  const snapshotBytes = new TextEncoder().encode(snapshotJsonText).length;
  const restoredTask = TaskLifecycle.fromJSON(
    JSON.parse(snapshotJsonText) as unknown,
  );
  const resubmitUsedOf = (t: TaskLifecycle): number =>
    t.history.filter((entry) => entry.event === "RESUBMIT").length;
  const snapshotResubmitUsed = resubmitUsedOf(task);
  const restoredResubmitUsed = resubmitUsedOf(restoredTask);
  const restoredSnapshot = restoredTask.toJSON();
  const restoredJsonText = JSON.stringify(restoredSnapshot);
  const restoredBytes = new TextEncoder().encode(restoredJsonText).length;
  const snapshotRoundTripMatches =
    restoredTask.id === task.id &&
    restoredTask.state === task.state &&
    historyToNdjson(restoredTask) === historyToNdjson(task);
  const snapshotFixedPoint =
    restoredSnapshot.v === snapshot.v &&
    restoredSnapshot.id === snapshot.id &&
    restoredSnapshot.state === snapshot.state &&
    restoredSnapshot.maxResubmits === snapshot.maxResubmits &&
    JSON.stringify(restoredSnapshot.slaDeadlines) ===
      JSON.stringify(snapshot.slaDeadlines) &&
    snapshotRoundTripMatches &&
    restoredBytes === snapshotBytes;
  if (
    snapshot.v !== 1 ||
    snapshot.id !== "DEMO-001" ||
    snapshot.state !== "PAID" ||
    snapshot.history.length !== 12 ||
    snapshot.maxResubmits !== 2 ||
    !snapshotRoundTripMatches ||
    snapshotResubmitUsed !== 1 ||
    restoredResubmitUsed !== 1 ||
    !snapshotFixedPoint
  ) {
    throw new Error(
      "demo fixture broken: toJSON()/fromJSON() round-trip lost fidelity (snapshot envelope, restored state/history, used RESUBMIT count, or re-export fixed point mismatch)",
    );
  }
  lines.push(
    "",
    "JSON snapshot round-trip (toJSON/fromJSON on the main task):",
    `  toJSON(): snapshot v${snapshot.v} for ${task.id} — state ${snapshot.state}, ${snapshot.history.length} history entries, maxResubmits ${snapshot.maxResubmits} stored (the finite budget travels in the envelope; the used count is derived from the history, never stored)`,
    `  serialized: ${snapshotBytes} bytes (JSON.stringify of the snapshot — the detached plain-JSON form a document store persists)`,
    `  TaskLifecycle.fromJSON(parsed snapshot): state ${restoredTask.state}, ${restoredTask.history.length} history entries — state and full history match the original: ${snapshotRoundTripMatches} (entry for entry, hashes included)`,
    `  RESUBMIT budget: ${snapshotResubmitUsed} of ${snapshot.maxResubmits} used before and after the round-trip (derived from the history on both sides)`,
    `  fixed point: re-exporting the restored task yields the identical snapshot content (${restoredBytes} bytes; fromJSON normalizes history-entry key order — values and hashes unchanged) — a second round-trip changes nothing`,
  );

  // Single-task payout reconciliation detail segment (closing):
  // the reconciliation screening branch above screens a batch —
  // `mismatchedPayouts()` names the tasks whose settled amount
  // disagrees with the quote, but the screen's own line only
  // borrows the detail inline. This segment is the per-task
  // follow-up finance runs next: `payoutMismatch()` on one task
  // at a time. Both tasks come from that branch, every amount a
  // fixed literal hand-pinned in the branch comment above, never
  // derived by calling payoutMismatch itself:
  //   - DEMO-005 (the screen's one mismatched hit): ACCEPT
  //     quotedAmount 4000, PAYOUT_COMPLETE payoutAmount 3750.5,
  //     so the detail is exactly { quoted: 4000, paid: 3750.5,
  //     delta: -249.5 } — delta = paid - quoted rounded to
  //     cents, negative because the task was underpaid;
  //   - DEMO-004 (settled exactly as quoted): ACCEPT
  //     quotedAmount 2500, PAYOUT_COMPLETE payoutAmount 2500,
  //     so payoutMismatch returns undefined — settled as
  //     agreed, no mismatch to report.
  // The segment asserts both shapes here, outside the printed
  // lines: a detail that drifted from the hand-pinned amounts
  // would fail the demo itself, not just a test. The helper is
  // pure — it reads the tasks, never mutates or dispatches —
  // and the segment adds no network, no randomness, and no
  // wall clock (both tasks carry only fixed-literal timestamps).
  const payoutMismatchDetail = payoutMismatch(mismatchedTask);
  const payoutMismatchSettled = payoutMismatch(unreconciledTask);
  if (
    payoutMismatchDetail === undefined ||
    payoutMismatchDetail.quoted !== 4000 ||
    payoutMismatchDetail.paid !== 3750.5 ||
    payoutMismatchDetail.delta !== -249.5 ||
    payoutMismatchSettled !== undefined
  ) {
    throw new Error(
      "demo fixture broken: payoutMismatch() detail does not match the hand-pinned amounts (DEMO-005 quoted 4000 / paid 3750.5 / delta -249.5, DEMO-004 settled exactly as quoted)",
    );
  }
  lines.push(
    "",
    "Single-task payout reconciliation detail (payoutMismatch on the screened tasks):",
    `  DEMO-005: payoutMismatch -> quoted ${payoutMismatchDetail.quoted}, paid ${payoutMismatchDetail.paid}, delta ${payoutMismatchDetail.delta} (underpaid by ${-payoutMismatchDetail.delta} — the batch screen's one mismatched hit, opened up per task)`,
    "  DEMO-004: payoutMismatch -> undefined (quoted 2500, paid 2500 — settled exactly as quoted, so there is no mismatch to report)",
    "  reading the detail: delta = paid - quoted, rounded to cents — negative is an underpayment, positive an overpayment (the per-task follow-up finance runs after mismatchedPayouts flags a task)",
  );

  // Snapshot version envelope segment (closing): the JSON
  // snapshot round-trip segment above shows the envelope
  // travelling, but never the version field that guards it.
  // `toJSON()` always writes `v: SNAPSHOT_VERSION` (1), and
  // `fromJSON()` is fail-closed about any other present version
  // — that gate is what keeps a future format evolution
  // distinguishable from corruption (see
  // test/snapshotVersion.test.ts, which pins the contract this
  // segment presents). Hand-written expectations — written out
  // here from the snapshotVersion tests and the parser source,
  // never derived by calling fromJSON itself:
  //   - the main snapshot (the same `snapshot` the round-trip
  //     segment exported) carries v 1, exactly the imported
  //     SNAPSHOT_VERSION;
  //   - a detached copy retagged v: 2 is rejected with exactly
  //     "invalid snapshot: unsupported snapshot version 2";
  //   - the original snapshot is untouched by that rejection
  //     and still restores DEMO-001 in state PAID.
  // The segment asserts all of this here, outside the printed
  // lines: a version gate that drifted would fail the demo
  // itself, not just a test. No network, no randomness, and no
  // wall clock — the segment only re-reads the main task's
  // existing snapshot and a detached copy of it.
  const snapshotVersion = snapshot.v;
  let snapshotVersionFutureError = "";
  try {
    TaskLifecycle.fromJSON({ ...snapshot, v: 2 });
  } catch (err) {
    snapshotVersionFutureError =
      err instanceof Error ? err.message : String(err);
  }
  const snapshotVersionRestored = TaskLifecycle.fromJSON(snapshot);
  const snapshotVersionRestoredState = snapshotVersionRestored.state;
  if (
    snapshotVersion !== SNAPSHOT_VERSION ||
    snapshotVersion !== 1 ||
    SNAPSHOT_VERSION !== 1 ||
    snapshotVersionFutureError !==
      "invalid snapshot: unsupported snapshot version 2" ||
    snapshotVersionRestored.id !== "DEMO-001" ||
    snapshotVersionRestoredState !== "PAID" ||
    snapshotVersionRestored.history.length !== 12
  ) {
    throw new Error(
      "demo fixture broken: SNAPSHOT_VERSION envelope does not match the hand-pinned contract (snapshot v must equal SNAPSHOT_VERSION 1, the v: 2 copy must be rejected with the version error, and the original snapshot must still restore DEMO-001 in PAID)",
    );
  }
  lines.push(
    "",
    "Snapshot version envelope (SNAPSHOT_VERSION on the main task snapshot):",
    `  toJSON(): snapshot v is ${snapshotVersion} — equals SNAPSHOT_VERSION ${SNAPSHOT_VERSION} (the current snapshot schema version written on every export)`,
    `  future version: TaskLifecycle.fromJSON(snapshot with v: 2) rejected — ${snapshotVersionFutureError} (a future format is refused, not silently misread)`,
    `  original snapshot: TaskLifecycle.fromJSON(snapshot with v: ${snapshotVersion}) still restores ${snapshotVersionRestored.id} in state ${snapshotVersionRestoredState} (the rejection touched only the detached copy)`,
  );

  // Note length limit segment (closing): dispatch notes are
  // written verbatim into the append-only audit history and
  // serialized by every export, so `dispatch()` caps them at
  // MAX_NOTE_LENGTH (32768) — an oversized note would
  // permanently inflate the persisted log. That guard has
  // dedicated tests (see test/actorNoteHardening.test.ts,
  // which pins the contract this segment presents) but has
  // never been shown. A dedicated task (DEMO-017) is driven
  // under fixed timestamps (no network, no randomness, no
  // wall clock): a PUBLISH dispatch whose note is a fixed
  // filler string of exactly the limit length succeeds, and
  // only the note's length is printed — never the note
  // itself. A following ACCEPT dispatch whose note is one
  // character over is rejected before anything mutates.
  // Hand-written expectations — written out here from the
  // taskLifecycle source and the hardening tests, never
  // derived by calling dispatch itself:
  //   - MAX_NOTE_LENGTH is 32768;
  //   - the boundary dispatch succeeds: DEMO-017 lands in
  //     OPEN with exactly 1 history entry whose stored note
  //     length is 32768;
  //   - the over-limit dispatch is rejected with exactly
  //     "invalid dispatch options: note must be at most
  //     32768 characters, got 32769";
  //   - after the rejection the task is still in OPEN with
  //     1 history entry (no state change, no history entry,
  //     no seq gap).
  // The segment asserts all of this here, outside the
  // printed lines: a length guard that drifted would fail
  // the demo itself, not just a test.
  const noteLimitTask = new TaskLifecycle("DEMO-017");
  const noteLengthLimit = MAX_NOTE_LENGTH;
  const noteLimitBoundaryNote = "x".repeat(noteLengthLimit);
  const noteLimitBoundaryLength = noteLimitBoundaryNote.length;
  noteLimitTask.dispatch("PUBLISH", {
    actor: "researcher",
    note: noteLimitBoundaryNote,
    at: "2026-03-23T09:00:00.000Z",
  });
  const noteLimitBoundaryState = noteLimitTask.state;
  const noteLimitBoundaryHistoryLength = noteLimitTask.history.length;
  const noteLimitBoundaryStoredLength =
    noteLimitTask.history[0]?.note?.length ?? -1;
  const noteLimitOverLength = noteLengthLimit + 1;
  let noteLimitError = "";
  try {
    noteLimitTask.dispatch("ACCEPT", {
      actor: "contributor",
      note: "x".repeat(noteLimitOverLength),
      at: "2026-03-23T09:05:00.000Z",
    });
  } catch (err) {
    noteLimitError = err instanceof Error ? err.message : String(err);
  }
  const noteLimitStateAfter = noteLimitTask.state;
  const noteLimitHistoryLengthAfter = noteLimitTask.history.length;
  if (
    noteLengthLimit !== 32768 ||
    noteLimitBoundaryLength !== 32768 ||
    noteLimitBoundaryState !== "OPEN" ||
    noteLimitBoundaryHistoryLength !== 1 ||
    noteLimitBoundaryStoredLength !== 32768 ||
    noteLimitOverLength !== 32769 ||
    noteLimitError !==
      "invalid dispatch options: note must be at most 32768 characters, got 32769" ||
    noteLimitStateAfter !== "OPEN" ||
    noteLimitHistoryLengthAfter !== 1 ||
    noteLimitTask.history[0]?.seq !== 1
  ) {
    throw new Error(
      "demo fixture broken: MAX_NOTE_LENGTH guard does not match the hand-pinned contract (a 32768-character note must be accepted with one history entry, and a 32769-character note must be rejected with the length error and leave state and history untouched)",
    );
  }
  lines.push(
    "",
    "Note length limit (MAX_NOTE_LENGTH on dispatch notes):",
    `  limit: MAX_NOTE_LENGTH is ${noteLengthLimit} characters (a note is written verbatim into the append-only audit history, so an oversized note would permanently inflate every export)`,
    `  at the limit: dispatch PUBLISH with a ${noteLimitBoundaryLength}-character note succeeded — ${noteLimitTask.id} in state ${noteLimitBoundaryState}, history ${noteLimitBoundaryHistoryLength} entry, stored note length ${noteLimitBoundaryStoredLength} (the note itself is not printed, only its length)`,
    `  over the limit: dispatch ACCEPT with a ${noteLimitOverLength}-character note rejected — ${noteLimitError} (rejected before anything mutates)`,
    `  after the rejection: ${noteLimitTask.id} still in state ${noteLimitStateAfter} with ${noteLimitHistoryLengthAfter} history entry (the oversized dispatch left no trace — no state change, no history entry, no seq gap)`,
  );

  // Standalone overdue judgement segment (closing): the SLA
  // watchdog branches above show the batch screens built on
  // `isOverdue` (`expiredTasks` / `expireOverdueTasks`), and
  // the stale branch prints it only as an inline column, but
  // the predicate's own boundary semantics have never been
  // shown on their own (see test/sla.test.ts and the bench's
  // `checkIsOverdue`, which pin the contract this segment
  // presents). Three dedicated tasks are driven under fixed
  // timestamps (no network, no randomness, no wall clock):
  // DEMO-018 sits in ACCEPTED with an ACCEPTED-state deadline,
  // DEMO-019 sits in ACCEPTED with no deadline at all, and
  // DEMO-020 is ABANDONED (terminal) with an ABANDONED-state
  // deadline. Hand-written expectations — written out here
  // from the `isOverdue` source and the SLA tests, never
  // derived by calling isOverdue itself:
  //   - DEMO-018 one hour before its deadline -> false;
  //   - DEMO-018 exactly at its deadline -> true (the
  //     boundary is inclusive: `now >= deadline`);
  //   - DEMO-018 one hour after its deadline -> true;
  //   - DEMO-019 (no deadline) after that instant -> false;
  //   - DEMO-020 (terminal) after its deadline -> false.
  // The segment asserts all of this here, outside the
  // printed lines: a judgement that drifted would fail the
  // demo itself, not just a test. The predicate is advisory
  // and pure — no task is dispatched or mutated by it, so
  // DEMO-018 is still ACCEPTED when the segment ends.
  const overdueStandaloneDeadline = "2026-03-24T09:00:00.000Z";
  const overdueStandaloneTask = new TaskLifecycle("DEMO-018");
  overdueStandaloneTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-24T07:00:00.000Z",
  });
  overdueStandaloneTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-24T07:05:00.000Z",
  });
  overdueStandaloneTask.setSlaDeadline(overdueStandaloneDeadline);
  const overdueStandaloneNoDeadlineTask = new TaskLifecycle("DEMO-019");
  overdueStandaloneNoDeadlineTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-24T07:00:00.000Z",
  });
  overdueStandaloneNoDeadlineTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-24T07:05:00.000Z",
  });
  const overdueStandaloneTerminalTask = new TaskLifecycle("DEMO-020");
  overdueStandaloneTerminalTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-24T07:00:00.000Z",
  });
  overdueStandaloneTerminalTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-24T07:05:00.000Z",
  });
  overdueStandaloneTerminalTask.dispatch("ABANDON", {
    actor: "contributor",
    at: "2026-03-24T07:10:00.000Z",
  });
  overdueStandaloneTerminalTask.setSlaDeadline(
    overdueStandaloneDeadline,
    "ABANDONED",
  );
  const overdueBeforeAt = new Date("2026-03-24T08:00:00.000Z");
  const overdueAtAt = new Date(overdueStandaloneDeadline);
  const overdueAfterAt = new Date("2026-03-24T10:00:00.000Z");
  const overdueStandaloneVerdicts: boolean[] = [
    isOverdue(overdueStandaloneTask, overdueBeforeAt),
    isOverdue(overdueStandaloneTask, overdueAtAt),
    isOverdue(overdueStandaloneTask, overdueAfterAt),
    isOverdue(overdueStandaloneNoDeadlineTask, overdueAfterAt),
    isOverdue(overdueStandaloneTerminalTask, overdueAfterAt),
  ];
  if (
    overdueStandaloneTask.getSlaDeadline("ACCEPTED") !==
      overdueStandaloneDeadline ||
    overdueStandaloneNoDeadlineTask.getSlaDeadline("ACCEPTED") !==
      undefined ||
    overdueStandaloneTerminalTask.getSlaDeadline("ABANDONED") !==
      overdueStandaloneDeadline ||
    overdueStandaloneVerdicts.length !== 5 ||
    overdueStandaloneVerdicts[0] !== false ||
    overdueStandaloneVerdicts[1] !== true ||
    overdueStandaloneVerdicts[2] !== true ||
    overdueStandaloneVerdicts[3] !== false ||
    overdueStandaloneVerdicts[4] !== false ||
    overdueStandaloneTask.state !== "ACCEPTED" ||
    overdueStandaloneTask.history.length !== 2 ||
    overdueStandaloneNoDeadlineTask.state !== "ACCEPTED" ||
    overdueStandaloneTerminalTask.state !== "ABANDONED" ||
    overdueStandaloneTerminalTask.history.length !== 3
  ) {
    throw new Error(
      "demo fixture broken: isOverdue judgement does not match the hand-pinned contract (before the deadline must be false, exactly at and after it true, and no-deadline and terminal tasks false, with no task mutated by the judgement)",
    );
  }
  lines.push(
    "",
    "Standalone overdue judgement (isOverdue on fixed tasks):",
    `  before the deadline: ${overdueStandaloneTask.id} (ACCEPTED, deadline ${overdueStandaloneDeadline}) at ${overdueBeforeAt.toISOString()} -> isOverdue: ${overdueStandaloneVerdicts[0]} (the deadline has not yet been reached)`,
    `  exactly at the deadline: ${overdueStandaloneTask.id} at ${overdueAtAt.toISOString()} -> isOverdue: ${overdueStandaloneVerdicts[1]} (the boundary is inclusive — now >= deadline)`,
    `  after the deadline: ${overdueStandaloneTask.id} at ${overdueAfterAt.toISOString()} -> isOverdue: ${overdueStandaloneVerdicts[2]} (past the deadline and still non-terminal)`,
    `  no deadline set: ${overdueStandaloneNoDeadlineTask.id} (ACCEPTED, no SLA deadline) at ${overdueAfterAt.toISOString()} -> isOverdue: ${overdueStandaloneVerdicts[3]} (a task with no deadline is never overdue)`,
    `  terminal state: ${overdueStandaloneTerminalTask.id} (ABANDONED, deadline ${overdueStandaloneDeadline}) at ${overdueAfterAt.toISOString()} -> isOverdue: ${overdueStandaloneVerdicts[4]} (a finished task is no longer overdue, even past its deadline)`,
  );

  // Terminal-state judgement segment (closing): every branch
  // above shows terminality only as an aside — the instance
  // getter in a branch's `(terminal: …)` final line — and the
  // allowed-events listing shows its consequence (the empty
  // list) without ever naming the standalone predicate or
  // presenting the full terminal set at once. Here
  // `isTerminal(state)` is called over all 14 states in
  // transition-table declaration order (the `ALL_STATES` list
  // the allowed-events segment built) and every verdict is
  // printed with that state's outgoing-edge count. The
  // function is pure: no task instance, no dispatch, no
  // network, no randomness, no wall clock. Hand-written
  // expectations — written out here from the TERMINAL set in
  // src/taskLifecycle.ts and the isTerminal tests, never
  // derived by calling isTerminal itself:
  //   DRAFT          -> false (1 outgoing edge)
  //   OPEN           -> false (2 outgoing edges)
  //   ACCEPTED       -> false (3 outgoing edges)
  //   CAPTURING      -> false (3 outgoing edges)
  //   SUBMITTED      -> false (2 outgoing edges)
  //   IN_REVIEW      -> false (3 outgoing edges)
  //   APPROVED       -> false (2 outgoing edges)
  //   PAYOUT_PENDING -> false (3 outgoing edges)
  //   PAID           -> true  (terminal, 0 outgoing edges)
  //   REJECTED       -> false (2 outgoing edges)
  //   DISPUTED       -> false (3 outgoing edges)
  //   SPLIT_SETTLED  -> true  (terminal, 0 outgoing edges)
  //   ABANDONED      -> true  (terminal, 0 outgoing edges)
  //   EXPIRED        -> true  (terminal, 0 outgoing edges)
  // The outgoing counts are the transition table's own shape
  // (24 edges in total), and the segment cross-checks the two
  // views against each other outside the printed lines: the
  // isTerminal set must equal, state for state, the set of
  // states with no outgoing edge in `transitionTable()`, and
  // the states enumerated from the table (every edge's from
  // and to) must be exactly the 14 listed. A judgement that
  // drifted from either view would fail the demo itself, not
  // just a test.
  const terminalExpected: Record<TaskState, boolean> = {
    DRAFT: false,
    OPEN: false,
    ACCEPTED: false,
    CAPTURING: false,
    SUBMITTED: false,
    IN_REVIEW: false,
    APPROVED: false,
    PAYOUT_PENDING: false,
    PAID: true,
    REJECTED: false,
    DISPUTED: false,
    SPLIT_SETTLED: true,
    ABANDONED: true,
    EXPIRED: true,
  };
  const outgoingExpected: Record<TaskState, number> = {
    DRAFT: 1,
    OPEN: 2,
    ACCEPTED: 3,
    CAPTURING: 3,
    SUBMITTED: 2,
    IN_REVIEW: 3,
    APPROVED: 2,
    PAYOUT_PENDING: 3,
    PAID: 0,
    REJECTED: 2,
    DISPUTED: 3,
    SPLIT_SETTLED: 0,
    ABANDONED: 0,
    EXPIRED: 0,
  };
  const terminalEdges = transitionTable();
  const enumeratedStates = new Set<TaskState>();
  for (const edge of terminalEdges) {
    enumeratedStates.add(edge.from);
    enumeratedStates.add(edge.to);
  }
  const outgoingCounts = new Map<TaskState, number>(
    ALL_STATES.map((state) => [state, 0]),
  );
  for (const edge of terminalEdges) {
    outgoingCounts.set(edge.from, (outgoingCounts.get(edge.from) ?? 0) + 1);
  }
  const terminalByState = ALL_STATES.map((state) => ({
    state,
    terminal: isTerminal(state),
  }));
  const terminalStates = terminalByState
    .filter(({ terminal }) => terminal)
    .map(({ state }) => state);
  const noOutEdgeStates = ALL_STATES.filter(
    (state) => (outgoingCounts.get(state) ?? 0) === 0,
  );
  const terminalCrossCheckMatches =
    terminalStates.length === noOutEdgeStates.length &&
    terminalStates.every((state, i) => state === noOutEdgeStates[i]);
  if (
    ALL_STATES.length !== 14 ||
    enumeratedStates.size !== 14 ||
    !ALL_STATES.every((state) => enumeratedStates.has(state)) ||
    terminalEdges.length !== 24 ||
    terminalByState.length !== 14 ||
    !terminalByState.every(
      ({ state, terminal }) => terminal === terminalExpected[state],
    ) ||
    !ALL_STATES.every(
      (state) => outgoingCounts.get(state) === outgoingExpected[state],
    ) ||
    terminalStates.join(",") !== "PAID,SPLIT_SETTLED,ABANDONED,EXPIRED" ||
    !terminalCrossCheckMatches ||
    isTerminal(task.state) !== true ||
    task.isTerminal !== true
  ) {
    throw new Error(
      "demo fixture broken: isTerminal judgement does not match the hand-pinned contract (only PAID / SPLIT_SETTLED / ABANDONED / EXPIRED are terminal, the terminal set must equal the transition table's no-outgoing-edge set, and the main task's PAID state must read terminal both ways)",
    );
  }
  lines.push(
    "",
    "Terminal-state judgement (isTerminal over all 14 states):",
  );
  for (const { state, terminal } of terminalByState) {
    const outgoing = outgoingCounts.get(state) ?? 0;
    lines.push(
      terminal
        ? `  ${state.padEnd(15)} -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())`
        : `  ${state.padEnd(15)} -> isTerminal: false (${outgoing} outgoing edge${outgoing === 1 ? "" : "s"} in transitionTable())`,
    );
  }
  lines.push(
    `  terminal states: ${terminalStates.join(", ")} (${terminalStates.length} of ${ALL_STATES.length} states)`,
    `  cross-check: the isTerminal set equals the transition table's no-outgoing-edge set (${noOutEdgeStates.join(", ")}): ${terminalCrossCheckMatches} (every terminal state has no outgoing edges, and every state with no outgoing edges is terminal)`,
    `  main task ${task.id} (${task.state}): isTerminal: ${isTerminal(task.state)} (the standalone function and the instance getter agree — a finished task offers no further events)`,
  );

  // SLA deadline clearing segment (closing): every SLA branch
  // above sets deadlines and judges overdue, but never shows a
  // deadline being revoked — yet `clearSlaDeadline` is the only
  // clearing entry point (per-state, or all states with no
  // argument), and a renegotiated / cancelled deadline is exactly
  // the case a watchdog must stop acting on. One dedicated task
  // is driven under fixed timestamps (no network, no randomness,
  // no wall clock): DEMO-021 sits in ACCEPTED carrying three
  // fixed deadlines — ACCEPTED 2026-03-25T09:00:00.000Z,
  // CAPTURING 2026-03-26T09:00:00.000Z, SUBMITTED
  // 2026-03-27T09:00:00.000Z — so at the fixed screening instant
  // 2026-03-25T10:00:00.000Z it is overdue on its current state.
  // Hand-written expectations — written out here from the
  // clearSlaDeadline source and the SLA tests, never derived by
  // calling the clearing methods themselves:
  //   - before clearing -> isOverdue true;
  //   - clearSlaDeadline("ACCEPTED") -> getSlaDeadline("ACCEPTED")
  //     is undefined and isOverdue at the same instant turns
  //     false, while CAPTURING / SUBMITTED read back untouched;
  //   - clearSlaDeadline() with no argument -> all three states
  //     read back undefined.
  // Clearing is configuration, not a dispatch: the task stays in
  // ACCEPTED with its 2 history entries throughout. The segment
  // asserts all of this here, outside the printed lines: a
  // clearing semantic that drifted would fail the demo itself,
  // not just a test.
  const slaClearDeadline = "2026-03-25T09:00:00.000Z";
  const slaClearOtherDeadlines = [
    "2026-03-26T09:00:00.000Z",
    "2026-03-27T09:00:00.000Z",
  ];
  const slaClearNow = new Date("2026-03-25T10:00:00.000Z");
  const slaClearTask = new TaskLifecycle("DEMO-021");
  slaClearTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-25T07:00:00.000Z",
  });
  slaClearTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-25T07:05:00.000Z",
  });
  slaClearTask.setSlaDeadline(slaClearDeadline);
  slaClearTask.setSlaDeadline(slaClearOtherDeadlines[0]!, "CAPTURING");
  slaClearTask.setSlaDeadline(slaClearOtherDeadlines[1]!, "SUBMITTED");
  const slaClearOverdueBefore = isOverdue(slaClearTask, slaClearNow);
  slaClearTask.clearSlaDeadline("ACCEPTED");
  const slaClearAcceptedAfterStateClear =
    slaClearTask.getSlaDeadline("ACCEPTED");
  const slaClearOverdueAfterStateClear = isOverdue(slaClearTask, slaClearNow);
  const slaClearOthersAfterStateClear: Array<string | undefined> = [
    slaClearTask.getSlaDeadline("CAPTURING"),
    slaClearTask.getSlaDeadline("SUBMITTED"),
  ];
  slaClearTask.clearSlaDeadline();
  const slaClearAfterAllClear: Array<string | undefined> = [
    slaClearTask.getSlaDeadline("ACCEPTED"),
    slaClearTask.getSlaDeadline("CAPTURING"),
    slaClearTask.getSlaDeadline("SUBMITTED"),
  ];
  if (
    slaClearOverdueBefore !== true ||
    slaClearAcceptedAfterStateClear !== undefined ||
    slaClearOverdueAfterStateClear !== false ||
    slaClearOthersAfterStateClear[0] !== slaClearOtherDeadlines[0] ||
    slaClearOthersAfterStateClear[1] !== slaClearOtherDeadlines[1] ||
    slaClearAfterAllClear.length !== 3 ||
    slaClearAfterAllClear.some((d) => d !== undefined) ||
    slaClearTask.state !== "ACCEPTED" ||
    slaClearTask.history.length !== 2
  ) {
    throw new Error(
      "demo fixture broken: clearSlaDeadline does not match the hand-pinned contract (before clearing the task must be overdue, clearing ACCEPTED must read back undefined and turn the verdict false while leaving the other states untouched, and clearing with no argument must clear every state, with no dispatch or history change)",
    );
  }
  lines.push(
    "",
    "SLA deadline clearing (clearSlaDeadline on a fixed task):",
    `  before clearing: ${slaClearTask.id} (ACCEPTED, ACCEPTED deadline ${slaClearDeadline}) at ${slaClearNow.toISOString()} -> isOverdue: ${slaClearOverdueBefore} (past its ACCEPTED deadline; CAPTURING and SUBMITTED also carry deadlines)`,
    `  clear one state: clearSlaDeadline("ACCEPTED") -> getSlaDeadline("ACCEPTED"): ${slaClearAcceptedAfterStateClear}, isOverdue at the same instant: ${slaClearOverdueAfterStateClear} (a renegotiated or cancelled deadline no longer makes the task overdue)`,
    `  other states untouched: getSlaDeadline("CAPTURING"): ${slaClearOthersAfterStateClear[0]}, getSlaDeadline("SUBMITTED"): ${slaClearOthersAfterStateClear[1]} (clearing one state leaves the other states' deadlines in place)`,
    `  clear all states: clearSlaDeadline() with no argument -> getSlaDeadline("ACCEPTED"): ${slaClearAfterAllClear[0]}, getSlaDeadline("CAPTURING"): ${slaClearAfterAllClear[1]}, getSlaDeadline("SUBMITTED"): ${slaClearAfterAllClear[2]} (every state's deadline is cleared)`,
  );

  // Single-target payout webhook delivery segment (closing):
  // every delivery shown so far fanned one event out to many
  // endpoints (`deliverPayoutWebhookToMany`); the single-endpoint
  // entry point `deliverPayoutWebhook` — the one a lone receiver
  // integration actually calls — has never appeared in the demo.
  // Here the main task's signed webhook (built and verified
  // above) is delivered on its own to one fixed endpoint through
  // an injected fake fetch scripted to answer 500 on the first
  // attempt and 200 on the retry — zero real network. An injected
  // no-op sleepImpl plus backoffMs 0 mean the retry never really
  // waits, so no wall clock is waited on either. Hand-written
  // expectations — written out here from the delivery source and
  // the delivery tests, never derived by calling
  // deliverPayoutWebhook itself:
  //   - the result is { ok: true, attempts: 2, status: 200 }
  //     with no error (a 500 is retryable, the retry succeeds);
  //   - the fake fetch sees exactly 2 POSTs to the fixed
  //     endpoint, with byte-identical bodies (a retry re-POSTs
  //     the same signed body under the same eventId) and the
  //     webhook's own signature on both;
  //   - the captured wire body verifies under the demo secret
  //     with verifyPayoutWebhook — the receiver-side check on
  //     exactly the bytes that crossed the wire.
  // Retry-After semantics: had the first answer been a 429 with
  // a Retry-After header, the parsed hint (clamped to
  // maxRetryDelayMs) would have set the retry's delay; a 500
  // falls back to exponential backoff — here backoffMs 0, so the
  // recorded sleep is 0 ms. The segment asserts all of this
  // here, outside the printed lines: a delivery semantic that
  // drifted would fail the demo itself, not just a test.
  const singleDeliveryEndpoint = "https://payouts.example.com/hooks/payout";
  const singleDeliveryCalls: FanoutCall[] = [];
  let singleDeliveryAttempt = 0;
  const singleDeliveryFetch: PayoutWebhookFetchImpl = async (url, init) => {
    singleDeliveryCalls.push({
      url,
      body: String(init.body ?? ""),
      signature: String(
        new Headers(init.headers).get("x-hub-signature-256") ?? "",
      ),
    });
    singleDeliveryAttempt += 1;
    return new Response("{}", {
      status: singleDeliveryAttempt === 1 ? 500 : 200,
    });
  };
  const singleDeliveryResult = await deliverPayoutWebhook(
    singleDeliveryEndpoint,
    webhook,
    {
      fetchImpl: singleDeliveryFetch,
      sleepImpl: async () => {},
      backoffMs: 0,
    },
  );
  const singleDeliveryBodyVerifies =
    singleDeliveryCalls.length > 0 &&
    verifyPayoutWebhook(
      singleDeliveryCalls[0]!.body,
      singleDeliveryCalls[0]!.signature,
      DEMO_WEBHOOK_SECRET,
    );
  if (
    singleDeliveryResult.ok !== true ||
    singleDeliveryResult.attempts !== 2 ||
    singleDeliveryResult.status !== 200 ||
    singleDeliveryResult.error !== undefined ||
    singleDeliveryCalls.length !== 2 ||
    singleDeliveryCalls.some((c) => c.url !== singleDeliveryEndpoint) ||
    singleDeliveryCalls[0]!.body !== singleDeliveryCalls[1]!.body ||
    singleDeliveryCalls[0]!.signature !== webhook.signature ||
    singleDeliveryCalls[1]!.signature !== webhook.signature ||
    singleDeliveryCalls[0]!.body !== JSON.stringify(webhook.payload) ||
    !singleDeliveryBodyVerifies
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhook single-target delivery does not match the hand-pinned contract (a scripted 500 then 200 must report ok with 2 attempts and status 200, both wire calls must carry the byte-identical signed body and the webhook signature, and the captured wire body must verify under the demo secret)",
    );
  }
  lines.push(
    "",
    "Single-target payout webhook delivery (deliverPayoutWebhook to 1 endpoint, fake fetch — no real network):",
    `  endpoint: ${singleDeliveryEndpoint} (the main task's signed payout webhook, delivered on its own — no fan-out)`,
    `  delivery: ok attempts=${singleDeliveryResult.attempts} status=${singleDeliveryResult.status} (the first attempt answered 500 and the retry succeeded; a 429 Retry-After hint would have set that retry's delay, clamped to maxRetryDelayMs — the 500 fell back to exponential backoff, here backoffMs 0 with a no-op sleep, so nothing really waited)`,
    `  wire check: ${singleDeliveryCalls.length} POSTs captured with byte-identical bodies: ${singleDeliveryCalls[0]!.body === singleDeliveryCalls[1]!.body} (a retry re-POSTs the same signed body under the same eventId, so a receiver deduplicates it)`,
    `  signature check: verifyPayoutWebhook over the captured wire body: ${singleDeliveryBodyVerifies} (the X-Hub-Signature-256 header captured on the wire verifies under the demo secret)`,
  );

  // Subscribe onError error routing segment (closing): the
  // subscription branch near the middle showed a collecting
  // listener that never fails; a listener that DOES throw is
  // isolated by subscribe() — the error is swallowed so dispatch
  // and the audit trail are unaffected — but without an
  // `onError` hook that failure is silent. Here a dedicated task
  // carries a listener that throws a fixed error on every
  // notification, subscribed with a collecting `onError` hook,
  // and runs a short chain under fixed literals (2026-03-23; no
  // network, no randomness, no wall clock). Hand-written
  // expectations — written out here from the subscribe source
  // and the subscribeOnError tests, never derived by calling
  // the routing itself:
  //   - all 3 dispatches return normally (OPEN, ACCEPTED,
  //     CAPTURING) and the task lands in CAPTURING with all 3
  //     audit entries intact, in chain order;
  //   - `onError` receives exactly 3 reports, each carrying the
  //     thrown error's message ("demo listener failure") and
  //     the dispatch context (event / from / to) of the chain
  //     step that was being notified;
  //   - on a separate probe task (DEMO-023, verified here and
  //     not printed), an `onError` hook that itself throws is
  //     swallowed too: both its dispatches return normally and
  //     its history holds both entries.
  // The segment asserts all of this here, outside the printed
  // lines: a routing semantic that drifted would fail the demo
  // itself, not just a test.
  const onErrorTask = new TaskLifecycle("DEMO-022");
  const onErrorReports: ListenerErrorReport[] = [];
  onErrorTask.subscribe(
    () => {
      throw new Error("demo listener failure");
    },
    {
      onError: (err, ctx) => {
        onErrorReports.push({
          message: err instanceof Error ? err.message : String(err),
          event: ctx.event,
          from: ctx.from,
          to: ctx.to,
        });
      },
    },
  );
  const onErrorDispatchResults: TaskState[] = [];
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-23T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-23T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-23T09:10:00.000Z"],
  ] as const) {
    onErrorDispatchResults.push(onErrorTask.dispatch(event, { actor, at }));
  }
  const onErrorProbeTask = new TaskLifecycle("DEMO-023");
  onErrorProbeTask.subscribe(
    () => {
      throw new Error("demo probe listener failure");
    },
    {
      onError: () => {
        throw new Error("demo probe onError failure");
      },
    },
  );
  const onErrorProbeResults: TaskState[] = [
    onErrorProbeTask.dispatch("PUBLISH", {
      actor: "researcher",
      at: "2026-03-23T10:00:00.000Z",
    }),
    onErrorProbeTask.dispatch("ACCEPT", {
      actor: "contributor",
      at: "2026-03-23T10:05:00.000Z",
    }),
  ];
  const ONERROR_EXPECTED: ListenerErrorReport[] = [
    { message: "demo listener failure", event: "PUBLISH", from: "DRAFT", to: "OPEN" },
    { message: "demo listener failure", event: "ACCEPT", from: "OPEN", to: "ACCEPTED" },
    { message: "demo listener failure", event: "START_CAPTURE", from: "ACCEPTED", to: "CAPTURING" },
  ];
  if (
    JSON.stringify(onErrorReports) !== JSON.stringify(ONERROR_EXPECTED) ||
    JSON.stringify(onErrorDispatchResults) !==
      JSON.stringify(["OPEN", "ACCEPTED", "CAPTURING"]) ||
    onErrorTask.state !== "CAPTURING" ||
    onErrorTask.history.length !== 3 ||
    onErrorTask.history.some(
      (h, i) =>
        h.event !== ONERROR_EXPECTED[i]!.event ||
        h.from !== ONERROR_EXPECTED[i]!.from ||
        h.to !== ONERROR_EXPECTED[i]!.to,
    ) ||
    JSON.stringify(onErrorProbeResults) !== JSON.stringify(["OPEN", "ACCEPTED"]) ||
    onErrorProbeTask.state !== "ACCEPTED" ||
    onErrorProbeTask.history.length !== 2
  ) {
    throw new Error(
      "demo fixture broken: subscribe onError routing does not match the hand-pinned contract (a throwing listener must route one report per dispatch with the dispatch context, every dispatch must return normally with the audit history intact, and a throwing onError hook on the probe task must be swallowed too)",
    );
  }
  lines.push(
    "",
    "Subscribe onError error routing (a throwing listener routed to onError):",
    `  listener: ${onErrorTask.id} carries 1 listener that throws Error("demo listener failure") on every notification, subscribed with a collecting onError hook`,
    `  routed errors: onError received ${onErrorReports.length} report(s); first report: event=${onErrorReports[0]!.event} from=${onErrorReports[0]!.from} to=${onErrorReports[0]!.to} error="${onErrorReports[0]!.message}" (the dispatch context handed to the hook)`,
    `  dispatch unaffected: all ${onErrorDispatchResults.length} dispatches returned normally (${onErrorDispatchResults.join(", ")}) and the audit history holds all ${onErrorTask.history.length} entries — a failing listener is isolated, never breaking dispatch`,
    `  final state: ${onErrorTask.state} (terminal: ${onErrorTask.isTerminal})`,
  );

  // Payout dedupe snapshot persistence segment (closing): the
  // receiver-side dedupe segment above ran entirely in memory:
  // a receiver restart would forget every id inside its TTL and
  // reopen exactly the double-payout window the store exists to
  // close — at deploy time. Here a FRESH dedupe under an
  // injected fixed clock (2026-03-24T09:00:00.000Z, the same
  // 60_000 ms demo TTL policy as the dedupe segment above)
  // records two fixed payout eventIds (each new on first sight,
  // a duplicate on immediate redelivery), exports them with
  // exportSnapshot(), round-trips the snapshot through JSON
  // text — the persistence channel a real receiver writes
  // before shutdown — and restores it with
  // PayoutEventDedupe.restore(): the restored store's
  // observability counters start at zero (captured before any
  // probe runs), yet both ids still read as duplicates, while
  // a never-seen id reads as new. A detached copy of the
  // snapshot with its version rewritten to 2 is then rejected
  // with the exact invalid-snapshot error, and the exported
  // snapshot object itself still reads v: 1. Hand-written
  // expectations — written out here from the snapshot docs in
  // src/settlementWebhook.ts and the payoutEventDedupeSnapshot
  // tests, never derived by calling the snapshot pair itself:
  //   - each fixed id's first checkAndRecord is false (new
  //     event) and its immediate second is true (duplicate);
  //   - exportSnapshot() is exactly
  //     { v: 1, entries: [[id1, startMs], [id2, startMs]] } —
  //     the original first-seen timestamps, so a restored id
  //     keeps counting down its original TTL;
  //   - the restored store's stats() read immediately after
  //     restore is exactly { size: 2, hits: 0, misses: 0,
  //     evictions: 0 } — counters do not travel with the
  //     snapshot;
  //   - on the restored store both fixed ids read true
  //     (duplicate) and the unseen id reads false (new),
  //     leaving its size at 3;
  //   - the v: 2 copy throws exactly
  //     "PayoutEventDedupe: invalid snapshot: unsupported
  //     snapshot version 2 (expected 1)".
  // Only the snapshot's version and entry count are printed —
  // never the full entries. The clock never advances, so zero
  // network, zero randomness, and no wall clock enter the
  // segment. The segment asserts all of this here, outside the
  // printed lines: a snapshot that dropped or re-stamped an
  // entry, a restore that reopened the window or carried the
  // counters across, or a tampered version that slipped
  // through would fail the demo itself, not just a test.
  const DEDUPE_SNAPSHOT_START_MS = Date.parse("2026-03-24T09:00:00.000Z");
  const DEDUPE_SNAPSHOT_TTL_MS = 60_000;
  const DEDUPE_SNAPSHOT_EVENT_IDS = [
    "evt_demo_payout_001",
    "evt_demo_payout_002",
  ];
  const DEDUPE_SNAPSHOT_UNSEEN_EVENT_ID = "evt_demo_payout_003";
  const dedupeSnapshotSource = new PayoutEventDedupe({
    ttlMs: DEDUPE_SNAPSHOT_TTL_MS,
    now: () => DEDUPE_SNAPSHOT_START_MS,
  });
  const dedupeSnapshotFirst = DEDUPE_SNAPSHOT_EVENT_IDS.map((eventId) =>
    dedupeSnapshotSource.checkAndRecord(eventId),
  );
  const dedupeSnapshotDuplicate = DEDUPE_SNAPSHOT_EVENT_IDS.map((eventId) =>
    dedupeSnapshotSource.checkAndRecord(eventId),
  );
  const dedupeSnapshot = dedupeSnapshotSource.exportSnapshot();
  const dedupeSnapshotRestored = PayoutEventDedupe.restore(
    JSON.parse(JSON.stringify(dedupeSnapshot)) as unknown,
    {
      ttlMs: DEDUPE_SNAPSHOT_TTL_MS,
      now: () => DEDUPE_SNAPSHOT_START_MS,
    },
  );
  const dedupeSnapshotStatsAfterRestore = dedupeSnapshotRestored.stats();
  const dedupeSnapshotRestoredSeen = DEDUPE_SNAPSHOT_EVENT_IDS.map(
    (eventId) => dedupeSnapshotRestored.checkAndRecord(eventId),
  );
  const dedupeSnapshotRestoredUnseen = dedupeSnapshotRestored.checkAndRecord(
    DEDUPE_SNAPSHOT_UNSEEN_EVENT_ID,
  );
  let dedupeSnapshotTamperedError = "";
  try {
    PayoutEventDedupe.restore(
      { ...dedupeSnapshot, v: 2 },
      {
        ttlMs: DEDUPE_SNAPSHOT_TTL_MS,
        now: () => DEDUPE_SNAPSHOT_START_MS,
      },
    );
  } catch (err) {
    dedupeSnapshotTamperedError =
      err instanceof Error ? err.message : String(err);
  }
  if (
    JSON.stringify(dedupeSnapshotFirst) !== JSON.stringify([false, false]) ||
    JSON.stringify(dedupeSnapshotDuplicate) !==
      JSON.stringify([true, true]) ||
    dedupeSnapshot.v !== 1 ||
    JSON.stringify(dedupeSnapshot.entries) !==
      JSON.stringify([
        [DEDUPE_SNAPSHOT_EVENT_IDS[0], DEDUPE_SNAPSHOT_START_MS],
        [DEDUPE_SNAPSHOT_EVENT_IDS[1], DEDUPE_SNAPSHOT_START_MS],
      ]) ||
    JSON.stringify(dedupeSnapshotStatsAfterRestore) !==
      JSON.stringify({ size: 2, hits: 0, misses: 0, evictions: 0 }) ||
    JSON.stringify(dedupeSnapshotRestoredSeen) !==
      JSON.stringify([true, true]) ||
    dedupeSnapshotRestoredUnseen !== false ||
    dedupeSnapshotRestored.size !== 3 ||
    dedupeSnapshotTamperedError !==
      "PayoutEventDedupe: invalid snapshot: unsupported snapshot version 2 (expected 1)"
  ) {
    throw new Error(
      "demo fixture broken: PayoutEventDedupe snapshot persistence does not match the hand-pinned contract (two ids new then duplicate, snapshot exactly the pinned v1 entries with their original first-seen timestamps, restored counters at zero, both ids still duplicates and the unseen id new after restore, the v:2 copy rejected with the pinned error)",
    );
  }
  lines.push(
    "",
    "Payout dedupe snapshot persistence (PayoutEventDedupe exportSnapshot / restore across a restart):",
    `  source dedupe (fixed clock ${new Date(DEDUPE_SNAPSHOT_START_MS).toISOString()}, TTL ${DEDUPE_SNAPSHOT_TTL_MS} ms): eventId ${DEDUPE_SNAPSHOT_EVENT_IDS[0]} — checkAndRecord: ${dedupeSnapshotFirst[0]} (new event), again: ${dedupeSnapshotDuplicate[0]} (duplicate); eventId ${DEDUPE_SNAPSHOT_EVENT_IDS[1]} — checkAndRecord: ${dedupeSnapshotFirst[1]} (new event), again: ${dedupeSnapshotDuplicate[1]} (duplicate)`,
    `  exportSnapshot(): v ${dedupeSnapshot.v}, ${dedupeSnapshot.entries.length} entries — only the version and entry count are printed, never the full entries (persist the JSON before shutdown)`,
    `  after JSON round-trip + PayoutEventDedupe.restore(): stats size ${dedupeSnapshotStatsAfterRestore.size}, hits ${dedupeSnapshotStatsAfterRestore.hits}, misses ${dedupeSnapshotStatsAfterRestore.misses}, evictions ${dedupeSnapshotStatsAfterRestore.evictions} — counters restart at zero, the recorded ids do not`,
    `  restored dedupe: eventId ${DEDUPE_SNAPSHOT_EVENT_IDS[0]} — checkAndRecord: ${dedupeSnapshotRestoredSeen[0]} (duplicate — the restart did not reopen the dedupe window); eventId ${DEDUPE_SNAPSHOT_EVENT_IDS[1]} — checkAndRecord: ${dedupeSnapshotRestoredSeen[1]} (duplicate); eventId ${DEDUPE_SNAPSHOT_UNSEEN_EVENT_ID} — checkAndRecord: ${dedupeSnapshotRestoredUnseen} (new event, recorded)`,
    `  tampered snapshot rejected: a detached copy with v changed to 2 throws "${dedupeSnapshotTamperedError}" — a corrupt snapshot fails loudly at startup instead of silently disabling deduplication`,
  );

  // Payout dedupe signed snapshot segment (closing): the
  // unsigned snapshot above is trusted configuration — anyone
  // who can rewrite the persisted file can delete a consumed id
  // or inject a forged one, and the unsigned restore would
  // install it without a word. Here the same two-id story is
  // sealed instead: a FRESH dedupe under an injected fixed clock
  // (2026-03-26T09:00:00.000Z, the same 60_000 ms demo TTL
  // policy) records two fixed payout eventIds (each new on first
  // sight, a duplicate on immediate redelivery), exports them
  // with exportSignedSnapshot() under a fixed demo-only secret,
  // and the envelope is round-tripped through JSON text — the
  // persistence channel a real receiver writes before shutdown.
  // A detached copy of the envelope with ONE byte changed in
  // the first entry's seenAtMs is then refused by
  // restoreSignedSnapshot() with the exact MAC-mismatch error,
  // and the untampered envelope restores with
  // restoreSignedSnapshot(): the restored store's observability
  // counters start at zero, the read-only `has` probe (#1180)
  // reads both ids as seen and an unseen id as new without
  // recording anything (stats unmoved), and a final
  // checkAndRecord pass confirms the probes consumed nothing —
  // both ids still read as duplicates and the unseen id still
  // reads as new. Hand-written expectations — written out here
  // from the signed snapshot docs in src/settlementWebhook.ts
  // and the payoutEventDedupeSignedSnapshot tests, never derived
  // by calling the signed snapshot pair itself:
  //   - each fixed id's first checkAndRecord is false (new
  //     event) and its immediate second is true (duplicate);
  //   - exportSignedSnapshot() is exactly
  //     { v: 1, snapshot: { v: 1, entries: [[id1, startMs],
  //     [id2, startMs]] }, mac } with mac a 64-character
  //     lowercase hex HMAC-SHA256 digest;
  //   - the one-byte-tampered copy throws exactly
  //     "PayoutEventDedupe: signed snapshot MAC mismatch: the
  //     snapshot was tampered with or the secret is wrong";
  //   - the restored store's stats() read immediately after
  //     restore is exactly { size: 2, hits: 0, misses: 0,
  //     evictions: 0 } — counters do not travel with the
  //     envelope;
  //   - on the restored store `has` reads [true, true] for the
  //     recorded ids and false for the unseen id, and stats()
  //     after those probes is still { size: 2, hits: 0,
  //     misses: 0, evictions: 0 };
  //   - a final checkAndRecord pass on the restored store reads
  //     [true, true] for the recorded ids and false for the
  //     unseen id, leaving its size at 3.
  // Only the envelope's version, the first 16 hex chars of its
  // MAC, and the entry count are printed — never the secret,
  // never the full MAC, never the full entries. The clock never
  // advances, so zero network, zero randomness, and no wall clock
  // enter the segment. The segment asserts all of this here,
  // outside the printed lines: a tamper that slipped through, a
  // restore that reopened the window, a probe that recorded an
  // id, or counters that travelled with the envelope would fail
  // the demo itself, not just a test.
  const DEDUPE_SIGNED_SNAPSHOT_START_MS = Date.parse(
    "2026-03-26T09:00:00.000Z",
  );
  const DEDUPE_SIGNED_SNAPSHOT_TTL_MS = 60_000;
  const DEDUPE_SIGNED_SNAPSHOT_SECRET = "demo-signed-snapshot-secret";
  const DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS = [
    "evt_demo_signed_001",
    "evt_demo_signed_002",
  ];
  const DEDUPE_SIGNED_SNAPSHOT_UNSEEN_EVENT_ID = "evt_demo_signed_003";
  const dedupeSignedSnapshotSource = new PayoutEventDedupe({
    ttlMs: DEDUPE_SIGNED_SNAPSHOT_TTL_MS,
    now: () => DEDUPE_SIGNED_SNAPSHOT_START_MS,
  });
  const dedupeSignedSnapshotFirst = DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS.map(
    (eventId) => dedupeSignedSnapshotSource.checkAndRecord(eventId),
  );
  const dedupeSignedSnapshotDuplicate =
    DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS.map((eventId) =>
      dedupeSignedSnapshotSource.checkAndRecord(eventId),
    );
  const dedupeSignedSnapshot =
    dedupeSignedSnapshotSource.exportSignedSnapshot(
      DEDUPE_SIGNED_SNAPSHOT_SECRET,
    );
  const dedupeSignedSnapshotTamperedEnvelope: PayoutEventDedupeSignedSnapshotEnvelope =
    JSON.parse(JSON.stringify(dedupeSignedSnapshot)) as PayoutEventDedupeSignedSnapshotEnvelope;
  dedupeSignedSnapshotTamperedEnvelope.snapshot.entries[0]![1] =
    DEDUPE_SIGNED_SNAPSHOT_START_MS + 1;
  let dedupeSignedSnapshotTamperedError = "";
  try {
    PayoutEventDedupe.restoreSignedSnapshot(
      dedupeSignedSnapshotTamperedEnvelope,
      DEDUPE_SIGNED_SNAPSHOT_SECRET,
      {
        ttlMs: DEDUPE_SIGNED_SNAPSHOT_TTL_MS,
        now: () => DEDUPE_SIGNED_SNAPSHOT_START_MS,
      },
    );
  } catch (err) {
    dedupeSignedSnapshotTamperedError =
      err instanceof Error ? err.message : String(err);
  }
  const dedupeSignedSnapshotRestored =
    PayoutEventDedupe.restoreSignedSnapshot(
      JSON.parse(JSON.stringify(dedupeSignedSnapshot)) as unknown,
      DEDUPE_SIGNED_SNAPSHOT_SECRET,
      {
        ttlMs: DEDUPE_SIGNED_SNAPSHOT_TTL_MS,
        now: () => DEDUPE_SIGNED_SNAPSHOT_START_MS,
      },
    );
  const dedupeSignedSnapshotStatsAfterRestore =
    dedupeSignedSnapshotRestored.stats();
  const dedupeSignedSnapshotHasSeen = DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS.map(
    (eventId) => dedupeSignedSnapshotRestored.has(eventId),
  );
  const dedupeSignedSnapshotHasUnseen =
    dedupeSignedSnapshotRestored.has(DEDUPE_SIGNED_SNAPSHOT_UNSEEN_EVENT_ID);
  const dedupeSignedSnapshotStatsAfterHas =
    dedupeSignedSnapshotRestored.stats();
  const dedupeSignedSnapshotRestoredSeen =
    DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS.map((eventId) =>
      dedupeSignedSnapshotRestored.checkAndRecord(eventId),
    );
  const dedupeSignedSnapshotRestoredUnseen =
    dedupeSignedSnapshotRestored.checkAndRecord(
      DEDUPE_SIGNED_SNAPSHOT_UNSEEN_EVENT_ID,
    );
  if (
    JSON.stringify(dedupeSignedSnapshotFirst) !== JSON.stringify([false, false]) ||
    JSON.stringify(dedupeSignedSnapshotDuplicate) !==
      JSON.stringify([true, true]) ||
    dedupeSignedSnapshot.v !== 1 ||
    !/^[0-9a-f]{64}$/.test(dedupeSignedSnapshot.mac) ||
    JSON.stringify(dedupeSignedSnapshot.snapshot) !==
      JSON.stringify({
        v: 1,
        entries: [
          [DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS[0], DEDUPE_SIGNED_SNAPSHOT_START_MS],
          [DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS[1], DEDUPE_SIGNED_SNAPSHOT_START_MS],
        ],
      }) ||
    dedupeSignedSnapshotTamperedError !==
      "PayoutEventDedupe: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong" ||
    JSON.stringify(dedupeSignedSnapshotStatsAfterRestore) !==
      JSON.stringify({ size: 2, hits: 0, misses: 0, evictions: 0 }) ||
    JSON.stringify(dedupeSignedSnapshotHasSeen) !==
      JSON.stringify([true, true]) ||
    dedupeSignedSnapshotHasUnseen !== false ||
    JSON.stringify(dedupeSignedSnapshotStatsAfterHas) !==
      JSON.stringify({ size: 2, hits: 0, misses: 0, evictions: 0 }) ||
    JSON.stringify(dedupeSignedSnapshotRestoredSeen) !==
      JSON.stringify([true, true]) ||
    dedupeSignedSnapshotRestoredUnseen !== false ||
    dedupeSignedSnapshotRestored.size !== 3
  ) {
    throw new Error(
      "demo fixture broken: PayoutEventDedupe signed snapshot does not match the hand-pinned contract (two ids new then duplicate, envelope exactly the pinned v1 snapshot with a 64-hex MAC, one-byte tamper refused with the pinned MAC-mismatch error, restored counters at zero, has probes read both ids seen and the unseen id new without moving stats, final checkAndRecord confirms both ids still duplicates and the unseen id new after restore)",
    );
  }
  lines.push(
    "",
    "Payout dedupe signed snapshot (PayoutEventDedupe exportSignedSnapshot / restoreSignedSnapshot across a restart):",
    `  source dedupe (fixed clock ${new Date(DEDUPE_SIGNED_SNAPSHOT_START_MS).toISOString()}, TTL ${DEDUPE_SIGNED_SNAPSHOT_TTL_MS} ms): eventId ${DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS[0]} — checkAndRecord: ${dedupeSignedSnapshotFirst[0]} (new event), again: ${dedupeSignedSnapshotDuplicate[0]} (duplicate); eventId ${DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS[1]} — checkAndRecord: ${dedupeSignedSnapshotFirst[1]} (new event), again: ${dedupeSignedSnapshotDuplicate[1]} (duplicate)`,
    `  exportSignedSnapshot(): v ${dedupeSignedSnapshot.v}, mac ${dedupeSignedSnapshot.mac.slice(0, 16)}… (64 lowercase hex chars, HMAC-SHA256 over the canonical snapshot under the demo secret — the secret is never printed or persisted), ${dedupeSignedSnapshot.snapshot.entries.length} entries`,
    `  tampered envelope rejected: one byte changed in the first entry's seenAtMs (${DEDUPE_SIGNED_SNAPSHOT_START_MS} -> ${DEDUPE_SIGNED_SNAPSHOT_START_MS + 1}) throws "${dedupeSignedSnapshotTamperedError}" — a rewritten entry fails before any snapshot parsing`,
    `  after JSON round-trip + PayoutEventDedupe.restoreSignedSnapshot(): stats size ${dedupeSignedSnapshotStatsAfterRestore.size}, hits ${dedupeSignedSnapshotStatsAfterRestore.hits}, misses ${dedupeSignedSnapshotStatsAfterRestore.misses}, evictions ${dedupeSignedSnapshotStatsAfterRestore.evictions} — counters restart at zero, the recorded ids do not`,
    `  restored dedupe: has(${DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS[0]}): ${dedupeSignedSnapshotHasSeen[0]}, has(${DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS[1]}): ${dedupeSignedSnapshotHasSeen[1]}, has(${DEDUPE_SIGNED_SNAPSHOT_UNSEEN_EVENT_ID}): ${dedupeSignedSnapshotHasUnseen} — probes record nothing, stats still size ${dedupeSignedSnapshotStatsAfterHas.size}, hits ${dedupeSignedSnapshotStatsAfterHas.hits}, misses ${dedupeSignedSnapshotStatsAfterHas.misses}, evictions ${dedupeSignedSnapshotStatsAfterHas.evictions}`,
    `  restored dedupe: eventId ${DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS[0]} — checkAndRecord: ${dedupeSignedSnapshotRestoredSeen[0]} (duplicate — the signed restore did not reopen the dedupe window); eventId ${DEDUPE_SIGNED_SNAPSHOT_EVENT_IDS[1]} — checkAndRecord: ${dedupeSignedSnapshotRestoredSeen[1]} (duplicate); eventId ${DEDUPE_SIGNED_SNAPSHOT_UNSEEN_EVENT_ID} — checkAndRecord: ${dedupeSignedSnapshotRestoredUnseen} (new event, recorded)`,
  );


  // Payout dedupe stats observability segment (closing): the
  // receiver-side dedupe segment above showed the duplicate
  // verdicts themselves and the snapshot segment showed the
  // ids surviving a restart, but neither showed the counters
  // a receiver operator watches while deliveries are flowing:
  // stats() returns { size, hits, misses, evictions } — size
  // the live entries, hits the deliveries judged duplicates,
  // misses the first sightings recorded, evictions the
  // entries dropped to make room. Here a FRESH dedupe under
  // an injected fixed clock (2026-03-25T09:00:00.000Z, the
  // same 60_000 ms demo TTL policy) with a small maxEntries
  // of 3 runs a pinned script — one new eventId, its
  // immediate redelivery, two more new ids that fill the
  // store, and a fourth new id that needs room — printing
  // stats() after every step. A stats object returned at the
  // end is then mutated (hits set to 999) and the store is
  // read again: the counters do not move, because stats()
  // hands out a detached copy, not a live view. Hand-written
  // expectations — written out here from the stats docs in
  // src/settlementWebhook.ts and the payoutEventDedupe stats
  // test, never derived by calling stats() itself:
  //   - the outcomes are exactly
  //     [false, true, false, false, false] (new, duplicate,
  //     new, new, new);
  //   - the stats readings (initial, then after each call)
  //     are exactly {0,0,0,0}, {1,0,1,0}, {1,1,1,0},
  //     {2,1,2,0}, {3,1,3,0}, {3,1,4,1} as
  //     { size, hits, misses, evictions }: the duplicate is
  //     the only hit, every first sighting is a miss, and
  //     the fourth new id evicts exactly one entry — the
  //     least recently seen evt_demo_stats_001 (its duplicate
  //     hit refreshed its recency while it was the only
  //     entry, so it is still the oldest once 002 and 003
  //     are recorded after it);
  //   - after the detached copy's hits are set to 999 the
  //     store still reads {3,1,4,1} and its size is 3.
  // The clock never advances, so zero network, zero
  // randomness, and no wall clock enter the segment. The
  // segment asserts all of this here, outside the printed
  // lines: a counter that miscounted a hit or an eviction,
  // or a stats() that leaked a live view, would fail the
  // demo itself, not just a test.
  const DEDUPE_STATS_START_MS = Date.parse("2026-03-25T09:00:00.000Z");
  const DEDUPE_STATS_TTL_MS = 60_000;
  const DEDUPE_STATS_MAX_ENTRIES = 3;
  const DEDUPE_STATS_EVENT_IDS = [
    "evt_demo_stats_001",
    "evt_demo_stats_002",
    "evt_demo_stats_003",
    "evt_demo_stats_004",
  ];
  const dedupeStatsDedupe = new PayoutEventDedupe({
    ttlMs: DEDUPE_STATS_TTL_MS,
    maxEntries: DEDUPE_STATS_MAX_ENTRIES,
    now: () => DEDUPE_STATS_START_MS,
  });
  const dedupeStatsSnapshots: PayoutEventDedupeStats[] = [
    dedupeStatsDedupe.stats(),
  ];
  const dedupeStatsOutcomes: boolean[] = [];
  dedupeStatsOutcomes.push(
    dedupeStatsDedupe.checkAndRecord(DEDUPE_STATS_EVENT_IDS[0]!),
  );
  dedupeStatsSnapshots.push(dedupeStatsDedupe.stats());
  dedupeStatsOutcomes.push(
    dedupeStatsDedupe.checkAndRecord(DEDUPE_STATS_EVENT_IDS[0]!),
  );
  dedupeStatsSnapshots.push(dedupeStatsDedupe.stats());
  for (const eventId of DEDUPE_STATS_EVENT_IDS.slice(1)) {
    dedupeStatsOutcomes.push(dedupeStatsDedupe.checkAndRecord(eventId));
    dedupeStatsSnapshots.push(dedupeStatsDedupe.stats());
  }
  const dedupeStatsDetached = dedupeStatsDedupe.stats();
  dedupeStatsDetached.hits = 999;
  const dedupeStatsAfterMutation = dedupeStatsDedupe.stats();
  if (
    JSON.stringify(dedupeStatsOutcomes) !==
      JSON.stringify([false, true, false, false, false]) ||
    JSON.stringify(dedupeStatsSnapshots) !==
      JSON.stringify([
        { size: 0, hits: 0, misses: 0, evictions: 0 },
        { size: 1, hits: 0, misses: 1, evictions: 0 },
        { size: 1, hits: 1, misses: 1, evictions: 0 },
        { size: 2, hits: 1, misses: 2, evictions: 0 },
        { size: 3, hits: 1, misses: 3, evictions: 0 },
        { size: 3, hits: 1, misses: 4, evictions: 1 },
      ]) ||
    JSON.stringify(dedupeStatsAfterMutation) !==
      JSON.stringify({ size: 3, hits: 1, misses: 4, evictions: 1 }) ||
    dedupeStatsDedupe.size !== 3
  ) {
    throw new Error(
      "demo fixture broken: PayoutEventDedupe stats observability does not match the hand-pinned contract (pinned script outcomes new/duplicate/new/new/new, per-step stats {0,0,0,0} {1,0,1,0} {1,1,1,0} {2,1,2,0} {3,1,3,0} {3,1,4,1}, one LRU eviction of the first id, and a mutated detached copy leaving the store at {3,1,4,1})",
    );
  }
  const fmtDedupeStats = (st: PayoutEventDedupeStats): string =>
    `size ${st.size}, hits ${st.hits}, misses ${st.misses}, evictions ${st.evictions}`;
  lines.push(
    "",
    "Payout dedupe stats observability (PayoutEventDedupe.stats() counters over a pinned script):",
    `  dedupe (fixed clock ${new Date(DEDUPE_STATS_START_MS).toISOString()}, TTL ${DEDUPE_STATS_TTL_MS} ms, maxEntries ${DEDUPE_STATS_MAX_ENTRIES}): initial stats ${fmtDedupeStats(dedupeStatsSnapshots[0]!)} — no delivery seen yet`,
    `  eventId ${DEDUPE_STATS_EVENT_IDS[0]} — checkAndRecord: ${dedupeStatsOutcomes[0]} (new event) -> stats ${fmtDedupeStats(dedupeStatsSnapshots[1]!)}; again: ${dedupeStatsOutcomes[1]} (duplicate) -> stats ${fmtDedupeStats(dedupeStatsSnapshots[2]!)}`,
    `  eventId ${DEDUPE_STATS_EVENT_IDS[1]} — checkAndRecord: ${dedupeStatsOutcomes[2]} (new event) -> stats ${fmtDedupeStats(dedupeStatsSnapshots[3]!)}; eventId ${DEDUPE_STATS_EVENT_IDS[2]} — checkAndRecord: ${dedupeStatsOutcomes[3]} (new event) -> stats ${fmtDedupeStats(dedupeStatsSnapshots[4]!)} (store full)`,
    `  eventId ${DEDUPE_STATS_EVENT_IDS[3]} — checkAndRecord: ${dedupeStatsOutcomes[4]} (new event, evicts least recently seen ${DEDUPE_STATS_EVENT_IDS[0]}) -> stats ${fmtDedupeStats(dedupeStatsSnapshots[5]!)}`,
    `  detached copy: mutating a returned stats() object (hits set to 999) leaves the store's stats unchanged at ${fmtDedupeStats(dedupeStatsAfterMutation)} — the snapshot is a copy, not a live view`,
  );

  // Payout dedupe clear reset segment (closing): the dedupe
  // segments above showed duplicates judged, ids surviving a
  // restart, and the counters watched live — but never the
  // one explicit way to forget everything at once: clear()
  // drops every tracked id and resets hits / misses /
  // evictions to zero. A receiver reaches for it on key
  // rotation, for test isolation, or to reset a dedupe
  // window deliberately; without it a reader could think the
  // recorded set only ever shrinks by TTL expiry. Here a
  // FRESH dedupe under an injected fixed clock
  // (2026-03-26T09:00:00.000Z, the same 60_000 ms demo TTL
  // policy) records one pinned eventId twice — new, then a
  // duplicate — is cleared, and then records the SAME id
  // again: it reads as a brand-new event and the counters
  // re-accumulate from zero. Hand-written expectations —
  // written out here from the clear() docs in
  // src/settlementWebhook.ts and the payoutEventDedupe
  // clear test, never derived by calling clear() itself:
  //   - the outcomes are exactly [false, true, false]
  //     (new, duplicate, new again after the clear);
  //   - the stats before the clear are exactly
  //     { size: 1, hits: 1, misses: 1, evictions: 0 };
  //   - right after clear() the size is 0 and the stats are
  //     exactly { size: 0, hits: 0, misses: 0, evictions: 0 };
  //   - after the same id is re-recorded the stats are
  //     exactly { size: 1, hits: 0, misses: 1, evictions: 0 }
  //     and the dedupe size is 1.
  // The clock never advances, so zero network, zero
  // randomness, and no wall clock enter the segment. The
  // segment asserts all of this here, outside the printed
  // lines: a clear() that left an id behind or a counter
  // un-reset would fail the demo itself, not just a test.
  const DEDUPE_CLEAR_START_MS = Date.parse("2026-03-26T09:00:00.000Z");
  const DEDUPE_CLEAR_TTL_MS = 60_000;
  const dedupeClearEventId = "evt_demo_clear_001";
  const dedupeClearDedupe = new PayoutEventDedupe({
    ttlMs: DEDUPE_CLEAR_TTL_MS,
    now: () => DEDUPE_CLEAR_START_MS,
  });
  const dedupeClearOutcomes: boolean[] = [];
  dedupeClearOutcomes.push(
    dedupeClearDedupe.checkAndRecord(dedupeClearEventId),
  );
  dedupeClearOutcomes.push(
    dedupeClearDedupe.checkAndRecord(dedupeClearEventId),
  );
  const dedupeClearStatsBefore = dedupeClearDedupe.stats();
  dedupeClearDedupe.clear();
  const dedupeClearSizeAfterClear = dedupeClearDedupe.size;
  const dedupeClearStatsAfterClear = dedupeClearDedupe.stats();
  dedupeClearOutcomes.push(
    dedupeClearDedupe.checkAndRecord(dedupeClearEventId),
  );
  const dedupeClearStatsAfterReRecord = dedupeClearDedupe.stats();
  if (
    JSON.stringify(dedupeClearOutcomes) !==
      JSON.stringify([false, true, false]) ||
    JSON.stringify(dedupeClearStatsBefore) !==
      JSON.stringify({ size: 1, hits: 1, misses: 1, evictions: 0 }) ||
    dedupeClearSizeAfterClear !== 0 ||
    JSON.stringify(dedupeClearStatsAfterClear) !==
      JSON.stringify({ size: 0, hits: 0, misses: 0, evictions: 0 }) ||
    JSON.stringify(dedupeClearStatsAfterReRecord) !==
      JSON.stringify({ size: 1, hits: 0, misses: 1, evictions: 0 }) ||
    dedupeClearDedupe.size !== 1
  ) {
    throw new Error(
      "demo fixture broken: PayoutEventDedupe clear reset does not match the hand-pinned contract (pinned outcomes new/duplicate/new-again, stats before {1,1,1,0}, size and stats all zero right after clear(), and stats {1,0,1,0} after the same id is re-recorded)",
    );
  }
  lines.push(
    "",
    "Payout dedupe clear reset (PayoutEventDedupe.clear() drops every id and zeroes the counters):",
    `  dedupe (fixed clock ${new Date(DEDUPE_CLEAR_START_MS).toISOString()}, TTL ${DEDUPE_CLEAR_TTL_MS} ms): eventId ${dedupeClearEventId} — checkAndRecord: ${dedupeClearOutcomes[0]} (new event); again: ${dedupeClearOutcomes[1]} (duplicate) -> stats ${fmtDedupeStats(dedupeClearStatsBefore)}`,
    `  clear(): size ${dedupeClearSizeAfterClear}, stats ${fmtDedupeStats(dedupeClearStatsAfterClear)} — every recorded id dropped and every counter reset in one call (the explicit reset for key rotation, test isolation, or a deliberate window reset)`,
    `  same eventId after clear — checkAndRecord: ${dedupeClearOutcomes[2]} (new event again — the clear forgot it, no TTL wait needed) -> stats ${fmtDedupeStats(dedupeClearStatsAfterReRecord)} (counters re-accumulate from zero)`,
  );

  // Payout webhook 429 Retry-After delivery segment (closing):
  // the Retry-After segment near the top only PARSED a fixed
  // corpus of hints with parsePayoutRetryAfter, and the
  // single-target segment above delivered through a scripted
  // 500 — whose retry fell back to exponential backoff. No
  // segment has ever driven the end-to-end path the parser
  // exists for: a first answer of 429 carrying a Retry-After
  // header, the wait decision in retryDelayMs (settlementWebhook
  // — the parsed hint wins over backoff and is clamped to
  // maxRetryDelayMs), and the retry that then succeeds. Here
  // the main task's signed webhook (built and verified above)
  // is delivered to one fixed endpoint through an injected
  // fake fetch scripted to answer 429 with a pinned
  // `Retry-After: 30` header on the first attempt and 200 on
  // the retry, and through a RECORDING fake sleep that captures
  // the delay it is asked to wait instead of really waiting —
  // zero real network, zero real wait. The hint is in
  // delay-seconds form, so no wall clock enters the parse
  // either. Hand-written expectations — written out here from
  // the delivery source and the delivery tests, never derived
  // by calling deliverPayoutWebhook itself:
  //   - the result is { ok: true, attempts: 2, status: 200 }
  //     with no error (a 429 is retryable, the retry succeeds);
  //   - the recording sleep receives exactly [5000]: the
  //     pinned hint parses to 30 s x 1,000 = 30000 ms and is
  //     clamped with Math.min(hinted, maxRetryDelayMs) to the
  //     segment's maxRetryDelayMs of 5000 — had the hint been
  //     ignored, the sleep would have been the exponential
  //     backoff backoffMs 100 x 2^0 = 100 instead;
  //   - the fake fetch sees exactly 2 POSTs to the fixed
  //     endpoint, with byte-identical bodies (a retry re-POSTs
  //     the same signed body under the same eventId) and the
  //     webhook's own signature on both;
  //   - the captured wire body verifies under the demo secret
  //     with verifyPayoutWebhook — the receiver-side check on
  //     exactly the bytes that crossed the wire.
  // The segment asserts all of this here, outside the printed
  // lines: a wait that drifted from the parsed-and-clamped
  // hint would fail the demo itself, not just a test.
  const retryAfterDeliveryEndpoint =
    "https://payouts.example.com/hooks/payout";
  const retryAfterDeliveryCalls: FanoutCall[] = [];
  const retryAfterDeliverySleeps: number[] = [];
  let retryAfterDeliveryAttempt = 0;
  const retryAfterDeliveryFetch: PayoutWebhookFetchImpl = async (
    url,
    init,
  ) => {
    retryAfterDeliveryCalls.push({
      url,
      body: String(init.body ?? ""),
      signature: String(
        new Headers(init.headers).get("x-hub-signature-256") ?? "",
      ),
    });
    retryAfterDeliveryAttempt += 1;
    return retryAfterDeliveryAttempt === 1
      ? new Response("{}", {
          status: 429,
          headers: { "retry-after": "30" },
        })
      : new Response("{}", { status: 200 });
  };
  const retryAfterDeliveryResult = await deliverPayoutWebhook(
    retryAfterDeliveryEndpoint,
    webhook,
    {
      fetchImpl: retryAfterDeliveryFetch,
      sleepImpl: async (ms: number) => {
        retryAfterDeliverySleeps.push(ms);
      },
      backoffMs: 100,
      maxRetryDelayMs: 5_000,
    },
  );
  const retryAfterDeliveryBodyVerifies =
    retryAfterDeliveryCalls.length > 0 &&
    verifyPayoutWebhook(
      retryAfterDeliveryCalls[0]!.body,
      retryAfterDeliveryCalls[0]!.signature,
      DEMO_WEBHOOK_SECRET,
    );
  if (
    retryAfterDeliveryResult.ok !== true ||
    retryAfterDeliveryResult.attempts !== 2 ||
    retryAfterDeliveryResult.status !== 200 ||
    retryAfterDeliveryResult.error !== undefined ||
    JSON.stringify(retryAfterDeliverySleeps) !== JSON.stringify([5_000]) ||
    retryAfterDeliveryCalls.length !== 2 ||
    retryAfterDeliveryCalls.some(
      (c) => c.url !== retryAfterDeliveryEndpoint,
    ) ||
    retryAfterDeliveryCalls[0]!.body !== retryAfterDeliveryCalls[1]!.body ||
    retryAfterDeliveryCalls[0]!.signature !== webhook.signature ||
    retryAfterDeliveryCalls[1]!.signature !== webhook.signature ||
    retryAfterDeliveryCalls[0]!.body !== JSON.stringify(webhook.payload) ||
    !retryAfterDeliveryBodyVerifies
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhook 429 Retry-After delivery does not match the hand-pinned contract (a scripted 429 with Retry-After: 30 then 200 must report ok with 2 attempts and status 200, the recording sleep must receive exactly the parsed 30000 ms hint clamped to maxRetryDelayMs 5000, both wire calls must carry the byte-identical signed body and the webhook signature, and the captured wire body must verify under the demo secret)",
    );
  }
  lines.push(
    "",
    "Payout webhook 429 Retry-After delivery (deliverPayoutWebhook waits the clamped hint before retrying, fake fetch + recording fake sleep — no real network, no real wait):",
    `  endpoint: ${retryAfterDeliveryEndpoint} (the main task's signed payout webhook, delivered on its own — no fan-out)`,
    `  first answer: 429 with Retry-After: 30 (parsed hint 30000 ms, clamped to maxRetryDelayMs 5000) -> recorded sleep: [${retryAfterDeliverySleeps.join(", ")}] ms (the recording sleepImpl received exactly the clamped hint — exponential backoff, here backoffMs 100, never ran, and nothing really waited)`,
    `  delivery: ok attempts=${retryAfterDeliveryResult.attempts} status=${retryAfterDeliveryResult.status} (the retry after the clamped wait succeeded)`,
    `  wire check: ${retryAfterDeliveryCalls.length} POSTs captured with byte-identical bodies: ${retryAfterDeliveryCalls[0]!.body === retryAfterDeliveryCalls[1]!.body} (a retry re-POSTs the same signed body under the same eventId, so a receiver deduplicates it); signature check: verifyPayoutWebhook over the captured wire body: ${retryAfterDeliveryBodyVerifies} (the X-Hub-Signature-256 header captured on the wire verifies under the demo secret)`,
  );

  // Payout webhook secret rotation segment (closing): every
  // webhook segment above verifies with the single shared demo
  // secret — the one-secret world. A real receiver rotates its
  // signing secret without a flag day: for a window it must
  // accept BOTH the new and the old secret, because senders
  // migrate on their own schedule and notifications signed
  // before the rotation are still in flight. That window is
  // `verifyPayoutWebhook`'s `{ secrets: [new, old] }` shape
  // (settlementWebhook, unit-tested since the rotation tests
  // landed) — never shown in the demo until here. Two
  // notifications are built from the main PAID task under a
  // fixed signing time and fixed eventIds — one signed with
  // the new secret, one with the old — so the whole segment is
  // byte-identical on every run: fixed secrets, fixed
  // timestamp, zero network, zero randomness (the secrets are
  // demo placeholders printed in this source, never real
  // credentials, and the secrets themselves are never printed
  // in the lines). Hand-written expectations — written out
  // here from the VerifyPayoutWebhookOptions docs and the
  // secret-rotation tests, never derived by calling
  // verifyPayoutWebhook itself:
  //   - under `{ secrets: [new, old] }` BOTH notifications
  //     verify: any one matching candidate authenticates, so
  //     an in-flight old-signed notification still passes
  //     inside the window and a new-signed one passes as soon
  //     as the new secret is listed;
  //   - the new-signed notification under the old secret alone
  //     (the legacy positional shape) is false: a receiver
  //     that has not adopted the new secret yet rejects it;
  //   - both notifications under an unrelated secret list are
  //     false: all-mismatch fails closed as `false`, never a
  //     throw and never a pass;
  //   - passing the positional secret AND `secrets` together
  //     throws the pinned configuration error — the two shapes
  //     are mutually exclusive, so a misconfigured receiver
  //     fails loudly instead of silently picking one.
  // The segment asserts all of this here, outside the printed
  // lines: a rotation verdict that drifted would fail the demo
  // itself, not just a test.
  const ROTATION_FIXED_NOW = new Date("2026-03-27T09:00:00.000Z");
  const rotationNewWebhook = buildPayoutWebhook(
    task,
    DEMO_ROTATION_NEW_SECRET,
    { eventId: "evt_demo_rotation_new", now: ROTATION_FIXED_NOW },
  );
  const rotationOldWebhook = buildPayoutWebhook(
    task,
    DEMO_ROTATION_OLD_SECRET,
    { eventId: "evt_demo_rotation_old", now: ROTATION_FIXED_NOW },
  );
  const rotationNewUnderRotation = verifyPayoutWebhook(
    JSON.stringify(rotationNewWebhook.payload),
    rotationNewWebhook.signature,
    undefined,
    { secrets: [DEMO_ROTATION_NEW_SECRET, DEMO_ROTATION_OLD_SECRET] },
  );
  const rotationOldUnderRotation = verifyPayoutWebhook(
    JSON.stringify(rotationOldWebhook.payload),
    rotationOldWebhook.signature,
    undefined,
    { secrets: [DEMO_ROTATION_NEW_SECRET, DEMO_ROTATION_OLD_SECRET] },
  );
  const rotationNewUnderOldOnly = verifyPayoutWebhook(
    JSON.stringify(rotationNewWebhook.payload),
    rotationNewWebhook.signature,
    DEMO_ROTATION_OLD_SECRET,
  );
  const rotationUnderUnrelatedList = [
    verifyPayoutWebhook(
      JSON.stringify(rotationNewWebhook.payload),
      rotationNewWebhook.signature,
      undefined,
      { secrets: ["demo-payout-webhook-secret-unrelated"] },
    ),
    verifyPayoutWebhook(
      JSON.stringify(rotationOldWebhook.payload),
      rotationOldWebhook.signature,
      undefined,
      { secrets: ["demo-payout-webhook-secret-unrelated"] },
    ),
  ];
  let rotationBothError = "";
  try {
    verifyPayoutWebhook(
      JSON.stringify(rotationNewWebhook.payload),
      rotationNewWebhook.signature,
      DEMO_ROTATION_NEW_SECRET,
      { secrets: [DEMO_ROTATION_NEW_SECRET, DEMO_ROTATION_OLD_SECRET] },
    );
  } catch (err) {
    rotationBothError = err instanceof Error ? err.message : String(err);
  }
  if (
    rotationNewWebhook.payload.taskId !== "DEMO-001" ||
    rotationNewWebhook.payload.eventId !== "evt_demo_rotation_new" ||
    rotationNewWebhook.payload.at !== "2026-03-27T09:00:00.000Z" ||
    rotationOldWebhook.payload.taskId !== "DEMO-001" ||
    rotationOldWebhook.payload.eventId !== "evt_demo_rotation_old" ||
    rotationOldWebhook.payload.at !== "2026-03-27T09:00:00.000Z" ||
    rotationNewWebhook.signature === rotationOldWebhook.signature ||
    rotationNewUnderRotation !== true ||
    rotationOldUnderRotation !== true ||
    rotationNewUnderOldOnly !== false ||
    JSON.stringify(rotationUnderUnrelatedList) !==
      JSON.stringify([false, false]) ||
    rotationBothError !==
      "cannot verify payout webhook: pass either 'secret' or 'secrets', not both"
  ) {
    throw new Error(
      "demo fixture broken: verifyPayoutWebhook secret rotation does not match the hand-pinned contract (both fixed notifications must verify under { secrets: [new, old] }, the new-signed one must fail under the old secret alone, both must fail closed under an unrelated secret list, and passing the positional secret together with secrets must throw the pinned mutual-exclusion error)",
    );
  }
  lines.push(
    "",
    "Payout webhook secret rotation (verifyPayoutWebhook with { secrets: [new, old] } accepts either secret during the rotation window):",
    `  notifications (main task DEMO-001, fixed signing time ${rotationNewWebhook.payload.at}): eventId ${rotationNewWebhook.payload.eventId} signed with the new secret; eventId ${rotationOldWebhook.payload.eventId} signed with the old secret — the secrets themselves are never printed`,
    `  rotation window { secrets: [new, old] }: new-signed verifies: ${rotationNewUnderRotation}; old-signed verifies: ${rotationOldUnderRotation} (in-flight notifications signed before the rotation still pass, and new-signed ones pass as soon as the new secret is listed — any one matching secret authenticates)`,
    `  window edges fail closed: new-signed under the old secret alone: ${rotationNewUnderOldOnly} (a receiver that has not adopted the new secret yet rejects it); both under an unrelated secret list: ${rotationUnderUnrelatedList[0]}, ${rotationUnderUnrelatedList[1]} (no listed secret matches, so verification fails closed as false — never a throw, never a pass)`,
    `  configuration guard: passing the positional secret together with { secrets: [...] } throws "${rotationBothError}" (the two shapes are mutually exclusive, so a misconfigured receiver fails loudly instead of silently picking one)`,
  );


  // Payout webhook AbortSignal segment (closing): every
  // delivery segment above runs to a settled outcome — a
  // success, an exhausted retry budget, a clamped wait.
  // None of them shows the caller cancelling a delivery
  // through the external `signal` option of
  // `deliverPayoutWebhook` (settlementWebhook, unit-tested
  // since the abort-signal tests landed): the delivery the
  // caller no longer wants must stop — before it starts if
  // the signal is already aborted, and mid-wait if the
  // abort lands while a retry is pending — and, per this
  // module's report-don't-throw convention, the abort is
  // reported in the result, never thrown. Here the main
  // task's signed webhook (built and verified above) is
  // delivered to one fixed endpoint in two pinned forms,
  // both through counting fake fetches, so the whole
  // segment is deterministic: zero network, zero real
  // wait, no wall-clock trigger (the second form aborts
  // from inside the injected sleep itself — being invoked
  // at all proves the backoff wait has been entered, the
  // same deterministic trigger the abort-signal tests use).
  // Hand-written expectations — written out here from the
  // DeliverPayoutWebhookOptions signal docs and the
  // abort-signal tests, never derived by calling
  // deliverPayoutWebhook itself:
  //   - pre-aborted: the result is exactly
  //     { ok: false, attempts: 0,
  //       error: "payout webhook delivery aborted" }
  //     with no status, and the counting fetch is never
  //     called (0 calls) — the caller asked to stop before
  //     the delivery started;
  //   - abort during the backoff wait: the fake fetch
  //     answers 500 on its only call, the delivery enters
  //     the exponential backoff sleep (backoffMs 30000 x
  //     2^0 = 30000 ms, a wait that must never really run),
  //     the hanging sleep records the delay and aborts the
  //     signal from inside itself, and the result is
  //     exactly { ok: false, attempts: 1, status: 500,
  //     error: "payout webhook delivery aborted" } — the
  //     one attempt actually made stands with its status,
  //     and no second fetch is ever started.
  // The segment asserts all of this here, outside the
  // printed lines: an abort verdict that drifted would
  // fail the demo itself, not just a test.
  const abortDeliveryEndpoint =
    "https://payouts.example.com/hooks/payout";
  const abortPreController = new AbortController();
  abortPreController.abort();
  let abortPreFetchCalls = 0;
  const abortPreResult = await deliverPayoutWebhook(
    abortDeliveryEndpoint,
    webhook,
    {
      fetchImpl: async () => {
        abortPreFetchCalls += 1;
        return new Response("{}", { status: 200 });
      },
      sleepImpl: async () => {},
      signal: abortPreController.signal,
    },
  );
  const abortWaitController = new AbortController();
  let abortWaitFetchCalls = 0;
  const abortWaitSleeps: number[] = [];
  const abortWaitResult = await deliverPayoutWebhook(
    abortDeliveryEndpoint,
    webhook,
    {
      fetchImpl: async () => {
        abortWaitFetchCalls += 1;
        return new Response("{}", { status: 500 });
      },
      sleepImpl: (ms: number) => {
        abortWaitSleeps.push(ms);
        abortWaitController.abort();
        return new Promise<void>(() => {});
      },
      backoffMs: 30_000,
      maxAttempts: 3,
      signal: abortWaitController.signal,
    },
  );
  if (
    abortPreResult.ok !== false ||
    abortPreResult.attempts !== 0 ||
    abortPreResult.status !== undefined ||
    abortPreResult.error !== "payout webhook delivery aborted" ||
    abortPreFetchCalls !== 0 ||
    abortWaitResult.ok !== false ||
    abortWaitResult.attempts !== 1 ||
    abortWaitResult.status !== 500 ||
    abortWaitResult.error !== "payout webhook delivery aborted" ||
    abortWaitFetchCalls !== 1 ||
    JSON.stringify(abortWaitSleeps) !== JSON.stringify([30_000])
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhook AbortSignal abort does not match the hand-pinned contract (a pre-aborted signal must report { ok: false, attempts: 0, error: \"payout webhook delivery aborted\" } with zero fetch calls, and an abort inside the backoff sleep after a first 500 must report { ok: false, attempts: 1, status: 500, error: \"payout webhook delivery aborted\" } with exactly one fetch call and the entered sleep [30000])",
    );
  }
  lines.push(
    "",
    "Payout webhook AbortSignal abort (deliverPayoutWebhook honours an external AbortSignal, fake fetch + hanging fake sleep — no real network, no real wait):",
    `  endpoint: ${abortDeliveryEndpoint} (the main task's signed payout webhook, delivered on its own — no fan-out)`,
    `  pre-aborted signal: delivery ok=${abortPreResult.ok} attempts=${abortPreResult.attempts} error="${abortPreResult.error}"; fetch calls: ${abortPreFetchCalls} (the caller asked to stop before the delivery started, so no request was made and the abort is reported, not thrown)`,
    `  abort during the backoff wait: first answer 500 -> backoff sleep [${abortWaitSleeps.join(", ")}] ms entered, signal aborted inside the sleep; delivery ok=${abortWaitResult.ok} attempts=${abortWaitResult.attempts} status=${abortWaitResult.status} error="${abortWaitResult.error}"; fetch calls: ${abortWaitFetchCalls} (no second attempt was started — the pending wait was cut short, nothing really waited)`,
  );

  // Payout webhook freshness window segment (closing): every
  // webhook segment above verifies a signature — and a
  // signature has no expiry of its own, so a captured,
  // legitimately signed notification would verify forever.
  // The opt-in freshness window of `verifyPayoutWebhook`
  // (`{ maxAgeMs, maxFutureSkewMs, now }`, settlementWebhook,
  // unit-tested since the freshness and future-skew tests
  // landed) is the receiver's replay bound — never shown in
  // the demo until here. One notification is built from the
  // main PAID task under a fixed signing time and a fixed
  // eventId and signed with the shared demo secret, then the
  // SAME body and signature are verified under injected
  // receiver clocks, so the whole segment is byte-identical
  // on every run: fixed timestamp, injected clocks, zero
  // network, zero randomness. Hand-written expectations —
  // written out here from the VerifyPayoutWebhookOptions
  // docs and the freshness / future-skew tests, never
  // derived by calling verifyPayoutWebhook itself:
  //   - inside the window: receiver now 30 minutes after
  //     signing with maxAgeMs 3600000 (1 hour) verifies true;
  //   - boundary: receiver now exactly maxAgeMs after
  //     signing still verifies true — the boundary is
  //     inclusive, only `now - at > maxAgeMs` fails;
  //   - stale: receiver now 2 hours after signing returns
  //     false even though the same body and signature still
  //     verify true with no window configured — only the
  //     freshness gate rejects the stale replay;
  //   - future skew: a receiver now 2 hours BEFORE signing
  //     (the payload `at` lies 2 hours ahead of the
  //     receiver) with maxFutureSkewMs 3600000 returns
  //     false — a sender clock set too far ahead gains no
  //     unbounded replay window, and maxAgeMs alone never
  //     bounds that future direction.
  // The segment asserts all of this here, outside the
  // printed lines: a freshness verdict that drifted would
  // fail the demo itself, not just a test.
  const FRESHNESS_FIXED_AT = new Date("2026-03-28T09:00:00.000Z");
  const freshnessMaxAgeMs = 3_600_000;
  const freshnessMaxFutureSkewMs = 3_600_000;
  const freshnessWebhook = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    eventId: "evt_demo_freshness",
    now: FRESHNESS_FIXED_AT,
  });
  const freshnessBody = JSON.stringify(freshnessWebhook.payload);
  const freshnessWithinNow = new Date(
    FRESHNESS_FIXED_AT.getTime() + 30 * 60_000,
  );
  const freshnessBoundaryNow = new Date(
    FRESHNESS_FIXED_AT.getTime() + freshnessMaxAgeMs,
  );
  const freshnessBeyondNow = new Date(
    FRESHNESS_FIXED_AT.getTime() + 2 * freshnessMaxAgeMs,
  );
  const freshnessFutureNow = new Date(
    FRESHNESS_FIXED_AT.getTime() - 2 * freshnessMaxFutureSkewMs,
  );
  const freshnessWithinWindow = verifyPayoutWebhook(
    freshnessBody,
    freshnessWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { maxAgeMs: freshnessMaxAgeMs, now: freshnessWithinNow },
  );
  const freshnessAtBoundary = verifyPayoutWebhook(
    freshnessBody,
    freshnessWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { maxAgeMs: freshnessMaxAgeMs, now: freshnessBoundaryNow },
  );
  const freshnessBeyondWindow = verifyPayoutWebhook(
    freshnessBody,
    freshnessWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { maxAgeMs: freshnessMaxAgeMs, now: freshnessBeyondNow },
  );
  const freshnessBeyondWindowSignatureOnly = verifyPayoutWebhook(
    freshnessBody,
    freshnessWebhook.signature,
    DEMO_WEBHOOK_SECRET,
  );
  const freshnessFutureBeyondSkew = verifyPayoutWebhook(
    freshnessBody,
    freshnessWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { maxFutureSkewMs: freshnessMaxFutureSkewMs, now: freshnessFutureNow },
  );
  if (
    freshnessWebhook.payload.taskId !== "DEMO-001" ||
    freshnessWebhook.payload.eventId !== "evt_demo_freshness" ||
    freshnessWebhook.payload.at !== "2026-03-28T09:00:00.000Z" ||
    freshnessWithinWindow !== true ||
    freshnessAtBoundary !== true ||
    freshnessBeyondWindow !== false ||
    freshnessBeyondWindowSignatureOnly !== true ||
    freshnessFutureBeyondSkew !== false
  ) {
    throw new Error(
      "demo fixture broken: verifyPayoutWebhook freshness window does not match the hand-pinned contract (the fixed notification must verify inside the maxAgeMs window and exactly at its inclusive boundary, must fail closed past the window even though its signature alone still verifies, and must fail closed when its at lies beyond maxFutureSkewMs ahead of the receiver)",
    );
  }
  lines.push(
    "",
    "Payout webhook freshness window (verifyPayoutWebhook with { maxAgeMs } rejects a validly signed but stale notification):",
    `  notification (main task DEMO-001, fixed signing time ${freshnessWebhook.payload.at}): eventId ${freshnessWebhook.payload.eventId} signed with the demo secret; freshness window maxAgeMs ${freshnessMaxAgeMs} ms (1 hour) — the secret itself is never printed`,
    `  inside the window: receiver now ${freshnessWithinNow.toISOString()} (30 minutes after signing) with maxAgeMs ${freshnessMaxAgeMs} -> verifies: ${freshnessWithinWindow}; boundary: receiver now ${freshnessBoundaryNow.toISOString()} (exactly maxAgeMs after signing) -> verifies: ${freshnessAtBoundary} (the boundary is inclusive — only now - at > maxAgeMs fails)`,
    `  stale replay fails closed: receiver now ${freshnessBeyondNow.toISOString()} (2 hours after signing, same body and signature) -> verifies: ${freshnessBeyondWindow} (the signature alone still verifies: ${freshnessBeyondWindowSignatureOnly} — only the freshness gate rejects it, bounding replays of a legitimately signed old notification)`,
    `  future skew fails closed: receiver now ${freshnessFutureNow.toISOString()} (the payload at lies 2 hours ahead of the receiver) with maxFutureSkewMs ${freshnessMaxFutureSkewMs} -> verifies: ${freshnessFutureBeyondSkew} (a sender clock set too far ahead gains no unbounded replay window — maxAgeMs alone never bounds the future direction)`,
  );

  // Payout webhook event-id gate segment (closing): the
  // freshness segment above bounds replays in time — but
  // a receiver that deduplicates on `eventId`
  // (`PayoutEventDedupe`) has no key to deduplicate on
  // when the notification carries none at all. The
  // opt-in `requireEventId` gate of
  // `verifyPayoutWebhook` (settlementWebhook,
  // unit-tested since the requireEventId tests landed)
  // closes that gap, and the demo never showed it until
  // here. Two notifications are built from the main
  // PAID task under one fixed signing time and signed
  // with the shared demo secret: one carries a fixed
  // `eventId`, the other is the same payload with
  // `eventId` dropped and re-signed over its own bytes
  // (a signed-but-keyless notification — the shape a
  // sender that never assigns ids would emit). The
  // SAME bodies and signatures are then verified with
  // and without the gate, so the whole segment is
  // byte-identical on every run: fixed timestamp, zero
  // network, zero randomness. Hand-written expectations
  // — written out here from the VerifyPayoutWebhookOptions
  // docs and the requireEventId tests, never derived by
  // calling verifyPayoutWebhook itself:
  //   - keyed with the gate: verifies true — the gate
  //     only demands a usable dedupe key, and this
  //     notification carries one;
  //   - keyed without the gate: verifies true — the
  //     gate is opt-in and changes nothing for a keyed
  //     notification;
  //   - keyless with the gate: returns false even
  //     though the signature matches — fail-closed, so
  //     a signed-but-keyless notification can never
  //     silently defeat replay detection;
  //   - keyless without the gate: verifies true — the
  //     legacy default, a keyless payload still verifies
  //     on its signature alone.
  // The segment asserts all of this here, outside the
  // printed lines: a gate verdict that drifted would
  // fail the demo itself, not just a test.
  const REQUIRE_EVENT_ID_FIXED_AT = new Date("2026-03-28T10:00:00.000Z");
  const requireEventIdWebhook = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    eventId: "evt_demo_require_event_id",
    now: REQUIRE_EVENT_ID_FIXED_AT,
  });
  const requireEventIdKeyedBody = JSON.stringify(requireEventIdWebhook.payload);
  const { eventId: _droppedEventId, ...requireEventIdKeylessPayload } =
    requireEventIdWebhook.payload;
  const requireEventIdKeylessBody = JSON.stringify(
    requireEventIdKeylessPayload,
  );
  const requireEventIdKeylessSignature =
    "sha256=" +
    createHmac("sha256", DEMO_WEBHOOK_SECRET)
      .update(requireEventIdKeylessBody, "utf8")
      .digest("hex");
  const requireEventIdKeyedWithGate = verifyPayoutWebhook(
    requireEventIdKeyedBody,
    requireEventIdWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { requireEventId: true },
  );
  const requireEventIdKeyedWithoutGate = verifyPayoutWebhook(
    requireEventIdKeyedBody,
    requireEventIdWebhook.signature,
    DEMO_WEBHOOK_SECRET,
  );
  const requireEventIdKeylessWithGate = verifyPayoutWebhook(
    requireEventIdKeylessBody,
    requireEventIdKeylessSignature,
    DEMO_WEBHOOK_SECRET,
    { requireEventId: true },
  );
  const requireEventIdKeylessWithoutGate = verifyPayoutWebhook(
    requireEventIdKeylessBody,
    requireEventIdKeylessSignature,
    DEMO_WEBHOOK_SECRET,
  );
  if (
    requireEventIdWebhook.payload.taskId !== "DEMO-001" ||
    requireEventIdWebhook.payload.eventId !== "evt_demo_require_event_id" ||
    requireEventIdWebhook.payload.at !== "2026-03-28T10:00:00.000Z" ||
    requireEventIdKeyedWithGate !== true ||
    requireEventIdKeyedWithoutGate !== true ||
    requireEventIdKeylessWithGate !== false ||
    requireEventIdKeylessWithoutGate !== true
  ) {
    throw new Error(
      "demo fixture broken: verifyPayoutWebhook requireEventId gate does not match the hand-pinned contract (the keyed notification must verify with and without the gate, the keyless notification must fail closed under the gate and still verify without it)",
    );
  }
  lines.push(
    "",
    "Payout webhook event-id gate (verifyPayoutWebhook with { requireEventId: true } rejects a validly signed notification that carries no eventId):",
    `  keyed notification (main task DEMO-001, fixed signing time ${requireEventIdWebhook.payload.at}): eventId evt_demo_require_event_id signed with the demo secret; the keyless copy drops eventId and is signed over its own bytes — the secret itself is never printed`,
    `  with the gate: keyed verifies: ${requireEventIdKeyedWithGate}; keyless verifies: ${requireEventIdKeylessWithGate} (fail-closed — a signed-but-keyless notification would leave a receiver that deduplicates on eventId with no key, silently defeating replay detection)`,
    `  without the gate (legacy default): keyed verifies: ${requireEventIdKeyedWithoutGate}; keyless verifies: ${requireEventIdKeylessWithoutGate} (the gate is opt-in — a keyless payload still verifies on its signature alone)`,
  );

  // Payout webhook strict verification segment (closing):
  // the freshness segment bounds replays in time with an
  // opt-in window and the event-id gate segment demands a
  // dedupe key with an opt-in gate — but neither shows
  // the recommended receiver path, `verifyPayoutWebhookStrict`
  // (settlementWebhook, unit-tested since the strict
  // tests landed), which switches all three gates on by
  // default in one call: `maxAgeMs` 5 minutes,
  // `maxFutureSkewMs` 60 seconds, `requireEventId: true`.
  // One fixed notification is built from the main PAID
  // task under a pinned signing time and signed with the
  // shared demo secret, and the same body and signature
  // are then verified under injected receiver clocks —
  // plus a keyless copy (the same payload with `eventId`
  // dropped and re-signed over its own bytes, the shape a
  // sender that never assigns ids would emit). The whole
  // segment is byte-identical on every run: fixed
  // timestamp, zero network, zero randomness.
  // Hand-written expectations — written out here from
  // the verifyPayoutWebhookStrict docs and the strict
  // tests, never derived by calling
  // verifyPayoutWebhookStrict itself:
  //   - fresh: receiver now 1 minute after signing
  //     verifies true — inside the default 5-minute
  //     maxAgeMs, with a usable eventId in place;
  //   - max-age boundary: receiver now exactly
  //     STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS (300000 ms)
  //     after signing verifies true (the boundary is
  //     inclusive), and 1 ms later returns false — the
  //     named default constant itself, read off the
  //     library export rather than re-pinned as a
  //     literal window, is what bounds the replay;
  //   - future-skew boundary: receiver now 30 seconds
  //     before signing (the payload 30 seconds ahead)
  //     verifies true, receiver now exactly
  //     STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS
  //     (60000 ms) before signing still verifies true
  //     (the boundary is inclusive), and 1 ms earlier
  //     returns false even though the signature alone
  //     still verifies — the named default constant
  //     itself is what bounds a sender clock set too
  //     far ahead, the future-side twin of the max-age
  //     gate (maxAgeMs alone never bounds that
  //     direction);
  //   - stale: receiver now 10 minutes after signing
  //     returns false even though the same body and
  //     signature still verify true with no gates
  //     configured — only the strict age gate rejects
  //     the captured old webhook, bounding replays of
  //     a legitimately signed notification to the
  //     5-minute window;
  //   - keyless: the fresh keyless copy returns false
  //     even though its signature matches — the
  //     default requireEventId gate fails closed, so a
  //     signed-but-keyless notification can never
  //     silently defeat replay detection on the
  //     recommended path either.
  // The segment asserts all of this here, outside the
  // printed lines: a strict verdict that drifted would
  // fail the demo itself, not just a test.
  const STRICT_FIXED_AT = new Date("2026-03-28T11:00:00.000Z");
  const strictWebhook = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    eventId: "evt_demo_strict_webhook",
    now: STRICT_FIXED_AT,
  });
  const strictBody = JSON.stringify(strictWebhook.payload);
  const { eventId: _droppedStrictEventId, ...strictKeylessPayload } =
    strictWebhook.payload;
  const strictKeylessBody = JSON.stringify(strictKeylessPayload);
  const strictKeylessSignature =
    "sha256=" +
    createHmac("sha256", DEMO_WEBHOOK_SECRET)
      .update(strictKeylessBody, "utf8")
      .digest("hex");
  const strictFreshNow = new Date(STRICT_FIXED_AT.getTime() + 60_000);
  const strictBoundaryNow = new Date(
    STRICT_FIXED_AT.getTime() + STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS,
  );
  const strictPastBoundaryNow = new Date(
    STRICT_FIXED_AT.getTime() + STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS + 1,
  );
  const strictWithinSkewNow = new Date(STRICT_FIXED_AT.getTime() - 30_000);
  const strictSkewBoundaryNow = new Date(
    STRICT_FIXED_AT.getTime() - STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS,
  );
  const strictPastSkewBoundaryNow = new Date(
    STRICT_FIXED_AT.getTime() - STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS - 1,
  );
  const strictStaleNow = new Date(STRICT_FIXED_AT.getTime() + 10 * 60_000);
  const strictFresh = verifyPayoutWebhookStrict(
    strictBody,
    strictWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { now: strictFreshNow },
  );
  const strictAtMaxAgeBoundary = verifyPayoutWebhookStrict(
    strictBody,
    strictWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { now: strictBoundaryNow },
  );
  const strictPastMaxAgeBoundary = verifyPayoutWebhookStrict(
    strictBody,
    strictWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { now: strictPastBoundaryNow },
  );
  const strictWithinFutureSkew = verifyPayoutWebhookStrict(
    strictBody,
    strictWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { now: strictWithinSkewNow },
  );
  const strictAtFutureSkewBoundary = verifyPayoutWebhookStrict(
    strictBody,
    strictWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { now: strictSkewBoundaryNow },
  );
  const strictPastFutureSkewBoundary = verifyPayoutWebhookStrict(
    strictBody,
    strictWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { now: strictPastSkewBoundaryNow },
  );
  const strictStale = verifyPayoutWebhookStrict(
    strictBody,
    strictWebhook.signature,
    DEMO_WEBHOOK_SECRET,
    { now: strictStaleNow },
  );
  const strictStaleSignatureOnly = verifyPayoutWebhook(
    strictBody,
    strictWebhook.signature,
    DEMO_WEBHOOK_SECRET,
  );
  const strictKeyless = verifyPayoutWebhookStrict(
    strictKeylessBody,
    strictKeylessSignature,
    DEMO_WEBHOOK_SECRET,
    { now: strictFreshNow },
  );
  if (
    strictWebhook.payload.taskId !== "DEMO-001" ||
    strictWebhook.payload.eventId !== "evt_demo_strict_webhook" ||
    strictWebhook.payload.at !== "2026-03-28T11:00:00.000Z" ||
    STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS !== 300_000 ||
    STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS !== 60_000 ||
    strictFresh !== true ||
    strictAtMaxAgeBoundary !== true ||
    strictPastMaxAgeBoundary !== false ||
    strictWithinFutureSkew !== true ||
    strictAtFutureSkewBoundary !== true ||
    strictPastFutureSkewBoundary !== false ||
    strictStale !== false ||
    strictStaleSignatureOnly !== true ||
    strictKeyless !== false
  ) {
    throw new Error(
      "demo fixture broken: verifyPayoutWebhookStrict does not match the hand-pinned contract (STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS must be 300000 and STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS must be 60000, the fresh notification must verify under the strict defaults, the same notification exactly at the max-age boundary must still verify while 1 ms past it and 10 minutes after signing it must fail closed even though its signature alone still verifies, the same notification with its payload 30 seconds and exactly at the future-skew boundary ahead of the receiver must still verify while 1 ms further ahead it must fail closed, and the fresh keyless copy must fail closed under the default requireEventId gate)",
    );
  }
  lines.push(
    "",
    "Payout webhook strict verification (verifyPayoutWebhookStrict applies all three gates by default — 5-minute maxAgeMs, 60-second maxFutureSkewMs, requireEventId):",
    `  notification (main task DEMO-001, fixed signing time ${strictWebhook.payload.at}): eventId ${strictWebhook.payload.eventId} signed with the demo secret; strict defaults: maxAgeMs STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS = ${STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS} ms (5 minutes), maxFutureSkewMs STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS = ${STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS} ms (60 seconds), requireEventId true — the secret itself is never printed`,
    `  fresh: receiver now ${strictFreshNow.toISOString()} (1 minute after signing) -> verifies: ${strictFresh}; stale replay fails closed: receiver now ${strictStaleNow.toISOString()} (10 minutes after signing, same body and signature) -> verifies: ${strictStale} (the signature alone still verifies: ${strictStaleSignatureOnly} — only the strict age gate rejects it, so a captured webhook cannot be replayed past the 5-minute window)`,
    `  max-age boundary: receiver now ${strictBoundaryNow.toISOString()} (exactly STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS after signing) -> verifies: ${strictAtMaxAgeBoundary} (inclusive); receiver now ${strictPastBoundaryNow.toISOString()} (1 ms past the boundary, same body and signature) -> verifies: ${strictPastMaxAgeBoundary} (only the strict max-age gate rejects it — the signature alone still verifies: ${strictStaleSignatureOnly})`,
    `  future-skew boundary: receiver now ${strictWithinSkewNow.toISOString()} (payload 30 seconds ahead, inside STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS) -> verifies: ${strictWithinFutureSkew}; receiver now ${strictSkewBoundaryNow.toISOString()} (payload exactly STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS ahead) -> verifies: ${strictAtFutureSkewBoundary} (inclusive); receiver now ${strictPastSkewBoundaryNow.toISOString()} (1 ms past the boundary, same body and signature) -> verifies: ${strictPastFutureSkewBoundary} (only the strict future-skew gate rejects it — the signature alone still verifies: ${strictStaleSignatureOnly})`,
    `  keyless fails closed: the same payload with eventId dropped and re-signed over its own bytes, receiver now ${strictFreshNow.toISOString()} -> verifies: ${strictKeyless} (the default requireEventId gate leaves a receiver that deduplicates on eventId with no key — strict is the recommended receiver path, not signature-only verification)`,
  );

  // Payout reference enforcement segment (closing): the
  // reconciliation branches above only ever FIND a settled
  // task whose PAYOUT_COMPLETE entry carries no payoutRef
  // after the fact (`unreconciledPayouts`). The opt-in
  // constructor switch `requirePayoutRef: true`
  // (taskLifecycle, unit-tested since the requirePayoutRef
  // tests landed) moves that check to dispatch time: a
  // PAYOUT_COMPLETE without a payoutRef throws
  // `payout reference required: …` and appends nothing, so
  // a settlement can never enter the audit trail without
  // naming the transfer it claims. Two dedicated tasks are
  // driven to PAYOUT_PENDING under fixed literal
  // timestamps — no network, no randomness, no wall clock:
  //   - DEMO-024 is constructed with
  //     `requirePayoutRef: true`; its ref-less
  //     PAYOUT_COMPLETE at 2026-03-29T09:35:00.000Z is
  //     rejected with the pinned error, its state stays
  //     PAYOUT_PENDING and its history stays at 7 entries;
  //     the same dispatch at 09:40 with the pinned
  //     payoutRef "xfer-demo-require-ref" then succeeds,
  //     and the history's last entry (seq 8) carries that
  //     reference verbatim;
  //   - DEMO-025 is constructed with the option unset
  //     (the advisory default); its ref-less
  //     PAYOUT_COMPLETE succeeds into PAID and its last
  //     entry carries no payoutRef — enforcement is
  //     opt-in and the default stays backward compatible.
  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs and the requirePayoutRef
  // tests, never derived from the gate itself. The
  // segment asserts all of this here, outside the printed
  // lines: an enforcement verdict that drifted would fail
  // the demo itself, not just a test.
  const requirePayoutRefTask = new TaskLifecycle("DEMO-024", {
    requirePayoutRef: true,
  });
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-29T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-29T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-29T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-29T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-29T09:20:00.000Z"],
    ["APPROVE", "reviewer", "2026-03-29T09:25:00.000Z"],
    ["REQUEST_PAYOUT", "contributor", "2026-03-29T09:30:00.000Z"],
  ] as const) {
    requirePayoutRefTask.dispatch(event, { actor, at });
  }
  let requirePayoutRefError = "";
  try {
    requirePayoutRefTask.dispatch("PAYOUT_COMPLETE", {
      actor: "system",
      at: "2026-03-29T09:35:00.000Z",
    });
  } catch (err) {
    requirePayoutRefError = err instanceof Error ? err.message : String(err);
  }
  const requirePayoutRefStateAfterReject = requirePayoutRefTask.state;
  const requirePayoutRefHistoryLengthAfterReject =
    requirePayoutRefTask.history.length;
  const requirePayoutRefPayoutRef = "xfer-demo-require-ref";
  requirePayoutRefTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-03-29T09:40:00.000Z",
    payoutRef: requirePayoutRefPayoutRef,
  });
  const requirePayoutRefDefaultTask = new TaskLifecycle("DEMO-025");
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-03-31T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-03-31T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-03-31T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-03-31T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-03-31T09:20:00.000Z"],
    ["APPROVE", "reviewer", "2026-03-31T09:25:00.000Z"],
    ["REQUEST_PAYOUT", "contributor", "2026-03-31T09:30:00.000Z"],
  ] as const) {
    requirePayoutRefDefaultTask.dispatch(event, { actor, at });
  }
  requirePayoutRefDefaultTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-03-31T09:35:00.000Z",
  });
  const requirePayoutRefLastEntry =
    requirePayoutRefTask.history[requirePayoutRefTask.history.length - 1]!;
  const requirePayoutRefDefaultLastEntry =
    requirePayoutRefDefaultTask.history[
      requirePayoutRefDefaultTask.history.length - 1
    ]!;
  if (
    requirePayoutRefError !==
      "payout reference required: PAYOUT_COMPLETE must carry a non-empty payoutRef when requirePayoutRef is enabled" ||
    requirePayoutRefStateAfterReject !== "PAYOUT_PENDING" ||
    requirePayoutRefHistoryLengthAfterReject !== 7 ||
    requirePayoutRefTask.state !== "PAID" ||
    requirePayoutRefTask.history.length !== 8 ||
    requirePayoutRefLastEntry.event !== "PAYOUT_COMPLETE" ||
    requirePayoutRefLastEntry.seq !== 8 ||
    requirePayoutRefLastEntry.payoutRef !== "xfer-demo-require-ref" ||
    requirePayoutRefLastEntry.at !== "2026-03-29T09:40:00.000Z" ||
    requirePayoutRefDefaultTask.state !== "PAID" ||
    requirePayoutRefDefaultTask.history.length !== 8 ||
    requirePayoutRefDefaultLastEntry.event !== "PAYOUT_COMPLETE" ||
    requirePayoutRefDefaultLastEntry.payoutRef !== undefined
  ) {
    throw new Error(
      "demo fixture broken: requirePayoutRef enforcement does not match the hand-pinned contract (the enforced task must reject a ref-less PAYOUT_COMPLETE with the pinned error and leave state and history untouched, must then settle under the pinned payoutRef carried verbatim on its last history entry, and the default task must still settle without a reference)",
    );
  }
  lines.push(
    "",
    "Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):",
    `  enforced task DEMO-024 (constructed with requirePayoutRef: true, driven to PAYOUT_PENDING under fixed timestamps): PAYOUT_COMPLETE without a payoutRef -> rejected: "${requirePayoutRefError}"; state after rejection: ${requirePayoutRefStateAfterReject}, history entries: ${requirePayoutRefHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  enforced task with the reference: PAYOUT_COMPLETE with payoutRef "${requirePayoutRefPayoutRef}" at 2026-03-29T09:40:00.000Z -> ${requirePayoutRefTask.state}; history last entry: seq ${requirePayoutRefLastEntry.seq} PAYOUT_COMPLETE payoutRef=${requirePayoutRefLastEntry.payoutRef} (the audit trail now names the transfer the settlement claims)`,
    `  default task DEMO-025 (requirePayoutRef unset — the advisory default): PAYOUT_COMPLETE without a payoutRef -> ${requirePayoutRefDefaultTask.state}; history last entry carries no payoutRef (backward compatible: enforcement is opt-in, so an unenforced task still settles on the advisory path)`,
  );

  // Payout amount enforcement segment (closing): the
  // reference segment above names *which transfer* a
  // settlement claims; the amount says *how much*. The
  // opt-in constructor switch `requirePayoutAmount: true`
  // (taskLifecycle, unit-tested since the
  // requirePayoutAmount tests landed) moves that check to
  // dispatch time: a PAYOUT_COMPLETE without a
  // payoutAmount throws `payout amount required: …` and
  // appends nothing, so a settlement can never enter the
  // audit trail without recording its amount. The gate
  // checks presence only — 0 is a legal amount — and it is
  // task configuration persisted in the snapshot (#1257),
  // so a rehydrated task enforces the same rule. Two
  // dedicated tasks are driven to PAYOUT_PENDING under
  // fixed literal timestamps — no network, no randomness,
  // no wall clock:
  //   - DEMO-104 is constructed with the option unset
  //     (the advisory default); its amount-less
  //     PAYOUT_COMPLETE at 2026-04-05T09:35:00.000Z
  //     succeeds into PAID and its last entry carries no
  //     payoutAmount — enforcement is opt-in and the
  //     default stays backward compatible;
  //   - DEMO-105 is constructed with
  //     `requirePayoutAmount: true`; its amount-less
  //     PAYOUT_COMPLETE at 2026-04-06T09:35:00.000Z is
  //     rejected with the pinned error, its state stays
  //     PAYOUT_PENDING and its history stays at 7 entries;
  //     the enforced task is snapshotted at that point
  //     and restored with `TaskLifecycle.fromJSON()` —
  //     the restored task's amount-less PAYOUT_COMPLETE
  //     at 09:36 is rejected with the same pinned error,
  //     so the gate survived the round-trip — and the
  //     same dispatch at 09:40 with the pinned
  //     payoutAmount 250 (an integer-cent amount,
  //     $250.00) then succeeds, and the history's last
  //     entry (seq 8) carries that amount verbatim.
  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs and the requirePayoutAmount
  // tests, never derived from the gate itself. The
  // segment asserts all of this here, outside the printed
  // lines: an enforcement verdict that drifted would fail
  // the demo itself, not just a test.
  const requirePayoutAmountDefaultTask = new TaskLifecycle("DEMO-104");
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-05T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-05T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-05T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-05T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-05T09:20:00.000Z"],
    ["APPROVE", "reviewer", "2026-04-05T09:25:00.000Z"],
    ["REQUEST_PAYOUT", "contributor", "2026-04-05T09:30:00.000Z"],
  ] as const) {
    requirePayoutAmountDefaultTask.dispatch(event, { actor, at });
  }
  requirePayoutAmountDefaultTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-05T09:35:00.000Z",
  });
  const requirePayoutAmountTask = new TaskLifecycle("DEMO-105", {
    requirePayoutAmount: true,
  });
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-06T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-06T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-06T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-06T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-06T09:20:00.000Z"],
    ["APPROVE", "reviewer", "2026-04-06T09:25:00.000Z"],
    ["REQUEST_PAYOUT", "contributor", "2026-04-06T09:30:00.000Z"],
  ] as const) {
    requirePayoutAmountTask.dispatch(event, { actor, at });
  }
  let requirePayoutAmountError = "";
  try {
    requirePayoutAmountTask.dispatch("PAYOUT_COMPLETE", {
      actor: "system",
      at: "2026-04-06T09:35:00.000Z",
    });
  } catch (err) {
    requirePayoutAmountError = err instanceof Error ? err.message : String(err);
  }
  const requirePayoutAmountStateAfterReject = requirePayoutAmountTask.state;
  const requirePayoutAmountHistoryLengthAfterReject =
    requirePayoutAmountTask.history.length;
  const requirePayoutAmountPayoutAmount = 250;
  const requirePayoutAmountSnapshot = requirePayoutAmountTask.toJSON();
  const requirePayoutAmountRestoredTask = TaskLifecycle.fromJSON(
    JSON.parse(JSON.stringify(requirePayoutAmountSnapshot)) as unknown,
  );
  let requirePayoutAmountRestoredError = "";
  try {
    requirePayoutAmountRestoredTask.dispatch("PAYOUT_COMPLETE", {
      actor: "system",
      at: "2026-04-06T09:36:00.000Z",
    });
  } catch (err) {
    requirePayoutAmountRestoredError =
      err instanceof Error ? err.message : String(err);
  }
  requirePayoutAmountRestoredTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-06T09:40:00.000Z",
    payoutAmount: requirePayoutAmountPayoutAmount,
  });
  const requirePayoutAmountDefaultLastEntry =
    requirePayoutAmountDefaultTask.history[
      requirePayoutAmountDefaultTask.history.length - 1
    ]!;
  const requirePayoutAmountRestoredLastEntry =
    requirePayoutAmountRestoredTask.history[
      requirePayoutAmountRestoredTask.history.length - 1
    ]!;
  if (
    requirePayoutAmountDefaultTask.state !== "PAID" ||
    requirePayoutAmountDefaultTask.history.length !== 8 ||
    requirePayoutAmountDefaultLastEntry.event !== "PAYOUT_COMPLETE" ||
    requirePayoutAmountDefaultLastEntry.payoutAmount !== undefined ||
    requirePayoutAmountError !==
      "payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled" ||
    requirePayoutAmountStateAfterReject !== "PAYOUT_PENDING" ||
    requirePayoutAmountHistoryLengthAfterReject !== 7 ||
    requirePayoutAmountTask.state !== "PAYOUT_PENDING" ||
    requirePayoutAmountTask.history.length !== 7 ||
    requirePayoutAmountSnapshot.requirePayoutAmount !== true ||
    requirePayoutAmountRestoredTask.id !== "DEMO-105" ||
    requirePayoutAmountRestoredError !== requirePayoutAmountError ||
    requirePayoutAmountRestoredTask.state !== "PAID" ||
    requirePayoutAmountRestoredTask.history.length !== 8 ||
    requirePayoutAmountRestoredLastEntry.event !== "PAYOUT_COMPLETE" ||
    requirePayoutAmountRestoredLastEntry.seq !== 8 ||
    requirePayoutAmountRestoredLastEntry.payoutAmount !== 250 ||
    requirePayoutAmountRestoredLastEntry.at !== "2026-04-06T09:40:00.000Z"
  ) {
    throw new Error(
      "demo fixture broken: requirePayoutAmount enforcement does not match the hand-pinned contract (the default task must still settle without an amount, the enforced task must reject an amount-less PAYOUT_COMPLETE with the pinned error and leave state and history untouched, the snapshot must carry the gate and the restored task must reject an amount-less completion the same way, and the restored task must then settle with the pinned payoutAmount carried verbatim on its last history entry)",
    );
  }
  lines.push(
    "",
    "Payout amount enforcement (requirePayoutAmount: true rejects a PAYOUT_COMPLETE that carries no payoutAmount):",
    `  default task DEMO-104 (requirePayoutAmount unset — the advisory default): PAYOUT_COMPLETE without a payoutAmount -> ${requirePayoutAmountDefaultTask.state}; history last entry carries no payoutAmount (backward compatible: enforcement is opt-in, so an unenforced task still settles on the advisory path)`,
    `  enforced task DEMO-105 (constructed with requirePayoutAmount: true, driven to PAYOUT_PENDING under fixed timestamps): PAYOUT_COMPLETE without a payoutAmount -> rejected: "${requirePayoutAmountError}"; state after rejection: ${requirePayoutAmountStateAfterReject}, history entries: ${requirePayoutAmountHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  snapshot round-trip keeps the gate: toJSON() writes requirePayoutAmount: true, and the restored task's PAYOUT_COMPLETE without a payoutAmount -> rejected: "${requirePayoutAmountRestoredError}" (the gate is task configuration persisted in the snapshot, not audit data — a rehydrated task enforces the same rule)`,
    `  restored task with the amount: PAYOUT_COMPLETE with payoutAmount ${requirePayoutAmountPayoutAmount} at 2026-04-06T09:40:00.000Z -> ${requirePayoutAmountRestoredTask.state}; history last entry: seq ${requirePayoutAmountRestoredLastEntry.seq} PAYOUT_COMPLETE payoutAmount=${requirePayoutAmountRestoredLastEntry.payoutAmount} (the audit trail now records how much the settlement claims)`,
  );

  // Actor attribution enforcement segment (closing): the
  // amount segment above proves *how much* a settlement
  // claims; this one proves *who* made each change. The
  // opt-in constructor switch `requireActor: true`
  // (taskLifecycle, unit-tested since the requireActor
  // tests landed) makes every `dispatch()` without an
  // `actor` throw `actor required: …` and append nothing,
  // so no state change can enter the audit trail without
  // a named actor — the counterpart to the advisory
  // default, under which an anonymous dispatch is legal
  // and the entry simply omits the actor. The gate
  // complements `rolePolicy`: a policy only constrains
  // the events it lists, while `requireActor` constrains
  // all of them. Like the payout gates it is task
  // configuration persisted in the snapshot (#1257), so
  // a rehydrated task enforces the same rule. Two
  // dedicated tasks are driven under fixed literal
  // timestamps — no network, no randomness, no wall
  // clock:
  //   - DEMO-106 is constructed with the option unset
  //     (the advisory default); its actor-less PUBLISH
  //     at 2026-04-08T09:00:00.000Z succeeds into OPEN
  //     and its single history entry carries no actor —
  //     enforcement is opt-in and the default stays
  //     backward compatible;
  //   - DEMO-107 is constructed with
  //     `requireActor: true`; its actor-less PUBLISH at
  //     2026-04-09T09:00:00.000Z is rejected with the
  //     pinned error and its state stays DRAFT with 0
  //     history entries; the same PUBLISH at 09:01 with
  //     actor "researcher" then succeeds into OPEN, and
  //     the history's single entry (seq 1) carries that
  //     actor verbatim. The enforced task is snapshotted
  //     at that point and restored with
  //     `TaskLifecycle.fromJSON()` — the restored task's
  //     actor-less ACCEPT at 09:05 is rejected with the
  //     same pinned error, so the gate survived the
  //     round-trip — and the same ACCEPT at 09:10 with
  //     actor "contributor" then succeeds into ACCEPTED,
  //     its history's last entry (seq 2) carrying that
  //     actor verbatim.
  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs and the requireActor tests,
  // never derived from the gate itself. The segment
  // asserts all of this here, outside the printed lines:
  // an enforcement verdict that drifted would fail the
  // demo itself, not just a test.
  const requireActorDefaultTask = new TaskLifecycle("DEMO-106");
  requireActorDefaultTask.dispatch("PUBLISH", {
    at: "2026-04-08T09:00:00.000Z",
  });
  const requireActorTask = new TaskLifecycle("DEMO-107", {
    requireActor: true,
  });
  let requireActorError = "";
  try {
    requireActorTask.dispatch("PUBLISH", {
      at: "2026-04-09T09:00:00.000Z",
    });
  } catch (err) {
    requireActorError = err instanceof Error ? err.message : String(err);
  }
  const requireActorStateAfterReject = requireActorTask.state;
  const requireActorHistoryLengthAfterReject =
    requireActorTask.history.length;
  requireActorTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-09T09:01:00.000Z",
  });
  const requireActorSnapshot = requireActorTask.toJSON();
  const requireActorRestoredTask = TaskLifecycle.fromJSON(
    JSON.parse(JSON.stringify(requireActorSnapshot)) as unknown,
  );
  let requireActorRestoredError = "";
  try {
    requireActorRestoredTask.dispatch("ACCEPT", {
      at: "2026-04-09T09:05:00.000Z",
    });
  } catch (err) {
    requireActorRestoredError =
      err instanceof Error ? err.message : String(err);
  }
  const requireActorRestoredStateAfterReject = requireActorRestoredTask.state;
  const requireActorRestoredHistoryLengthAfterReject =
    requireActorRestoredTask.history.length;
  requireActorRestoredTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-04-09T09:10:00.000Z",
  });
  const requireActorDefaultLastEntry =
    requireActorDefaultTask.history[requireActorDefaultTask.history.length - 1]!;
  const requireActorLastEntry =
    requireActorTask.history[requireActorTask.history.length - 1]!;
  const requireActorRestoredLastEntry =
    requireActorRestoredTask.history[
      requireActorRestoredTask.history.length - 1
    ]!;
  if (
    requireActorDefaultTask.state !== "OPEN" ||
    requireActorDefaultTask.history.length !== 1 ||
    requireActorDefaultLastEntry.event !== "PUBLISH" ||
    requireActorDefaultLastEntry.actor !== undefined ||
    requireActorDefaultLastEntry.at !== "2026-04-08T09:00:00.000Z" ||
    requireActorError !==
      "actor required: dispatch must carry a non-empty actor when requireActor is enabled" ||
    requireActorStateAfterReject !== "DRAFT" ||
    requireActorHistoryLengthAfterReject !== 0 ||
    requireActorTask.state !== "OPEN" ||
    requireActorTask.history.length !== 1 ||
    requireActorLastEntry.event !== "PUBLISH" ||
    requireActorLastEntry.seq !== 1 ||
    requireActorLastEntry.actor !== "researcher" ||
    requireActorLastEntry.at !== "2026-04-09T09:01:00.000Z" ||
    requireActorSnapshot.requireActor !== true ||
    requireActorRestoredTask.id !== "DEMO-107" ||
    requireActorRestoredError !== requireActorError ||
    requireActorRestoredStateAfterReject !== "OPEN" ||
    requireActorRestoredHistoryLengthAfterReject !== 1 ||
    requireActorRestoredTask.state !== "ACCEPTED" ||
    requireActorRestoredTask.history.length !== 2 ||
    requireActorRestoredLastEntry.event !== "ACCEPT" ||
    requireActorRestoredLastEntry.seq !== 2 ||
    requireActorRestoredLastEntry.actor !== "contributor" ||
    requireActorRestoredLastEntry.at !== "2026-04-09T09:10:00.000Z"
  ) {
    throw new Error(
      "demo fixture broken: requireActor enforcement does not match the hand-pinned contract (the default task must still publish without an actor, the enforced task must reject an actor-less PUBLISH with the pinned error and leave state and history untouched, the same dispatch with an actor must succeed and record it, the snapshot must carry the gate and the restored task must reject an actor-less ACCEPT the same way, and the restored task must then accept with the pinned actor carried verbatim on its last history entry)",
    );
  }
  lines.push(
    "",
    "Actor attribution enforcement (requireActor: true rejects a dispatch that carries no actor):",
    `  default task DEMO-106 (requireActor unset — the advisory default): PUBLISH without an actor -> ${requireActorDefaultTask.state}; history last entry carries no actor (backward compatible: enforcement is opt-in, so an unenforced task still attributes nothing and dispatches on the advisory path)`,
    `  enforced task DEMO-107 (constructed with requireActor: true): PUBLISH without an actor -> rejected: "${requireActorError}"; state after rejection: ${requireActorStateAfterReject}, history entries: ${requireActorHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  enforced task with an actor: PUBLISH with actor "researcher" at 2026-04-09T09:01:00.000Z -> ${requireActorTask.state}; history last entry: seq ${requireActorLastEntry.seq} PUBLISH actor=${requireActorLastEntry.actor} (the audit trail now names who made the change)`,
    `  snapshot round-trip keeps the gate: toJSON() writes requireActor: true, and the restored task's ACCEPT without an actor -> rejected: "${requireActorRestoredError}" (the gate is task configuration persisted in the snapshot, not audit data — a rehydrated task enforces the same rule); ACCEPT with actor "contributor" at 2026-04-09T09:10:00.000Z -> ${requireActorRestoredTask.state}; history last entry: seq ${requireActorRestoredLastEntry.seq} ACCEPT actor=${requireActorRestoredLastEntry.actor}`,
  );

  // Dispatch idempotency key segment (closing): the payout
  // flows above are exactly the flows whose callers retry —
  // a webhook redelivery, a client timeout, a queue replay.
  // `dispatch(event, { idempotencyKey })` (taskLifecycle,
  // unit-tested since the idempotency key tests landed) is
  // the retry-safety valve: the task remembers every key it
  // has successfully consumed, and a dispatch repeating a
  // known key with the same event and payload returns the
  // current state as a complete no-op — no audit entry
  // appended, no listener notified, and the transition not
  // even validated, so a retry that arrives after the task
  // already moved on cannot throw `invalid transition`.
  // The key is bound to the dispatch it first executed: the
  // same key under a different event, actor, or payout
  // amount is a different dispatch and is rejected with
  // `dispatch conflict: idempotency key … was already used
  // for …` instead of silently reporting success. A dispatch
  // that fails any check consumes nothing, so fixing a bad
  // call and retrying under the same key still executes. Two
  // dedicated tasks are driven under fixed literal
  // timestamps — no network, no randomness, no wall clock:
  //   - DEMO-026 carries a collecting listener. Its
  //     PUBLISH at 2026-04-02T09:00 under the pinned key
  //     "demo-idem-publish" lands OPEN with 1 history
  //     entry; the same event under the same key at
  //     09:01 returns OPEN and appends nothing (history
  //     stays 1, the listener is not notified again);
  //     its ACCEPT at 09:05 under a second pinned key
  //     moves it to ACCEPTED with 2 entries; a
  //     START_CAPTURE at 09:06 under the OLD publish key
  //     (a different, would-be legal event) is rejected
  //     with the pinned `dispatch conflict: idempotency
  //     key "demo-idem-publish" was already used for
  //     PUBLISH, got START_CAPTURE` error and appends
  //     nothing; and the stale PUBLISH at 09:07 under
  //     that same old key (now an illegal transition)
  //     still returns ACCEPTED without throwing — the
  //     same dispatch, replayed. The listener ends with
  //     exactly [PUBLISH, ACCEPT].
  //   - DEMO-027 first attempts ACCEPT from DRAFT at
  //     2026-04-03T09:00 under the pinned key
  //     "demo-idem-retry": the illegal transition throws
  //     the pinned `invalid transition: ACCEPT from
  //     DRAFT` error, appends nothing, and consumes no
  //     key; the corrected PUBLISH at 09:05 under the
  //     SAME key then succeeds into OPEN, and a final
  //     ACCEPT at 09:10 with no key at all appends
  //     normally into ACCEPTED — the keyless path keeps
  //     its exact pre-idempotency behavior.
  // Hand-written expectations — written out here from the
  // DispatchOptions docs and the idempotency key tests,
  // never derived from the dedupe itself. The segment
  // asserts all of this here, outside the printed lines:
  // a dedupe verdict that drifted would fail the demo
  // itself, not just a test.
  const idempotencyTask = new TaskLifecycle("DEMO-026");
  const idempotencyNotificationEvents: TaskEvent[] = [];
  idempotencyTask.subscribe((event) => {
    idempotencyNotificationEvents.push(event);
  });
  const idempotencyPublishKey = "demo-idem-publish";
  idempotencyTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-02T09:00:00.000Z",
    idempotencyKey: idempotencyPublishKey,
  });
  const idempotencyDuplicateReturn = idempotencyTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-02T09:01:00.000Z",
    idempotencyKey: idempotencyPublishKey,
  });
  const idempotencyHistoryLengthAfterDuplicate =
    idempotencyTask.history.length;
  idempotencyTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-04-02T09:05:00.000Z",
    idempotencyKey: "demo-idem-accept",
  });
  let idempotencyCrossEventError = "";
  try {
    idempotencyTask.dispatch("START_CAPTURE", {
      actor: "contributor",
      at: "2026-04-02T09:06:00.000Z",
      idempotencyKey: idempotencyPublishKey,
    });
  } catch (err) {
    idempotencyCrossEventError =
      err instanceof Error ? err.message : String(err);
  }
  const idempotencyStaleReturn = idempotencyTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-02T09:07:00.000Z",
    idempotencyKey: idempotencyPublishKey,
  });
  const idempotencyHistoryLengthAfterRetries = idempotencyTask.history.length;
  const idempotencyRetryTask = new TaskLifecycle("DEMO-027");
  const idempotencyRetryKey = "demo-idem-retry";
  let idempotencyFailedError = "";
  try {
    idempotencyRetryTask.dispatch("ACCEPT", {
      actor: "contributor",
      at: "2026-04-03T09:00:00.000Z",
      idempotencyKey: idempotencyRetryKey,
    });
  } catch (err) {
    idempotencyFailedError = err instanceof Error ? err.message : String(err);
  }
  const idempotencyRetryHistoryLengthAfterFailure =
    idempotencyRetryTask.history.length;
  idempotencyRetryTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-03T09:05:00.000Z",
    idempotencyKey: idempotencyRetryKey,
  });
  idempotencyRetryTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-04-03T09:10:00.000Z",
  });
  if (
    idempotencyDuplicateReturn !== "OPEN" ||
    idempotencyHistoryLengthAfterDuplicate !== 1 ||
    idempotencyCrossEventError !==
      'dispatch conflict: idempotency key "demo-idem-publish" was already used for PUBLISH, got START_CAPTURE' ||
    idempotencyStaleReturn !== "ACCEPTED" ||
    idempotencyHistoryLengthAfterRetries !== 2 ||
    idempotencyTask.state !== "ACCEPTED" ||
    idempotencyTask.history.length !== 2 ||
    idempotencyTask.history[0]!.event !== "PUBLISH" ||
    idempotencyTask.history[0]!.at !== "2026-04-02T09:00:00.000Z" ||
    idempotencyTask.history[1]!.event !== "ACCEPT" ||
    idempotencyTask.history[1]!.at !== "2026-04-02T09:05:00.000Z" ||
    idempotencyNotificationEvents.length !== 2 ||
    idempotencyNotificationEvents[0] !== "PUBLISH" ||
    idempotencyNotificationEvents[1] !== "ACCEPT" ||
    idempotencyFailedError !== "invalid transition: ACCEPT from DRAFT" ||
    idempotencyRetryHistoryLengthAfterFailure !== 0 ||
    idempotencyRetryTask.state !== "ACCEPTED" ||
    idempotencyRetryTask.history.length !== 2 ||
    idempotencyRetryTask.history[0]!.event !== "PUBLISH" ||
    idempotencyRetryTask.history[0]!.at !== "2026-04-03T09:05:00.000Z" ||
    idempotencyRetryTask.history[1]!.event !== "ACCEPT"
  ) {
    throw new Error(
      "demo fixture broken: dispatch idempotency keys do not match the hand-pinned contract (a repeated key with the same event and payload must return the current state with no history append and no listener notification, the same key under a different event must be rejected with the pinned dispatch conflict instead of silently reporting success, a stale replay of the same dispatch must still return the current state without throwing, a failed dispatch must consume no key so the corrected retry under the same key succeeds, and a keyless dispatch must append normally)",
    );
  }
  lines.push(
    "",
    "Dispatch idempotency keys (dispatch with { idempotencyKey } makes a retried dispatch a no-op):",
    `  same key, same event (DEMO-026): PUBLISH with idempotencyKey "${idempotencyPublishKey}" at 2026-04-02T09:00:00.000Z -> OPEN, history entries: 1; the same PUBLISH under the same key again -> returns ${idempotencyDuplicateReturn}, history entries: ${idempotencyHistoryLengthAfterDuplicate} (nothing was appended and the listener was not notified again — a redelivered request is answered from the consumed-key set, not re-executed)`,
    `  keys are bound to their dispatch (DEMO-026): ACCEPT under a second key -> ACCEPTED, history entries: 2; START_CAPTURE under the old key "${idempotencyPublishKey}" (a different, would-be legal event) -> rejected: "${idempotencyCrossEventError}", history entries: ${idempotencyHistoryLengthAfterRetries}; the stale PUBLISH under that same old key (now an illegal transition) -> returns ${idempotencyStaleReturn} without throwing (the transition is not even validated for a known key replaying the same dispatch — a late retry is safe to replay); listener notifications: [${idempotencyNotificationEvents.join(", ")}] (only the two real dispatches ever notified)`,
    `  a failed dispatch consumes no key (DEMO-027): ACCEPT from DRAFT with idempotencyKey "${idempotencyRetryKey}" -> rejected: "${idempotencyFailedError}"; history entries after the failure: ${idempotencyRetryHistoryLengthAfterFailure}; the corrected PUBLISH under the same key -> OPEN (the key was still free, so the retry executed instead of deduping)`,
    `  no key, no change (DEMO-027): ACCEPT with no idempotencyKey -> ${idempotencyRetryTask.state}; history entries: ${idempotencyRetryTask.history.length} (omitting the key preserves the exact pre-idempotency behavior — every keyless dispatch still validates and appends normally)`,
  );

  // Keyed audit hash chain segment (closing): the audit
  // hash-chain segment near the top of this demo verifies
  // the main task's UNKEYED chain — every link there is a
  // plain SHA-256 anyone can recompute. A task constructed
  // with `auditSecret` (TaskLifecycleOptions, unit-tested
  // since the keyed hash-chain tests landed) upgrades
  // every link to HMAC-SHA256 keyed by that secret, so a
  // persisted log rewrite needs the secret as well as the
  // data, and verification is fail-closed across modes.
  // One dedicated task is driven under fixed literal
  // timestamps — no network, no randomness, no wall clock:
  //   - DEMO-028 is constructed with the pinned demo
  //     audit secret and driven PUBLISH -> ACCEPT ->
  //     START_CAPTURE -> SUBMIT at 2026-04-04T09:00 /
  //     09:05 / 09:10 / 09:15, landing in SUBMITTED with
  //     exactly 4 history entries, genesis-linked to
  //     GENESIS_PREV_HASH with every successor linking
  //     to its predecessor's hash;
  //   - `verifyHistoryChain(history, { auditSecret })`
  //     with the correct secret returns true;
  //   - the same history under the pinned wrong secret
  //     returns false (no throw — a verdict, fail-closed);
  //   - a detached copy whose middle entry (index 2,
  //     START_CAPTURE) gains a payoutAmount of 999 it
  //     never carried returns false under the correct
  //     secret, and the original history still verifies
  //     afterwards, proving the tamper copy was detached;
  //   - the same keyed history verified with no secret
  //     at all returns false — a keyed chain never
  //     verifies unkeyed, exactly as an unkeyed chain
  //     never verifies under a secret.
  // The secrets themselves are never printed.
  // Hand-written expectations — written out here from
  // the TaskLifecycleOptions docs and the keyed
  // hash-chain tests, never derived from
  // verifyHistoryChain itself. The segment asserts all
  // of this here, outside the printed lines: a keyed
  // verdict that drifted would fail the demo itself,
  // not just a test.
  const auditSecretTask = new TaskLifecycle("DEMO-028", {
    auditSecret: DEMO_AUDIT_SECRET,
  });
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-04T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-04T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-04T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-04T09:15:00.000Z"],
  ] as const) {
    auditSecretTask.dispatch(event, { actor, at });
  }
  const auditSecretVerified = verifyHistoryChain(auditSecretTask.history, {
    auditSecret: DEMO_AUDIT_SECRET,
  });
  const auditSecretWrongVerified = verifyHistoryChain(
    auditSecretTask.history,
    { auditSecret: DEMO_AUDIT_WRONG_SECRET },
  );
  const auditSecretTamperedHistory = auditSecretTask.history.map(
    (entry) => ({ ...entry }),
  );
  auditSecretTamperedHistory[2] = {
    ...auditSecretTamperedHistory[2]!,
    payoutAmount: 999,
  };
  const auditSecretTamperedVerified = verifyHistoryChain(
    auditSecretTamperedHistory,
    { auditSecret: DEMO_AUDIT_SECRET },
  );
  const auditSecretUnkeyedVerified = verifyHistoryChain(
    auditSecretTask.history,
  );
  if (
    auditSecretTask.state !== "SUBMITTED" ||
    auditSecretTask.history.length !== 4 ||
    auditSecretTask.history[0]!.prevHash !== GENESIS_PREV_HASH ||
    auditSecretTask.history[1]!.prevHash !== auditSecretTask.history[0]!.hash ||
    auditSecretTask.history[2]!.prevHash !== auditSecretTask.history[1]!.hash ||
    auditSecretTask.history[3]!.prevHash !== auditSecretTask.history[2]!.hash ||
    auditSecretTask.history[0]!.event !== "PUBLISH" ||
    auditSecretTask.history[0]!.at !== "2026-04-04T09:00:00.000Z" ||
    auditSecretTask.history[3]!.event !== "SUBMIT" ||
    auditSecretTask.history[3]!.at !== "2026-04-04T09:15:00.000Z" ||
    auditSecretVerified !== true ||
    auditSecretWrongVerified !== false ||
    auditSecretTamperedVerified !== false ||
    auditSecretUnkeyedVerified !== false ||
    verifyHistoryChain(auditSecretTask.history, {
      auditSecret: DEMO_AUDIT_SECRET,
    }) !== true
  ) {
    throw new Error(
      "demo fixture broken: verifyHistoryChain auditSecret does not match the hand-pinned contract (the keyed history must verify under the correct secret with its genesis and successor links pinned, must return false under a wrong secret, must return false for a detached tampered copy under the correct secret while the original still verifies, and must return false with no secret at all)",
    );
  }
  lines.push(
    "",
    "Keyed audit hash chain (verifyHistoryChain with { auditSecret } verifies an HMAC-chained history only under its secret):",
    `  keyed task DEMO-028 (constructed with auditSecret, driven PUBLISH -> SUBMIT under fixed timestamps): history entries: 4; verifyHistoryChain with the correct secret: ${auditSecretVerified} (every link is HMAC-SHA256 keyed by the pinned secret — the secret itself is never printed)`,
    `  wrong secret: verifyHistoryChain: ${auditSecretWrongVerified} (the same history under a different secret recomputes no link — verification fails closed as false, never a throw)`,
    `  tampered copy: middle entry START_CAPTURE gains payoutAmount 999 — verifyHistoryChain with the correct secret: ${auditSecretTamperedVerified} (tamper detected: the stored HMAC no longer recomputes); original history after the tamper check: verifyHistoryChain: ${verifyHistoryChain(auditSecretTask.history, { auditSecret: DEMO_AUDIT_SECRET })} (detached copy — the keyed task's own history is untouched)`,
    `  no secret: verifyHistoryChain without a secret: ${auditSecretUnkeyedVerified} (a keyed chain never verifies unkeyed — fail-closed both ways, exactly as an unkeyed chain never verifies under a secret)`,
  );

  // Event-level RBAC segment (closing): every segment above
  // dispatches with named actors, but nothing ever checked
  // WHO may dispatch WHAT — the demo's actors were pure
  // audit decoration. The opt-in `rolePolicy`
  // (TaskLifecycleOptions, unit-tested since the RBAC tests
  // landed) maps covered events to an actor allowlist:
  // a covered dispatch whose actor is missing or outside
  // the list throws `actor not authorized for …` before
  // anything is appended; uncovered events skip the check
  // entirely; a task built without a policy skips it
  // everywhere. Two dedicated tasks are driven under fixed
  // literal timestamps — no network, no randomness, no
  // wall clock:
  //   - DEMO-029 carries the pinned DEMO_ROLE_POLICY
  //     (PUBLISH: [researcher], ACCEPT: [contributor],
  //     ARBITRATE_APPROVE / ARBITRATE_REJECT:
  //     [senior-moderator]). Its PUBLISH by contributor
  //     and its actor-less PUBLISH are both rejected with
  //     the pinned errors, leaving DRAFT / 0 entries; the
  //     allowlisted researcher then publishes and the
  //     allowlisted contributor accepts; the five
  //     uncovered events (START_CAPTURE, SUBMIT,
  //     BEGIN_REVIEW, REJECT, DISPUTE) run with no actor
  //     at all to DISPUTED / 7 entries; arbitration by
  //     contributor and actor-less arbitration are both
  //     rejected, leaving DISPUTED / 7 entries; the
  //     senior moderator then arbitrates to APPROVED.
  //   - DEMO-030 carries no policy: the same drive to
  //     DISPUTED and an actor-less ARBITRATE_APPROVE both
  //     succeed — the pre-policy behavior, unchanged.
  // Hand-written expectations — written out here from
  // the TaskLifecycleOptions docs and the RBAC tests,
  // never derived from the gate itself. The segment
  // asserts all of this here, outside the printed lines:
  // an authorization verdict that drifted would fail the
  // demo itself, not just a test. Honest limit: the
  // allowlist checks the actor NAME a dispatch carries;
  // authenticating that the caller really is that actor
  // is the caller's job, not this library's.
  const rolePolicyTask = new TaskLifecycle("DEMO-029", {
    rolePolicy: DEMO_ROLE_POLICY,
  });
  let rolePolicyPublishUnauthorizedError = "";
  try {
    rolePolicyTask.dispatch("PUBLISH", {
      actor: "contributor",
      at: "2026-04-06T09:00:00.000Z",
    });
  } catch (err) {
    rolePolicyPublishUnauthorizedError =
      err instanceof Error ? err.message : String(err);
  }
  let rolePolicyPublishMissingActorError = "";
  try {
    rolePolicyTask.dispatch("PUBLISH", {
      at: "2026-04-06T09:00:00.000Z",
    });
  } catch (err) {
    rolePolicyPublishMissingActorError =
      err instanceof Error ? err.message : String(err);
  }
  const rolePolicyStateAfterPublishRejects = rolePolicyTask.state;
  const rolePolicyHistoryLengthAfterPublishRejects =
    rolePolicyTask.history.length;
  rolePolicyTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-06T09:00:00.000Z",
  });
  rolePolicyTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-04-06T09:05:00.000Z",
  });
  for (const [event, at] of [
    ["START_CAPTURE", "2026-04-06T09:10:00.000Z"],
    ["SUBMIT", "2026-04-06T09:15:00.000Z"],
    ["BEGIN_REVIEW", "2026-04-06T09:20:00.000Z"],
    ["REJECT", "2026-04-06T09:25:00.000Z"],
    ["DISPUTE", "2026-04-06T09:30:00.000Z"],
  ] as const) {
    rolePolicyTask.dispatch(event, { at });
  }
  let rolePolicyArbitrateUnauthorizedError = "";
  try {
    rolePolicyTask.dispatch("ARBITRATE_APPROVE", {
      actor: "contributor",
      at: "2026-04-06T09:35:00.000Z",
    });
  } catch (err) {
    rolePolicyArbitrateUnauthorizedError =
      err instanceof Error ? err.message : String(err);
  }
  let rolePolicyArbitrateMissingActorError = "";
  try {
    rolePolicyTask.dispatch("ARBITRATE_APPROVE", {
      at: "2026-04-06T09:35:00.000Z",
    });
  } catch (err) {
    rolePolicyArbitrateMissingActorError =
      err instanceof Error ? err.message : String(err);
  }
  const rolePolicyStateAfterArbitrateRejects = rolePolicyTask.state;
  const rolePolicyHistoryLengthAfterArbitrateRejects =
    rolePolicyTask.history.length;
  rolePolicyTask.dispatch("ARBITRATE_APPROVE", {
    actor: "senior-moderator",
    at: "2026-04-06T09:40:00.000Z",
  });
  const rolePolicyDefaultTask = new TaskLifecycle("DEMO-030");
  for (const [event, at] of [
    ["PUBLISH", "2026-04-06T09:00:00.000Z"],
    ["ACCEPT", "2026-04-06T09:05:00.000Z"],
    ["START_CAPTURE", "2026-04-06T09:10:00.000Z"],
    ["SUBMIT", "2026-04-06T09:15:00.000Z"],
    ["BEGIN_REVIEW", "2026-04-06T09:20:00.000Z"],
    ["REJECT", "2026-04-06T09:25:00.000Z"],
    ["DISPUTE", "2026-04-06T09:30:00.000Z"],
    ["ARBITRATE_APPROVE", "2026-04-06T09:35:00.000Z"],
  ] as const) {
    rolePolicyDefaultTask.dispatch(event, { at });
  }
  if (
    rolePolicyPublishUnauthorizedError !==
      'actor not authorized for PUBLISH: "contributor" is not in [researcher]' ||
    rolePolicyPublishMissingActorError !==
      "actor not authorized for PUBLISH: policy requires an actor in [researcher]" ||
    rolePolicyStateAfterPublishRejects !== "DRAFT" ||
    rolePolicyHistoryLengthAfterPublishRejects !== 0 ||
    rolePolicyArbitrateUnauthorizedError !==
      'actor not authorized for ARBITRATE_APPROVE: "contributor" is not in [senior-moderator]' ||
    rolePolicyArbitrateMissingActorError !==
      "actor not authorized for ARBITRATE_APPROVE: policy requires an actor in [senior-moderator]" ||
    rolePolicyStateAfterArbitrateRejects !== "DISPUTED" ||
    rolePolicyHistoryLengthAfterArbitrateRejects !== 7 ||
    rolePolicyTask.state !== "APPROVED" ||
    rolePolicyTask.history.length !== 8 ||
    rolePolicyTask.history[0]!.event !== "PUBLISH" ||
    rolePolicyTask.history[0]!.actor !== "researcher" ||
    rolePolicyTask.history[0]!.at !== "2026-04-06T09:00:00.000Z" ||
    rolePolicyTask.history[2]!.actor !== undefined ||
    rolePolicyTask.history[7]!.event !== "ARBITRATE_APPROVE" ||
    rolePolicyTask.history[7]!.actor !== "senior-moderator" ||
    rolePolicyTask.history[7]!.at !== "2026-04-06T09:40:00.000Z" ||
    rolePolicyDefaultTask.state !== "APPROVED" ||
    rolePolicyDefaultTask.history.length !== 8 ||
    rolePolicyDefaultTask.history[7]!.event !== "ARBITRATE_APPROVE" ||
    rolePolicyDefaultTask.history[7]!.actor !== undefined
  ) {
    throw new Error(
      "demo fixture broken: rolePolicy does not match the hand-pinned contract (a covered event must reject an actor outside the allowlist and a missing actor with the pinned errors and no state or history change, an allowlisted actor must advance the task, uncovered events must run actor-less, and a task without a policy must arbitrate actor-less exactly as before)",
    );
  }
  lines.push(
    "",
    "Event-level RBAC (rolePolicy gates covered events to the listed actors):",
    `  policy task DEMO-029 (constructed with rolePolicy { PUBLISH: [researcher], ACCEPT: [contributor], ARBITRATE_APPROVE: [senior-moderator], ARBITRATE_REJECT: [senior-moderator] }): PUBLISH by researcher at 2026-04-06T09:00:00.000Z -> OPEN; ACCEPT by contributor -> ACCEPTED (the allowlist is an authorization check on the actor name, not identity authentication — a real deployment authenticates its actors itself)`,
    `  covered event, wrong or missing actor (DEMO-029): PUBLISH by contributor -> rejected: "${rolePolicyPublishUnauthorizedError}"; PUBLISH with no actor -> rejected: "${rolePolicyPublishMissingActorError}"; state after both rejections: ${rolePolicyStateAfterPublishRejects}, history entries: ${rolePolicyHistoryLengthAfterPublishRejects} (a rejected dispatch appends nothing — the check runs before the audit entry is written)`,
    `  uncovered events are unrestricted (DEMO-029): START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT and DISPUTE with no actor at all -> DISPUTED, history entries: 7 (the policy lists only PUBLISH, ACCEPT and the two arbitration events — every other event skips the check entirely)`,
    `  arbitration is moderator-only (DEMO-029): ARBITRATE_APPROVE by contributor -> rejected: "${rolePolicyArbitrateUnauthorizedError}"; ARBITRATE_APPROVE with no actor -> rejected: "${rolePolicyArbitrateMissingActorError}"; state after both rejections: ${rolePolicyStateAfterArbitrateRejects}, history entries: ${rolePolicyHistoryLengthAfterArbitrateRejects}; ARBITRATE_APPROVE by senior-moderator -> ${rolePolicyTask.state}, history entries: ${rolePolicyTask.history.length}`,
    `  no policy, no check (DEMO-030): a task constructed without rolePolicy is driven to DISPUTED and arbitrated with no actor at all -> ${rolePolicyDefaultTask.state}, history entries: ${rolePolicyDefaultTask.history.length} (omitting the policy preserves the exact pre-policy behavior — no event requires an actor anywhere)`,
  );
  // Preseeded idempotency keys segment (closing): the
  // dispatch idempotency segment above shows keys consumed
  // by live dispatches, but a task rebuilt from its audit
  // log alone loses them — history entries carry no key
  // set (keys are dispatch configuration, not audit
  // data). The `idempotencyKeys` constructor option
  // (TaskLifecycleOptions, unit-tested since the
  // idempotency key snapshot tests landed) is the
  // re-attachment path `fromHistory()` documents: seed
  // the rebuilt task with the keys its predecessor had
  // already consumed, and their exactly-once effect
  // survives the rebuild. Two dedicated tasks are driven
  // under fixed literal timestamps — no network, no
  // randomness, no wall clock:
  //   - DEMO-031 is constructed with the seed list
  //     ["demo-seed-publish", "demo-seed-publish",
  //     "demo-seed-accept"]: the duplicate entry is
  //     deduped (first occurrence wins), so its snapshot
  //     carries exactly DEMO_SEEDED_IDEMPOTENCY_KEYS. It
  //     carries a collecting listener. Its ACCEPT at
  //     2026-04-07T09:00 under the seeded key
  //     "demo-seed-accept" is an event with no edge from
  //     DRAFT, yet it returns DRAFT without throwing —
  //     a consumed key is a complete no-op: the
  //     transition is not validated, nothing is
  //     appended, no listener is notified. Its PUBLISH
  //     at 09:05 under the fresh key "demo-fresh-publish"
  //     lands OPEN, and the same ACCEPT event at 09:10
  //     under the fresh key "demo-fresh-accept" lands
  //     ACCEPTED — each fresh key consumed by its
  //     successful dispatch, so the closing snapshot
  //     lists the two seed keys followed by the two
  //     fresh keys.
  //   - A construction attempt with seed [""] throws
  //     the pinned `invalid option: idempotencyKeys
  //     entries must be non-empty strings, got ""`
  //     before any task exists — the same bar dispatch
  //     applies to a single key.
  //   - DEMO-032 carries no seed: its keyless PUBLISH
  //     at 2026-04-07T09:00 lands OPEN with 1 entry and
  //     its snapshot omits `idempotencyKeys` entirely —
  //     the pre-seeding behavior, unchanged.
  // Hand-written expectations — written out here from
  // the TaskLifecycleOptions docs and the idempotency
  // key snapshot tests, never derived from the seeding
  // itself. The segment asserts all of this here,
  // outside the printed lines: a seeding verdict that
  // drifted would fail the demo itself, not just a test.
  const seededIdempotencyTask = new TaskLifecycle("DEMO-031", {
    idempotencyKeys: [
      "demo-seed-publish",
      "demo-seed-publish",
      "demo-seed-accept",
    ],
  });
  const seededIdempotencyNotificationEvents: TaskEvent[] = [];
  seededIdempotencyTask.subscribe((event) => {
    seededIdempotencyNotificationEvents.push(event);
  });
  const seededIdempotencySnapshotKeysAfterSeed =
    seededIdempotencyTask.toJSON().idempotencyKeys ?? [];
  const seededIdempotencyNoopReturn = seededIdempotencyTask.dispatch(
    "ACCEPT",
    {
      actor: "contributor",
      at: "2026-04-07T09:00:00.000Z",
      idempotencyKey: "demo-seed-accept",
    },
  );
  const seededIdempotencyStateAfterNoop = seededIdempotencyTask.state;
  const seededIdempotencyHistoryLengthAfterNoop =
    seededIdempotencyTask.history.length;
  const seededIdempotencyNotificationCountAfterNoop =
    seededIdempotencyNotificationEvents.length;
  seededIdempotencyTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-07T09:05:00.000Z",
    idempotencyKey: "demo-fresh-publish",
  });
  seededIdempotencyTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-04-07T09:10:00.000Z",
    idempotencyKey: "demo-fresh-accept",
  });
  const seededIdempotencySnapshotKeysAfterFreshKeys =
    seededIdempotencyTask.toJSON().idempotencyKeys ?? [];
  let seededIdempotencyEmptySeedError = "";
  try {
    new TaskLifecycle("DEMO-031-EMPTY-SEED", { idempotencyKeys: [""] });
  } catch (err) {
    seededIdempotencyEmptySeedError =
      err instanceof Error ? err.message : String(err);
  }
  const seededIdempotencyDefaultTask = new TaskLifecycle("DEMO-032");
  seededIdempotencyDefaultTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-07T09:00:00.000Z",
  });
  const seededIdempotencyDefaultSnapshotKeys =
    seededIdempotencyDefaultTask.toJSON().idempotencyKeys;
  if (
    JSON.stringify(seededIdempotencySnapshotKeysAfterSeed) !==
      JSON.stringify(["demo-seed-publish", "demo-seed-accept"]) ||
    seededIdempotencyNoopReturn !== "DRAFT" ||
    seededIdempotencyStateAfterNoop !== "DRAFT" ||
    seededIdempotencyHistoryLengthAfterNoop !== 0 ||
    seededIdempotencyNotificationCountAfterNoop !== 0 ||
    seededIdempotencyTask.state !== "ACCEPTED" ||
    seededIdempotencyTask.history.length !== 2 ||
    seededIdempotencyTask.history[0]!.event !== "PUBLISH" ||
    seededIdempotencyTask.history[0]!.at !== "2026-04-07T09:05:00.000Z" ||
    seededIdempotencyTask.history[1]!.event !== "ACCEPT" ||
    seededIdempotencyTask.history[1]!.at !== "2026-04-07T09:10:00.000Z" ||
    seededIdempotencyNotificationEvents.length !== 2 ||
    seededIdempotencyNotificationEvents[0] !== "PUBLISH" ||
    seededIdempotencyNotificationEvents[1] !== "ACCEPT" ||
    JSON.stringify(seededIdempotencySnapshotKeysAfterFreshKeys) !==
      JSON.stringify([
        "demo-seed-publish",
        "demo-seed-accept",
        "demo-fresh-publish",
        "demo-fresh-accept",
      ]) ||
    seededIdempotencyEmptySeedError !==
      'invalid option: idempotencyKeys entries must be non-empty strings, got ""' ||
    seededIdempotencyDefaultTask.state !== "OPEN" ||
    seededIdempotencyDefaultTask.history.length !== 1 ||
    seededIdempotencyDefaultTask.history[0]!.event !== "PUBLISH" ||
    seededIdempotencyDefaultTask.history[0]!.at !==
      "2026-04-07T09:00:00.000Z" ||
    seededIdempotencyDefaultSnapshotKeys !== undefined
  ) {
    throw new Error(
      "demo fixture broken: preseeded idempotencyKeys does not match the hand-pinned contract (duplicate seed entries must dedupe in order in the snapshot, a dispatch under a seeded key must be a complete no-op even for an illegal event — no validation, no append, no notification — the same event under a fresh key must advance and consume the key, an empty-string seed must throw the pinned construction error, and a seed-free task must keep the exact pre-seeding behavior with no snapshot key field)",
    );
  }
  lines.push(
    "",
    "Preseeded idempotency keys (idempotencyKeys seeds a task with already-consumed dispatch keys):",
    `  seeded task DEMO-031 (constructed with idempotencyKeys ["demo-seed-publish", "demo-seed-publish", "demo-seed-accept"]): duplicate seed entries are deduped, first occurrence wins — snapshot idempotencyKeys: ${JSON.stringify(seededIdempotencySnapshotKeysAfterSeed)} (the re-attachment path for fromHistory(), whose audit log cannot carry the key set — keys are dispatch configuration, not audit data)`,
    `  seeded key, illegal event (DEMO-031): ACCEPT with idempotencyKey "demo-seed-accept" from DRAFT (no ACCEPT edge leaves DRAFT) -> returns ${seededIdempotencyNoopReturn}; state after: ${seededIdempotencyStateAfterNoop}, history entries: ${seededIdempotencyHistoryLengthAfterNoop}, listener notifications: ${seededIdempotencyNotificationCountAfterNoop} (a consumed key is a complete no-op — the transition is not even validated, nothing is appended, no listener is notified)`,
    `  same event, fresh keys (DEMO-031): PUBLISH with idempotencyKey "demo-fresh-publish" -> OPEN; ACCEPT with idempotencyKey "demo-fresh-accept" -> ${seededIdempotencyTask.state}, history entries: ${seededIdempotencyTask.history.length}; snapshot idempotencyKeys after both: ${JSON.stringify(seededIdempotencySnapshotKeysAfterFreshKeys)} (each fresh key is consumed by its successful dispatch — a later retry under either is a no-op)`,
    `  invalid seed (construction): idempotencyKeys [""] -> rejected: "${seededIdempotencyEmptySeedError}" (every seed must be a non-empty string — the same bar dispatch applies to a single key, checked at construction before any task exists)`,
    `  no seed, no change (DEMO-032): a task constructed without idempotencyKeys dispatches PUBLISH with no key at all -> ${seededIdempotencyDefaultTask.state}, history entries: ${seededIdempotencyDefaultTask.history.length}; snapshot idempotencyKeys: ${seededIdempotencyDefaultSnapshotKeys} (omitting the seed preserves the exact pre-seeding behavior — the snapshot omits the field while the key set is empty)`,
  );

  // Payout webhook timeout segment (closing): every
  // delivery segment above settles through a response —
  // a success, a retry, a clamped wait, an abort the
  // caller asked for. None of them shows the per-attempt
  // deadline itself: `deliverPayoutWebhook`'s `timeoutMs`
  // option (settlementWebhook, unit-tested since the
  // delivery tests landed) arms an `AbortController` on
  // every attempt, so a receiver that never answers
  // cannot hang the delivery forever. Here the main
  // task's signed webhook (built and verified above) is
  // delivered to one fixed endpoint in three pinned
  // forms, all through injected fetches — zero real
  // network, zero randomness:
  //   - hanging receiver: the injected fetch never
  //     answers on its own and only settles when its
  //     `init.signal` aborts (exactly how the real
  //     fetch behaves), so the pinned `timeoutMs: 50`
  //     is the only thing that can end the attempt;
  //     with `maxAttempts: 1` the delivery reports
  //     exactly { ok: false, attempts: 1,
  //     error: "webhook delivery timed out after 50ms" }
  //     with no status, after exactly 1 fetch call —
  //     reported, never thrown, per this module's
  //     convention. The 50 ms wait is the behaviour
  //     under test itself, at its pinned short length;
  //     no elapsed wall-clock duration is asserted.
  //   - invalid timeout: `timeoutMs: 0` is a caller
  //     configuration error, so the call throws the
  //     pinned `cannot deliver payout webhook:
  //     timeoutMs must be a positive number, got 0`
  //     before any request — the counting fetch is
  //     never called (0 calls).
  //   - loose timeout: the same endpoint answering 200
  //     at once under `timeoutMs: 5000` reports exactly
  //     { ok: true, attempts: 1, status: 200 } after
  //     1 fetch call — a generous deadline changes
  //     nothing when the receiver is fast.
  // Hand-written expectations — written out here from
  // the DeliverPayoutWebhookOptions docs and the
  // delivery tests, never derived by calling
  // deliverPayoutWebhook itself. The segment asserts
  // all of this here, outside the printed lines: a
  // timeout verdict that drifted would fail the demo
  // itself, not just a test.
  const timeoutDeliveryEndpoint =
    "https://payouts.example.com/hooks/payout";
  const timeoutDeliveryTimeoutMs = 50;
  let timeoutDeliveryFetchCalls = 0;
  const timeoutDeliveryResult = await deliverPayoutWebhook(
    timeoutDeliveryEndpoint,
    webhook,
    {
      fetchImpl: (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          timeoutDeliveryFetchCalls += 1;
          init.signal?.addEventListener(
            "abort",
            () => reject(new Error("The operation was aborted")),
            { once: true },
          );
        }),
      timeoutMs: timeoutDeliveryTimeoutMs,
      maxAttempts: 1,
    },
  );
  let timeoutDeliveryInvalidFetchCalls = 0;
  let timeoutDeliveryInvalidError = "";
  try {
    await deliverPayoutWebhook(timeoutDeliveryEndpoint, webhook, {
      fetchImpl: async () => {
        timeoutDeliveryInvalidFetchCalls += 1;
        return new Response("{}", { status: 200 });
      },
      timeoutMs: 0,
    });
  } catch (err) {
    timeoutDeliveryInvalidError =
      err instanceof Error ? err.message : String(err);
  }
  let timeoutDeliveryLooseFetchCalls = 0;
  const timeoutDeliveryLooseResult = await deliverPayoutWebhook(
    timeoutDeliveryEndpoint,
    webhook,
    {
      fetchImpl: async () => {
        timeoutDeliveryLooseFetchCalls += 1;
        return new Response("{}", { status: 200 });
      },
      timeoutMs: 5000,
    },
  );
  if (
    timeoutDeliveryResult.ok !== false ||
    timeoutDeliveryResult.attempts !== 1 ||
    timeoutDeliveryResult.status !== undefined ||
    timeoutDeliveryResult.error !==
      "webhook delivery timed out after 50ms" ||
    timeoutDeliveryFetchCalls !== 1 ||
    timeoutDeliveryInvalidError !==
      "cannot deliver payout webhook: timeoutMs must be a positive number, got 0" ||
    timeoutDeliveryInvalidFetchCalls !== 0 ||
    timeoutDeliveryLooseResult.ok !== true ||
    timeoutDeliveryLooseResult.attempts !== 1 ||
    timeoutDeliveryLooseResult.status !== 200 ||
    timeoutDeliveryLooseResult.error !== undefined ||
    timeoutDeliveryLooseFetchCalls !== 1
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhook timeoutMs does not match the hand-pinned contract (a hanging fetch under timeoutMs 50 with maxAttempts 1 must report { ok: false, attempts: 1, error: \"webhook delivery timed out after 50ms\" } with exactly one fetch call, timeoutMs 0 must throw the pinned configuration error with zero fetch calls, and an immediate 200 under timeoutMs 5000 must report { ok: true, attempts: 1, status: 200 } with exactly one fetch call)",
    );
  }
  lines.push(
    "",
    "Payout webhook timeout (deliverPayoutWebhook enforces a per-attempt timeoutMs, injected hanging fetch — no real network):",
    `  endpoint: ${timeoutDeliveryEndpoint} (the main task's signed payout webhook, delivered on its own — no fan-out)`,
    `  hanging receiver, pinned timeout: timeoutMs ${timeoutDeliveryTimeoutMs} with maxAttempts 1; the injected fetch never answers on its own and only settles when the per-attempt abort fires -> delivery ok=${timeoutDeliveryResult.ok} attempts=${timeoutDeliveryResult.attempts} error="${timeoutDeliveryResult.error}"; fetch calls: ${timeoutDeliveryFetchCalls} (the timeout is reported in the result, never thrown — the 50 ms wait is the behaviour under test itself, at its pinned short length, and no elapsed duration is asserted)`,
    `  invalid timeout (configuration): timeoutMs 0 -> rejected: "${timeoutDeliveryInvalidError}"; fetch calls: ${timeoutDeliveryInvalidFetchCalls} (an invalid timeout is a caller bug, so it throws before any request is made — a delivery outcome, by contrast, is only ever reported)`,
    `  loose timeout, immediate answer: timeoutMs 5000 and the endpoint answers 200 at once -> delivery ok=${timeoutDeliveryLooseResult.ok} attempts=${timeoutDeliveryLooseResult.attempts} status=${timeoutDeliveryLooseResult.status}; fetch calls: ${timeoutDeliveryLooseFetchCalls} (a generous deadline changes nothing when the receiver is fast — the success shape is exactly the untimed one)`,
  );

  // Payout webhook fan-out timeout override segment
  // (closing): the timeout segment above pins the
  // deadline on a single-endpoint delivery. The fan-out
  // delivery resolves `timeoutMs` PER ENDPOINT —
  // `endpoint.timeoutMs ?? opts.timeoutMs`
  // (settlementWebhook) — so one slow receiver can be
  // given a tight deadline without tightening the whole
  // fan-out, and a bad override is a per-endpoint
  // pre-flight failure that lands in that endpoint's
  // result instead of throwing for the call. Here the
  // main task's payout event is fanned out to the same
  // three fixed endpoints in three pinned forms — one
  // shared fixed `now` (2026-03-21T09:00:00.000Z) and
  // one shared fixed eventId ("evt_demo_fanout_timeout_001")
  // per call, each endpoint signed with its own demo
  // secret (placeholder values in this source, not real
  // credentials), all through injected fetches with an
  // injected no-op sleep and backoffMs 0 — zero real
  // network, zero randomness:
  //   - override: under a loose call-level
  //     `timeoutMs: 5000`, the slow endpoint pins its
  //     own `timeoutMs: 50` AND its own hanging fetch
  //     (per-endpoint `fetchImpl` override — it never
  //     answers on its own and only settles when the
  //     per-attempt abort fires). A timeout is a
  //     retryable failure, so the endpoint burns all
  //     3 default attempts at 50 ms each and reports
  //     exactly { ok: false, attempts: 3,
  //     error: "webhook delivery timed out after 50ms" }
  //     after exactly 3 fetch calls; billing and
  //     notifications (no override) answer 200 at once
  //     under the call-level deadline and report the
  //     unchanged success shape, and the results stay
  //     in input order — delivered 2, failed 1.
  //   - invalid override: the notifications endpoint
  //     pins `timeoutMs: 0`. That is a caller
  //     configuration error for that endpoint only, so
  //     the fan-out reports it as exactly
  //     { ok: false, attempts: 0,
  //     error: "cannot deliver payout webhook: timeoutMs must be a positive number, got 0" }
  //     and makes zero fetch calls to it, while billing
  //     and slow (answering 200 at once in this call)
  //     are unchanged — delivered 2, failed 1. (The
  //     same value at CALL level would throw for the
  //     whole call before any request, as the timeout
  //     segment's single-endpoint form showed.)
  //   - no override: no endpoint pins `timeoutMs` and
  //     the call does not set one either (the 5000 ms
  //     default applies) — all three endpoints report
  //     the unchanged success shape, delivered 3,
  //     failed 0: omitting the override preserves the
  //     exact fan-out behaviour of the segment above.
  // Hand-written expectations — written out here from
  // the PayoutWebhookEndpoint docs and the fan-out
  // tests, never derived by calling
  // deliverPayoutWebhookToMany itself. The segment
  // asserts all of this here, outside the printed
  // lines: an override verdict that drifted would fail
  // the demo itself, not just a test. Honest limit, as
  // in the timeout segment: the 50 ms waits are the
  // behaviour under test itself, at their pinned short
  // length; no elapsed wall-clock duration is asserted.
  const FANOUT_TIMEOUT_NOW = new Date("2026-03-21T09:00:00.000Z");
  const FANOUT_TIMEOUT_EVENT_ID = "evt_demo_fanout_timeout_001";
  const fanoutTimeoutCallTimeoutMs = 5000;
  const fanoutTimeoutOverrideMs = 50;
  const fanoutTimeoutEndpoints = [
    {
      name: "billing",
      url: "https://billing.example.com/hooks/payout",
      secret: ["demo-secret", "fanout-timeout", "billing"].join("-"),
    },
    {
      name: "slow",
      url: "https://slow.example.com/hooks/payout",
      secret: ["demo-secret", "fanout-timeout", "slow"].join("-"),
    },
    {
      name: "notifications",
      url: "https://notifications.example.com/hooks/payout",
      secret: ["demo-secret", "fanout-timeout", "notifications"].join("-"),
    },
  ] as const;
  const immediate200 = (count: (url: string) => void): PayoutWebhookFetchImpl =>
    async (url) => {
      count(url);
      return new Response("{}", { status: 200 });
    };
  // Override call: billing + notifications go through the
  // call-level counting fetch; slow goes through its own
  // per-endpoint hanging fetch.
  let fanoutTimeoutFastFetchCalls = 0;
  let fanoutTimeoutHangFetchCalls = 0;
  const fanoutTimeoutResult = await deliverPayoutWebhookToMany(
    task,
    fanoutTimeoutEndpoints.map((ep) =>
      ep.name === "slow"
        ? {
            url: ep.url,
            secret: ep.secret,
            timeoutMs: fanoutTimeoutOverrideMs,
            fetchImpl: ((_url: string, init: RequestInit) =>
              new Promise<Response>((_resolve, reject) => {
                fanoutTimeoutHangFetchCalls += 1;
                init.signal?.addEventListener(
                  "abort",
                  () => reject(new Error("The operation was aborted")),
                  { once: true },
                );
              })) as PayoutWebhookFetchImpl,
          }
        : { url: ep.url, secret: ep.secret },
    ),
    {
      fetchImpl: immediate200(() => {
        fanoutTimeoutFastFetchCalls += 1;
      }),
      sleepImpl: async () => {},
      backoffMs: 0,
      timeoutMs: fanoutTimeoutCallTimeoutMs,
      now: FANOUT_TIMEOUT_NOW,
      eventId: FANOUT_TIMEOUT_EVENT_ID,
    },
  );
  // Invalid-override call: notifications pins timeoutMs 0;
  // every endpoint would go through the counting fetch,
  // so the invalid endpoint's zero fetch calls are
  // observable per URL.
  const fanoutTimeoutInvalidCallsByUrl = new Map<string, number>();
  const fanoutTimeoutInvalidResult = await deliverPayoutWebhookToMany(
    task,
    fanoutTimeoutEndpoints.map((ep) =>
      ep.name === "notifications"
        ? { url: ep.url, secret: ep.secret, timeoutMs: 0 }
        : { url: ep.url, secret: ep.secret },
    ),
    {
      fetchImpl: immediate200((url) => {
        fanoutTimeoutInvalidCallsByUrl.set(
          url,
          (fanoutTimeoutInvalidCallsByUrl.get(url) ?? 0) + 1,
        );
      }),
      sleepImpl: async () => {},
      backoffMs: 0,
      timeoutMs: fanoutTimeoutCallTimeoutMs,
      now: FANOUT_TIMEOUT_NOW,
      eventId: FANOUT_TIMEOUT_EVENT_ID,
    },
  );
  const fanoutTimeoutInvalidFetchCalls =
    fanoutTimeoutInvalidCallsByUrl.get(fanoutTimeoutEndpoints[2].url) ?? 0;
  // No-override call: no timeoutMs anywhere — neither on
  // an endpoint nor at call level.
  const fanoutTimeoutPlainResult = await deliverPayoutWebhookToMany(
    task,
    fanoutTimeoutEndpoints.map(({ url, secret }) => ({ url, secret })),
    {
      fetchImpl: immediate200(() => {}),
      sleepImpl: async () => {},
      backoffMs: 0,
      now: FANOUT_TIMEOUT_NOW,
      eventId: FANOUT_TIMEOUT_EVENT_ID,
    },
  );
  const fanoutTimeoutOkShape = { ok: true, attempts: 1, status: 200 };
  if (
    fanoutTimeoutResult.delivered !== 2 ||
    fanoutTimeoutResult.failed !== 1 ||
    fanoutTimeoutResult.results.length !== 3 ||
    fanoutTimeoutResult.results[0]!.ok !== fanoutTimeoutOkShape.ok ||
    fanoutTimeoutResult.results[0]!.attempts !== 1 ||
    fanoutTimeoutResult.results[0]!.status !== 200 ||
    fanoutTimeoutResult.results[0]!.error !== undefined ||
    fanoutTimeoutResult.results[1]!.ok !== false ||
    fanoutTimeoutResult.results[1]!.attempts !== 3 ||
    fanoutTimeoutResult.results[1]!.status !== undefined ||
    fanoutTimeoutResult.results[1]!.error !==
      "webhook delivery timed out after 50ms" ||
    fanoutTimeoutResult.results[2]!.ok !== fanoutTimeoutOkShape.ok ||
    fanoutTimeoutResult.results[2]!.attempts !== 1 ||
    fanoutTimeoutResult.results[2]!.status !== 200 ||
    fanoutTimeoutResult.results[2]!.error !== undefined ||
    fanoutTimeoutHangFetchCalls !== 3 ||
    fanoutTimeoutFastFetchCalls !== 2 ||
    fanoutTimeoutInvalidResult.delivered !== 2 ||
    fanoutTimeoutInvalidResult.failed !== 1 ||
    fanoutTimeoutInvalidResult.results[0]!.ok !== true ||
    fanoutTimeoutInvalidResult.results[0]!.attempts !== 1 ||
    fanoutTimeoutInvalidResult.results[0]!.status !== 200 ||
    fanoutTimeoutInvalidResult.results[1]!.ok !== true ||
    fanoutTimeoutInvalidResult.results[1]!.attempts !== 1 ||
    fanoutTimeoutInvalidResult.results[1]!.status !== 200 ||
    fanoutTimeoutInvalidResult.results[2]!.ok !== false ||
    fanoutTimeoutInvalidResult.results[2]!.attempts !== 0 ||
    fanoutTimeoutInvalidResult.results[2]!.status !== undefined ||
    fanoutTimeoutInvalidResult.results[2]!.error !==
      "cannot deliver payout webhook: timeoutMs must be a positive number, got 0" ||
    fanoutTimeoutInvalidFetchCalls !== 0 ||
    (fanoutTimeoutInvalidCallsByUrl.get(fanoutTimeoutEndpoints[0].url) ?? 0) !== 1 ||
    (fanoutTimeoutInvalidCallsByUrl.get(fanoutTimeoutEndpoints[1].url) ?? 0) !== 1 ||
    fanoutTimeoutPlainResult.delivered !== 3 ||
    fanoutTimeoutPlainResult.failed !== 0 ||
    fanoutTimeoutPlainResult.results.some(
      (r) => r.ok !== true || r.attempts !== 1 || r.status !== 200 || r.error !== undefined,
    )
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhookToMany per-endpoint timeoutMs overrides do not match the hand-pinned contract (under a call-level timeoutMs 5000, the slow endpoint's timeoutMs 50 override with a hanging fetch must report { ok: false, attempts: 3, error: \"webhook delivery timed out after 50ms\" } after exactly 3 fetch calls while billing and notifications report { ok: true, attempts: 1, status: 200 } in input order; a timeoutMs 0 override must land as { ok: false, attempts: 0, error: \"cannot deliver payout webhook: timeoutMs must be a positive number, got 0\" } for that endpoint alone with zero fetch calls to it; and a fan-out with no override anywhere must deliver all three endpoints unchanged)",
    );
  }
  lines.push(
    "",
    "Payout webhook fan-out timeout overrides (deliverPayoutWebhookToMany resolves timeoutMs per endpoint — endpoint.timeoutMs ?? call-level timeoutMs, injected fetches — no real network):",
    `  shared eventId: ${FANOUT_TIMEOUT_EVENT_ID}, shared at: ${FANOUT_TIMEOUT_NOW.toISOString()} (one logical event for all three endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)`,
    `  pinned override, hanging receiver (slow, ${fanoutTimeoutEndpoints[1].url}): per-endpoint timeoutMs ${fanoutTimeoutOverrideMs} overrides the call-level ${fanoutTimeoutCallTimeoutMs}; the endpoint's own injected fetch never answers on its own and only settles when the per-attempt abort fires -> ok=${fanoutTimeoutResult.results[1]!.ok} attempts=${fanoutTimeoutResult.results[1]!.attempts} error="${fanoutTimeoutResult.results[1]!.error}"; fetch calls: ${fanoutTimeoutHangFetchCalls} (a timeout is a retryable failure, so the endpoint burns all 3 attempts at 50 ms each — the waits are the behaviour under test itself, at their pinned short length, and no elapsed duration is asserted)`,
    `  no override, same call (billing + notifications): neither endpoint pins timeoutMs, so the call-level ${fanoutTimeoutCallTimeoutMs} applies and both answer 200 at once -> billing ok=${fanoutTimeoutResult.results[0]!.ok} attempts=${fanoutTimeoutResult.results[0]!.attempts} status=${fanoutTimeoutResult.results[0]!.status}, notifications ok=${fanoutTimeoutResult.results[2]!.ok} attempts=${fanoutTimeoutResult.results[2]!.attempts} status=${fanoutTimeoutResult.results[2]!.status}; fan-out: ${fanoutTimeoutResult.delivered} delivered, ${fanoutTimeoutResult.failed} failed — results stay in input order (billing, slow, notifications) and the timed-out endpoint did not block the others`,
    `  invalid override, isolated failure (notifications): per-endpoint timeoutMs 0 -> its result is exactly { ok: false, attempts: 0, error: "${fanoutTimeoutInvalidResult.results[2]!.error}" }; fetch calls to that endpoint: ${fanoutTimeoutInvalidFetchCalls}; billing and slow (answering 200 at once in this call) are unchanged at ok=true attempts=1 status=200 — a bad per-endpoint override is reported for its own endpoint only, where the same value at call level would throw for the whole call before any request`,
    `  no overrides anywhere: no endpoint pins timeoutMs and the call sets none either (the 5000 ms default applies) -> all three endpoints ok=true attempts=1 status=200; fan-out: ${fanoutTimeoutPlainResult.delivered} delivered, ${fanoutTimeoutPlainResult.failed} failed (omitting the override preserves the exact pre-override fan-out behaviour)`,
  );

  // Payout webhook fan-out limits segment: the two
  // call-level guards of deliverPayoutWebhookToMany
  // (#559) that the fan-out segment above never
  // exercised — it fanned out to 3 endpoints with no
  // limits set, and the timeout-override segment only
  // varied per-endpoint timeoutMs. Here the same
  // task's payout event is fanned out under both
  // guards, with injected fetches and zero real
  // network:
  //   - maxEndpoints: 3 endpoints under a cap of 2
  //     throw a caller configuration error before
  //     any request is made (zero fetch calls) — an
  //     unbounded fan-out is how one settlement
  //     event turns into an endpoint explosion.
  //   - overallDeadlineMs: a 50 ms whole-call
  //     budget with two endpoints answering 200 at
  //     once and one hanging endpoint that only
  //     settles when its abort signal fires. The
  //     completed endpoints keep their results, the
  //     stopped endpoint reports the deadline
  //     timeout error (not the plain abort text),
  //     and the aggregate carries
  //     deadlineExceeded: true.
  // Hand-written expectations — written out here
  // from the DeliverPayoutWebhookToManyOptions docs
  // and the fan-out limits tests, never derived by
  // calling deliverPayoutWebhookToMany itself. The
  // segment asserts all of this here, outside the
  // printed lines: a limits verdict that drifted
  // would fail the demo itself, not just a test.
  // Honest limit, as in the timeout segments: the
  // 50 ms deadline wait is the behaviour under
  // test itself, at its pinned short length; no
  // elapsed wall-clock duration is asserted.
  const FANOUT_LIMITS_NOW = new Date("2026-03-22T09:00:00.000Z");
  const FANOUT_LIMITS_EVENT_ID = "evt_demo_fanout_limits_001";
  const fanoutLimitsMaxEndpoints = 2;
  const fanoutLimitsOverallDeadlineMs = 50;
  const fanoutLimitsEndpoints = [
    {
      name: "billing",
      url: "https://billing.example.com/hooks/payout",
      secret: "demo-fanout-limits-billing-secret-do-not-use-in-production",
    },
    {
      name: "risk",
      url: "https://risk.example.com/hooks/payout",
      secret: "demo-fanout-limits-risk-secret-do-not-use-in-production",
    },
    {
      name: "notifications",
      url: "https://notifications.example.com/hooks/payout",
      secret: "demo-fanout-limits-notifications-secret-do-not-use-in-production",
    },
  ] as const;
  // Over-cap call: 3 endpoints under maxEndpoints 2.
  // The counting fetch must never fire: the cap is a
  // call-level configuration error, checked before
  // any request, exactly like an empty endpoints
  // array or a non-PAID task.
  let fanoutLimitsOverCapFetchCalls = 0;
  let fanoutLimitsOverCapError = "";
  try {
    await deliverPayoutWebhookToMany(
      task,
      fanoutLimitsEndpoints.map(({ url, secret }) => ({ url, secret })),
      {
        fetchImpl: (async () => {
          fanoutLimitsOverCapFetchCalls += 1;
          return new Response("{}", { status: 200 });
        }) as PayoutWebhookFetchImpl,
        sleepImpl: async () => {},
        backoffMs: 0,
        maxEndpoints: fanoutLimitsMaxEndpoints,
        now: FANOUT_LIMITS_NOW,
        eventId: FANOUT_LIMITS_EVENT_ID,
      },
    );
  } catch (err) {
    fanoutLimitsOverCapError = err instanceof Error ? err.message : String(err);
  }
  // Deadline call: billing + notifications answer 200
  // at once; risk hangs and only settles when the
  // overall-deadline abort fires (its fetch rejects
  // on the abort signal, exactly like a real fetch).
  let fanoutLimitsDeadlineFetchCalls = 0;
  const fanoutLimitsDeadlineResult = await deliverPayoutWebhookToMany(
    task,
    fanoutLimitsEndpoints.map((ep) =>
      ep.name === "risk"
        ? {
            url: ep.url,
            secret: ep.secret,
            fetchImpl: ((_url: string, init: RequestInit) =>
              new Promise<Response>((_resolve, reject) => {
                fanoutLimitsDeadlineFetchCalls += 1;
                init.signal?.addEventListener(
                  "abort",
                  () => reject(new Error("The operation was aborted")),
                  { once: true },
                );
              })) as PayoutWebhookFetchImpl,
          }
        : { url: ep.url, secret: ep.secret },
    ),
    {
      fetchImpl: (async () => {
        fanoutLimitsDeadlineFetchCalls += 1;
        return new Response("{}", { status: 200 });
      }) as PayoutWebhookFetchImpl,
      sleepImpl: async () => {},
      backoffMs: 0,
      overallDeadlineMs: fanoutLimitsOverallDeadlineMs,
      now: FANOUT_LIMITS_NOW,
      eventId: FANOUT_LIMITS_EVENT_ID,
    },
  );
  if (
    fanoutLimitsOverCapError !==
      `cannot deliver payout webhook to many endpoints: 3 endpoints exceed maxEndpoints ${fanoutLimitsMaxEndpoints}` ||
    fanoutLimitsOverCapFetchCalls !== 0 ||
    fanoutLimitsDeadlineResult.delivered !== 2 ||
    fanoutLimitsDeadlineResult.failed !== 1 ||
    fanoutLimitsDeadlineResult.deadlineExceeded !== true ||
    fanoutLimitsDeadlineResult.results.length !== 3 ||
    fanoutLimitsDeadlineResult.results[0]!.ok !== true ||
    fanoutLimitsDeadlineResult.results[0]!.attempts !== 1 ||
    fanoutLimitsDeadlineResult.results[0]!.status !== 200 ||
    fanoutLimitsDeadlineResult.results[0]!.error !== undefined ||
    fanoutLimitsDeadlineResult.results[1]!.ok !== false ||
    fanoutLimitsDeadlineResult.results[1]!.attempts !== 1 ||
    fanoutLimitsDeadlineResult.results[1]!.status !== undefined ||
    fanoutLimitsDeadlineResult.results[1]!.error !==
      `payout webhook delivery timed out: overall deadline of ${fanoutLimitsOverallDeadlineMs}ms exceeded` ||
    fanoutLimitsDeadlineResult.results[2]!.ok !== true ||
    fanoutLimitsDeadlineResult.results[2]!.attempts !== 1 ||
    fanoutLimitsDeadlineResult.results[2]!.status !== 200 ||
    fanoutLimitsDeadlineResult.results[2]!.error !== undefined ||
    fanoutLimitsDeadlineFetchCalls !== 3
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhookToMany fan-out limits do not match the hand-pinned contract (3 endpoints under maxEndpoints 2 must throw \"cannot deliver payout webhook to many endpoints: 3 endpoints exceed maxEndpoints 2\" before any request, with zero fetch calls; and under overallDeadlineMs 50 the two answering endpoints must report { ok: true, attempts: 1, status: 200 } while the hanging endpoint reports { ok: false, attempts: 1, error: \"payout webhook delivery timed out: overall deadline of 50ms exceeded\" } with deadlineExceeded true and exactly 3 fetch calls, one per endpoint)",
    );
  }
  lines.push(
    "",
    "Payout webhook fan-out limits (deliverPayoutWebhookToMany maxEndpoints / overallDeadlineMs guards — injected fetches, no real network):",
    `  shared eventId: ${FANOUT_LIMITS_EVENT_ID}, shared at: ${FANOUT_LIMITS_NOW.toISOString()} (one logical event for all three endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)`,
    `  over-cap, fail-fast (maxEndpoints ${fanoutLimitsMaxEndpoints} for 3 endpoints): the call throws before any request -> error="${fanoutLimitsOverCapError}"; fetch calls: ${fanoutLimitsOverCapFetchCalls} (the cap is call-level configuration, not a per-endpoint outcome — a caller that miscounts its receivers learns it before a single endpoint is contacted)`,
    `  deadline, stopped endpoint kept honest (overallDeadlineMs ${fanoutLimitsOverallDeadlineMs}): billing ok=${fanoutLimitsDeadlineResult.results[0]!.ok} attempts=${fanoutLimitsDeadlineResult.results[0]!.attempts} status=${fanoutLimitsDeadlineResult.results[0]!.status}, notifications ok=${fanoutLimitsDeadlineResult.results[2]!.ok} attempts=${fanoutLimitsDeadlineResult.results[2]!.attempts} status=${fanoutLimitsDeadlineResult.results[2]!.status} — both completed before the budget expired and keep their results; risk ok=${fanoutLimitsDeadlineResult.results[1]!.ok} attempts=${fanoutLimitsDeadlineResult.results[1]!.attempts} error="${fanoutLimitsDeadlineResult.results[1]!.error}" (the deadline timeout text, not the plain abort text); fan-out: ${fanoutLimitsDeadlineResult.delivered} delivered, ${fanoutLimitsDeadlineResult.failed} failed, deadlineExceeded=${fanoutLimitsDeadlineResult.deadlineExceeded}; fetch calls: ${fanoutLimitsDeadlineFetchCalls} (one per endpoint — the deadline aborts the in-flight attempt, it does not retry it)`,
  );

  // Payout webhook fan-out concurrency segment: the
  // bounded pool of deliverPayoutWebhookToMany
  // (#1033) that the fan-out limits segment above
  // never exercised — it fanned out with no
  // `maxConcurrency` set, so every endpoint started
  // at once. Here the same task's payout event is
  // fanned out to 5 endpoints under a cap of 2, and
  // then again under a cap of 1, with injected
  // counting fetches and zero real network:
  //   - capped pool: billing is slow (250 ms) while
  //     risk, notifications, audit and archive
  //     answer at once, so the in-flight peak is
  //     exactly 2 — a 50-endpoint fan-out never
  //     opens 50 simultaneous connections — and
  //     all 5 endpoints still deliver, with results
  //     in input order.
  //   - strictly serial: under a cap of 1 the pool
  //     runs one endpoint at a time, in endpoint
  //     order, with an in-flight peak of exactly 1.
  // Hand-written expectations — written out here
  // from the DeliverPayoutWebhookToManyOptions docs
  // and the fan-out concurrency tests, never derived
  // by calling deliverPayoutWebhookToMany itself.
  // The segment asserts all of this here, outside
  // the printed lines: a concurrency verdict that
  // drifted would fail the demo itself, not just a
  // test. Honest limit: the 250 ms slow-endpoint
  // wait is the behaviour under test itself, at its
  // pinned length; no elapsed wall-clock duration
  // is asserted.
  const FANOUT_CONCURRENCY_NOW = new Date("2026-03-22T09:00:00.000Z");
  const FANOUT_CONCURRENCY_EVENT_ID = "evt_demo_fanout_concurrency_001";
  const fanoutConcurrencyMaxConcurrency = 2;
  const fanoutConcurrencySlowDelayMs = 250;
  const fanoutConcurrencyEndpoints = [
    {
      name: "billing",
      url: "https://billing.example.com/hooks/payout",
      secret: "test-secret-billing",
    },
    {
      name: "risk",
      url: "https://risk.example.com/hooks/payout",
      secret: "test-secret-risk",
    },
    {
      name: "notifications",
      url: "https://notifications.example.com/hooks/payout",
      secret: "test-secret-notifications",
    },
    {
      name: "audit",
      url: "https://audit.example.com/hooks/payout",
      secret: "test-secret-audit",
    },
    {
      name: "archive",
      url: "https://archive.example.com/hooks/payout",
      secret: "test-secret-archive",
    },
  ] as const;
  // A counting fetch in the fan-out concurrency
  // tests' shape: every call bumps the in-flight
  // count (and the peak) until it resolves or its
  // signal aborts, and records the endpoint name in
  // call order. The slow endpoint answers after its
  // pinned delay; the fast ones answer at once.
  const makeFanoutConcurrencyFetch = (slowName: string | null) => {
    let inFlight = 0;
    let peak = 0;
    const calls: string[] = [];
    const fetchImpl = ((url: string, init: RequestInit) => {
      const name =
        fanoutConcurrencyEndpoints.find((ep) => ep.url === url)?.name ??
        url;
      calls.push(name);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      const delayMs =
        name === slowName ? fanoutConcurrencySlowDelayMs : 0;
      return new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => {
          inFlight -= 1;
          resolve(new Response("{}", { status: 200 }));
        }, delayMs);
        const signal = init.signal;
        const onAbort = () => {
          clearTimeout(timer);
          inFlight -= 1;
          reject(new Error("The operation was aborted"));
        };
        if (signal) {
          if (signal.aborted) {
            onAbort();
          } else {
            signal.addEventListener("abort", onAbort, { once: true });
          }
        }
      });
    }) as PayoutWebhookFetchImpl;
    return {
      fetchImpl,
      calls,
      peak: () => peak,
    };
  };
  // Capped call: 5 endpoints under maxConcurrency 2,
  // billing slow, the rest immediate.
  const fanoutConcurrencyCounting =
    makeFanoutConcurrencyFetch("billing");
  const fanoutConcurrencyResult = await deliverPayoutWebhookToMany(
    task,
    fanoutConcurrencyEndpoints.map(({ url, secret }) => ({
      url,
      secret,
    })),
    {
      fetchImpl: fanoutConcurrencyCounting.fetchImpl,
      sleepImpl: async () => {},
      backoffMs: 0,
      maxConcurrency: fanoutConcurrencyMaxConcurrency,
      now: FANOUT_CONCURRENCY_NOW,
      eventId: FANOUT_CONCURRENCY_EVENT_ID,
    },
  );
  const fanoutConcurrencyPeak = fanoutConcurrencyCounting.peak();
  const fanoutConcurrencyFetchCalls = fanoutConcurrencyCounting.calls.length;
  const fanoutConcurrencyCallOrder = [...fanoutConcurrencyCounting.calls];
  // Serial call: the same 5 endpoints under
  // maxConcurrency 1, all immediate.
  const fanoutSerialCounting = makeFanoutConcurrencyFetch(null);
  const fanoutSerialResult = await deliverPayoutWebhookToMany(
    task,
    fanoutConcurrencyEndpoints.map(({ url, secret }) => ({
      url,
      secret,
    })),
    {
      fetchImpl: fanoutSerialCounting.fetchImpl,
      sleepImpl: async () => {},
      backoffMs: 0,
      maxConcurrency: 1,
      now: FANOUT_CONCURRENCY_NOW,
      eventId: FANOUT_CONCURRENCY_EVENT_ID,
    },
  );
  const fanoutSerialPeak = fanoutSerialCounting.peak();
  const fanoutSerialFetchCalls = fanoutSerialCounting.calls.length;
  const fanoutSerialCallOrder = [...fanoutSerialCounting.calls];
  const fanoutConcurrencyNames = fanoutConcurrencyEndpoints.map(
    (ep) => ep.name,
  );
  if (
    fanoutConcurrencyPeak !== 2 ||
    fanoutConcurrencyResult.delivered !== 5 ||
    fanoutConcurrencyResult.failed !== 0 ||
    fanoutConcurrencyResult.deadlineExceeded !== false ||
    fanoutConcurrencyResult.results.length !== 5 ||
    !fanoutConcurrencyResult.results.every(
      (r) => r.ok === true && r.attempts === 1 && r.status === 200 && r.error === undefined,
    ) ||
    fanoutConcurrencyFetchCalls !== 5 ||
    fanoutConcurrencyCallOrder.join(",") !==
      fanoutConcurrencyNames.join(",") ||
    fanoutSerialPeak !== 1 ||
    fanoutSerialResult.delivered !== 5 ||
    fanoutSerialResult.failed !== 0 ||
    fanoutSerialResult.deadlineExceeded !== false ||
    fanoutSerialResult.results.length !== 5 ||
    !fanoutSerialResult.results.every(
      (r) => r.ok === true && r.attempts === 1 && r.status === 200 && r.error === undefined,
    ) ||
    fanoutSerialFetchCalls !== 5 ||
    fanoutSerialCallOrder.join(",") !== fanoutConcurrencyNames.join(",")
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhookToMany fan-out concurrency does not match the hand-pinned contract (under maxConcurrency 2 over 5 endpoints with billing slow at 250 ms the in-flight peak must be exactly 2, all 5 endpoints must report { ok: true, attempts: 1, status: 200 } with 5 fetch calls in endpoint order; and under maxConcurrency 1 the peak must be exactly 1 with the same 5 deliveries in endpoint order)",
    );
  }
  lines.push(
    "",
    "Payout webhook fan-out concurrency (deliverPayoutWebhookToMany maxConcurrency bounded pool — injected fetches, no real network):",
    `  shared eventId: ${FANOUT_CONCURRENCY_EVENT_ID}, shared at: ${FANOUT_CONCURRENCY_NOW.toISOString()} (one logical event for all five endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)`,
    `  capped pool (maxConcurrency ${fanoutConcurrencyMaxConcurrency} over 5 endpoints): in-flight peak ${fanoutConcurrencyPeak} (never 5) — billing is slow (${fanoutConcurrencySlowDelayMs} ms) while risk, notifications, audit and archive answer at once, so the pool keeps exactly two deliveries in flight; fan-out: ${fanoutConcurrencyResult.delivered} delivered, ${fanoutConcurrencyResult.failed} failed; fetch calls: ${fanoutConcurrencyFetchCalls}, in call order ${fanoutConcurrencyCallOrder.join(", ")} — results stay in input order`,
    `  strictly serial (maxConcurrency 1): in-flight peak ${fanoutSerialPeak}; fetch calls: ${fanoutSerialFetchCalls}, in call order ${fanoutSerialCallOrder.join(", ")}; fan-out: ${fanoutSerialResult.delivered} delivered, ${fanoutSerialResult.failed} failed — a cap of 1 is the serial fallback for receivers that must never be contacted in parallel`,
  );

  // Dispatch expectedSeq optimistic concurrency segment
  // (closing): every dispatch above moves its task
  // forward on the caller's word alone. None of them
  // shows the optimistic-concurrency guard —
  // `dispatch(event, { expectedSeq })`
  // (taskLifecycle, unit-tested since the expectedSeq
  // tests landed and timed by the benchmark) — under
  // which the caller pins the history length (the
  // last entry's `seq`; 0 for an empty history) it
  // based its decision on, and the guard runs before
  // every other dispatch check. Here five dedicated
  // tasks act it out under fixed timestamps — zero
  // network, zero randomness:
  //   - correct guard: DEMO-033 is driven PUBLISH ->
  //     ACCEPT (researcher / contributor, at the
  //     pinned base instant and base + 1s) to a pinned
  //     2-entry history in ACCEPTED, and
  //     `START_CAPTURE` with `expectedSeq: 2` at
  //     base + 2s advances it exactly one step: the
  //     dispatch returns CAPTURING, the history grows
  //     to exactly 3 entries, and the last entry is
  //     seq 3 / START_CAPTURE / ACCEPTED -> CAPTURING
  //     at base + 2s, carrying the pinned actor.
  //   - stale guard: DEMO-034, at the same pinned
  //     2-entry history, rejects the same dispatch
  //     with `expectedSeq: 1` with exactly
  //     `dispatch conflict: expected seq 1 but task is at seq 2`
  //     and changes nothing — the state stays
  //     ACCEPTED, the history stays at 2 entries and
  //     is byte-identical through the canonical
  //     NDJSON serializer.
  //   - empty history: a fresh DEMO-035 advances
  //     under `PUBLISH` with `expectedSeq: 0` to OPEN
  //     with exactly 1 entry — 0 is the guard for an
  //     empty history.
  //   - illegal guards: on a fresh DEMO-036 probe,
  //     `expectedSeq: -1` and `expectedSeq: 1.5` each
  //     throw exactly their pinned
  //     `invalid dispatch options: expectedSeq must be a non-negative integer, got …`
  //     configuration error and append nothing — the
  //     probe stays in DRAFT with 0 entries.
  //   - no guard: DEMO-037, at the same pinned
  //     2-entry history, advances under
  //     `START_CAPTURE` with no `expectedSeq` at all
  //     to CAPTURING with 3 entries — omitting the
  //     guard preserves the exact pre-guard behavior.
  // Hand-written expectations — written out here from
  // the DispatchOptions docs and cross-checked
  // against test/expectedSeq.test.ts, never derived
  // from the guard itself. The segment asserts all of
  // this here, outside the printed lines: a guard
  // verdict that drifted would fail the demo itself,
  // not just a test. Honest limit, as in the
  // DispatchOptions docs: this is a single-process
  // optimistic lock against the in-memory history;
  // cross-process writers still need compare-and-swap
  // in the durable store itself.
  const expectedSeqAt = (offsetSeconds: number): string =>
    new Date(
      Date.parse("2026-03-22T09:00:00.000Z") + offsetSeconds * 1000,
    ).toISOString();
  const buildExpectedSeqTask = (id: string): TaskLifecycle => {
    const pinned = new TaskLifecycle(id);
    pinned.dispatch("PUBLISH", {
      actor: "researcher",
      at: expectedSeqAt(0),
    });
    pinned.dispatch("ACCEPT", {
      actor: "contributor",
      at: expectedSeqAt(1),
    });
    return pinned;
  };
  const expectedSeqTask = buildExpectedSeqTask("DEMO-033");
  const expectedSeqGuardedReturn = expectedSeqTask.dispatch(
    "START_CAPTURE",
    {
      actor: "contributor",
      at: expectedSeqAt(2),
      expectedSeq: 2,
    },
  );
  const expectedSeqConflictTask = buildExpectedSeqTask("DEMO-034");
  const expectedSeqConflictHistoryBefore = historyToNdjson(
    expectedSeqConflictTask.history,
  );
  let expectedSeqConflictError = "";
  try {
    expectedSeqConflictTask.dispatch("START_CAPTURE", {
      actor: "contributor",
      at: expectedSeqAt(2),
      expectedSeq: 1,
    });
  } catch (err) {
    expectedSeqConflictError =
      err instanceof Error ? err.message : String(err);
  }
  const expectedSeqConflictStateAfter = expectedSeqConflictTask.state;
  const expectedSeqConflictHistoryLengthAfter =
    expectedSeqConflictTask.history.length;
  const expectedSeqEmptyTask = new TaskLifecycle("DEMO-035");
  const expectedSeqEmptyReturn = expectedSeqEmptyTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: expectedSeqAt(0),
    expectedSeq: 0,
  });
  const expectedSeqIllegalTask = new TaskLifecycle("DEMO-036");
  let expectedSeqNegativeError = "";
  try {
    expectedSeqIllegalTask.dispatch("PUBLISH", {
      actor: "researcher",
      at: expectedSeqAt(0),
      expectedSeq: -1,
    });
  } catch (err) {
    expectedSeqNegativeError =
      err instanceof Error ? err.message : String(err);
  }
  let expectedSeqFractionError = "";
  try {
    expectedSeqIllegalTask.dispatch("PUBLISH", {
      actor: "researcher",
      at: expectedSeqAt(0),
      expectedSeq: 1.5,
    });
  } catch (err) {
    expectedSeqFractionError =
      err instanceof Error ? err.message : String(err);
  }
  const expectedSeqUnguardedTask = buildExpectedSeqTask("DEMO-037");
  const expectedSeqUnguardedReturn = expectedSeqUnguardedTask.dispatch(
    "START_CAPTURE",
    {
      actor: "contributor",
      at: expectedSeqAt(2),
    },
  );
  const expectedSeqLast = expectedSeqTask.history[2]!;
  if (
    expectedSeqGuardedReturn !== "CAPTURING" ||
    expectedSeqTask.state !== "CAPTURING" ||
    expectedSeqTask.history.length !== 3 ||
    expectedSeqLast.seq !== 3 ||
    expectedSeqLast.event !== "START_CAPTURE" ||
    expectedSeqLast.from !== "ACCEPTED" ||
    expectedSeqLast.to !== "CAPTURING" ||
    expectedSeqLast.at !== expectedSeqAt(2) ||
    expectedSeqLast.actor !== "contributor" ||
    expectedSeqConflictError !==
      "dispatch conflict: expected seq 1 but task is at seq 2" ||
    expectedSeqConflictStateAfter !== "ACCEPTED" ||
    expectedSeqConflictHistoryLengthAfter !== 2 ||
    historyToNdjson(expectedSeqConflictTask.history) !==
      expectedSeqConflictHistoryBefore ||
    expectedSeqEmptyReturn !== "OPEN" ||
    expectedSeqEmptyTask.state !== "OPEN" ||
    expectedSeqEmptyTask.history.length !== 1 ||
    expectedSeqEmptyTask.history[0]!.seq !== 1 ||
    expectedSeqEmptyTask.history[0]!.event !== "PUBLISH" ||
    expectedSeqNegativeError !==
      "invalid dispatch options: expectedSeq must be a non-negative integer, got -1" ||
    expectedSeqFractionError !==
      "invalid dispatch options: expectedSeq must be a non-negative integer, got 1.5" ||
    expectedSeqIllegalTask.state !== "DRAFT" ||
    expectedSeqIllegalTask.history.length !== 0 ||
    expectedSeqUnguardedReturn !== "CAPTURING" ||
    expectedSeqUnguardedTask.state !== "CAPTURING" ||
    expectedSeqUnguardedTask.history.length !== 3
  ) {
    throw new Error(
      "demo fixture broken: dispatch expectedSeq does not match the hand-pinned contract (a task at seq 2 must advance exactly one step under START_CAPTURE with expectedSeq 2 to CAPTURING with a pinned seq-3 last entry; a stale expectedSeq 1 must throw the pinned dispatch-conflict error and leave state and history byte-identical; expectedSeq 0 must advance an empty history; -1 and 1.5 must throw their pinned configuration errors and append nothing; and dispatch without expectedSeq must behave unchanged)",
    );
  }
  lines.push(
    "",
    "Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):",
    `  correct guard (DEMO-033): driven PUBLISH -> ACCEPT under fixed timestamps to seq 2 (state ACCEPTED, history entries: 2); START_CAPTURE with expectedSeq 2 at ${expectedSeqAt(2)} -> ${expectedSeqGuardedReturn}, history entries: ${expectedSeqTask.history.length}; last entry: seq 3 START_CAPTURE ACCEPTED -> CAPTURING by contributor (the caller pinned the seq it based its decision on and the task was still there, so exactly one step advances)`,
    `  stale guard (DEMO-034): the same pinned 2-entry history; START_CAPTURE with expectedSeq 1 -> rejected: "${expectedSeqConflictError}"; state after: ${expectedSeqConflictStateAfter}, history entries: ${expectedSeqConflictHistoryLengthAfter} (the guard runs before every other dispatch check and changes nothing — no state move, no history entry — so a writer holding a stale snapshot fails loudly instead of advancing a state it never saw, and re-reading the task and retrying with the fresh seq works)`,
    `  empty history (DEMO-035): a fresh task (history entries: 0); PUBLISH with expectedSeq 0 -> ${expectedSeqEmptyReturn}, history entries: ${expectedSeqEmptyTask.history.length} (0 is the guard for an empty history — the seq is the history length, which is the last entry's seq once entries exist)`,
    `  illegal guards (DEMO-036): PUBLISH with expectedSeq -1 -> rejected: "${expectedSeqNegativeError}"; PUBLISH with expectedSeq 1.5 -> rejected: "${expectedSeqFractionError}"; state after both: ${expectedSeqIllegalTask.state}, history entries: ${expectedSeqIllegalTask.history.length} (a non-integer or negative expectedSeq is a caller configuration error, thrown up front before anything mutates)`,
    `  no guard (DEMO-037): the same pinned 2-entry history; START_CAPTURE with no expectedSeq -> ${expectedSeqUnguardedReturn}, history entries: ${expectedSeqUnguardedTask.history.length} (omitting expectedSeq preserves the exact pre-guard behavior)`,
  );

  // Dispatch expectedSeq guard through settlement segment:
  // the expectedSeq segment above stops at CAPTURING, so a
  // reader never sees the guard at the moment it matters
  // most — a settlement decision made on a stale snapshot.
  // One dedicated task (DEMO-060, the next free number
  // after DEMO-059) is driven PUBLISH -> ACCEPT ->
  // START_CAPTURE -> SUBMIT -> BEGIN_REVIEW -> APPROVE ->
  // REQUEST_PAYOUT under fixed timestamps to a pinned
  // 7-entry PAYOUT_PENDING history, and then:
  //   - a stale settlement: PAYOUT_COMPLETE with
  //     expectedSeq 6 and idempotencyKey "demo-seq-settle"
  //     is rejected with the pinned dispatch-conflict
  //     error and changes nothing — state stays
  //     PAYOUT_PENDING, history stays at 7 entries and
  //     is byte-identical through the canonical NDJSON
  //     serializer — and, because the guard runs before
  //     the idempotency dedupe, the key is NOT consumed;
  //   - a webhook refused before settlement:
  //     buildPayoutWebhook on the still-PAYOUT_PENDING
  //     task throws the pinned not-PAID error — only a
  //     PAID task has a completed settlement to announce;
  //   - a fresh retry: PAYOUT_COMPLETE with
  //     expectedSeq 7 and the same key settles the task
  //     to PAID (8 entries, the last carrying payoutRef
  //     xfer-demo-seq-settle and payoutAmount 106.3), and
  //     its signed webhook builds under a fixed eventId
  //     and verifies over its payload;
  //   - a same-key repeat: PAYOUT_COMPLETE with
  //     expectedSeq 8 and the same key returns PAID as a
  //     no-op — the successful retry consumed the key,
  //     so no second entry and no second settlement is
  //     recorded, while the conflict above consumed
  //     nothing, which is why the retry could run at all.
  // Hand-written expectations — written out here from
  // the DispatchOptions docs and cross-checked against
  // test/expectedSeq.test.ts and
  // test/settlementWebhook.test.ts, never derived from
  // the dispatches themselves. The segment asserts all of
  // this here, outside the printed lines: a guard verdict
  // that drifted would fail the demo itself, not just a
  // test. Honest limit, as in the DispatchOptions docs:
  // this is a single-process optimistic lock against the
  // in-memory history; cross-process writers still need
  // compare-and-swap in the durable store itself.
  const settlementGuardAt = (offsetSeconds: number): string =>
    new Date(
      Date.parse("2026-03-27T09:00:00.000Z") + offsetSeconds * 1000,
    ).toISOString();
  const settlementGuardKey = "demo-seq-settle";
  const settlementGuardTask = new TaskLifecycle("DEMO-060");
  settlementGuardTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: settlementGuardAt(0),
  });
  settlementGuardTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: settlementGuardAt(1),
  });
  settlementGuardTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: settlementGuardAt(2),
  });
  settlementGuardTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: settlementGuardAt(3),
  });
  settlementGuardTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: settlementGuardAt(4),
  });
  settlementGuardTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: settlementGuardAt(5),
  });
  settlementGuardTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: settlementGuardAt(6),
  });
  const settlementGuardHistoryBefore = historyToNdjson(
    settlementGuardTask.history,
  );
  let settlementGuardConflictError = "";
  try {
    settlementGuardTask.dispatch("PAYOUT_COMPLETE", {
      actor: "contributor",
      at: settlementGuardAt(7),
      expectedSeq: 6,
      idempotencyKey: settlementGuardKey,
    });
  } catch (err) {
    settlementGuardConflictError =
      err instanceof Error ? err.message : String(err);
  }
  const settlementGuardStateAfterConflict = settlementGuardTask.state;
  const settlementGuardHistoryLengthAfterConflict =
    settlementGuardTask.history.length;
  const settlementGuardHistoryAfterConflict = historyToNdjson(
    settlementGuardTask.history,
  );
  let settlementGuardWebhookRefusalError = "";
  try {
    buildPayoutWebhook(settlementGuardTask, DEMO_WEBHOOK_SECRET, {
      now: settlementGuardAt(7),
      eventId: "evt_demo_seq_settle_001",
    });
  } catch (err) {
    settlementGuardWebhookRefusalError =
      err instanceof Error ? err.message : String(err);
  }
  const settlementGuardPaidReturn = settlementGuardTask.dispatch(
    "PAYOUT_COMPLETE",
    {
      actor: "contributor",
      at: settlementGuardAt(7),
      expectedSeq: 7,
      idempotencyKey: settlementGuardKey,
      payoutRef: "xfer-demo-seq-settle",
      payoutAmount: 106.3,
    },
  );
  const settlementGuardWebhook = buildPayoutWebhook(
    settlementGuardTask,
    DEMO_WEBHOOK_SECRET,
    {
      now: settlementGuardAt(8),
      eventId: "evt_demo_seq_settle_001",
    },
  );
  const settlementGuardWebhookVerified = verifyPayoutWebhook(
    settlementGuardWebhook.payload,
    settlementGuardWebhook.signature,
    DEMO_WEBHOOK_SECRET,
  );
  const settlementGuardRepeatReturn = settlementGuardTask.dispatch(
    "PAYOUT_COMPLETE",
    {
      actor: "contributor",
      at: settlementGuardAt(9),
      expectedSeq: 8,
      idempotencyKey: settlementGuardKey,
      payoutRef: "xfer-demo-seq-settle",
      payoutAmount: 106.3,
    },
  );
  const settlementGuardHistoryLengthAfterRepeat =
    settlementGuardTask.history.length;
  const settlementGuardLast = settlementGuardTask.history[7]!;
  if (
    settlementGuardConflictError !==
      "dispatch conflict: expected seq 6 but task is at seq 7" ||
    settlementGuardStateAfterConflict !== "PAYOUT_PENDING" ||
    settlementGuardHistoryLengthAfterConflict !== 7 ||
    settlementGuardHistoryAfterConflict !== settlementGuardHistoryBefore ||
    settlementGuardWebhookRefusalError !==
      "cannot build payout webhook: task DEMO-060 is in state PAYOUT_PENDING, only PAID tasks have a completed settlement to announce" ||
    settlementGuardPaidReturn !== "PAID" ||
    settlementGuardTask.state !== "PAID" ||
    settlementGuardTask.history.length !== 8 ||
    settlementGuardLast.seq !== 8 ||
    settlementGuardLast.event !== "PAYOUT_COMPLETE" ||
    settlementGuardLast.from !== "PAYOUT_PENDING" ||
    settlementGuardLast.to !== "PAID" ||
    settlementGuardLast.at !== settlementGuardAt(7) ||
    settlementGuardLast.actor !== "contributor" ||
    settlementGuardLast.payoutRef !== "xfer-demo-seq-settle" ||
    settlementGuardLast.payoutAmount !== 106.3 ||
    settlementGuardWebhook.payload.event !== "PAYOUT_COMPLETE" ||
    settlementGuardWebhook.payload.taskId !== "DEMO-060" ||
    settlementGuardWebhook.payload.payoutRef !== "xfer-demo-seq-settle" ||
    settlementGuardWebhook.payload.payoutAmount !== 106.3 ||
    settlementGuardWebhook.payload.eventId !== "evt_demo_seq_settle_001" ||
    settlementGuardWebhookVerified !== true ||
    settlementGuardRepeatReturn !== "PAID" ||
    settlementGuardHistoryLengthAfterRepeat !== 8
  ) {
    throw new Error(
      "demo fixture broken: expectedSeq-guarded settlement does not match the hand-pinned contract (a stale expectedSeq 6 settlement with an idempotency key must throw the pinned dispatch-conflict error and leave state PAYOUT_PENDING, history at 7 byte-identical entries, and the key unconsumed; building a payout webhook while PAYOUT_PENDING must throw the pinned not-PAID error; the same key retried with the fresh expectedSeq 7 must settle to PAID with a pinned seq-8 last entry carrying payoutRef xfer-demo-seq-settle and payoutAmount 106.3, its signed webhook must build under eventId evt_demo_seq_settle_001 and verify; and a same-key repeat with expectedSeq 8 must return PAID as a no-op with history still at 8 entries)",
    );
  }
  lines.push(
    "",
    "Dispatch expectedSeq guard through settlement (a stale settlement attempt builds no webhook — fixed timestamps, no network):",
    `  driven to payout (DEMO-060): PUBLISH -> ACCEPT -> START_CAPTURE -> SUBMIT -> BEGIN_REVIEW -> APPROVE -> REQUEST_PAYOUT under fixed timestamps to seq 7 (state PAYOUT_PENDING, history entries: 7)`,
    `  stale settlement (DEMO-060): PAYOUT_COMPLETE with expectedSeq 6 and idempotencyKey "${settlementGuardKey}" -> rejected: "${settlementGuardConflictError}"; state after: ${settlementGuardStateAfterConflict}, history entries: ${settlementGuardHistoryLengthAfterConflict} (the guard runs before the idempotency dedupe, so the conflict consumes nothing — not even the key — and the same key stays free for the retry)`,
    `  webhook refused before settlement (DEMO-060): buildPayoutWebhook on the PAYOUT_PENDING task -> rejected: "${settlementGuardWebhookRefusalError}" (only a PAID task has a completed settlement to announce)`,
    `  fresh retry settles (DEMO-060): PAYOUT_COMPLETE with expectedSeq 7 and the same idempotencyKey "${settlementGuardKey}" -> ${settlementGuardPaidReturn}, history entries: ${settlementGuardTask.history.length}; last entry: seq 8 PAYOUT_COMPLETE PAYOUT_PENDING -> PAID carrying payoutRef xfer-demo-seq-settle and payoutAmount 106.3 (the conflict above consumed nothing, which is why this retry could run at all)`,
    `  webhook after settlement (DEMO-060): buildPayoutWebhook -> event ${settlementGuardWebhook.payload.event}, taskId ${settlementGuardWebhook.payload.taskId}, payoutRef ${settlementGuardWebhook.payload.payoutRef}, payoutAmount ${settlementGuardWebhook.payload.payoutAmount}, eventId ${settlementGuardWebhook.payload.eventId}; verifyPayoutWebhook over the payload: ${settlementGuardWebhookVerified} (the receiver checks the signed bytes, not the story around them)`,
    `  same-key repeat (DEMO-060): PAYOUT_COMPLETE with expectedSeq 8 and idempotencyKey "${settlementGuardKey}" -> ${settlementGuardRepeatReturn}, history entries: ${settlementGuardHistoryLengthAfterRepeat} (the successful retry consumed the key, so the repeat is a no-op — no second entry, no second settlement)`,
  );

  // --- Stale patrol: staleTasks / maxAgeByState edge forms ---
  // A dedicated patrol over five further tasks on the same fixed
  // ---------------------------------------------------------------------------
  // Constructor id fail-fast segment. A live TaskLifecycle must never hold an
  // id its own snapshots could not restore, so the constructor rejects
  // empty/non-string ids before any state exists — the first door of the audit
  // chain; bad ids never even enter. It runs before the closing stale patrol
  // segment so the demo keeps closing on the patrol.
  // ---------------------------------------------------------------------------
  const constructorGuardInputs: Array<{ input: string; value: unknown }> = [
    { input: '""', value: "" },
    { input: "undefined", value: undefined },
    { input: "123", value: 123 },
  ];
  const constructorGuardChecks: Array<{ input: string; error: string }> = [];
  for (const { input, value } of constructorGuardInputs) {
    try {
      // @ts-expect-error intentional misuse under test — the guard must reject it
      new TaskLifecycle(value);
      throw new Error(`demo fixture broken: bad id ${input} was constructed`);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (error !== DEMO_CONSTRUCTOR_ID_ERROR) {
        throw new Error(
          `demo fixture broken: bad id ${input} rejected with unexpected message: ${error}`,
        );
      }
      constructorGuardChecks.push({ input, error });
    }
  }
  const constructorGuardTask = new TaskLifecycle(DEMO_GUARD_TASK_ID);
  constructorGuardTask.dispatch("PUBLISH");
  lines.push(
    "",
    "Constructor id fail-fast (the first door of the audit chain):",
    ...constructorGuardChecks.map(
      (check) => `  new TaskLifecycle(${check.input}) throws: ${check.error}`,
    ),
    `  new TaskLifecycle("${DEMO_GUARD_TASK_ID}") constructs and dispatches PUBLISH → ${constructorGuardTask.state}`,
  );

  // ---------------------------------------------------------------------------
  // History getter immutability segment. The history getter returns an
  // array+entry double-frozen detached snapshot — dispatch() is the only
  // append path — so the audit trail cannot be rewritten at runtime, even
  // by an accidental caller (pinned by test/historyFreeze.test.ts). The
  // demo shows it instead of only asserting it: on DEMO-045, driven
  // PUBLISH -> ACCEPT under fixed timestamps, the segment takes a
  // snapshot and tries a push, a splice, and an entry.note rewrite — all
  // three throw TypeError while the internal history stays at exactly 2
  // entries and the first entry is byte-identical; two getter calls then
  // return deep-equal but reference-independent snapshots; and a later
  // START_CAPTURE dispatch leaves the earlier snapshot at 2 entries while
  // the live history grows to 3 (detached semantics — the snapshot is a
  // frozen copy of the past, never a live view). Fixed timestamps, zero
  // network, zero randomness. Hand-written expectations — written out here
  // from the historyFreeze tests' assertions and cross-checked against
  // them, never derived from the getter itself. The segment asserts all
  // of this here, outside the printed lines: a tamper probe that stopped
  // throwing would fail the demo itself, not just a test. Honest limit,
  // as in the getter's JSDoc: this is an in-process guard against
  // accidental rewrites; callers holding the process's memory can still
  // write through the live TaskLifecycle API, and durability across
  // processes needs the append-only store underneath.
  // ---------------------------------------------------------------------------
  const historyImmutabilityTask = new TaskLifecycle(DEMO_HISTORY_TASK_ID);
  historyImmutabilityTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_HISTORY_BASE_AT,
  });
  historyImmutabilityTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: new Date(Date.parse(DEMO_HISTORY_BASE_AT) + 1000).toISOString(),
  });
  const historyImmutabilitySnapshot = historyImmutabilityTask.history as unknown as TaskHistoryEntry[];
  const forgedImmutabilityEntry: TaskHistoryEntry = {
    seq: 99,
    event: "PUBLISH",
    from: "DRAFT",
    to: "OPEN",
    at: DEMO_HISTORY_BASE_AT,
  };
  let historyPushError = "no error";
  try {
    historyImmutabilitySnapshot.push(forgedImmutabilityEntry);
  } catch (err) {
    historyPushError = err instanceof Error ? err.name : "non-error";
  }
  let historySpliceError = "no error";
  try {
    historyImmutabilitySnapshot.splice(0, 1);
  } catch (err) {
    historySpliceError = err instanceof Error ? err.name : "non-error";
  }
  let historyEntryWriteError = "no error";
  try {
    historyImmutabilitySnapshot[0]!.note = "forged";
  } catch (err) {
    historyEntryWriteError = err instanceof Error ? err.name : "non-error";
  }
  const historyInternalLengthAfterProbes =
    historyImmutabilityTask.history.length;
  const historyInternalEntryUnchanged =
    historyImmutabilityTask.history[0]!.to === "OPEN" &&
    historyImmutabilityTask.history[0]!.note === undefined;
  const historySnapshotA = historyImmutabilityTask.history;
  const historySnapshotB = historyImmutabilityTask.history;
  const historySnapshotsDeepEqualButIndependent =
    historySnapshotA !== historySnapshotB &&
    JSON.stringify(historySnapshotA) === JSON.stringify(historySnapshotB);
  const historySnapshotBeforeDispatch = historyImmutabilityTask.history;
  historyImmutabilityTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: new Date(Date.parse(DEMO_HISTORY_BASE_AT) + 2000).toISOString(),
  });
  const historyDetachedSnapshotLength = historySnapshotBeforeDispatch.length;
  const historyLiveLength = historyImmutabilityTask.history.length;
  const historyImmutabilityChecks: HistoryImmutabilityChecks = {
    pushError: historyPushError,
    spliceError: historySpliceError,
    entryWriteError: historyEntryWriteError,
    internalLengthAfterProbes: historyInternalLengthAfterProbes,
    snapshotsDeepEqualButIndependent:
      historySnapshotsDeepEqualButIndependent,
    detachedSnapshotLengthAfterDispatch: historyDetachedSnapshotLength,
    liveLengthAfterDispatch: historyLiveLength,
  };
  if (
    historyPushError !== "TypeError" ||
    historySpliceError !== "TypeError" ||
    historyEntryWriteError !== "TypeError" ||
    historyInternalLengthAfterProbes !== 2 ||
    !historyInternalEntryUnchanged ||
    !historySnapshotsDeepEqualButIndependent ||
    historyDetachedSnapshotLength !== 2 ||
    historyLiveLength !== 3 ||
    historyImmutabilityTask.state !== "CAPTURING"
  ) {
    throw new Error(
      "demo fixture broken: history immutability segment does not match the pinned contract (push, splice and entry-field writes on the returned snapshot must each throw TypeError and leave the internal history at exactly 2 unchanged entries; two getter calls must return deep-equal but reference-independent snapshots; a later dispatch must leave the earlier snapshot at 2 entries while the live history grows to 3)",
    );
  }
  lines.push(
    "",
    "History getter immutability (the audit trail cannot be rewritten at runtime — fixed timestamps, no network):",
    `  push a forged entry onto the history snapshot (${DEMO_HISTORY_TASK_ID}): throws ${historyPushError}; internal history still 2 entries`,
    `  splice the history snapshot: throws ${historySpliceError}; internal history still 2 entries`,
    `  rewrite entry.note on the history snapshot: throws ${historyEntryWriteError}; internal entry unchanged`,
    "  two history getter calls return deep-equal but reference-independent snapshots (the array is never handed out twice)",
    "  dispatch START_CAPTURE after the snapshot: the old snapshot stays at 2 entries, the live history grows to 3 — a frozen detached copy; dispatch() is the only append path",
  );

  // `now` as the stale branches above, screened by `staleTasks`
  // ALONE under a patrol budget map — the `maxAgeByState`
  // parameter itself (DRAFT / OPEN / PAID at 7 days each;
  // IN_REVIEW deliberately absent), which the branches above
  // only ever passed under local names — see the fixture comment
  // above for the hand-computed expectations. Exactly one task
  // is stale; the other four are each excluded for a different
  // pinned reason (exactly at the budget, terminal, no history,
  // unmapped state). The disposition is a notify-only action
  // through actOnStaleTasks: it records the notified ids and
  // dispatches nothing, so the patrol changes no task. A
  // fail-fast check then pins the exact configuration error for
  // an unknown state name in the map.
  const patrolNow = new Date(DEMO_PATROL_NOW);
  const patrolNowMs = Date.parse(DEMO_PATROL_NOW);
  const patrolStaleTask = new TaskLifecycle(DEMO_PATROL_STALE_TASK_ID);
  patrolStaleTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_PATROL_STALE_PUBLISH_AT,
  });
  const patrolExactTask = new TaskLifecycle(DEMO_PATROL_EXACT_TASK_ID);
  patrolExactTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_PATROL_EXACT_PUBLISH_AT,
  });
  const patrolTerminalTask = new TaskLifecycle(DEMO_PATROL_TERMINAL_TASK_ID);
  patrolTerminalTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_PATROL_TERMINAL_PUBLISH_AT,
  });
  patrolTerminalTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: DEMO_PATROL_TERMINAL_ACCEPT_AT,
  });
  patrolTerminalTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: DEMO_PATROL_TERMINAL_CAPTURE_AT,
  });
  patrolTerminalTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: DEMO_PATROL_TERMINAL_SUBMIT_AT,
  });
  patrolTerminalTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: DEMO_PATROL_TERMINAL_REVIEW_AT,
  });
  patrolTerminalTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: DEMO_PATROL_TERMINAL_APPROVE_AT,
  });
  patrolTerminalTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: DEMO_PATROL_TERMINAL_REQUEST_AT,
  });
  patrolTerminalTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: DEMO_PATROL_TERMINAL_COMPLETE_AT,
  });
  const patrolNoHistoryTask = new TaskLifecycle(DEMO_PATROL_NO_HISTORY_TASK_ID);
  const patrolUnmappedTask = new TaskLifecycle(DEMO_PATROL_UNMAPPED_TASK_ID);
  patrolUnmappedTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_PATROL_UNMAPPED_PUBLISH_AT,
  });
  patrolUnmappedTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: DEMO_PATROL_UNMAPPED_ACCEPT_AT,
  });
  patrolUnmappedTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: DEMO_PATROL_UNMAPPED_CAPTURE_AT,
  });
  patrolUnmappedTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: DEMO_PATROL_UNMAPPED_SUBMIT_AT,
  });
  patrolUnmappedTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: DEMO_PATROL_UNMAPPED_REVIEW_AT,
  });
  const patrolTasks = [
    patrolStaleTask,
    patrolExactTask,
    patrolTerminalTask,
    patrolNoHistoryTask,
    patrolUnmappedTask,
  ];
  const patrolMaxAgeByState = {
    DRAFT: DEMO_PATROL_MAX_AGE_MS,
    OPEN: DEMO_PATROL_MAX_AGE_MS,
    PAID: DEMO_PATROL_MAX_AGE_MS,
  };
  const patrolStaleSelected = staleTasks(
    patrolTasks,
    patrolMaxAgeByState,
    patrolNow,
  );
  const patrolStaleNotifiedIds: string[] = [];
  const patrolStaleActionResults = actOnStaleTasks(
    patrolTasks,
    (t) => {
      patrolStaleNotifiedIds.push(t.id);
    },
    patrolMaxAgeByState,
    patrolNow,
  );
  let patrolStaleConfigError = "";
  try {
    staleTasks(patrolTasks, { BOGUS: 1000 } as never, patrolNow);
  } catch (err) {
    patrolStaleConfigError = err instanceof Error ? err.message : String(err);
  }
  if (
    patrolStaleSelected.length !== 1 ||
    patrolStaleSelected[0] !== patrolStaleTask ||
    patrolStaleActionResults.length !== 1 ||
    patrolStaleActionResults[0]!.task !== patrolStaleTask ||
    patrolStaleActionResults[0]!.acted !== true ||
    patrolStaleActionResults[0]!.error !== undefined ||
    patrolStaleNotifiedIds.length !== 1 ||
    patrolStaleNotifiedIds[0] !== DEMO_PATROL_STALE_TASK_ID ||
    patrolStaleConfigError !== DEMO_PATROL_STALE_CONFIG_ERROR ||
    patrolTasks.map((t) => t.state).join(",") !==
      "OPEN,OPEN,PAID,DRAFT,IN_REVIEW" ||
    patrolTasks.map((t) => t.history.length).join(",") !== "1,1,8,0,5"
  ) {
    throw new Error(
      "demo fixture broken: stale patrol does not have the pinned shape (only the stale OPEN task selected and notified; exactly-at-budget, terminal, no-history and unmapped tasks excluded; unknown-state config error pinned)",
    );
  }
  const patrolSelectedIds = new Set(patrolStaleSelected.map((t) => t.id));
  lines.push(
    "",
    "Stale patrol (staleTasks / maxAgeByState screening, notify-only action):",
    `  fixed now: ${DEMO_PATROL_NOW} — patrol budgets: DRAFT 7 days, OPEN 7 days, PAID 7 days (IN_REVIEW has no budget; dwell from the last history entry, strictly past the budget)`,
  );
  for (const patrolTask of patrolTasks) {
    const lastEntry = patrolTask.history[patrolTask.history.length - 1];
    const dwellText =
      lastEntry === undefined
        ? "no history (no measurable dwell)"
        : `entered ${lastEntry.at}, dwell ${(patrolNowMs - Date.parse(lastEntry.at)) / DEMO_PATROL_DAY_MS} days`;
    lines.push(
      `  ${patrolTask.id}: state ${patrolTask.state}, ${dwellText} — stale: ${patrolSelectedIds.has(patrolTask.id)}`,
    );
  }
  lines.push(
    `  staleTasks selection: [${patrolStaleSelected.map((t) => t.id).join(", ")}] — exactly-at-budget (${DEMO_PATROL_EXACT_TASK_ID}), terminal (${DEMO_PATROL_TERMINAL_TASK_ID}), no-history (${DEMO_PATROL_NO_HISTORY_TASK_ID}) and unmapped-state (${DEMO_PATROL_UNMAPPED_TASK_ID}) tasks are not selected`,
    `  actOnStaleTasks (action: notify the assignee, dispatch nothing): ${patrolStaleActionResults.length} attempted`,
  );
  for (const result of patrolStaleActionResults) {
    lines.push(
      result.acted
        ? `  ${result.task.id}: acted true — notified, task unchanged at ${result.task.state}`
        : `  ${result.task.id}: acted false — error: ${result.error}`,
    );
  }
  lines.push(
    `  invalid patrol configuration fails fast: staleTasks with an unknown state name throws ${patrolStaleConfigError} before any task is read`,
  );

  // Payout webhook Idempotency-Key header segment (closing):
  // the #568 header has never appeared in the demo — every
  // delivery section so far used an injected fake fetch and
  // captured only the signature, never the headers. Here the
  // same signed webhook is delivered twice to a real loopback
  // receiver through the default global fetch (no fetchImpl),
  // so the header is observed on the actual wire: the first
  // delivery and the redelivery of the same webhook object.
  // Hand-written expectations — written out here from the
  // delivery source and the Idempotency-Key header tests,
  // never derived by calling deliverPayoutWebhook itself:
  //   - both deliveries report { ok: true, attempts: 1,
  //     status: 200 } (the loopback receiver always answers
  //     200, so no retry is triggered);
  //   - the receiver captures exactly 2 requests, and both
  //     carry `Idempotency-Key` equal to the pinned payload
  //     eventId — deliverPayoutWebhook has no separate
  //     idempotency-key option, the eventId IS the key, so
  //     a redelivery necessarily reuses the same value;
  //   - both captured bodies are byte-identical to the
  //     signed payload serialization, and the first body
  //     verifies under the demo secret — the contrast the
  //     segment teaches: the header is an unsigned
  //     transport hint, so a receiver that deduplicates on
  //     it must still verify the signature and deduplicate
  //     on the verified body's eventId, never on the header
  //     alone. The segment asserts all of this here,
  //     outside the printed lines: a delivery semantic that
  //     drifted would fail the demo itself, not just a test.
  // The loopback port is ephemeral and never printed, so
  // the segment's output is byte-identical across runs;
  // the receiver answers `Connection: close` so its
  // close() never waits on a keep-alive socket.
  const idempotencyHeaderTask = new TaskLifecycle(
    DEMO_IDEMPOTENCY_HEADER_TASK_ID,
  );
  idempotencyHeaderTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-24T09:00:00.000Z",
  });
  idempotencyHeaderTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-24T09:05:00.000Z",
  });
  idempotencyHeaderTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: "2026-03-24T09:10:00.000Z",
  });
  idempotencyHeaderTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: "2026-03-24T09:15:00.000Z",
  });
  idempotencyHeaderTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: "2026-03-24T09:20:00.000Z",
  });
  idempotencyHeaderTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: "2026-03-24T09:25:00.000Z",
  });
  idempotencyHeaderTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: "2026-03-24T09:30:00.000Z",
  });
  idempotencyHeaderTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-03-24T09:35:00.000Z",
    payoutAmount: 4200,
  });
  const idempotencyHeaderWebhook = buildPayoutWebhook(
    idempotencyHeaderTask,
    DEMO_WEBHOOK_SECRET,
    {
      now: new Date(DEMO_IDEMPOTENCY_HEADER_NOW),
      eventId: DEMO_IDEMPOTENCY_HEADER_EVENT_ID,
    },
  );
  const idempotencyHeaderEventId =
    idempotencyHeaderWebhook.payload.eventId;
  const idempotencyHeaderCaptured: string[] = [];
  const idempotencyHeaderBodies: string[] = [];
  const idempotencyHeaderServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      idempotencyHeaderCaptured.push(
        String(req.headers["idempotency-key"] ?? ""),
      );
      idempotencyHeaderBodies.push(
        Buffer.concat(chunks).toString("utf8"),
      );
      res.writeHead(200, {
        "content-type": "application/json",
        connection: "close",
      });
      res.end("{}");
    });
  });
  await new Promise<void>((resolve) =>
    idempotencyHeaderServer.listen(0, "127.0.0.1", resolve),
  );
  const idempotencyHeaderAddress = idempotencyHeaderServer.address();
  if (
    idempotencyHeaderAddress === null ||
    typeof idempotencyHeaderAddress === "string"
  ) {
    throw new Error(
      "demo fixture broken: loopback server did not bind to a port",
    );
  }
  const idempotencyHeaderUrl = `http://127.0.0.1:${idempotencyHeaderAddress.port}/hooks/payout`;
  let idempotencyHeaderFirstResult: DeliverWebhookResult;
  let idempotencyHeaderRetryResult: DeliverWebhookResult;
  try {
    idempotencyHeaderFirstResult = await deliverPayoutWebhook(
      idempotencyHeaderUrl,
      idempotencyHeaderWebhook,
      { allowInsecureHttp: true },
    );
    idempotencyHeaderRetryResult = await deliverPayoutWebhook(
      idempotencyHeaderUrl,
      idempotencyHeaderWebhook,
      { allowInsecureHttp: true },
    );
  } finally {
    await new Promise<void>((resolve) =>
      idempotencyHeaderServer.close(() => resolve()),
    );
  }
  const idempotencyHeaderFirst = idempotencyHeaderCaptured[0] ?? "";
  const idempotencyHeaderRetry = idempotencyHeaderCaptured[1] ?? "";
  const idempotencyHeaderCalls = idempotencyHeaderCaptured.length;
  const idempotencyHeaderBodyVerifies =
    idempotencyHeaderBodies.length > 0 &&
    verifyPayoutWebhook(
      idempotencyHeaderBodies[0]!,
      idempotencyHeaderWebhook.signature,
      DEMO_WEBHOOK_SECRET,
    );
  if (
    idempotencyHeaderTask.state !== "PAID" ||
    idempotencyHeaderEventId !== DEMO_IDEMPOTENCY_HEADER_EVENT_ID ||
    idempotencyHeaderFirstResult.ok !== true ||
    idempotencyHeaderFirstResult.attempts !== 1 ||
    idempotencyHeaderFirstResult.status !== 200 ||
    idempotencyHeaderRetryResult.ok !== true ||
    idempotencyHeaderRetryResult.attempts !== 1 ||
    idempotencyHeaderRetryResult.status !== 200 ||
    idempotencyHeaderCalls !== 2 ||
    idempotencyHeaderFirst !== DEMO_IDEMPOTENCY_HEADER_EVENT_ID ||
    idempotencyHeaderRetry !== DEMO_IDEMPOTENCY_HEADER_EVENT_ID ||
    idempotencyHeaderBodies.length !== 2 ||
    idempotencyHeaderBodies[0] !==
      JSON.stringify(idempotencyHeaderWebhook.payload) ||
    idempotencyHeaderBodies[1] !==
      JSON.stringify(idempotencyHeaderWebhook.payload) ||
    !idempotencyHeaderBodyVerifies
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhook Idempotency-Key header does not match the hand-pinned contract (both deliveries must report ok with 1 attempt and status 200, the loopback receiver must capture exactly 2 requests each carrying Idempotency-Key equal to the pinned payload eventId, both wire bodies must be byte-identical to the signed payload, and the captured body must verify under the demo secret)",
    );
  }
  lines.push(
    "",
    "Payout webhook Idempotency-Key header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
    `  event: PAYOUT_COMPLETE for ${DEMO_IDEMPOTENCY_HEADER_TASK_ID}, pinned eventId ${DEMO_IDEMPOTENCY_HEADER_EVENT_ID} (deliverPayoutWebhook carries no separate idempotency-key option — the payload eventId IS the idempotency key)`,
    `  first delivery: ok attempts=${idempotencyHeaderFirstResult.attempts} status=${idempotencyHeaderFirstResult.status}; captured Idempotency-Key: ${idempotencyHeaderFirst}`,
    `  redelivery (the same webhook object delivered a second time): ok attempts=${idempotencyHeaderRetryResult.attempts} status=${idempotencyHeaderRetryResult.status}; captured Idempotency-Key: ${idempotencyHeaderRetry} (unchanged — a receiver deduplicating on the header drops the redelivery without parsing the body)`,
    `  body check: verifyPayoutWebhook over the captured wire body: ${idempotencyHeaderBodyVerifies}; the verified body's eventId ${idempotencyHeaderEventId} equals both captured headers (the header is an unsigned transport hint — the verified body's eventId is the authoritative dedup key)`,
  );

  // Payout webhook X-Event-Id header segment (closing):
  // the #583 header has never appeared in the demo — the
  // Idempotency-Key segment above captures only the
  // standard idempotency header, never the event-dedup
  // header, even though deliverPayoutWebhook sends both
  // on every delivery. Here the same signed webhook is
  // delivered twice to a real loopback receiver through
  // the default global fetch (no fetchImpl), so both
  // headers are observed on the actual wire: the first
  // delivery and the redelivery of the same webhook
  // object. Hand-written expectations — written out
  // here from the delivery source and the X-Event-Id
  // header tests, never derived by calling
  // deliverPayoutWebhook itself:
  //   - both deliveries report { ok: true, attempts: 1,
  //     status: 200 } (the loopback receiver always
  //     answers 200, so no retry is triggered);
  //   - the receiver captures exactly 2 requests, and
  //     both carry `X-Event-Id` equal to the pinned
  //     payload eventId — deliverPayoutWebhook has no
  //     separate event-id option, the eventId IS the
  //     header value, so a redelivery necessarily
  //     reuses the same value;
  //   - the same two requests also carry
  //     `Idempotency-Key` equal to the same pinned
  //     eventId — the coexistence contrast: one
  //     logical event, two header names for it, and a
  //     receiver keying on either header sees the
  //     same dedup value;
  //   - both captured bodies are byte-identical to
  //     the signed payload serialization, and the
  //     first body verifies under the demo secret —
  //     the same contrast as the Idempotency-Key
  //     segment: the headers are unsigned transport
  //     hints, the verified body's eventId is the
  //     authoritative dedup key. The segment asserts
  //     all of this here, outside the printed lines:
  //     a delivery semantic that drifted would fail
  //     the demo itself, not just a test.
  // The loopback port is ephemeral and never printed,
  // so the segment's output is byte-identical across
  // runs; the receiver answers `Connection: close`
  // so its close() never waits on a keep-alive socket.
  const eventIdHeaderTask = new TaskLifecycle(
    DEMO_EVENT_ID_HEADER_TASK_ID,
  );
  eventIdHeaderTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-25T09:00:00.000Z",
  });
  eventIdHeaderTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-25T09:05:00.000Z",
  });
  eventIdHeaderTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: "2026-03-25T09:10:00.000Z",
  });
  eventIdHeaderTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: "2026-03-25T09:15:00.000Z",
  });
  eventIdHeaderTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: "2026-03-25T09:20:00.000Z",
  });
  eventIdHeaderTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: "2026-03-25T09:25:00.000Z",
  });
  eventIdHeaderTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: "2026-03-25T09:30:00.000Z",
  });
  eventIdHeaderTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-03-25T09:35:00.000Z",
    payoutAmount: 4200,
  });
  const eventIdHeaderWebhook = buildPayoutWebhook(
    eventIdHeaderTask,
    DEMO_WEBHOOK_SECRET,
    {
      now: new Date(DEMO_EVENT_ID_HEADER_NOW),
      eventId: DEMO_EVENT_ID_HEADER_EVENT_ID,
    },
  );
  const eventIdHeaderEventId = eventIdHeaderWebhook.payload.eventId;
  const eventIdHeaderCaptured: string[] = [];
  const eventIdHeaderIdempotencyCaptured: string[] = [];
  const eventIdHeaderBodies: string[] = [];
  const eventIdHeaderServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      eventIdHeaderCaptured.push(String(req.headers["x-event-id"] ?? ""));
      eventIdHeaderIdempotencyCaptured.push(
        String(req.headers["idempotency-key"] ?? ""),
      );
      eventIdHeaderBodies.push(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, {
        "content-type": "application/json",
        connection: "close",
      });
      res.end("{}");
    });
  });
  await new Promise<void>((resolve) =>
    eventIdHeaderServer.listen(0, "127.0.0.1", resolve),
  );
  const eventIdHeaderAddress = eventIdHeaderServer.address();
  if (
    eventIdHeaderAddress === null ||
    typeof eventIdHeaderAddress === "string"
  ) {
    throw new Error(
      "demo fixture broken: loopback server did not bind to a port",
    );
  }
  const eventIdHeaderUrl = `http://127.0.0.1:${eventIdHeaderAddress.port}/hooks/payout`;
  let eventIdHeaderFirstResult: DeliverWebhookResult;
  let eventIdHeaderRetryResult: DeliverWebhookResult;
  try {
    eventIdHeaderFirstResult = await deliverPayoutWebhook(
      eventIdHeaderUrl,
      eventIdHeaderWebhook,
      { allowInsecureHttp: true },
    );
    eventIdHeaderRetryResult = await deliverPayoutWebhook(
      eventIdHeaderUrl,
      eventIdHeaderWebhook,
      { allowInsecureHttp: true },
    );
  } finally {
    await new Promise<void>((resolve) =>
      eventIdHeaderServer.close(() => resolve()),
    );
  }
  const eventIdHeaderFirst = eventIdHeaderCaptured[0] ?? "";
  const eventIdHeaderRetry = eventIdHeaderCaptured[1] ?? "";
  const eventIdHeaderIdempotencyFirst =
    eventIdHeaderIdempotencyCaptured[0] ?? "";
  const eventIdHeaderIdempotencyRetry =
    eventIdHeaderIdempotencyCaptured[1] ?? "";
  const eventIdHeaderCalls = eventIdHeaderCaptured.length;
  const eventIdHeaderBodyVerifies =
    eventIdHeaderBodies.length > 0 &&
    verifyPayoutWebhook(
      eventIdHeaderBodies[0]!,
      eventIdHeaderWebhook.signature,
      DEMO_WEBHOOK_SECRET,
    );
  if (
    eventIdHeaderTask.state !== "PAID" ||
    eventIdHeaderEventId !== DEMO_EVENT_ID_HEADER_EVENT_ID ||
    eventIdHeaderFirstResult.ok !== true ||
    eventIdHeaderFirstResult.attempts !== 1 ||
    eventIdHeaderFirstResult.status !== 200 ||
    eventIdHeaderRetryResult.ok !== true ||
    eventIdHeaderRetryResult.attempts !== 1 ||
    eventIdHeaderRetryResult.status !== 200 ||
    eventIdHeaderCalls !== 2 ||
    eventIdHeaderFirst !== DEMO_EVENT_ID_HEADER_EVENT_ID ||
    eventIdHeaderRetry !== DEMO_EVENT_ID_HEADER_EVENT_ID ||
    eventIdHeaderIdempotencyFirst !== DEMO_EVENT_ID_HEADER_EVENT_ID ||
    eventIdHeaderIdempotencyRetry !== DEMO_EVENT_ID_HEADER_EVENT_ID ||
    eventIdHeaderBodies.length !== 2 ||
    eventIdHeaderBodies[0] !==
      JSON.stringify(eventIdHeaderWebhook.payload) ||
    eventIdHeaderBodies[1] !==
      JSON.stringify(eventIdHeaderWebhook.payload) ||
    !eventIdHeaderBodyVerifies
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhook X-Event-Id header does not match the hand-pinned contract (both deliveries must report ok with 1 attempt and status 200, the loopback receiver must capture exactly 2 requests each carrying X-Event-Id equal to the pinned payload eventId and Idempotency-Key equal to the same eventId, both wire bodies must be byte-identical to the signed payload, and the captured body must verify under the demo secret)",
    );
  }
  lines.push(
    "",
    "Payout webhook X-Event-Id header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
    `  event: PAYOUT_COMPLETE for ${DEMO_EVENT_ID_HEADER_TASK_ID}, pinned eventId ${DEMO_EVENT_ID_HEADER_EVENT_ID} (deliverPayoutWebhook carries no separate event-id option — the payload eventId IS the X-Event-Id header value)`,
    `  first delivery: ok attempts=${eventIdHeaderFirstResult.attempts} status=${eventIdHeaderFirstResult.status}; captured X-Event-Id: ${eventIdHeaderFirst}`,
    `  redelivery (the same webhook object delivered a second time): ok attempts=${eventIdHeaderRetryResult.attempts} status=${eventIdHeaderRetryResult.status}; captured X-Event-Id: ${eventIdHeaderRetry} (unchanged — a receiver deduplicating on the header drops the redelivery without parsing the body)`,
    `  coexistence: both captured requests also carry Idempotency-Key: ${eventIdHeaderIdempotencyFirst} (first) / ${eventIdHeaderIdempotencyRetry} (redelivery) — the same pinned eventId under the standard idempotency header name`,
    `  body check: verifyPayoutWebhook over the captured wire body: ${eventIdHeaderBodyVerifies}; the verified body's eventId ${eventIdHeaderEventId} equals both captured headers (the headers are unsigned transport hints — the verified body's eventId is the authoritative dedup key)`,
  );

  // Payout webhook jitter backoff segment (closing):
  // `DeliverPayoutWebhookOptions.jitterMs` has never
  // appeared in the demo — the bench path (#634) times
  // the jittered schedule, but a caller reading only
  // the demo learns nothing about the "exponential
  // backoff + uniform jitter spreads a thundering herd"
  // retry semantic, nor that jitterMs 0 falls back to
  // the exact exponential schedule. Here the same
  // signed webhook is delivered three times to a real
  // loopback receiver through the default global fetch
  // (no fetchImpl), each delivery against its own
  // path-scripted answers and its own recording sleep
  // (no real network, no real wait):
  //   - /hooks/jitter: 500 / 500 / 200 under
  //     backoffMs 100, jitterMs 1000 — the two waits
  //     must land inside [100, 1100] and [200, 1200]
  //     (only the intervals are asserted, never the
  //     random draw, so the segment cannot flake);
  //   - /hooks/exact: the same 500 / 500 / 200 script
  //     under jitterMs 0 — the two waits must be
  //     exactly [100, 200], the pure exponential
  //     schedule, proving the opt-in changes nothing
  //     when it is off;
  //   - /hooks/hint: 429 with `Retry-After: 30` then
  //     200 under jitterMs 1000 — the single wait
  //     must be exactly [30000], the receiver's own
  //     prescribed time waited verbatim with no
  //     jitter added on top (the 429 hint branch
  //     never touches jitteredBackoffMs).
  // The segment asserts all of this here, outside the
  // printed lines: a retry schedule that drifted would
  // fail the demo itself, not just a test. The
  // loopback port is ephemeral and never printed, and
  // the jittered waits are never printed either — only
  // their intervals — so the segment's output is
  // byte-identical across runs; the receiver answers
  // `Connection: close` so its close() never waits on
  // a keep-alive socket.
  const jitterTask = new TaskLifecycle(DEMO_JITTER_TASK_ID);
  jitterTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-26T09:00:00.000Z",
  });
  jitterTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-26T09:05:00.000Z",
  });
  jitterTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: "2026-03-26T09:10:00.000Z",
  });
  jitterTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: "2026-03-26T09:15:00.000Z",
  });
  jitterTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: "2026-03-26T09:20:00.000Z",
  });
  jitterTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: "2026-03-26T09:25:00.000Z",
  });
  jitterTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: "2026-03-26T09:30:00.000Z",
  });
  jitterTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-03-26T09:35:00.000Z",
    payoutAmount: 4200,
  });
  const jitterWebhook = buildPayoutWebhook(
    jitterTask,
    DEMO_WEBHOOK_SECRET,
    {
      now: new Date(DEMO_JITTER_NOW),
      eventId: DEMO_JITTER_EVENT_ID,
    },
  );
  const jitterEventId = jitterWebhook.payload.eventId;
  const jitterScripts: Record<string, number[]> = {
    "/hooks/jitter": [500, 500, 200],
    "/hooks/exact": [500, 500, 200],
    "/hooks/hint": [429, 200],
  };
  const jitterCounts: Record<string, number> = {};
  const jitterBodies: Record<string, string[]> = {};
  const jitterServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = req.url ?? "";
      const count = (jitterCounts[path] ?? 0) + 1;
      jitterCounts[path] = count;
      (jitterBodies[path] ??= []).push(
        Buffer.concat(chunks).toString("utf8"),
      );
      const script = jitterScripts[path] ?? [200];
      const status = script[count - 1] ?? 200;
      const headers: Record<string, string> = {
        "content-type": "application/json",
        connection: "close",
      };
      if (status === 429) headers["retry-after"] = "30";
      res.writeHead(status, headers);
      res.end("{}");
    });
  });
  await new Promise<void>((resolve) =>
    jitterServer.listen(0, "127.0.0.1", resolve),
  );
  const jitterAddress = jitterServer.address();
  if (jitterAddress === null || typeof jitterAddress === "string") {
    throw new Error(
      "demo fixture broken: loopback server did not bind to a port",
    );
  }
  const jitterBase = `http://127.0.0.1:${jitterAddress.port}`;
  const jitterSleeps: number[] = [];
  const exactSleeps: number[] = [];
  const hintSleeps: number[] = [];
  let jitterResult: DeliverWebhookResult;
  let exactResult: DeliverWebhookResult;
  let hintResult: DeliverWebhookResult;
  try {
    jitterResult = await deliverPayoutWebhook(
      `${jitterBase}/hooks/jitter`,
      jitterWebhook,
      {
        backoffMs: 100,
        jitterMs: 1000,
        maxAttempts: 3,
        allowInsecureHttp: true,
        sleepImpl: async (ms: number) => {
          jitterSleeps.push(ms);
        },
      },
    );
    exactResult = await deliverPayoutWebhook(
      `${jitterBase}/hooks/exact`,
      jitterWebhook,
      {
        backoffMs: 100,
        jitterMs: 0,
        maxAttempts: 3,
        allowInsecureHttp: true,
        sleepImpl: async (ms: number) => {
          exactSleeps.push(ms);
        },
      },
    );
    hintResult = await deliverPayoutWebhook(
      `${jitterBase}/hooks/hint`,
      jitterWebhook,
      {
        backoffMs: 100,
        jitterMs: 1000,
        allowInsecureHttp: true,
        sleepImpl: async (ms: number) => {
          hintSleeps.push(ms);
        },
      },
    );
  } finally {
    await new Promise<void>((resolve) =>
      jitterServer.close(() => resolve()),
    );
  }
  const jitterCalls = jitterCounts["/hooks/jitter"] ?? 0;
  const exactCalls = jitterCounts["/hooks/exact"] ?? 0;
  const hintCalls = jitterCounts["/hooks/hint"] ?? 0;
  const jitterBodyVerifies =
    (jitterBodies["/hooks/jitter"]?.length ?? 0) > 0 &&
    verifyPayoutWebhook(
      jitterBodies["/hooks/jitter"]![0]!,
      jitterWebhook.signature,
      DEMO_WEBHOOK_SECRET,
    ) &&
    (jitterBodies["/hooks/jitter"] ?? []).every(
      (body) => body === JSON.stringify(jitterWebhook.payload),
    );
  if (
    jitterTask.state !== "PAID" ||
    jitterEventId !== DEMO_JITTER_EVENT_ID ||
    jitterResult.ok !== true ||
    jitterResult.attempts !== 3 ||
    jitterResult.status !== 200 ||
    jitterSleeps.length !== 2 ||
    jitterSleeps[0]! < 100 ||
    jitterSleeps[0]! > 1100 ||
    jitterSleeps[1]! < 200 ||
    jitterSleeps[1]! > 1200 ||
    jitterCalls !== 3 ||
    exactResult.ok !== true ||
    exactResult.attempts !== 3 ||
    exactResult.status !== 200 ||
    JSON.stringify(exactSleeps) !== JSON.stringify([100, 200]) ||
    exactCalls !== 3 ||
    hintResult.ok !== true ||
    hintResult.attempts !== 2 ||
    hintResult.status !== 200 ||
    JSON.stringify(hintSleeps) !== JSON.stringify([30000]) ||
    hintCalls !== 2 ||
    !jitterBodyVerifies
  ) {
    throw new Error(
      "demo fixture broken: deliverPayoutWebhook jitter backoff does not match the hand-pinned contract (the jittered 500/500/200 delivery must report ok with 3 attempts and status 200 with two waits inside [100, 1100] and [200, 1200]; the jitterMs 0 control over the same script must report ok with 3 attempts and status 200 with waits exactly [100, 200]; the 429 Retry-After: 30 delivery under jitterMs 1000 must report ok with 2 attempts and status 200 with a wait exactly [30000]; and the jittered script's wire bodies must be byte-identical to the signed payload and verify under the demo secret)",
    );
  }
  lines.push(
    "",
    "Payout webhook jitter backoff (deliverPayoutWebhook spreads retries with jitterMs — loopback receiver + recording sleep, no real wait):",
    `  event: PAYOUT_COMPLETE for ${DEMO_JITTER_TASK_ID}, pinned eventId ${DEMO_JITTER_EVENT_ID} (backoffMs 100, maxAttempts 3 — the same signed webhook delivered three times, once per script)`,
    `  jittered (jitterMs 1000, 500/500/200): ok attempts=${jitterResult.attempts} status=${jitterResult.status}; recorded waits: 2, inside [100, 1100] then [200, 1200] (exact waits vary run to run — only the intervals are pinned, never the random draw)`,
    `  control (jitterMs 0, same 500/500/200 script): ok attempts=${exactResult.attempts} status=${exactResult.status}; recorded waits: [${exactSleeps.join(", ")}] ms exactly — jitterMs 0 falls back to the pure exponential schedule`,
    `  429 hint (jitterMs 1000, 429 with Retry-After: 30 then 200): ok attempts=${hintResult.attempts} status=${hintResult.status}; recorded wait: [${hintSleeps.join(", ")}] ms exactly — the receiver's prescribed time is waited verbatim, no jitter added on top`,
    `  body check: verifyPayoutWebhook over the captured wire body: ${jitterBodyVerifies}; all three scripts re-POSTed the byte-identical signed payload under the same eventId ${jitterEventId}`,
  );

  // Snapshot-diff segment (backlog #875): the reconciliation
  // segment shows tasks against an external ledger, but an
  // operator also needs the other question — what changed in
  // one task since the snapshot last stored? DEMO-072 is driven
  // to APPROVED (6 entries), snapshotted, then given a
  // PAYOUT_PENDING SLA deadline (advisory: it appends no history
  // entry) and driven through REQUEST_PAYOUT + PAYOUT_COMPLETE
  // (ref "xfer-diff-01", 900) to PAID. Hand-computed diff:
  // stateChanged APPROVED -> PAID, payoutChanged undefined -> 900,
  // historyAppended seq 7..8, slaChanged {} -> { PAYOUT_PENDING:
  // "2026-04-20T09:00:00.000Z" }; two equal snapshots diff to {}.
  // Every timestamp is a fixed literal (no wall clock).
  lines.push(
    "",
    "Snapshot diff (diffTaskSnapshots compares two snapshots of the same task and reports only what changed):",
  );
  const snapshotDiffTask = new TaskLifecycle("DEMO-072");
  lines.push(`Task ${snapshotDiffTask.id}: ${snapshotDiffTask.state}`);
  for (const { event, actor, at } of [
    { event: "PUBLISH", actor: "researcher", at: "2026-04-01T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-04-01T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-04-01T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-04-01T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-04-01T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-04-01T09:25:00.000Z" },
  ] as Array<{ event: TaskEvent; actor: string; at: string }>) {
    const from = snapshotDiffTask.state;
    const to = snapshotDiffTask.dispatch(event, { actor, at });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  lines.push(
    "  snapshot before: state APPROVED, 6 history entries, no settled payout, no SLA deadlines",
  );
  const snapshotDiffBefore = snapshotDiffTask.toJSON();
  snapshotDiffTask.setSlaDeadline("2026-04-20T09:00:00.000Z", "PAYOUT_PENDING");
  lines.push(
    "  setSlaDeadline(PAYOUT_PENDING, 2026-04-20T09:00:00.000Z), advisory only, appends no history entry",
  );
  for (const { event, actor, at, payoutRef, payoutAmount } of [
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-04-01T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-04-01T09:35:00.000Z", payoutRef: "xfer-diff-01", payoutAmount: 900 },
  ] as Array<{ event: TaskEvent; actor: string; at: string; payoutRef?: string; payoutAmount?: number }>) {
    const from = snapshotDiffTask.state;
    const to = snapshotDiffTask.dispatch(event, {
      actor,
      at,
      ...(payoutRef !== undefined ? { payoutRef } : {}),
      ...(payoutAmount !== undefined ? { payoutAmount } : {}),
    });
    lines.push(`  ${event.padEnd(15)} ${from.padEnd(12)} -> ${to}  (${actor})`);
  }
  const snapshotDiffAfter = snapshotDiffTask.toJSON();
  const snapshotDiff = diffTaskSnapshots(snapshotDiffBefore, snapshotDiffAfter);
  const snapshotDiffIdentical = diffTaskSnapshots(
    snapshotDiffTask.toJSON(),
    snapshotDiffTask.toJSON(),
  );
  if (
    snapshotDiff.stateChanged?.from !== "APPROVED" ||
    snapshotDiff.stateChanged?.to !== "PAID" ||
    snapshotDiff.payoutChanged?.from !== undefined ||
    snapshotDiff.payoutChanged?.to !== 900 ||
    snapshotDiff.historyAppended?.fromSeq !== 7 ||
    snapshotDiff.historyAppended?.toSeq !== 8 ||
    snapshotDiff.historyAppended?.entries.map((e) => e.event).join(",") !==
      "REQUEST_PAYOUT,PAYOUT_COMPLETE" ||
    JSON.stringify(snapshotDiff.slaChanged?.from) !== "{}" ||
    snapshotDiff.slaChanged?.to.PAYOUT_PENDING !== "2026-04-20T09:00:00.000Z" ||
    JSON.stringify(Object.keys(snapshotDiff)) !==
      JSON.stringify([
        "stateChanged",
        "payoutChanged",
        "historyAppended",
        "slaChanged",
      ]) ||
    JSON.stringify(snapshotDiffIdentical) !== "{}" ||
    snapshotDiffTask.state !== "PAID" ||
    snapshotDiffTask.history.length !== 8
  ) {
    throw new Error(
      "demo fixture broken: snapshot diff segment does not have the pinned shape (DEMO-072 driven to APPROVED and snapshotted, then a PAYOUT_PENDING SLA deadline set with no history entry, then REQUEST_PAYOUT + PAYOUT_COMPLETE to PAID; the diff must report stateChanged APPROVED -> PAID, payoutChanged undefined -> 900, historyAppended seq 7..8, slaChanged {} -> { PAYOUT_PENDING: 2026-04-20T09:00:00.000Z }, and two equal snapshots must diff to {})",
    );
  }
  lines.push(
    `  diffTaskSnapshots(before, after): changed keys: ${Object.keys(snapshotDiff).join(", ")}`,
    "  stateChanged: APPROVED -> PAID",
    "  payoutChanged: no settled payout -> 900",
    "  historyAppended: seq 7..8 (REQUEST_PAYOUT, PAYOUT_COMPLETE)",
    "  slaChanged: PAYOUT_PENDING deadline set to 2026-04-20T09:00:00.000Z",
    "  identical snapshots diff to {} (no keys changed)",
  );

  // External-ledger reconciliation segment (backlog #867): the
  // screening branch only compares tasks against themselves (no
  // reference, or settled vs quoted); finance still needs the
  // other direction — did the external account actually pay what
  // the tasks claim? Four more tasks are driven to PAID here,
  // each with one deliberate ledger outcome, every timestamp a
  // fixed literal (no network, no randomness, no wall clock):
  //   DEMO-068 settles under ref "xfer-rec-01" for 1200 and the
  //     ledger records the same ref for 1200 — matched.
  //   DEMO-069 settles under ref "xfer-rec-02" for 800 and the
  //     ledger carries no such ref — taskOnly.
  //   DEMO-070 settles under ref "xfer-rec-03" for 1500 while
  //     the ledger records 1400 for that ref — amountMismatch.
  //   DEMO-071 settles for 600 with NO payoutRef — unreconciled,
  //     the same population unreconciledPayouts() returns.
  // The ledger carries one extra row, "xfer-rec-04" for 950,
  // which no PAID task carries — ledgerOnly. Hand-computed
  // expectations: matched [DEMO-068], taskOnly [DEMO-069],
  // ledgerOnly [xfer-rec-04], amountMismatch [DEMO-070
  // (task 1500 vs ledger 1400)], unreconciled [DEMO-071].
  // `reconcilePayouts` is pure: every task stays PAID with its
  // 8-entry history untouched, and the ledger rows are unchanged.
  lines.push(
    "",
    "External-ledger reconciliation (reconcilePayouts pairs PAID tasks against an external payout ledger):",
  );
  const reconcileMatchedTask = drivePaidTask("DEMO-068", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-28T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-28T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-28T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-28T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-28T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-28T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-28T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-28T09:35:00.000Z", payoutRef: "xfer-rec-01", payoutAmount: 1200 },
  ]);
  const reconcileTaskOnlyTask = drivePaidTask("DEMO-069", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-29T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-29T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-29T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-29T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-29T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-29T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-29T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-29T09:35:00.000Z", payoutRef: "xfer-rec-02", payoutAmount: 800 },
  ]);
  const reconcileMismatchTask = drivePaidTask("DEMO-070", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-30T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-30T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-30T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-30T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-30T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-30T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-30T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-30T09:35:00.000Z", payoutRef: "xfer-rec-03", payoutAmount: 1500 },
  ]);
  const reconcileUnreconciledTask = drivePaidTask("DEMO-071", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-31T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-31T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-31T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-31T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-31T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-31T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-31T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-31T09:35:00.000Z", payoutAmount: 600 },
  ]);
  const reconcileTasks = [
    reconcileMatchedTask,
    reconcileTaskOnlyTask,
    reconcileMismatchTask,
    reconcileUnreconciledTask,
  ];
  const reconcileLedger: LedgerPayout[] = [
    { payoutRef: "xfer-rec-01", payoutAmount: 1200 },
    { payoutRef: "xfer-rec-03", payoutAmount: 1400 },
    { payoutRef: "xfer-rec-04", payoutAmount: 950 },
  ];
  const {
    matched: reconcileMatched,
    taskOnly: reconcileTaskOnly,
    ledgerOnly: reconcileLedgerOnly,
    amountMismatch: reconcileAmountMismatch,
    unreconciled: reconcileUnreconciled,
  } = reconcilePayouts(reconcileTasks, reconcileLedger);
  if (
    reconcileMatched.length !== 1 ||
    reconcileMatched[0] !== reconcileMatchedTask ||
    reconcileTaskOnly.length !== 1 ||
    reconcileTaskOnly[0] !== reconcileTaskOnlyTask ||
    reconcileLedgerOnly.length !== 1 ||
    reconcileLedgerOnly[0] !== reconcileLedger[2] ||
    reconcileLedgerOnly[0]!.payoutRef !== "xfer-rec-04" ||
    reconcileLedgerOnly[0]!.payoutAmount !== 950 ||
    reconcileAmountMismatch.length !== 1 ||
    reconcileAmountMismatch[0]!.task !== reconcileMismatchTask ||
    reconcileAmountMismatch[0]!.ledger !== reconcileLedger[1] ||
    reconcileAmountMismatch[0]!.taskAmount !== 1500 ||
    reconcileAmountMismatch[0]!.ledgerAmount !== 1400 ||
    reconcileUnreconciled.length !== 1 ||
    reconcileUnreconciled[0] !== reconcileUnreconciledTask ||
    !reconcileTasks.every(
      (t) => t.state === "PAID" && t.history.length === 8,
    ) ||
    reconcileLedger.length !== 3
  ) {
    throw new Error(
      "demo fixture broken: external-ledger reconciliation does not have the pinned shape (matched [DEMO-068], taskOnly [DEMO-069], ledgerOnly [xfer-rec-04], amountMismatch [DEMO-070 task 1500 vs ledger 1400], unreconciled [DEMO-071]; every task stays PAID with 8 history entries and the ledger is unchanged)",
    );
  }
  lines.push(
    `  reconcilePayouts over ${reconcileTasks.length} PAID tasks and ${reconcileLedger.length} ledger rows: matched ${reconcileMatched.length}, taskOnly ${reconcileTaskOnly.length}, ledgerOnly ${reconcileLedgerOnly.length}, amountMismatch ${reconcileAmountMismatch.length}, unreconciled ${reconcileUnreconciled.length}`,
    "  matched: DEMO-068 (ref xfer-rec-01, task 1200 = ledger 1200)",
    "  taskOnly: DEMO-069 (ref xfer-rec-02, paid 800, no ledger row carries this ref)",
    "  ledgerOnly: xfer-rec-04 (ledger 950, no PAID task carries this ref)",
    "  amountMismatch: DEMO-070 (ref xfer-rec-03, task 1500 vs ledger 1400)",
    "  unreconciled: DEMO-071 (PAID but no payoutRef on the PAYOUT_COMPLETE entry — the same population unreconciledPayouts returns)",
  );

  // Payout-aging segment (backlog #878): reconciliation tells
  // finance which settlements lack evidence, but not how long
  // each has sat unevidenced — the chase order. Three more
  // tasks are driven to PAID with no payoutRef (so all three
  // are in the unreconciledPayouts population), each
  // completing on a different date, plus a fourth task in the
  // unknown bucket. At the fixed now 2026-04-10T00:00:00.000Z:
  //   DEMO-073 completes 2026-04-08T09:35:00.000Z — 1 whole
  //     day old, under7Days.
  //   DEMO-074 completes 2026-03-25T09:35:00.000Z — 15 whole
  //     days old, days7To30.
  //   DEMO-075 completes 2026-02-27T09:35:00.000Z — 41 whole
  //     days old, over30Days.
  //   DEMO-076 is the unknown bucket: a PAID task with no
  //     PAYOUT_COMPLETE entry at all. It is a defensive
  //     stand-in, not a driven task — validated construction
  //     (dispatch/fromJSON/fromHistory) always writes a
  //     completion entry, so this shape is unreachable through
  //     them, exactly as payoutAging's own test builds it.
  //     payoutAging reports it as unknown instead of
  //     silently dropping it. `payoutAging` is pure: every
  //     task stays PAID with its history untouched.
  lines.push(
    "",
    "Payout aging (payoutAging buckets unreconciled PAID tasks by days since PAYOUT_COMPLETE, so finance chases the oldest first):",
  );
  const payoutAgingFreshTask = drivePaidTask("DEMO-073", [
    { event: "PUBLISH", actor: "researcher", at: "2026-04-08T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-04-08T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-04-08T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-04-08T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-04-08T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-04-08T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-04-08T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-04-08T09:35:00.000Z", payoutAmount: 700 },
  ]);
  const payoutAgingMidTask = drivePaidTask("DEMO-074", [
    { event: "PUBLISH", actor: "researcher", at: "2026-03-25T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-03-25T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-03-25T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-03-25T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-03-25T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-03-25T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-03-25T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-03-25T09:35:00.000Z", payoutAmount: 800 },
  ]);
  const payoutAgingOldTask = drivePaidTask("DEMO-075", [
    { event: "PUBLISH", actor: "researcher", at: "2026-02-27T09:00:00.000Z" },
    { event: "ACCEPT", actor: "contributor", at: "2026-02-27T09:05:00.000Z" },
    { event: "START_CAPTURE", actor: "contributor", at: "2026-02-27T09:10:00.000Z" },
    { event: "SUBMIT", actor: "contributor", at: "2026-02-27T09:15:00.000Z" },
    { event: "BEGIN_REVIEW", actor: "reviewer", at: "2026-02-27T09:20:00.000Z" },
    { event: "APPROVE", actor: "reviewer", at: "2026-02-27T09:25:00.000Z" },
    { event: "REQUEST_PAYOUT", actor: "contributor", at: "2026-02-27T09:30:00.000Z" },
    { event: "PAYOUT_COMPLETE", actor: "system", at: "2026-02-27T09:35:00.000Z", payoutAmount: 900 },
  ]);
  const payoutAgingUnknownTask = {
    id: "DEMO-076",
    state: "PAID",
    history: [],
  } as unknown as TaskLifecycle;
  const payoutAgingTasks = [
    payoutAgingFreshTask,
    payoutAgingMidTask,
    payoutAgingOldTask,
    payoutAgingUnknownTask,
  ];
  const payoutAgingNow = new Date("2026-04-10T00:00:00.000Z");
  const payoutAgingResult = payoutAging(payoutAgingTasks, payoutAgingNow);
  if (
    JSON.stringify(payoutAgingResult) !==
      JSON.stringify({
        under7Days: [{ id: "DEMO-073", ageDays: 1 }],
        days7To30: [{ id: "DEMO-074", ageDays: 15 }],
        over30Days: [{ id: "DEMO-075", ageDays: 41 }],
        unknown: [{ id: "DEMO-076" }],
      }) ||
    !payoutAgingTasks.every(
      (t, i) =>
        t.state === "PAID" &&
        t.history.length === (i === 3 ? 0 : 8),
    )
  ) {
    throw new Error(
      "demo fixture broken: payout aging does not have the pinned shape (DEMO-073 1 day under7Days, DEMO-074 15 days days7To30, DEMO-075 41 days over30Days, DEMO-076 unknown; every task stays PAID with its history untouched)",
    );
  }
  lines.push(
    "  fixed now: 2026-04-10T00:00:00.000Z — buckets: under 7 days, 7–30 days, over 30 days, unknown (whole days from the PAYOUT_COMPLETE entry, floor; exactly 7 days lands in 7–30, exactly 30 in over 30)",
    "  DEMO-076: PAID with no PAYOUT_COMPLETE entry (defensive stand-in: validated construction always writes one, so this shape is unreachable via dispatch — payoutAging reports it as unknown instead of dropping it)",
    "  payoutAging over 4 tasks: under7Days 1, days7To30 1, over30Days 1, unknown 1",
    "  under7Days: DEMO-073 (1 day)",
    "  days7To30: DEMO-074 (15 days)",
    "  over30Days: DEMO-075 (41 days)",
    "  unknown: DEMO-076 (no usable completion timestamp)",
  );

  // Stale-task watchdog reminder loop (closing, backlog #672):
  // the section the earlier stale branches never showed end to
  // end — a mixed batch (one task idle past its budget, one
  // freshly active, one terminal) screened by `staleTasks()`,
  // then walked by `actOnStaleTasks()` with a notify-only
  // action. The stale task is NOT expired: its SLA deadline
  // is still ahead (stale is not overdue), and the state
  // machine has no REMIND event, so the "reminder" is the
  // caller's out-of-band notification delivered by the action,
  // not a state transition — the disposition is the caller's
  // choice, and this loop leaves every task's state and
  // history exactly as found. Hand-pinned expectations: at
  // the fixed now 2026-03-22T09:00:00.000Z under OPEN / PAID
  // budgets of 7 days, DEMO-057 (OPEN since 2026-03-01,
  // dwell 21 days) is the only stale task; DEMO-058 (OPEN
  // since 2026-03-21, dwell 1 day) is within budget;
  // DEMO-059 (PAID, last entry 2026-02-28, dwell 22 days)
  // is terminal and therefore never stale despite its dwell
  // and despite PAID carrying a budget in the map.
  const reminderNow = new Date(DEMO_REMINDER_NOW);
  const reminderStaleTask = new TaskLifecycle(DEMO_REMINDER_STALE_TASK_ID);
  reminderStaleTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_REMINDER_STALE_PUBLISH_AT,
  });
  reminderStaleTask.setSlaDeadline(DEMO_REMINDER_STALE_DEADLINE, "OPEN");
  const reminderFreshTask = new TaskLifecycle(DEMO_REMINDER_FRESH_TASK_ID);
  reminderFreshTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_REMINDER_FRESH_PUBLISH_AT,
  });
  const reminderTerminalTask = new TaskLifecycle(
    DEMO_REMINDER_TERMINAL_TASK_ID,
  );
  reminderTerminalTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_REMINDER_TERMINAL_PUBLISH_AT,
  });
  reminderTerminalTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: DEMO_REMINDER_TERMINAL_ACCEPT_AT,
  });
  reminderTerminalTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: DEMO_REMINDER_TERMINAL_CAPTURE_AT,
  });
  reminderTerminalTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: DEMO_REMINDER_TERMINAL_SUBMIT_AT,
  });
  reminderTerminalTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: DEMO_REMINDER_TERMINAL_REVIEW_AT,
  });
  reminderTerminalTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: DEMO_REMINDER_TERMINAL_APPROVE_AT,
  });
  reminderTerminalTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: DEMO_REMINDER_TERMINAL_REQUEST_AT,
  });
  reminderTerminalTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: DEMO_REMINDER_TERMINAL_COMPLETE_AT,
  });
  const watchdogReminderTasks = [
    reminderStaleTask,
    reminderFreshTask,
    reminderTerminalTask,
  ];
  const reminderBudgets = {
    OPEN: DEMO_REMINDER_MAX_AGE_MS,
    PAID: DEMO_REMINDER_MAX_AGE_MS,
  };
  const watchdogReminderSelected = staleTasks(
    watchdogReminderTasks,
    reminderBudgets,
    reminderNow,
  );
  const watchdogReminderNotifiedIds: string[] = [];
  const watchdogReminderResults = actOnStaleTasks(
    watchdogReminderTasks,
    (t) => {
      watchdogReminderNotifiedIds.push(t.id);
    },
    reminderBudgets,
    reminderNow,
  );
  if (
    watchdogReminderSelected.length !== 1 ||
    watchdogReminderSelected[0] !== reminderStaleTask ||
    watchdogReminderResults.length !== 1 ||
    watchdogReminderResults[0]!.task !== reminderStaleTask ||
    watchdogReminderResults[0]!.acted !== true ||
    watchdogReminderResults[0]!.error !== undefined ||
    watchdogReminderResults[0]!.entry !== undefined ||
    watchdogReminderNotifiedIds.length !== 1 ||
    watchdogReminderNotifiedIds[0] !== DEMO_REMINDER_STALE_TASK_ID ||
    reminderStaleTask.state !== "OPEN" ||
    reminderStaleTask.history.length !== 1 ||
    reminderFreshTask.state !== "OPEN" ||
    reminderFreshTask.history.length !== 1 ||
    reminderTerminalTask.state !== "PAID" ||
    reminderTerminalTask.history.length !== 8 ||
    isOverdue(reminderStaleTask, reminderNow) !== false
  ) {
    throw new Error(
      "demo fixture broken: watchdog reminder loop does not have the pinned shape (only the stale OPEN task selected and notified; the fresh task within budget and the terminal task despite its dwell excluded; the notify-only action appends no entry and leaves every state and history unchanged; the stale task is not overdue)",
    );
  }
  lines.push(
    "",
    "Stale-task watchdog reminder loop (staleTasks screening + notify-only action — a stale task is nudged, never expired):",
    `  fixed now: ${DEMO_REMINDER_NOW} — budgets: OPEN 7 days, PAID 7 days (dwell from the last history entry, strictly past the budget; terminal tasks are never stale even with a budget)`,
    `  ${DEMO_REMINDER_STALE_TASK_ID}: state OPEN, entered ${DEMO_REMINDER_STALE_PUBLISH_AT}, dwell 21 days, SLA deadline ${DEMO_REMINDER_STALE_DEADLINE} — stale: true, overdue: false`,
    `  ${DEMO_REMINDER_FRESH_TASK_ID}: state OPEN, entered ${DEMO_REMINDER_FRESH_PUBLISH_AT}, dwell 1 day — stale: false`,
    `  ${DEMO_REMINDER_TERMINAL_TASK_ID}: state PAID, entered ${DEMO_REMINDER_TERMINAL_COMPLETE_AT}, dwell 22 days — stale: false (terminal beats the budget)`,
    `  staleTasks selection: [${watchdogReminderSelected.map((t) => t.id).join(", ")}] — the fresh task is within budget, the terminal task is excluded despite its dwell`,
    `  actOnStaleTasks (action: notify the assignee, dispatch nothing): ${watchdogReminderResults.length} attempted`,
    `  ${DEMO_REMINDER_STALE_TASK_ID}: acted true — notified, task unchanged at OPEN (no EXPIRE dispatched: stale is not overdue, and the state machine has no REMIND event — the reminder is an out-of-band notification, and the disposition is the caller's choice)`,
  );

  // --- Payout webhook outbox: failed deliveries stay pending, then dead-letter ---
  // The delivery segments so far prove the signature and the retry
  // path, but none ever shows what happens to a delivery that keeps
  // failing: `deliverPayoutWebhook` returns one call's outcome and
  // keeps no memory, so a caller whose endpoint stays down had no
  // ready answer to "what is still undelivered, and what has
  // exhausted its retries". Here a fresh webhook built from the
  // main task (pinned eventId and `at` — the main task's own
  // webhook carries a random eventId, so it cannot be printed
  // byte-identically) is delivered to the billing endpoint — the
  // same receiver that answered 200 in the fan-out segment, now
  // down — through a scripted `fetchImpl` (zero network, no
  // `globalThis` swap: the option exists precisely for this) that
  // answers 500 every time, with `maxAttempts: 1` so each
  // scripted 500 is exactly one recorded attempt, and each
  // failure is recorded in a fresh `PayoutWebhookOutbox` on the
  // fixed clock from the reported result's `ok` branch — this
  // repo's delivery reports failures instead of throwing, so
  // there is no try/catch here, unlike the sibling escrow
  // demo's outbox segment: after two failures the pair is
  // pending (attempts 2) and the dead letter is empty — still
  // retryable — and after the third the pair leaves pending and
  // dead-letters at the maxAttempts cap of 3, its `lastError`
  // the exact delivery error. A second event (its own fixed
  // eventId, built over the same task with the demo secret)
  // then fails once and delivers 200 on its second call, so
  // the success record clears its own pair: the ledger ends
  // pending 0, dead letter 1. Hand-pinned expectations (see
  // the fixture comment above), asserted HERE, outside the
  // printing: the pending/dead-letter counts and attempt
  // numbers at each stage, the dead entry's `lastError`
  // verbatim, every captured call a POST to the pinned
  // endpoint carrying the byte-identical signed body, and
  // the recovery's success clearing only its own pair. Zero
  // network, zero real waiting, no wall clock.
  const outboxNowMs = Date.parse(DEMO_OUTBOX_NOW);
  const outbox = new PayoutWebhookOutbox({
    maxAttempts: DEMO_OUTBOX_MAX_ATTEMPTS,
    now: () => outboxNowMs,
  });
  const outboxDeadWebhook = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    now: DEMO_OUTBOX_NOW,
    eventId: DEMO_OUTBOX_DEAD_EVENT_ID,
  });
  const outboxDeadCalls: FanoutCall[] = [];
  const outboxDeadFetch: PayoutWebhookFetchImpl = async (url, init) => {
    outboxDeadCalls.push({
      url,
      body: String(init.body ?? ""),
      signature: String(
        new Headers(init.headers).get("x-hub-signature-256") ?? "",
      ),
    });
    return new Response("boom", { status: 500 });
  };
  const recordDeadFailure = async (): Promise<void> => {
    const result = await deliverPayoutWebhook(
      DEMO_OUTBOX_ENDPOINT,
      outboxDeadWebhook,
      {
        maxAttempts: 1,
        backoffMs: 0,
        fetchImpl: outboxDeadFetch,
        sleepImpl: async () => {},
      },
    );
    if (result.ok) {
      throw new Error(
        "demo fixture broken: outbox dead-letter delivery unexpectedly succeeded (scripted 500, maxAttempts 1)",
      );
    }
    outbox.recordAttempt({
      endpoint: DEMO_OUTBOX_ENDPOINT,
      eventId: outboxDeadWebhook.payload.eventId,
      ok: false,
      // Conditional spreads: the attempt shape omits absent
      // fields rather than carrying explicit `undefined` (the
      // repo builds with `exactOptionalPropertyTypes`).
      ...(result.status !== undefined ? { status: result.status } : {}),
      ...(result.error !== undefined ? { error: result.error } : {}),
      at: outboxNowMs,
    });
  };
  await recordDeadFailure();
  await recordDeadFailure();
  const outboxPendingAfterTwo = outbox.pending();
  const outboxDeadAfterTwo = outbox.deadLetter();
  await recordDeadFailure();
  const outboxPendingAfterThree = outbox.pending();
  const outboxDeadAfterThree = outbox.deadLetter();
  const outboxRecoveredWebhook = buildPayoutWebhook(
    task,
    DEMO_WEBHOOK_SECRET,
    {
      now: DEMO_OUTBOX_RECOVERED_AT,
      eventId: DEMO_OUTBOX_RECOVERED_EVENT_ID,
    },
  );
  const outboxRecoveredCalls: FanoutCall[] = [];
  const outboxRecoveredFetch: PayoutWebhookFetchImpl = async (url, init) => {
    outboxRecoveredCalls.push({
      url,
      body: String(init.body ?? ""),
      signature: String(
        new Headers(init.headers).get("x-hub-signature-256") ?? "",
      ),
    });
    const status = outboxRecoveredCalls.length === 1 ? 500 : 200;
    return new Response(status === 200 ? "{}" : "boom", { status });
  };
  const outboxRecoveredFailure = await deliverPayoutWebhook(
    DEMO_OUTBOX_ENDPOINT,
    outboxRecoveredWebhook,
    {
      maxAttempts: 1,
      backoffMs: 0,
      fetchImpl: outboxRecoveredFetch,
      sleepImpl: async () => {},
    },
  );
  if (outboxRecoveredFailure.ok) {
    throw new Error(
      "demo fixture broken: outbox recovery first delivery unexpectedly succeeded (scripted 500, maxAttempts 1)",
    );
  }
  outbox.recordAttempt({
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_RECOVERED_EVENT_ID,
    ok: false,
    ...(outboxRecoveredFailure.status !== undefined
      ? { status: outboxRecoveredFailure.status }
      : {}),
    ...(outboxRecoveredFailure.error !== undefined
      ? { error: outboxRecoveredFailure.error }
      : {}),
    at: outboxNowMs,
  });
  const outboxRecoveredPendingAfterFailure = outbox.pending();
  const outboxRecoveredDelivery = await deliverPayoutWebhook(
    DEMO_OUTBOX_ENDPOINT,
    outboxRecoveredWebhook,
    {
      maxAttempts: 1,
      backoffMs: 0,
      fetchImpl: outboxRecoveredFetch,
      sleepImpl: async () => {},
    },
  );
  outbox.recordAttempt({
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_RECOVERED_EVENT_ID,
    ok: outboxRecoveredDelivery.ok,
    ...(outboxRecoveredDelivery.status !== undefined
      ? { status: outboxRecoveredDelivery.status }
      : {}),
    at: outboxNowMs,
  });
  const outboxPendingFinal = outbox.pending();
  const outboxDeadFinal = outbox.deadLetter();
  if (
    outboxPendingAfterTwo.length !== 1 ||
    outboxPendingAfterTwo[0]?.endpoint !== DEMO_OUTBOX_ENDPOINT ||
    outboxPendingAfterTwo[0]?.eventId !== DEMO_OUTBOX_DEAD_EVENT_ID ||
    outboxPendingAfterTwo[0]?.attempts !== 2 ||
    outboxPendingAfterTwo[0]?.lastAt !== outboxNowMs ||
    outboxDeadAfterTwo.length !== 0 ||
    outboxPendingAfterThree.length !== 0 ||
    outboxDeadAfterThree.length !== 1 ||
    outboxDeadAfterThree[0]?.endpoint !== DEMO_OUTBOX_ENDPOINT ||
    outboxDeadAfterThree[0]?.eventId !== DEMO_OUTBOX_DEAD_EVENT_ID ||
    outboxDeadAfterThree[0]?.attempts !== DEMO_OUTBOX_MAX_ATTEMPTS ||
    outboxDeadAfterThree[0]?.lastError !== DEMO_OUTBOX_DEAD_LAST_ERROR ||
    outboxDeadAfterThree[0]?.lastAt !== outboxNowMs ||
    outboxDeadCalls.length !== DEMO_OUTBOX_MAX_ATTEMPTS ||
    outboxDeadCalls.some(
      (call) =>
        call.url !== DEMO_OUTBOX_ENDPOINT ||
        call.body !== JSON.stringify(outboxDeadWebhook.payload) ||
        call.signature !== outboxDeadWebhook.signature,
    ) ||
    outboxRecoveredFailure.error !== DEMO_OUTBOX_DEAD_LAST_ERROR ||
    outboxRecoveredPendingAfterFailure.length !== 1 ||
    outboxRecoveredPendingAfterFailure[0]?.eventId !==
      DEMO_OUTBOX_RECOVERED_EVENT_ID ||
    outboxRecoveredPendingAfterFailure[0]?.attempts !== 1 ||
    outboxRecoveredDelivery.ok !== true ||
    outboxRecoveredDelivery.status !== 200 ||
    outboxRecoveredDelivery.attempts !== 1 ||
    outboxRecoveredCalls.length !== 2 ||
    outboxRecoveredCalls.some(
      (call) =>
        call.url !== DEMO_OUTBOX_ENDPOINT ||
        call.body !== JSON.stringify(outboxRecoveredWebhook.payload) ||
        call.signature !== outboxRecoveredWebhook.signature,
    ) ||
    outboxPendingFinal.length !== 0 ||
    outboxDeadFinal.length !== 1 ||
    outboxDeadFinal[0]?.eventId !== DEMO_OUTBOX_DEAD_EVENT_ID
  ) {
    throw new Error(
      "demo fixture broken: payout webhook outbox segment does not match the pinned shape (dead-letter pair pending 1 at attempts 2 after two 500s then dead-lettered at attempts 3 with the pinned last error, recovered pair pending at attempts 1 after one 500 then cleared by its 200, every captured call a POST carrying the byte-identical signed body)",
    );
  }
  lines.push(
    "",
    "Payout webhook outbox (PayoutWebhookOutbox: failed deliveries stay pending, then dead-letter):",
    `  ${DEMO_OUTBOX_ENDPOINT} — event ${DEMO_OUTBOX_DEAD_EVENT_ID}: 3 scripted 500s, no retries (maxAttempts 1, backoffMs 0), each recorded in the outbox`,
    `  after 2 failures: pending 1 (attempts 2), dead letter 0 — still retryable`,
    `  after 3 failures: pending 0, dead letter 1 (attempts 3, capped at maxAttempts 3) — needs a human`,
    `  recovered event ${DEMO_OUTBOX_RECOVERED_EVENT_ID}: 1 failure (pending, attempts 1), then 200 — the success cleared the pair; ledger ends pending 0, dead letter 1`,
  );

  // --- Payout webhook outbox error cap: a stored lastError never exceeds 1024 characters ---
  // The outbox segment above records failures with their exact
  // delivery error, but a real failure can be a full HTML error
  // page or a long stack trace: `recordAttempt()` caps the stored
  // `lastError` at `MAX_OUTBOX_ERROR_LENGTH` (1024) through
  // `truncateOutboxError`, so one oversized failure cannot bloat
  // the ledger or the snapshot exported from it. Here the cap is
  // shown directly: the fixed 1500-character error is truncated
  // to exactly 1024 characters ending in the `…[truncated]`
  // marker, the short delivery error passes through verbatim,
  // and the same long error recorded in a fresh outbox lands in
  // the ledger already truncated — the stored `lastError` is the
  // capped form, never the 1500-character original. The fresh
  // outbox keeps this probe off the main outbox's drained
  // ledger above. Hand-pinned expectations, asserted HERE,
  // outside the printing: the truncated length and marker, the
  // short string's identity, and the ledger entry's stored
  // error. Zero network, zero wall clock.
  const outboxLongError = DEMO_OUTBOX_LONG_ERROR;
  const outboxTruncatedError = truncateOutboxError(outboxLongError);
  const outboxShortErrorKept = truncateOutboxError(
    DEMO_OUTBOX_DEAD_LAST_ERROR,
  );
  const outboxErrorCapOutbox = new PayoutWebhookOutbox({
    maxAttempts: DEMO_OUTBOX_MAX_ATTEMPTS,
    now: () => outboxNowMs,
  });
  outboxErrorCapOutbox.recordAttempt({
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_ERROR_CAP_EVENT_ID,
    ok: false,
    status: 500,
    error: outboxLongError,
    at: outboxNowMs,
  });
  const outboxErrorCapPending = outboxErrorCapOutbox.pending();
  const outboxErrorCapLedgerLastError =
    outboxErrorCapPending[0]?.lastError;
  if (
    outboxLongError.length !== 1500 ||
    outboxTruncatedError.length !== MAX_OUTBOX_ERROR_LENGTH ||
    outboxTruncatedError !==
      outboxLongError.slice(
        0,
        MAX_OUTBOX_ERROR_LENGTH - DEMO_OUTBOX_ERROR_MARKER.length,
      ) + DEMO_OUTBOX_ERROR_MARKER ||
    outboxShortErrorKept !== DEMO_OUTBOX_DEAD_LAST_ERROR ||
    outboxErrorCapPending.length !== 1 ||
    outboxErrorCapPending[0]?.eventId !==
      DEMO_OUTBOX_ERROR_CAP_EVENT_ID ||
    outboxErrorCapPending[0]?.attempts !== 1 ||
    outboxErrorCapLedgerLastError !== outboxTruncatedError
  ) {
    throw new Error(
      "demo fixture broken: payout webhook outbox error cap does not match the pinned shape (1500-character error truncated to exactly 1024 characters ending in the …[truncated] marker, short error verbatim, fresh outbox stores the capped form as lastError)",
    );
  }
  const outboxErrorTruncation = {
    longErrorLength: outboxLongError.length,
    truncatedError: outboxTruncatedError,
    shortError: DEMO_OUTBOX_DEAD_LAST_ERROR,
    ledgerLastError: outboxErrorCapLedgerLastError ?? "",
  };
  lines.push(
    "",
    "Payout webhook outbox error cap (truncateOutboxError: a stored lastError never exceeds 1024 characters):",
    `  1500-character error truncated to 1024 characters, ending in "…[truncated]"`,
    `  short error passes through verbatim: ${DEMO_OUTBOX_DEAD_LAST_ERROR}`,
    `  recorded in a fresh outbox, the stored lastError is the 1024-character capped form — never the 1500-character original`,
  );

  // --- Payout webhook outbox redrive: a dead letter is not a dead end ---
  // The outbox segment above ends with the main webhook's pair
  // dead-lettered at attempts 3 — the one that needs a human.
  // `redrive()` is that pair's only way back: once the downstream
  // endpoint is fixed, a human moves it back to pending for a fresh
  // delivery round. The redrive stamps `lastAt` with the injected
  // redrive time (13:30, later than the outbox's fixed 10:00 clock)
  // and resets `attempts` to 0, dropping the old `lastError`, so the
  // pair re-enters `pending()` and the retry runner's next pass.
  // Redriving it again while it is pending must fail fast (it still
  // has retries left), and one scripted 200 through the same signed
  // webhook clears the pair — the ledger ends pending 0, dead
  // letter 0. Hand-pinned expectations (see the fixture comment
  // above), asserted HERE, outside the printing: the dead-letter
  // snapshot before the redrive, the pending snapshot after it
  // (attempts 0, `lastAt` the redrive time, no `lastError`), the
  // pinned rejection for the second redrive, and the redelivery's
  // single POST carrying the byte-identical signed body. Zero
  // network, zero real waiting, no wall clock.
  const outboxRedriveNowMs = Date.parse(DEMO_OUTBOX_REDRIVE_NOW);
  const outboxRedriveDeadBefore = outbox.deadLetter();
  outbox.redrive(DEMO_OUTBOX_ENDPOINT, DEMO_OUTBOX_DEAD_EVENT_ID, {
    now: outboxRedriveNowMs,
  });
  const outboxRedrivePendingAfter = outbox.pending();
  const outboxRedriveDeadAfter = outbox.deadLetter();
  // Redriving the just-redriven pair again must fail fast: it is
  // pending now, with retries left — only a dead-lettered pair can
  // be redriven.
  let outboxRedrivePendingError: string | undefined;
  try {
    outbox.redrive(DEMO_OUTBOX_ENDPOINT, DEMO_OUTBOX_DEAD_EVENT_ID, {
      now: outboxRedriveNowMs,
    });
  } catch (err) {
    outboxRedrivePendingError =
      err instanceof Error ? err.message : String(err);
  }
  if (outboxRedrivePendingError !== DEMO_OUTBOX_REDRIVE_PENDING_ERROR) {
    throw new Error(
      `demo fixture broken: redriving the pending pair did not throw the pinned pending-redrive error (got ${JSON.stringify(
        outboxRedrivePendingError,
      )})`,
    );
  }
  const outboxRedriveCalls: FanoutCall[] = [];
  const outboxRedriveFetch: PayoutWebhookFetchImpl = async (url, init) => {
    outboxRedriveCalls.push({
      url,
      body: String(init.body ?? ""),
      signature: String(
        new Headers(init.headers).get("x-hub-signature-256") ?? "",
      ),
    });
    return new Response("{}", { status: 200 });
  };
  const outboxRedriveDelivery = await deliverPayoutWebhook(
    DEMO_OUTBOX_ENDPOINT,
    outboxDeadWebhook,
    {
      maxAttempts: 1,
      backoffMs: 0,
      fetchImpl: outboxRedriveFetch,
      sleepImpl: async () => {},
    },
  );
  if (!outboxRedriveDelivery.ok) {
    throw new Error(
      "demo fixture broken: outbox redelivery unexpectedly failed (scripted 200, maxAttempts 1)",
    );
  }
  outbox.recordAttempt({
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_DEAD_EVENT_ID,
    ok: true,
    ...(outboxRedriveDelivery.status !== undefined
      ? { status: outboxRedriveDelivery.status }
      : {}),
    at: outboxRedriveNowMs,
  });
  const outboxPendingAfterRedrive = outbox.pending();
  const outboxDeadAfterRedrive = outbox.deadLetter();
  if (
    outboxRedriveDeadBefore.length !== 1 ||
    outboxRedriveDeadBefore[0]?.endpoint !== DEMO_OUTBOX_ENDPOINT ||
    outboxRedriveDeadBefore[0]?.eventId !== DEMO_OUTBOX_DEAD_EVENT_ID ||
    outboxRedriveDeadBefore[0]?.attempts !== DEMO_OUTBOX_MAX_ATTEMPTS ||
    outboxRedriveDeadBefore[0]?.lastError !== DEMO_OUTBOX_DEAD_LAST_ERROR ||
    outboxRedriveDeadBefore[0]?.lastAt !== outboxNowMs ||
    outboxRedrivePendingAfter.length !== 1 ||
    outboxRedrivePendingAfter[0]?.endpoint !== DEMO_OUTBOX_ENDPOINT ||
    outboxRedrivePendingAfter[0]?.eventId !== DEMO_OUTBOX_DEAD_EVENT_ID ||
    outboxRedrivePendingAfter[0]?.attempts !== 0 ||
    outboxRedrivePendingAfter[0]?.lastAt !== outboxRedriveNowMs ||
    outboxRedrivePendingAfter[0]?.lastError !== undefined ||
    outboxRedriveDeadAfter.length !== 0 ||
    outboxRedriveDelivery.ok !== true ||
    outboxRedriveDelivery.status !== 200 ||
    outboxRedriveDelivery.attempts !== 1 ||
    outboxRedriveCalls.length !== 1 ||
    outboxRedriveCalls[0]?.url !== DEMO_OUTBOX_ENDPOINT ||
    outboxRedriveCalls[0]?.body !== JSON.stringify(outboxDeadWebhook.payload) ||
    outboxRedriveCalls[0]?.signature !== outboxDeadWebhook.signature ||
    outboxPendingAfterRedrive.length !== 0 ||
    outboxDeadAfterRedrive.length !== 0
  ) {
    throw new Error(
      "demo fixture broken: payout webhook outbox redrive segment does not match the pinned shape (dead-lettered pair at attempts 3 before the redrive, back to pending at attempts 0 with lastAt the redrive time and no lastError after it, one scripted 200 carrying the byte-identical signed body clearing the pair, ledger ends pending 0, dead letter 0)",
    );
  }
  lines.push(
    "",
    "Payout webhook outbox redrive (PayoutWebhookOutbox.redrive: the dead letter comes back to pending):",
    `  ${DEMO_OUTBOX_ENDPOINT} — event ${DEMO_OUTBOX_DEAD_EVENT_ID}: dead-lettered at attempts 3, redriven at ${DEMO_OUTBOX_REDRIVE_NOW} — back to pending, attempts reset to 0, lastAt stamped with the redrive time`,
    `  redriving the pending pair again rejected: ${DEMO_OUTBOX_REDRIVE_PENDING_ERROR}`,
    `  redelivery after the fix: 200 on the first attempt — the success cleared the pair; ledger ends pending 0, dead letter 0`,
  );

  // --- Payout webhook outbox retry: the opt-in retry loop over the pending ledger ---
  // The outbox and redrive segments above show the ledger and the
  // human's way back from the dead letter, but neither ever runs
  // the retry loop itself: `retryPayoutWebhookOutbox` is the
  // opt-in runner that re-delivers whatever is pending, so callers
  // do not hand-write the loop (and its two easiest mistakes:
  // retrying a dead letter, forgetting to clear a pair after a
  // success). Here it runs on its own fresh outbox — the main
  // outbox's ledger is already drained — with one pair that failed
  // once (pending, attempts 1): the stub `deliverOne` answers
  // 500 on the first re-delivery and 200 on the second, so with
  // `maxRounds: 2, backoffMs: 0, jitterMs: 0` the first round
  // records a second failure (attempts 2, still retryable) and
  // the second round's 200 acknowledges the pair — the summary
  // reports attempted 2, acknowledged 1, still pending 0, dead
  // letter 0. A `dryRun: true` rehearsal then runs over a second
  // pending pair (its own fixed eventId, one recorded failure):
  // it reports wouldRetry 1 with attempted 0 and acknowledged 0
  // and leaves the ledger untouched — the pair is still pending
  // at attempts 1 afterwards, and the stub was never called
  // again. Hand-pinned expectations, asserted HERE, outside the
  // printing: both summaries' exact counts, the stub's two calls
  // in order (false then true), the empty ledger after the live
  // run, and the untouched dry-run pair. Zero network, zero real
  // waiting (`backoffMs: 0`, and the runner's clock is the fixed
  // retry clock), no wall clock.
  const outboxRetryNowMs = Date.parse(DEMO_OUTBOX_RETRY_NOW);
  const outboxRetryOutbox = new PayoutWebhookOutbox({
    maxAttempts: DEMO_OUTBOX_MAX_ATTEMPTS,
    now: () => outboxRetryNowMs,
  });
  outboxRetryOutbox.recordAttempt({
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_RETRY_EVENT_ID,
    ok: false,
    status: 500,
    error: DEMO_OUTBOX_DEAD_LAST_ERROR,
    at: outboxRetryNowMs,
  });
  const outboxRetryDeliverCalls: Array<{
    endpoint: string;
    eventId: string;
    ok: boolean;
  }> = [];
  const outboxRetryDeliverOne = async (
    endpoint: string,
    eventId: string,
  ): Promise<boolean> => {
    // The endpoint is down on the first re-delivery (the scripted
    // 500) and back on the second (the scripted 200): a pair fails
    // at most once per call, so the per-pair call count decides.
    const priorCalls = outboxRetryDeliverCalls.filter(
      (call) => call.eventId === eventId,
    ).length;
    const ok = priorCalls >= 1;
    outboxRetryDeliverCalls.push({ endpoint, eventId, ok });
    return ok;
  };
  const outboxRetrySummary = await retryPayoutWebhookOutbox(
    outboxRetryOutbox,
    outboxRetryDeliverOne,
    {
      maxRounds: 2,
      backoffMs: 0,
      jitterMs: 0,
      now: () => outboxRetryNowMs,
    },
  );
  const outboxRetryPendingAfterLive = outboxRetryOutbox.pending();
  const outboxRetryDeadAfterLive = outboxRetryOutbox.deadLetter();
  outboxRetryOutbox.recordAttempt({
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID,
    ok: false,
    status: 500,
    error: DEMO_OUTBOX_DEAD_LAST_ERROR,
    at: outboxRetryNowMs,
  });
  const outboxRetryDryRunSummary = await retryPayoutWebhookOutbox(
    outboxRetryOutbox,
    outboxRetryDeliverOne,
    { dryRun: true, backoffMs: 0, jitterMs: 0, now: () => outboxRetryNowMs },
  );
  const outboxRetryDryRunPendingAfter = outboxRetryOutbox.pending();
  if (
    outboxRetrySummary.attempted !== 2 ||
    outboxRetrySummary.acknowledged !== 1 ||
    outboxRetrySummary.stillPending !== 0 ||
    outboxRetrySummary.deadLettered !== 0 ||
    outboxRetrySummary.aborted !== false ||
    outboxRetrySummary.wouldRetry !== undefined ||
    outboxRetryDeliverCalls.length !== 2 ||
    outboxRetryDeliverCalls[0]?.endpoint !== DEMO_OUTBOX_ENDPOINT ||
    outboxRetryDeliverCalls[0]?.eventId !== DEMO_OUTBOX_RETRY_EVENT_ID ||
    outboxRetryDeliverCalls[0]?.ok !== false ||
    outboxRetryDeliverCalls[1]?.endpoint !== DEMO_OUTBOX_ENDPOINT ||
    outboxRetryDeliverCalls[1]?.eventId !== DEMO_OUTBOX_RETRY_EVENT_ID ||
    outboxRetryDeliverCalls[1]?.ok !== true ||
    outboxRetryPendingAfterLive.length !== 0 ||
    outboxRetryDeadAfterLive.length !== 0 ||
    outboxRetryDryRunSummary.attempted !== 0 ||
    outboxRetryDryRunSummary.acknowledged !== 0 ||
    outboxRetryDryRunSummary.stillPending !== 1 ||
    outboxRetryDryRunSummary.deadLettered !== 0 ||
    outboxRetryDryRunSummary.aborted !== false ||
    outboxRetryDryRunSummary.wouldRetry?.length !== 1 ||
    outboxRetryDryRunSummary.wouldRetry[0]?.endpoint !==
      DEMO_OUTBOX_ENDPOINT ||
    outboxRetryDryRunSummary.wouldRetry[0]?.eventId !==
      DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID ||
    outboxRetryDryRunSummary.wouldRetry[0]?.wouldRetry !== true ||
    outboxRetryDryRunPendingAfter.length !== 1 ||
    outboxRetryDryRunPendingAfter[0]?.endpoint !== DEMO_OUTBOX_ENDPOINT ||
    outboxRetryDryRunPendingAfter[0]?.eventId !==
      DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID ||
    outboxRetryDryRunPendingAfter[0]?.attempts !== 1 ||
    outboxRetryDryRunPendingAfter[0]?.lastError !==
      DEMO_OUTBOX_DEAD_LAST_ERROR ||
    outboxRetryDryRunPendingAfter[0]?.lastAt !== outboxRetryNowMs
  ) {
    throw new Error(
      "demo fixture broken: payout webhook outbox retry segment does not match the pinned shape (live run attempted 2, acknowledged 1, still pending 0, dead letter 0 with the stub answering 500 then 200; dry run wouldRetry 1 with attempted 0, acknowledged 0 and the rehearsed pair still pending at attempts 1)",
    );
  }
  lines.push(
    "",
    "Payout webhook outbox retry (retryPayoutWebhookOutbox: the opt-in retry loop over the pending ledger):",
    `  ${DEMO_OUTBOX_ENDPOINT} — event ${DEMO_OUTBOX_RETRY_EVENT_ID}: 1 recorded failure (pending, attempts 1), then the retry runner with maxRounds 2, backoffMs 0, jitterMs 0`,
    `  round 1: re-delivery 500 — recorded, attempts 2; round 2: re-delivery 200 — acknowledged; summary attempted 2, acknowledged 1, still pending 0, dead letter 0`,
    `  dry run rehearsal on event ${DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID}: 1 pending pair, wouldRetry 1 — attempted 0, acknowledged 0, ledger unchanged (pending 1, attempts 1)`,
  );

  // Caller string length limits (closing, backlog #1068,
  // extended #1693): the guard family landed in the library
  // one item at a time (#1057 dispatch actor, #1060 webhook
  // eventId, #1062 task id, #1065 dispatch idempotencyKey,
  // dispatch payoutRef — each capped at 256 characters — and
  // arbitration evidence capped at 32,768, never truncated),
  // but a reader running `npm run demo` never saw the last
  // two fire. This segment makes all six visible in one
  // place, each as a rejection
  // plus its exactly-at-the-cap acceptance, with the
  // rejection's verbatim error asserted here and printed,
  // and the zero-residue state asserted beside it:
  //   actor: DEMO-097's PUBLISH with a 257-character actor is
  //     refused before any history is written (DRAFT, 0
  //     entries); the same PUBLISH with a 256-character actor
  //     lands verbatim (OPEN, 1 entry).
  //   eventId: buildPayoutWebhook over the main task with a
  //     257-character eventId is refused — the webhook is
  //     never built and the main task is untouched; with a
  //     256-character eventId it builds and verifies under the
  //     demo secret.
  //   task id: constructing a task with a 257-character id is
  //     refused; with a 256-character id it constructs (DRAFT,
  //     empty history).
  //   idempotencyKey: DEMO-098's PUBLISH with a 257-character
  //     key is refused before the dedupe lookup — the key is
  //     not consumed, so re-presenting the same overlong key
  //     still reports the length error, not a no-op — and the
  //     same PUBLISH with a 256-character key lands, whose
  //     same-key retry is a no-op (OPEN, history still 1):
  //     the boundary key still dedupes.
  //   evidence: DEMO-128 is driven to DISPUTED (7 entries);
  //     its ARBITRATE_APPROVE with 32,769-character evidence
  //     is refused (DISPUTED, 7 entries); with exactly
  //     32,768 characters it lands APPROVED (8 entries) with
  //     the evidence recorded verbatim (only its length is
  //     printed).
  //   payoutRef: DEMO-129 is driven to PAYOUT_PENDING (7
  //     entries); its PAYOUT_COMPLETE with a 257-character
  //     payoutRef is refused (PAYOUT_PENDING, 7 entries);
  //     with exactly 256 characters it settles PAID (8
  //     entries) with the ref recorded verbatim. Every
  //     string is a
  //     fixed literal or a repeat of one, every timestamp
  //     fixed; zero network, zero randomness, no wall clock.
  const limitOverlongActor = "a".repeat(MAX_ACTOR_LENGTH + 1);
  const limitBoundaryActor = "a".repeat(MAX_ACTOR_LENGTH);
  const limitActorTask = new TaskLifecycle(DEMO_LIMIT_ACTOR_TASK_ID);
  let limitActorError = "";
  try {
    limitActorTask.dispatch("PUBLISH", {
      actor: limitOverlongActor,
      at: "2026-04-01T09:00:00.000Z",
    });
  } catch (error) {
    limitActorError = error instanceof Error ? error.message : String(error);
  }
  const limitActorStateAfterReject = limitActorTask.state;
  const limitActorHistoryLengthAfterReject = limitActorTask.history.length;
  limitActorTask.dispatch("PUBLISH", {
    actor: limitBoundaryActor,
    at: "2026-04-01T09:00:00.000Z",
  });
  const limitActorBoundaryState = limitActorTask.state;
  const limitActorBoundaryHistoryLength = limitActorTask.history.length;
  const limitOverlongEventId = "e".repeat(MAX_EVENT_ID_LENGTH + 1);
  const limitBoundaryEventId = "e".repeat(MAX_EVENT_ID_LENGTH);
  let limitEventIdError = "";
  try {
    buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
      now: DEMO_LIMIT_EVENT_ID_NOW,
      eventId: limitOverlongEventId,
    });
  } catch (error) {
    limitEventIdError =
      error instanceof Error ? error.message : String(error);
  }
  const limitEventIdWebhook = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    now: DEMO_LIMIT_EVENT_ID_NOW,
    eventId: limitBoundaryEventId,
  });
  const limitEventIdVerified = verifyPayoutWebhook(
    limitEventIdWebhook.payload,
    limitEventIdWebhook.signature,
    DEMO_WEBHOOK_SECRET,
  );
  const limitOverlongTaskId = "t".repeat(MAX_TASK_ID_LENGTH + 1);
  const limitBoundaryTaskId = "t".repeat(MAX_TASK_ID_LENGTH);
  let limitTaskIdError = "";
  try {
    new TaskLifecycle(limitOverlongTaskId);
  } catch (error) {
    limitTaskIdError =
      error instanceof Error ? error.message : String(error);
  }
  const limitTaskIdBoundaryTask = new TaskLifecycle(limitBoundaryTaskId);
  const limitOverlongKey = "k".repeat(MAX_IDEMPOTENCY_KEY_LENGTH + 1);
  const limitBoundaryKey = "k".repeat(MAX_IDEMPOTENCY_KEY_LENGTH);
  const limitIdempotencyTask = new TaskLifecycle(
    DEMO_LIMIT_IDEMPOTENCY_TASK_ID,
  );
  let limitIdempotencyError = "";
  try {
    limitIdempotencyTask.dispatch("PUBLISH", {
      actor: "researcher",
      at: "2026-04-01T09:00:00.000Z",
      idempotencyKey: limitOverlongKey,
    });
  } catch (error) {
    limitIdempotencyError =
      error instanceof Error ? error.message : String(error);
  }
  const limitIdempotencyStateAfterReject = limitIdempotencyTask.state;
  const limitIdempotencyHistoryLengthAfterReject =
    limitIdempotencyTask.history.length;
  let limitIdempotencyRetryError = "";
  try {
    limitIdempotencyTask.dispatch("PUBLISH", {
      actor: "researcher",
      at: "2026-04-01T09:00:00.000Z",
      idempotencyKey: limitOverlongKey,
    });
  } catch (error) {
    limitIdempotencyRetryError =
      error instanceof Error ? error.message : String(error);
  }
  limitIdempotencyTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-01T09:00:00.000Z",
    idempotencyKey: limitBoundaryKey,
  });
  const limitIdempotencyDuplicateReturn = limitIdempotencyTask.dispatch(
    "PUBLISH",
    {
      actor: "researcher",
      at: "2026-04-01T09:05:00.000Z",
      idempotencyKey: limitBoundaryKey,
    },
  );
  const limitIdempotencyHistoryLengthAfterDuplicate =
    limitIdempotencyTask.history.length;
  const limitOverlongEvidence = "v".repeat(MAX_EVIDENCE_LENGTH + 1);
  const limitBoundaryEvidence = "v".repeat(MAX_EVIDENCE_LENGTH);
  const limitEvidenceTask = new TaskLifecycle(DEMO_LIMIT_EVIDENCE_TASK_ID);
  for (const [event, actor] of [
    ["PUBLISH", "researcher"],
    ["ACCEPT", "contributor"],
    ["START_CAPTURE", "contributor"],
    ["SUBMIT", "contributor"],
    ["BEGIN_REVIEW", "reviewer"],
    ["REJECT", "reviewer"],
    ["DISPUTE", "contributor"],
  ] as const) {
    limitEvidenceTask.dispatch(event, {
      actor,
      at: "2026-04-01T09:00:00.000Z",
    });
  }
  let limitEvidenceError = "";
  try {
    limitEvidenceTask.dispatch("ARBITRATE_APPROVE", {
      actor: "moderator",
      at: "2026-04-01T09:00:00.000Z",
      evidence: limitOverlongEvidence,
    });
  } catch (error) {
    limitEvidenceError =
      error instanceof Error ? error.message : String(error);
  }
  const limitEvidenceStateAfterReject = limitEvidenceTask.state;
  const limitEvidenceHistoryLengthAfterReject =
    limitEvidenceTask.history.length;
  limitEvidenceTask.dispatch("ARBITRATE_APPROVE", {
    actor: "moderator",
    at: "2026-04-01T09:00:00.000Z",
    evidence: limitBoundaryEvidence,
  });
  const limitOverlongPayoutRef = "r".repeat(MAX_PAYOUT_REF_LENGTH + 1);
  const limitBoundaryPayoutRef = "r".repeat(MAX_PAYOUT_REF_LENGTH);
  const limitPayoutRefTask = new TaskLifecycle(
    DEMO_LIMIT_PAYOUT_REF_TASK_ID,
  );
  for (const [event, actor] of [
    ["PUBLISH", "researcher"],
    ["ACCEPT", "contributor"],
    ["START_CAPTURE", "contributor"],
    ["SUBMIT", "contributor"],
    ["BEGIN_REVIEW", "reviewer"],
    ["APPROVE", "reviewer"],
    ["REQUEST_PAYOUT", "contributor"],
  ] as const) {
    limitPayoutRefTask.dispatch(event, {
      actor,
      at: "2026-04-01T09:00:00.000Z",
    });
  }
  let limitPayoutRefError = "";
  try {
    limitPayoutRefTask.dispatch("PAYOUT_COMPLETE", {
      actor: "system",
      at: "2026-04-01T09:00:00.000Z",
      payoutRef: limitOverlongPayoutRef,
      payoutAmount: 100,
    });
  } catch (error) {
    limitPayoutRefError =
      error instanceof Error ? error.message : String(error);
  }
  const limitPayoutRefStateAfterReject = limitPayoutRefTask.state;
  const limitPayoutRefHistoryLengthAfterReject =
    limitPayoutRefTask.history.length;
  limitPayoutRefTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-01T09:00:00.000Z",
    payoutRef: limitBoundaryPayoutRef,
    payoutAmount: 100,
  });
  if (
    limitActorError !==
      `invalid dispatch options: actor must be at most ${MAX_ACTOR_LENGTH} characters, got ${MAX_ACTOR_LENGTH + 1}` ||
    limitActorStateAfterReject !== "DRAFT" ||
    limitActorHistoryLengthAfterReject !== 0 ||
    limitActorBoundaryState !== "OPEN" ||
    limitActorBoundaryHistoryLength !== 1 ||
    limitActorTask.history[0]?.actor !== limitBoundaryActor ||
    limitEventIdError !==
      `cannot build payout webhook: 'eventId' must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${MAX_EVENT_ID_LENGTH + 1} for task ${task.id}` ||
    limitEventIdWebhook.payload.eventId !== limitBoundaryEventId ||
    limitEventIdVerified !== true ||
    limitTaskIdError !==
      `invalid task: id must be at most ${MAX_TASK_ID_LENGTH} characters, got ${MAX_TASK_ID_LENGTH + 1}` ||
    limitTaskIdBoundaryTask.id !== limitBoundaryTaskId ||
    limitTaskIdBoundaryTask.state !== "DRAFT" ||
    limitTaskIdBoundaryTask.history.length !== 0 ||
    limitIdempotencyError !==
      `invalid dispatch options: idempotencyKey must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters, got ${MAX_IDEMPOTENCY_KEY_LENGTH + 1}` ||
    limitIdempotencyRetryError !== limitIdempotencyError ||
    limitIdempotencyStateAfterReject !== "DRAFT" ||
    limitIdempotencyHistoryLengthAfterReject !== 0 ||
    limitIdempotencyDuplicateReturn !== "OPEN" ||
    limitIdempotencyHistoryLengthAfterDuplicate !== 1 ||
    limitEvidenceError !==
      `invalid dispatch options: evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${MAX_EVIDENCE_LENGTH + 1}` ||
    limitEvidenceStateAfterReject !== "DISPUTED" ||
    limitEvidenceHistoryLengthAfterReject !== 7 ||
    limitEvidenceTask.state !== "APPROVED" ||
    limitEvidenceTask.history.length !== 8 ||
    limitEvidenceTask.history[7]?.evidence !== limitBoundaryEvidence ||
    limitPayoutRefError !==
      `invalid dispatch options: payoutRef must be at most ${MAX_PAYOUT_REF_LENGTH} characters, got ${MAX_PAYOUT_REF_LENGTH + 1}` ||
    limitPayoutRefStateAfterReject !== "PAYOUT_PENDING" ||
    limitPayoutRefHistoryLengthAfterReject !== 7 ||
    limitPayoutRefTask.state !== "PAID" ||
    limitPayoutRefTask.history.length !== 8 ||
    limitPayoutRefTask.history[7]?.payoutRef !== limitBoundaryPayoutRef
  ) {
    throw new Error(
      "demo fixture broken: caller string length limits do not have the pinned shape (DEMO-097 257-character actor rejected verbatim with DRAFT / 0 history, 256-character actor lands OPEN / 1 entry; 257-character webhook eventId rejected verbatim and the 256-character one builds and verifies; 257-character task id rejected verbatim and the 256-character one constructs DRAFT; DEMO-098 257-character idempotencyKey rejected verbatim before the dedupe lookup — re-presenting it still reports the length error — and the 256-character key lands with its same-key retry a no-op at OPEN / 1 entry; DEMO-128 32769-character evidence rejected verbatim with DISPUTED / 7 history, 32768-character evidence lands APPROVED / 8 entries verbatim; DEMO-129 257-character payoutRef rejected verbatim with PAYOUT_PENDING / 7 history, 256-character payoutRef settles PAID / 8 entries verbatim)",
    );
  }
  lines.push(
    "",
    "Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):",
    `  ${DEMO_LIMIT_ACTOR_TASK_ID}: actor of 257 characters rejected — ${limitActorError} (state DRAFT, history 0)`,
    `  ${DEMO_LIMIT_ACTOR_TASK_ID}: actor of exactly 256 characters accepted verbatim — PUBLISH lands, state OPEN, history 1`,
    `  buildPayoutWebhook: eventId of 257 characters rejected — ${limitEventIdError} (the main task is untouched)`,
    "  buildPayoutWebhook: eventId of exactly 256 characters builds and verifies under the demo secret",
    `  constructor: task id of 257 characters rejected — ${limitTaskIdError}`,
    "  constructor: task id of exactly 256 characters accepted verbatim — state DRAFT, history 0",
    `  ${DEMO_LIMIT_IDEMPOTENCY_TASK_ID}: idempotencyKey of 257 characters rejected — ${limitIdempotencyError} (state DRAFT, history 0, key unconsumed)`,
    `  ${DEMO_LIMIT_IDEMPOTENCY_TASK_ID}: idempotencyKey of exactly 256 characters accepted — PUBLISH lands, and the same-key retry is a no-op (state OPEN, history 1)`,
    `  ${DEMO_LIMIT_EVIDENCE_TASK_ID}: evidence of 32769 characters rejected — ${limitEvidenceError} (state DISPUTED, history 7)`,
    `  ${DEMO_LIMIT_EVIDENCE_TASK_ID}: evidence of exactly 32768 characters accepted verbatim — ARBITRATE_APPROVE lands, state APPROVED, history 8`,
    `  ${DEMO_LIMIT_PAYOUT_REF_TASK_ID}: payoutRef of 257 characters rejected — ${limitPayoutRefError} (state PAYOUT_PENDING, history 7)`,
    `  ${DEMO_LIMIT_PAYOUT_REF_TASK_ID}: payoutRef of exactly 256 characters accepted verbatim — PAYOUT_COMPLETE lands, state PAID, history 8`,
  );

  // Exact-payout gate segment (closing, backlog #1486): the
  // `requireExactPayout` dispatch gate (#1425) and the
  // `remainingOwed()` balance reader have tests and README
  // coverage, but the demo never showed either — a reader
  // could not see an underpayment refused at dispatch time,
  // or a balance fall from the full quote to zero. Two
  // dedicated tasks, both quoted 6000 and driven to
  // PAYOUT_PENDING under fixed literal timestamps — no
  // network, no randomness, no wall clock:
  //   - DEMO-111 is constructed with
  //     `requireExactPayout: true`; its PAYOUT_COMPLETE of
  //     5900 at 2026-04-02T09:35:00.000Z is rejected with
  //     the pinned mismatch error, its state stays
  //     PAYOUT_PENDING and its history stays at 7 entries;
  //     `remainingOwed()` reads undefined before any
  //     payment and still undefined after the refused
  //     attempt — no PAYOUT_COMPLETE entry, no balance to
  //     report — and the exact 6000 settlement at 09:40
  //     then lands PAID, after which `remainingOwed()`
  //     reads { quoted: 600000, paid: 600000, remaining: 0 }
  //     in minor units and `isSettlementComplete()` reads
  //     true under both the default and the `{ exact: true }`
  //     readings;
  //   - DEMO-112 is constructed with the option unset (the
  //     advisory default); the same 5900 underpayment lands
  //     in PAID, `remainingOwed()` reads { quoted: 600000,
  //     paid: 590000, remaining: 10000 } — 100.00 still
  //     owed — and `isSettlementComplete()` reads true by
  //     default but false under `{ exact: true }`: the
  //     default reading only needs a recorded amount, the
  //     strict reading compares it to the quote.
  // Hand-written expectations — written out here from the
  // exactPayout tests and the taskLifecycle source, never
  // derived by calling dispatch itself. The segment asserts
  // all of this here, outside the printed lines: a gate or
  // reader that drifted would fail the demo itself, not
  // just a test.
  const exactPayoutTask = new TaskLifecycle(DEMO_EXACT_PAYOUT_TASK_ID, {
    requireExactPayout: true,
  });
  for (const [event, actor, at, extra] of [
    ["PUBLISH", "researcher", "2026-04-02T09:00:00.000Z", undefined],
    [
      "ACCEPT",
      "contributor",
      "2026-04-02T09:05:00.000Z",
      { quotedAmount: DEMO_EXACT_PAYOUT_QUOTED },
    ],
    ["START_CAPTURE", "contributor", "2026-04-02T09:10:00.000Z", undefined],
    ["SUBMIT", "contributor", "2026-04-02T09:15:00.000Z", undefined],
    ["BEGIN_REVIEW", "reviewer", "2026-04-02T09:20:00.000Z", undefined],
    ["APPROVE", "reviewer", "2026-04-02T09:25:00.000Z", undefined],
    ["REQUEST_PAYOUT", "contributor", "2026-04-02T09:30:00.000Z", undefined],
  ] as const) {
    exactPayoutTask.dispatch(event, { actor, at, ...extra });
  }
  const exactPayoutOwedBefore = remainingOwed(exactPayoutTask);
  let exactPayoutMismatchError = "";
  try {
    exactPayoutTask.dispatch("PAYOUT_COMPLETE", {
      actor: "system",
      at: "2026-04-02T09:35:00.000Z",
      payoutRef: DEMO_EXACT_PAYOUT_REF,
      payoutAmount: DEMO_EXACT_PAYOUT_UNDERPAY,
    });
  } catch (err) {
    exactPayoutMismatchError =
      err instanceof Error ? err.message : String(err);
  }
  const exactPayoutStateAfterReject = exactPayoutTask.state;
  const exactPayoutHistoryLengthAfterReject =
    exactPayoutTask.history.length;
  const exactPayoutOwedAfterReject = remainingOwed(exactPayoutTask);
  exactPayoutTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-02T09:40:00.000Z",
    payoutRef: DEMO_EXACT_PAYOUT_REF,
    payoutAmount: DEMO_EXACT_PAYOUT_QUOTED,
  });
  const exactPayoutOwedAfterExact = remainingOwed(exactPayoutTask);
  const exactPayoutComplete = isSettlementComplete(exactPayoutTask);
  const exactPayoutCompleteExact = isSettlementComplete(exactPayoutTask, {
    exact: true,
  });
  const exactPayoutDefaultTask = new TaskLifecycle(
    DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID,
  );
  for (const [event, actor, at, extra] of [
    ["PUBLISH", "researcher", "2026-04-02T09:00:00.000Z", undefined],
    [
      "ACCEPT",
      "contributor",
      "2026-04-02T09:05:00.000Z",
      { quotedAmount: DEMO_EXACT_PAYOUT_QUOTED },
    ],
    ["START_CAPTURE", "contributor", "2026-04-02T09:10:00.000Z", undefined],
    ["SUBMIT", "contributor", "2026-04-02T09:15:00.000Z", undefined],
    ["BEGIN_REVIEW", "reviewer", "2026-04-02T09:20:00.000Z", undefined],
    ["APPROVE", "reviewer", "2026-04-02T09:25:00.000Z", undefined],
    ["REQUEST_PAYOUT", "contributor", "2026-04-02T09:30:00.000Z", undefined],
  ] as const) {
    exactPayoutDefaultTask.dispatch(event, { actor, at, ...extra });
  }
  exactPayoutDefaultTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-02T09:35:00.000Z",
    payoutRef: DEMO_EXACT_PAYOUT_DEFAULT_REF,
    payoutAmount: DEMO_EXACT_PAYOUT_UNDERPAY,
  });
  const exactPayoutDefaultOwed = remainingOwed(exactPayoutDefaultTask);
  const exactPayoutDefaultComplete = isSettlementComplete(
    exactPayoutDefaultTask,
  );
  const exactPayoutDefaultCompleteExact = isSettlementComplete(
    exactPayoutDefaultTask,
    { exact: true },
  );
  if (
    exactPayoutMismatchError !==
      `payout amount mismatch: PAYOUT_COMPLETE payoutAmount ${DEMO_EXACT_PAYOUT_UNDERPAY} does not match quotedAmount ${DEMO_EXACT_PAYOUT_QUOTED} from the last ACCEPT entry when requireExactPayout is enabled` ||
    exactPayoutStateAfterReject !== "PAYOUT_PENDING" ||
    exactPayoutHistoryLengthAfterReject !== 7 ||
    exactPayoutOwedBefore !== undefined ||
    exactPayoutOwedAfterReject !== undefined ||
    exactPayoutTask.state !== "PAID" ||
    exactPayoutTask.history.length !== 8 ||
    exactPayoutOwedAfterExact === undefined ||
    exactPayoutOwedAfterExact.quoted !== 600000 ||
    exactPayoutOwedAfterExact.paid !== 600000 ||
    exactPayoutOwedAfterExact.remaining !== 0 ||
    exactPayoutComplete !== true ||
    exactPayoutCompleteExact !== true ||
    exactPayoutDefaultTask.state !== "PAID" ||
    exactPayoutDefaultTask.history.length !== 8 ||
    exactPayoutDefaultOwed === undefined ||
    exactPayoutDefaultOwed.quoted !== 600000 ||
    exactPayoutDefaultOwed.paid !== 590000 ||
    exactPayoutDefaultOwed.remaining !== 10000 ||
    exactPayoutDefaultComplete !== true ||
    exactPayoutDefaultCompleteExact !== false
  ) {
    throw new Error(
      "demo fixture broken: exact-payout gate does not match the hand-pinned contract (the gate-on task must reject an underpaid PAYOUT_COMPLETE with the pinned mismatch error and leave state and history untouched, must read no balance before any payment, and must settle exactly with remainingOwed at zero and both settlement-complete readings true; the gate-off control task must land the same underpayment in PAID with a positive outstanding balance and a default-complete / strict-incomplete verdict split)",
    );
  }
  lines.push(
    "",
    "Exact-payout gate (requireExactPayout: an underpayment is refused at dispatch, and remainingOwed reads the outstanding balance):",
    `  ${DEMO_EXACT_PAYOUT_TASK_ID} (constructed with requireExactPayout: true, quoted ${DEMO_EXACT_PAYOUT_QUOTED}): PAYOUT_COMPLETE payoutAmount ${DEMO_EXACT_PAYOUT_UNDERPAY} -> rejected: "${exactPayoutMismatchError}"; state after rejection: ${exactPayoutStateAfterReject}, history entries: ${exactPayoutHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  ${DEMO_EXACT_PAYOUT_TASK_ID}: remainingOwed before any payment -> undefined (no PAYOUT_COMPLETE entry yet, so there is no balance to report), and still undefined after the refused attempt (the rejection left no trace)`,
    `  ${DEMO_EXACT_PAYOUT_TASK_ID}: PAYOUT_COMPLETE payoutAmount ${DEMO_EXACT_PAYOUT_QUOTED} -> ${exactPayoutTask.state}; remainingOwed -> quoted ${exactPayoutOwedAfterExact.quoted}, paid ${exactPayoutOwedAfterExact.paid}, remaining ${exactPayoutOwedAfterExact.remaining} (minor units — settled exactly as quoted)`,
    `  ${DEMO_EXACT_PAYOUT_TASK_ID}: isSettlementComplete -> ${exactPayoutComplete}, and with { exact: true } -> ${exactPayoutCompleteExact} (the strict reading agrees once the amounts match)`,
    `  ${DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID} (requireExactPayout unset — the advisory default): the same underpayment (quoted ${DEMO_EXACT_PAYOUT_QUOTED}, paid ${DEMO_EXACT_PAYOUT_UNDERPAY}) lands in ${exactPayoutDefaultTask.state}; remainingOwed -> quoted ${exactPayoutDefaultOwed.quoted}, paid ${exactPayoutDefaultOwed.paid}, remaining ${exactPayoutDefaultOwed.remaining} minor units (100.00 still owed)`,
    `  ${DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID}: isSettlementComplete -> ${exactPayoutDefaultComplete}, but with { exact: true } -> ${exactPayoutDefaultCompleteExact} (the default reading only needs a recorded amount; the strict reading compares it to the quote)`,
  );

  // Installment payout segment (backlog #1653): the
  // `PARTIAL_PAYOUT` self-loop (#1635) has tests and README
  // coverage, but the demo never showed it — a reader could
  // not see a quote settle in tranches, or the outstanding
  // balance shrink with each one. One dedicated task, quoted
  // 100 (10000 minor units) and driven to PAYOUT_PENDING
  // under fixed literal timestamps — no network, no
  // randomness, no wall clock:
  //   - DEMO-119 settles in two `PARTIAL_PAYOUT` tranches of
  //     30 each at 2026-04-03T09:35:00.000Z and
  //     09:40:00.000Z under distinct payoutRefs; the task
  //     stays PAYOUT_PENDING after each one and
  //     `remainingOwed()` reads { quoted: 10000, paid: 3000,
  //     remaining: 7000 } then { quoted: 10000, paid: 6000,
  //     remaining: 4000 } — the balance falls tranche by
  //     tranche — while `isSettlementComplete()` still reads
  //     false: installments alone never close a settlement;
  //   - the closing `PAYOUT_COMPLETE` of 40 at 09:45 lands
  //     PAID (10 history entries), `remainingOwed()` reads
  //     { quoted: 10000, paid: 10000, remaining: 0 }, and
  //     `buildTaskSettlementReport()` reads { taskId:
  //     "DEMO-119", state: "PAID", quoted: 10000, paid:
  //     10000, remaining: 0, payoutRef:
  //     "xfer-demo-part-final", complete: true } — the
  //     cumulative settled amount (30 + 30 + 40) equals the
  //     quote, so `isSettlementComplete()` reads true under
  //     both the default and the `{ exact: true }` readings.
  // Hand-written expectations — written out here from the
  // partialPayout tests and the taskLifecycle source, never
  // derived by calling dispatch itself. The segment asserts
  // all of this here, outside the printed lines: a reader
  // that drifted would fail the demo itself, not just a test.
  const partialPayoutTask = new TaskLifecycle(DEMO_PARTIAL_PAYOUT_TASK_ID);
  for (const [event, actor, at, extra] of [
    ["PUBLISH", "researcher", "2026-04-03T09:00:00.000Z", undefined],
    [
      "ACCEPT",
      "contributor",
      "2026-04-03T09:05:00.000Z",
      { quotedAmount: DEMO_PARTIAL_PAYOUT_QUOTED },
    ],
    ["START_CAPTURE", "contributor", "2026-04-03T09:10:00.000Z", undefined],
    ["SUBMIT", "contributor", "2026-04-03T09:15:00.000Z", undefined],
    ["BEGIN_REVIEW", "reviewer", "2026-04-03T09:20:00.000Z", undefined],
    ["APPROVE", "reviewer", "2026-04-03T09:25:00.000Z", undefined],
    ["REQUEST_PAYOUT", "contributor", "2026-04-03T09:30:00.000Z", undefined],
  ] as const) {
    partialPayoutTask.dispatch(event, { actor, at, ...extra });
  }
  const partialPayoutOwedBefore = remainingOwed(partialPayoutTask);
  partialPayoutTask.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    at: "2026-04-03T09:35:00.000Z",
    payoutAmount: DEMO_PARTIAL_PAYOUT_FIRST,
    payoutRef: DEMO_PARTIAL_PAYOUT_FIRST_REF,
  });
  const partialPayoutStateAfterFirst = partialPayoutTask.state;
  const partialPayoutHistoryLengthAfterFirst =
    partialPayoutTask.history.length;
  const partialPayoutOwedAfterFirst = remainingOwed(partialPayoutTask);
  partialPayoutTask.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    at: "2026-04-03T09:40:00.000Z",
    payoutAmount: DEMO_PARTIAL_PAYOUT_SECOND,
    payoutRef: DEMO_PARTIAL_PAYOUT_SECOND_REF,
  });
  const partialPayoutStateAfterSecond = partialPayoutTask.state;
  const partialPayoutHistoryLengthAfterSecond =
    partialPayoutTask.history.length;
  const partialPayoutOwedAfterSecond = remainingOwed(partialPayoutTask);
  const partialPayoutCompleteAfterSecond =
    isSettlementComplete(partialPayoutTask);
  partialPayoutTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-03T09:45:00.000Z",
    payoutAmount: DEMO_PARTIAL_PAYOUT_FINAL,
    payoutRef: DEMO_PARTIAL_PAYOUT_FINAL_REF,
  });
  const partialPayoutOwedAfterClose = remainingOwed(partialPayoutTask);
  const partialPayoutReport = buildTaskSettlementReport(partialPayoutTask);
  const partialPayoutComplete = isSettlementComplete(partialPayoutTask);
  const partialPayoutCompleteExact = isSettlementComplete(partialPayoutTask, {
    exact: true,
  });
  if (
    partialPayoutOwedBefore !== undefined ||
    partialPayoutStateAfterFirst !== "PAYOUT_PENDING" ||
    partialPayoutHistoryLengthAfterFirst !== 8 ||
    partialPayoutOwedAfterFirst === undefined ||
    partialPayoutOwedAfterFirst.quoted !== 10000 ||
    partialPayoutOwedAfterFirst.paid !== 3000 ||
    partialPayoutOwedAfterFirst.remaining !== 7000 ||
    partialPayoutStateAfterSecond !== "PAYOUT_PENDING" ||
    partialPayoutHistoryLengthAfterSecond !== 9 ||
    partialPayoutOwedAfterSecond === undefined ||
    partialPayoutOwedAfterSecond.quoted !== 10000 ||
    partialPayoutOwedAfterSecond.paid !== 6000 ||
    partialPayoutOwedAfterSecond.remaining !== 4000 ||
    partialPayoutCompleteAfterSecond !== false ||
    partialPayoutTask.state !== "PAID" ||
    partialPayoutTask.history.length !== 10 ||
    partialPayoutOwedAfterClose === undefined ||
    partialPayoutOwedAfterClose.quoted !== 10000 ||
    partialPayoutOwedAfterClose.paid !== 10000 ||
    partialPayoutOwedAfterClose.remaining !== 0 ||
    partialPayoutReport.taskId !== DEMO_PARTIAL_PAYOUT_TASK_ID ||
    partialPayoutReport.state !== "PAID" ||
    partialPayoutReport.quoted !== 10000 ||
    partialPayoutReport.paid !== 10000 ||
    partialPayoutReport.remaining !== 0 ||
    partialPayoutReport.payoutRef !== DEMO_PARTIAL_PAYOUT_FINAL_REF ||
    partialPayoutReport.mismatch !== undefined ||
    partialPayoutReport.complete !== true ||
    partialPayoutComplete !== true ||
    partialPayoutCompleteExact !== true
  ) {
    throw new Error(
      "demo fixture broken: installment payout does not match the hand-pinned contract (the task must read no balance before any payment, must stay PAYOUT_PENDING through both PARTIAL_PAYOUT tranches with remainingOwed falling 10000 -> 7000 -> 4000, must stay incomplete until the closing entry, and must settle exactly with the final report reading paid 10000, remaining 0, complete true and both settlement-complete readings true)",
    );
  }
  lines.push(
    "",
    "Installment payout (PARTIAL_PAYOUT: a quote settles in tranches, and remainingOwed shrinks with each one):",
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID} (quoted ${DEMO_PARTIAL_PAYOUT_QUOTED} — 10000 minor units): remainingOwed before any payment -> undefined (no installment recorded yet, so there is no balance to report)`,
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: PARTIAL_PAYOUT payoutAmount ${DEMO_PARTIAL_PAYOUT_FIRST} payoutRef ${DEMO_PARTIAL_PAYOUT_FIRST_REF} -> ${partialPayoutStateAfterFirst}; remainingOwed -> quoted ${partialPayoutOwedAfterFirst?.quoted}, paid ${partialPayoutOwedAfterFirst?.paid}, remaining ${partialPayoutOwedAfterFirst?.remaining} (minor units)`,
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: PARTIAL_PAYOUT payoutAmount ${DEMO_PARTIAL_PAYOUT_SECOND} payoutRef ${DEMO_PARTIAL_PAYOUT_SECOND_REF} -> ${partialPayoutStateAfterSecond}; remainingOwed -> quoted ${partialPayoutOwedAfterSecond?.quoted}, paid ${partialPayoutOwedAfterSecond?.paid}, remaining ${partialPayoutOwedAfterSecond?.remaining} (minor units); isSettlementComplete -> ${partialPayoutCompleteAfterSecond} (installments alone never close a settlement)`,
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: PAYOUT_COMPLETE payoutAmount ${DEMO_PARTIAL_PAYOUT_FINAL} payoutRef ${DEMO_PARTIAL_PAYOUT_FINAL_REF} -> ${partialPayoutTask.state}; remainingOwed -> quoted ${partialPayoutOwedAfterClose?.quoted}, paid ${partialPayoutOwedAfterClose?.paid}, remaining ${partialPayoutOwedAfterClose?.remaining} (minor units — settled exactly as quoted)`,
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: buildTaskSettlementReport -> ${JSON.stringify(partialPayoutReport)}; isSettlementComplete -> ${partialPayoutComplete}, and with { exact: true } -> ${partialPayoutCompleteExact} (the strict reading agrees once the cumulative amount matches the quote)`,
  );

  // Payout-amount cap segment (backlog #1530): the
  // `maxPayoutAmount` dispatch gate (#1512) has tests and README
  // coverage, but the demo never showed it — a reader could not
  // see an over-cap settlement refused at dispatch time, or the
  // at-cap boundary settle. Two dedicated tasks, both carrying
  // the same cap of 5000 and driven to PAYOUT_PENDING under
  // fixed literal timestamps — no network, no randomness, no
  // wall clock:
  //   - DEMO-115 settles 4000 at 2026-04-04T09:35:00.000Z and
  //     lands PAID — below the cap, the settlement is an
  //     ordinary PAYOUT_COMPLETE (8 history entries);
  //   - DEMO-116 first tries to settle 6000 at
  //     2026-04-04T09:35:00.000Z and is refused with the
  //     pinned cap error, its state stays PAYOUT_PENDING and
  //     its history stays at 7 entries; it then settles
  //     exactly 5000 at 09:40 and lands PAID — the boundary
  //     is inclusive, matching the cap test's at-cap case.
  // Hand-written expectations — written out here from the
  // maxPayoutAmount tests and the taskLifecycle source, never
  // derived by calling dispatch itself. The segment asserts
  // all of this here, outside the printed lines: a gate that
  // drifted would fail the demo itself, not just a test.
  const payoutCapTask = new TaskLifecycle(DEMO_PAYOUT_CAP_TASK_ID, {
    maxPayoutAmount: DEMO_PAYOUT_CAP,
  });
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-04T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-04T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-04T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-04T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-04T09:20:00.000Z"],
    ["APPROVE", "reviewer", "2026-04-04T09:25:00.000Z"],
    ["REQUEST_PAYOUT", "contributor", "2026-04-04T09:30:00.000Z"],
  ] as const) {
    payoutCapTask.dispatch(event, { actor, at });
  }
  payoutCapTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-04T09:35:00.000Z",
    payoutRef: DEMO_PAYOUT_CAP_REF,
    payoutAmount: DEMO_PAYOUT_CAP_BELOW,
  });
  const payoutCapRejectTask = new TaskLifecycle(
    DEMO_PAYOUT_CAP_REJECT_TASK_ID,
    { maxPayoutAmount: DEMO_PAYOUT_CAP },
  );
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-04T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-04T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-04T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-04T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-04T09:20:00.000Z"],
    ["APPROVE", "reviewer", "2026-04-04T09:25:00.000Z"],
    ["REQUEST_PAYOUT", "contributor", "2026-04-04T09:30:00.000Z"],
  ] as const) {
    payoutCapRejectTask.dispatch(event, { actor, at });
  }
  let payoutCapRejectError = "";
  try {
    payoutCapRejectTask.dispatch("PAYOUT_COMPLETE", {
      actor: "system",
      at: "2026-04-04T09:35:00.000Z",
      payoutRef: DEMO_PAYOUT_CAP_REJECT_REF,
      payoutAmount: DEMO_PAYOUT_CAP_OVER,
    });
  } catch (err) {
    payoutCapRejectError =
      err instanceof Error ? err.message : String(err);
  }
  const payoutCapStateAfterReject = payoutCapRejectTask.state;
  const payoutCapHistoryLengthAfterReject =
    payoutCapRejectTask.history.length;
  payoutCapRejectTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-04T09:40:00.000Z",
    payoutRef: DEMO_PAYOUT_CAP_REJECT_REF,
    payoutAmount: DEMO_PAYOUT_CAP,
  });
  if (
    payoutCapRejectError !==
      `payout amount exceeds maxPayoutAmount: PAYOUT_COMPLETE payoutAmount ${DEMO_PAYOUT_CAP_OVER} exceeds maxPayoutAmount ${DEMO_PAYOUT_CAP}` ||
    payoutCapStateAfterReject !== "PAYOUT_PENDING" ||
    payoutCapHistoryLengthAfterReject !== 7 ||
    payoutCapTask.state !== "PAID" ||
    payoutCapTask.history.length !== 8 ||
    payoutCapRejectTask.state !== "PAID" ||
    payoutCapRejectTask.history.length !== 8
  ) {
    throw new Error(
      "demo fixture broken: payout-amount cap does not match the hand-pinned contract (the below-cap task must settle 4000 into PAID; the cap task must reject an over-cap PAYOUT_COMPLETE with the pinned cap error and leave state and history untouched, and must settle exactly at the cap into PAID — the boundary is inclusive)",
    );
  }
  lines.push(
    "",
    "Payout-amount cap (maxPayoutAmount: a settlement above the cap is refused at dispatch, exactly at the cap settles):",
    `  ${DEMO_PAYOUT_CAP_TASK_ID} (constructed with maxPayoutAmount: ${DEMO_PAYOUT_CAP}): PAYOUT_COMPLETE payoutAmount ${DEMO_PAYOUT_CAP_BELOW} -> ${payoutCapTask.state}; history entries: ${payoutCapTask.history.length} (below the cap — the settlement lands as an ordinary PAYOUT_COMPLETE)`,
    `  ${DEMO_PAYOUT_CAP_REJECT_TASK_ID} (constructed with maxPayoutAmount: ${DEMO_PAYOUT_CAP}): PAYOUT_COMPLETE payoutAmount ${DEMO_PAYOUT_CAP_OVER} -> rejected: "${payoutCapRejectError}"; state after rejection: ${payoutCapStateAfterReject}, history entries: ${payoutCapHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  ${DEMO_PAYOUT_CAP_REJECT_TASK_ID}: PAYOUT_COMPLETE payoutAmount ${DEMO_PAYOUT_CAP} -> ${payoutCapRejectTask.state}; history entries: ${payoutCapRejectTask.history.length} (exactly at the cap settles — the boundary is inclusive)`,
  );

  // Arbitration evidence gate segment (closing, backlog #1498):
  // the `requireArbitrationEvidence` dispatch gate (#1480) has
  // tests and README coverage, but the demo never showed it —
  // a reader could not see an unevidenced ruling refused at
  // dispatch time, or the cited basis land verbatim on the
  // ruling's audit entry. Two dedicated tasks, both under
  // fixed literal timestamps — no network, no randomness, no
  // wall clock:
  //   - DEMO-113 is constructed with
  //     `requireArbitrationEvidence: true` and driven to
  //     DISPUTED; its ARBITRATE_APPROVE by moderator with no
  //     evidence at 2026-04-03T09:35:00.000Z is rejected with
  //     the pinned error, its state stays DISPUTED and its
  //     history stays at 7 entries; the same ruling with
  //     evidence "review-notes#42" at 09:40 then lands
  //     APPROVED, and the reference is recorded verbatim on
  //     the ruling's history entry;
  //   - DEMO-114 is constructed with the option unset (the
  //     advisory default); its PUBLISH carrying evidence is
  //     rejected with the pinned arbitration-only error —
  //     evidence is only allowed on ARBITRATE_APPROVE /
  //     ARBITRATE_REJECT / ARBITRATE_SPLIT, gate on or off —
  //     leaving DRAFT / 0 entries.
  // Hand-written expectations — written out here from the
  // arbitrationEvidence tests and the taskLifecycle source,
  // never derived by calling dispatch itself. The segment
  // asserts all of this here, outside the printed lines: a
  // gate that drifted would fail the demo itself, not just
  // a test.
  const arbitrationEvidenceTask = new TaskLifecycle(
    DEMO_ARBITRATION_EVIDENCE_TASK_ID,
    { requireArbitrationEvidence: true },
  );
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-03T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-03T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-03T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-03T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-03T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-04-03T09:25:00.000Z"],
    ["DISPUTE", "contributor", "2026-04-03T09:30:00.000Z"],
  ] as const) {
    arbitrationEvidenceTask.dispatch(event, { actor, at });
  }
  let arbitrationEvidenceMissingError = "";
  try {
    arbitrationEvidenceTask.dispatch("ARBITRATE_APPROVE", {
      actor: "moderator",
      at: "2026-04-03T09:35:00.000Z",
    });
  } catch (err) {
    arbitrationEvidenceMissingError =
      err instanceof Error ? err.message : String(err);
  }
  const arbitrationEvidenceStateAfterReject = arbitrationEvidenceTask.state;
  const arbitrationEvidenceHistoryLengthAfterReject =
    arbitrationEvidenceTask.history.length;
  arbitrationEvidenceTask.dispatch("ARBITRATE_APPROVE", {
    actor: "moderator",
    at: "2026-04-03T09:40:00.000Z",
    evidence: DEMO_ARBITRATION_EVIDENCE,
  });
  const arbitrationEvidenceRecorded =
    arbitrationEvidenceTask.history[arbitrationEvidenceTask.history.length - 1]
      ?.evidence;
  const arbitrationEvidenceOtherEventTask = new TaskLifecycle(
    DEMO_ARBITRATION_EVIDENCE_OTHER_EVENT_TASK_ID,
  );
  let arbitrationEvidenceOtherEventError = "";
  try {
    arbitrationEvidenceOtherEventTask.dispatch("PUBLISH", {
      actor: "researcher",
      at: "2026-04-03T09:00:00.000Z",
      evidence: DEMO_ARBITRATION_EVIDENCE,
    });
  } catch (err) {
    arbitrationEvidenceOtherEventError =
      err instanceof Error ? err.message : String(err);
  }
  const arbitrationEvidenceOtherEventStateAfterReject =
    arbitrationEvidenceOtherEventTask.state;
  const arbitrationEvidenceOtherEventHistoryLengthAfterReject =
    arbitrationEvidenceOtherEventTask.history.length;
  if (
    arbitrationEvidenceMissingError !==
      `arbitration evidence required: dispatch("ARBITRATE_APPROVE") requires a non-empty evidence reference when requireArbitrationEvidence is enabled` ||
    arbitrationEvidenceStateAfterReject !== "DISPUTED" ||
    arbitrationEvidenceHistoryLengthAfterReject !== 7 ||
    arbitrationEvidenceTask.state !== "APPROVED" ||
    arbitrationEvidenceTask.history.length !== 8 ||
    arbitrationEvidenceTask.history[arbitrationEvidenceTask.history.length - 1]
      ?.event !== "ARBITRATE_APPROVE" ||
    arbitrationEvidenceRecorded !== DEMO_ARBITRATION_EVIDENCE ||
    arbitrationEvidenceOtherEventError !==
      `invalid dispatch options: evidence only allowed on ARBITRATE_APPROVE/ARBITRATE_REJECT/ARBITRATE_SPLIT events, got PUBLISH` ||
    arbitrationEvidenceOtherEventStateAfterReject !== "DRAFT" ||
    arbitrationEvidenceOtherEventHistoryLengthAfterReject !== 0
  ) {
    throw new Error(
      "demo fixture broken: arbitration evidence gate does not match the hand-pinned contract (the gate-on task must reject an unevidenced ARBITRATE_APPROVE with the pinned error and leave state and history untouched, must land the evidenced ruling in APPROVED with the reference recorded verbatim on the ruling's audit entry, and the gate-off probe task must reject evidence on PUBLISH with the pinned arbitration-only error and leave DRAFT / 0 entries)",
    );
  }
  lines.push(
    "",
    "Arbitration evidence gate (requireArbitrationEvidence: an unevidenced ruling is refused at dispatch, and the evidence reference lands verbatim on the audit entry):",
    `  ${DEMO_ARBITRATION_EVIDENCE_TASK_ID} (constructed with requireArbitrationEvidence: true): ARBITRATE_APPROVE with no evidence -> rejected: "${arbitrationEvidenceMissingError}"; state after rejection: ${arbitrationEvidenceStateAfterReject}, history entries: ${arbitrationEvidenceHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  ${DEMO_ARBITRATION_EVIDENCE_TASK_ID}: ARBITRATE_APPROVE with evidence "${DEMO_ARBITRATION_EVIDENCE}" -> ${arbitrationEvidenceTask.state}; audit entry evidence -> "${arbitrationEvidenceRecorded}" (recorded verbatim on the ruling's history entry)`,
    `  ${DEMO_ARBITRATION_EVIDENCE_OTHER_EVENT_TASK_ID} (requireArbitrationEvidence unset — the arbitration-only rule holds with the gate off too): PUBLISH with evidence -> rejected: "${arbitrationEvidenceOtherEventError}"; state after rejection: ${arbitrationEvidenceOtherEventStateAfterReject}, history entries: ${arbitrationEvidenceOtherEventHistoryLengthAfterReject} (evidence is only allowed on ARBITRATE_APPROVE / ARBITRATE_REJECT / ARBITRATE_SPLIT)`,
  );

  // Signed quorum snapshot segment (closing, backlog #1539): the
  // quorum signed snapshot (#1527) so far only has unit tests —
  // the demo never showed the audit line it exists for: a
  // signature-verified quorum persisted across a restart through
  // an HMAC-signed envelope, restored, and still gating an
  // arbitration. A dedicated task (DEMO-117) is driven to
  // DISPUTED under fixed timestamps; a 2-of-3 moderator quorum
  // collects two Ed25519-verified approvals (mod-1, mod-2 — the
  // second carrying evidence "review-notes#117") under a fixed
  // quorum clock, exports a signed envelope under a fixed
  // demo-only secret with a fixed expiry, and is restored from
  // the envelope after a JSON round-trip. The restored quorum
  // keeps counting (a plain mod-3 claim brings it to 3 of 3)
  // and the verified-only gate still passes, so
  // dispatchArbitration with requireVerifiedApprovals lands the
  // ruling. A detached copy of the envelope with mod-2's
  // verified flag flipped is refused with the pinned
  // MAC-mismatch error, and diffQuorumSnapshots between the
  // exported and post-restore snapshots reports the added
  // mod-3 approval. Hand-written expectations — the moderator
  // keys are generated per run, but no key or signature bytes
  // are printed or stored in the snapshot (only the verified
  // flags enter it), so the envelope and every printed line
  // are identical every run.
  const signedQuorumTask = new TaskLifecycle(DEMO_SIGNED_QUORUM_TASK_ID);
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-04T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-04T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-04T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-04T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-04T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-04-04T09:25:00.000Z"],
    ["DISPUTE", "contributor", "2026-04-04T09:30:00.000Z"],
  ] as const) {
    signedQuorumTask.dispatch(event, { actor, at });
  }
  const signedQuorumKeyPairs = ["mod-1", "mod-2", "mod-3"].map(() =>
    generateKeyPairSync("ed25519"),
  );
  const signedQuorumPublicKeys: Record<string, KeyObject> = {};
  const signedQuorumPrivateKeys: Record<string, KeyObject> = {};
  for (const [i, signerId] of ["mod-1", "mod-2", "mod-3"].entries()) {
    signedQuorumPublicKeys[signerId] = signedQuorumKeyPairs[i]!.publicKey;
    signedQuorumPrivateKeys[signerId] = signedQuorumKeyPairs[i]!.privateKey;
  }
  const signedQuorumConfig = {
    threshold: 2,
    signers: ["mod-1", "mod-2", "mod-3"],
    now: () => Date.parse(DEMO_SIGNED_QUORUM_NOW),
    signerPublicKeys: signedQuorumPublicKeys,
  };
  const signedQuorum = createQuorum(signedQuorumConfig);
  signedQuorum.approveSigned(
    "mod-1",
    sign(
      null,
      approvalStatement("mod-1"),
      signedQuorumPrivateKeys["mod-1"]!,
    ),
  );
  signedQuorum.approveSigned(
    "mod-2",
    sign(
      null,
      approvalStatement("mod-2"),
      signedQuorumPrivateKeys["mod-2"]!,
    ),
    DEMO_SIGNED_QUORUM_EVIDENCE,
  );
  const signedQuorumEnvelope = exportSignedQuorumSnapshot(
    signedQuorum,
    DEMO_SIGNED_QUORUM_SECRET,
    { expiresAt: DEMO_SIGNED_QUORUM_EXPIRES_AT },
  );
  const signedQuorumTamperedEnvelope: QuorumSignedSnapshotEnvelope =
    JSON.parse(
      JSON.stringify(signedQuorumEnvelope),
    ) as QuorumSignedSnapshotEnvelope;
  signedQuorumTamperedEnvelope.snapshot.approvals[1]!.verified = false;
  let signedQuorumTamperedError = "";
  try {
    restoreSignedQuorumSnapshot(
      signedQuorumConfig,
      signedQuorumTamperedEnvelope,
      DEMO_SIGNED_QUORUM_SECRET,
      { now: Date.parse(DEMO_SIGNED_QUORUM_NOW) },
    );
  } catch (err) {
    signedQuorumTamperedError =
      err instanceof Error ? err.message : String(err);
  }
  const signedQuorumRestored = restoreSignedQuorumSnapshot(
    signedQuorumConfig,
    JSON.parse(JSON.stringify(signedQuorumEnvelope)) as unknown,
    DEMO_SIGNED_QUORUM_SECRET,
    { now: Date.parse(DEMO_SIGNED_QUORUM_NOW) },
  );
  const signedQuorumRestoredHasQuorum = signedQuorumRestored.hasQuorum();
  const signedQuorumRestoredApprovalCount =
    signedQuorumRestored.approvalCount();
  const signedQuorumRestoredVerifiedCount =
    signedQuorumRestored.verifiedApprovalCount();
  signedQuorumRestored.approve("mod-3");
  const signedQuorumApprovalCountAfterThird =
    signedQuorumRestored.approvalCount();
  const signedQuorumVerifiedCountAfterThird =
    signedQuorumRestored.verifiedApprovalCount();
  const signedQuorumArbitrationState = dispatchArbitration(
    signedQuorumTask,
    signedQuorumRestored,
    "approve",
    {
      requireVerifiedApprovals: true,
      actor: "moderator",
      at: DEMO_SIGNED_QUORUM_NOW,
    },
  );
  const signedQuorumDiff = diffQuorumSnapshots(
    signedQuorumEnvelope.snapshot,
    signedQuorumRestored.snapshot(),
  );
  const signedQuorumVerifiedApprovals =
    signedQuorumEnvelope.snapshot.approvals.filter(
      (entry) => entry.verified === true,
    ).length;
  if (
    signedQuorumTask.state !== "APPROVED" ||
    signedQuorumArbitrationState !== "APPROVED" ||
    signedQuorumTask.history.length !== 8 ||
    signedQuorumTask.history[signedQuorumTask.history.length - 1]?.event !==
      "ARBITRATE_APPROVE" ||
    signedQuorumEnvelope.v !== 1 ||
    !/^[0-9a-f]{64}$/.test(signedQuorumEnvelope.mac) ||
    signedQuorumEnvelope.expiresAt !== DEMO_SIGNED_QUORUM_EXPIRES_AT ||
    signedQuorumEnvelope.snapshot.threshold !== 2 ||
    JSON.stringify(signedQuorumEnvelope.snapshot.signers) !==
      JSON.stringify(["mod-1", "mod-2", "mod-3"]) ||
    signedQuorumEnvelope.snapshot.approvals.length !== 2 ||
    signedQuorumEnvelope.snapshot.approvals[0]?.signerId !== "mod-1" ||
    signedQuorumEnvelope.snapshot.approvals[0]?.at !==
      DEMO_SIGNED_QUORUM_NOW ||
    signedQuorumEnvelope.snapshot.approvals[0]?.verified !== true ||
    signedQuorumEnvelope.snapshot.approvals[0]?.evidence !== undefined ||
    signedQuorumEnvelope.snapshot.approvals[1]?.signerId !== "mod-2" ||
    signedQuorumEnvelope.snapshot.approvals[1]?.at !==
      DEMO_SIGNED_QUORUM_NOW ||
    signedQuorumEnvelope.snapshot.approvals[1]?.verified !== true ||
    signedQuorumEnvelope.snapshot.approvals[1]?.evidence !==
      DEMO_SIGNED_QUORUM_EVIDENCE ||
    signedQuorumVerifiedApprovals !== 2 ||
    signedQuorumTamperedError !==
      "Quorum: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong" ||
    signedQuorumRestoredHasQuorum !== true ||
    signedQuorumRestoredApprovalCount !== 2 ||
    signedQuorumRestoredVerifiedCount !== 2 ||
    signedQuorumApprovalCountAfterThird !== 3 ||
    signedQuorumVerifiedCountAfterThird !== 2 ||
    signedQuorumDiff.approvalsChanged !== true ||
    JSON.stringify(signedQuorumDiff.approvalsAdded) !==
      JSON.stringify([
        { signerId: "mod-3", at: DEMO_SIGNED_QUORUM_NOW },
      ]) ||
    signedQuorumDiff.approvalsRemoved !== undefined ||
    signedQuorumDiff.approvalsModified !== undefined
  ) {
    throw new Error(
      "demo fixture broken: signed quorum snapshot does not match the hand-pinned contract (DEMO-117 driven to DISPUTED then arbitrated to APPROVED through the restored quorum under the verified-only gate; envelope exactly the pinned v1 snapshot with two verified approvals and a 64-hex MAC; flipping mod-2's verified flag refused with the pinned MAC-mismatch error; restored quorum reads 2 of 2 verified before the plain mod-3 claim brings it to 3 approvals with the verified count still 2; diff reports exactly the added mod-3 approval)",
    );
  }
  lines.push(
    "",
    "Signed quorum snapshot (exportSignedQuorumSnapshot / restoreSignedQuorumSnapshot across a restart, with the verified-vote arbitration gate):",
    `  ${DEMO_SIGNED_QUORUM_TASK_ID}: 2-of-3 moderator quorum — mod-1 and mod-2 approved with Ed25519 signatures at ${DEMO_SIGNED_QUORUM_NOW} (verified: true; mod-2 with evidence "${DEMO_SIGNED_QUORUM_EVIDENCE}"); threshold 2 reached`,
    `  exportSignedQuorumSnapshot(): v ${signedQuorumEnvelope.v}, mac ${signedQuorumEnvelope.mac.slice(0, 16)}… (64 lowercase hex chars, HMAC-SHA256 over the canonical snapshot under the demo secret — the secret is never printed or persisted), expiresAt ${signedQuorumEnvelope.expiresAt}, ${signedQuorumEnvelope.snapshot.approvals.length} approvals (${signedQuorumVerifiedApprovals} verified)`,
    `  tampered envelope rejected: flipping mod-2's verified flag throws "${signedQuorumTamperedError}" — a rewritten snapshot fails before any snapshot parsing`,
    `  after JSON round-trip + restoreSignedQuorumSnapshot(): hasQuorum ${signedQuorumRestoredHasQuorum}, approvalCount ${signedQuorumRestoredApprovalCount}, verifiedApprovalCount ${signedQuorumRestoredVerifiedCount} — the verified flags survived the restart because the MAC proves they were written by a holder of the secret`,
    `  restored quorum: mod-3 approves (plain claim) -> approvalCount ${signedQuorumApprovalCountAfterThird}, verifiedApprovalCount still ${signedQuorumVerifiedCountAfterThird}; dispatchArbitration(..., "approve", { requireVerifiedApprovals: true }) -> ${signedQuorumArbitrationState} (history entries: ${signedQuorumTask.history.length})`,
    `  diffQuorumSnapshots(exported, restored): approvalsChanged ${signedQuorumDiff.approvalsChanged}, approvalsAdded mod-3 at ${signedQuorumDiff.approvalsAdded?.[0]?.at} — the restored quorum's extra vote shows up as a diff, not a rewrite`,
  );

  // Arbitrated split: ARBITRATE_SPLIT walkthrough (closing, backlog
  // #1583): the evidence gate segment shows an approve ruling and
  // the signed-quorum segment shows a verified-vote approve, but
  // the third arbitration outcome — a disputed task divided between
  // the worker and the refund — never got a walkthrough: the demo
  // mentions ARBITRATE_SPLIT only in transition-table comments and
  // the evidence segment's error text. A dedicated task (DEMO-118)
  // is quoted 106.30 and driven to DISPUTED under fixed timestamps;
  // a 5-of-5 moderator quorum splits the quote 70/30 under a fixed
  // quorum clock, and dispatchArbitration lands the ruling in the
  // terminal SPLIT_SETTLED state with the division recorded verbatim
  // on the audit entry. settleArbitrationSplitCents recomputes the
  // same division from the quote alone — the worker leg in full,
  // the remainder refunded in full (this repo charges no fee, so the
  // helper carries no fee leg) — and the segment cross-checks the
  // two against each other and against the audit hash chain.
  // Hand-written expectations — written out here from
  // test/arbitrationSplit.test.ts's golden 70/30 vectors and
  // src/taskLifecycle.ts's split rule, never derived by calling
  // dispatch itself. All dispatches carry fixed `at` literals; the
  // quorum clock is the fixed DEMO_ARBITRATION_SPLIT_NOW — no wall
  // clock, no randomness, no network.
  const arbitrationSplitTask = new TaskLifecycle(
    DEMO_ARBITRATION_SPLIT_TASK_ID,
  );
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-05T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-05T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-05T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-05T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-05T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-04-05T09:25:00.000Z"],
    ["DISPUTE", "contributor", "2026-04-05T09:30:00.000Z"],
  ] as const) {
    arbitrationSplitTask.dispatch(event, {
      actor,
      at,
      ...(event === "ACCEPT"
        ? { quotedAmount: DEMO_ARBITRATION_SPLIT_QUOTED }
        : {}),
    });
  }
  const arbitrationSplitQuorum = createQuorum({
    threshold: 5,
    signers: ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5"],
    now: () => Date.parse(DEMO_ARBITRATION_SPLIT_NOW),
  });
  for (const signer of ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5"]) {
    arbitrationSplitQuorum.approve(signer);
  }
  const arbitrationSplitState = dispatchArbitration(
    arbitrationSplitTask,
    arbitrationSplitQuorum,
    "split",
    {
      split: {
        workerCents: DEMO_ARBITRATION_SPLIT_WORKER_CENTS,
        refundCents: DEMO_ARBITRATION_SPLIT_REFUND_CENTS,
      },
      actor: "moderator",
      at: DEMO_ARBITRATION_SPLIT_NOW,
      evidence: DEMO_ARBITRATION_SPLIT_EVIDENCE,
    },
  );
  const arbitrationSplitSettlement = settleArbitrationSplitCents({
    grossCents: DEMO_ARBITRATION_SPLIT_GROSS_CENTS,
    workerCents: DEMO_ARBITRATION_SPLIT_WORKER_CENTS,
  });
  const arbitrationSplitLastEntry =
    arbitrationSplitTask.history[arbitrationSplitTask.history.length - 1];
  const arbitrationSplitChainVerified = verifyHistoryChain(
    arbitrationSplitTask.history,
  );
  if (
    arbitrationSplitTask.state !== "SPLIT_SETTLED" ||
    arbitrationSplitState !== "SPLIT_SETTLED" ||
    arbitrationSplitTask.history.length !== 8 ||
    arbitrationSplitLastEntry?.event !== "ARBITRATE_SPLIT" ||
    arbitrationSplitLastEntry?.from !== "DISPUTED" ||
    arbitrationSplitLastEntry?.to !== "SPLIT_SETTLED" ||
    arbitrationSplitLastEntry?.at !== DEMO_ARBITRATION_SPLIT_NOW ||
    arbitrationSplitLastEntry?.actor !== "moderator" ||
    arbitrationSplitLastEntry?.evidence !==
      DEMO_ARBITRATION_SPLIT_EVIDENCE ||
    arbitrationSplitLastEntry?.splitCents?.workerCents !==
      DEMO_ARBITRATION_SPLIT_WORKER_CENTS ||
    arbitrationSplitLastEntry?.splitCents?.refundCents !==
      DEMO_ARBITRATION_SPLIT_REFUND_CENTS ||
    arbitrationSplitSettlement.grossCents !==
      DEMO_ARBITRATION_SPLIT_GROSS_CENTS ||
    arbitrationSplitSettlement.workerCents !==
      DEMO_ARBITRATION_SPLIT_WORKER_CENTS ||
    arbitrationSplitSettlement.refundCents !==
      DEMO_ARBITRATION_SPLIT_REFUND_CENTS ||
    arbitrationSplitSettlement.balanced !== true ||
    arbitrationSplitSettlement.workerCents +
      arbitrationSplitSettlement.refundCents !==
      DEMO_ARBITRATION_SPLIT_GROSS_CENTS ||
    arbitrationSplitChainVerified !== true
  ) {
    throw new Error(
      "demo fixture broken: arbitrated-split segment does not match the hand-pinned contract (DEMO-118 quoted 106.30 driven to DISPUTED then split 70/30 by a 5-of-5 quorum into SPLIT_SETTLED with 8 audit entries and the 7441/3189 split recorded verbatim on the ruling entry; settleArbitrationSplitCents recomputes the same division with conservation; the split entry is covered by the audit hash chain)",
    );
  }
  lines.push(
    "",
    "Arbitrated split (a disputed task split 70/30 by 5-of-5 quorum — the third arbitration outcome):",
    `  ${DEMO_ARBITRATION_SPLIT_TASK_ID} (quoted ${DEMO_ARBITRATION_SPLIT_QUOTED}): PUBLISH -> ACCEPT -> START_CAPTURE -> SUBMIT -> BEGIN_REVIEW -> REJECT -> DISPUTE -> ARBITRATE_SPLIT by quorum ${arbitrationSplitQuorum.approvalCount()}/${arbitrationSplitQuorum.threshold} — final state ${arbitrationSplitState} (${arbitrationSplitTask.history.length} audit entries)`,
    `  split recorded on the audit entry: worker ${DEMO_ARBITRATION_SPLIT_WORKER_CENTS} cents / refund ${DEMO_ARBITRATION_SPLIT_REFUND_CENTS} cents — the two shares sum to the quoted ${DEMO_ARBITRATION_SPLIT_GROSS_CENTS} cents, nothing stays payable`,
    `  settleArbitrationSplitCents(grossCents ${arbitrationSplitSettlement.grossCents}, workerCents ${arbitrationSplitSettlement.workerCents}) -> workerCents ${arbitrationSplitSettlement.workerCents}, refundCents ${arbitrationSplitSettlement.refundCents}, balanced ${arbitrationSplitSettlement.balanced} — the same division the ruling recorded, recomputed from the quote alone (no fee leg: the worker is paid in full, the remainder refunded in full)`,
    `  evidence "${DEMO_ARBITRATION_SPLIT_EVIDENCE}" recorded verbatim on the ruling entry; verifyHistoryChain: ${arbitrationSplitChainVerified} (the split entry is covered by the audit hash chain)`,
  );

  // Settlement report transport segment (backlog #1666): the
  // single-report JSON render/parse (#1649), the single-report
  // diff (#1650) and the batch NDJSON export/import (#1638)
  // have tests and README coverage, but the demo never showed
  // a settlement report leaving the process — a reader could
  // not see a report rendered, parsed back, compared across a
  // payment, or shipped in a batch. One dedicated task,
  // quoted 100 (10000 minor units) and driven to
  // PAYOUT_PENDING under fixed literal timestamps — no
  // network, no randomness, no wall clock:
  //   - DEMO-120 pays one `PARTIAL_PAYOUT` installment of 30
  //     at 2026-04-06T09:35:00.000Z and stays
  //     PAYOUT_PENDING; its mid-installment report reads
  //     { taskId: "DEMO-120", state: "PAYOUT_PENDING",
  //     quoted: 10000, paid: 3000, remaining: 7000,
  //     complete: false } (no payoutRef yet — only the
  //     closing entry evidences the settlement);
  //   - `renderTaskSettlementReportJson` renders that report
  //     as canonical JSON (keys sorted), `parseTaskSettlementReportJson`
  //     parses it back deep-equal, and re-rendering the
  //     parsed report is byte-identical;
  //   - the closing `PAYOUT_COMPLETE` of 70 at 09:40 lands
  //     PAID (9 history entries) and the after report reads
  //     paid 10000, remaining 0, payoutRef
  //     "xfer-demo-report-final", complete true;
  //   - `diffTaskSettlementReport(before, after)` reports
  //     exactly the five moved fields — state
  //     PAYOUT_PENDING -> PAID, paid 3000 -> 10000,
  //     remaining 7000 -> 0, payoutRef undefined ->
  //     "xfer-demo-report-final", complete false -> true —
  //     and no quotedChanged: the quote did not move;
  //   - a three-report batch (DEMO-111 exact-payout,
  //     DEMO-119 installment, DEMO-120 this task) exports
  //     with `taskSettlementReportsToNdjson` to three
  //     canonical lines, imports back with
  //     `taskSettlementReportsFromNdjson` deep-equal, and
  //     re-exports byte-identically.
  // Hand-written expectations — written out here from the
  // report JSON / diff / NDJSON tests and the
  // settlementSummary source, never derived by calling the
  // transport functions themselves. The segment asserts all
  // of this here, outside the printed lines: a reader that
  // drifted would fail the demo itself, not just a test.
  const reportTransportTask = new TaskLifecycle(
    DEMO_REPORT_TRANSPORT_TASK_ID,
  );
  for (const [event, actor, at, extra] of [
    ["PUBLISH", "researcher", "2026-04-06T09:00:00.000Z", undefined],
    [
      "ACCEPT",
      "contributor",
      "2026-04-06T09:05:00.000Z",
      { quotedAmount: DEMO_REPORT_TRANSPORT_QUOTED },
    ],
    ["START_CAPTURE", "contributor", "2026-04-06T09:10:00.000Z", undefined],
    ["SUBMIT", "contributor", "2026-04-06T09:15:00.000Z", undefined],
    ["BEGIN_REVIEW", "reviewer", "2026-04-06T09:20:00.000Z", undefined],
    ["APPROVE", "reviewer", "2026-04-06T09:25:00.000Z", undefined],
    ["REQUEST_PAYOUT", "contributor", "2026-04-06T09:30:00.000Z", undefined],
  ] as const) {
    reportTransportTask.dispatch(event, { actor, at, ...extra });
  }
  reportTransportTask.dispatch("PARTIAL_PAYOUT", {
    actor: "system",
    at: "2026-04-06T09:35:00.000Z",
    payoutAmount: DEMO_REPORT_TRANSPORT_INSTALLMENT,
    payoutRef: DEMO_REPORT_TRANSPORT_INSTALLMENT_REF,
  });
  const reportTransportBefore =
    buildTaskSettlementReport(reportTransportTask);
  const reportTransportJson =
    renderTaskSettlementReportJson(reportTransportBefore);
  const reportTransportParsed =
    parseTaskSettlementReportJson(reportTransportJson);
  const reportTransportReRendered =
    renderTaskSettlementReportJson(reportTransportParsed);
  const reportTransportRoundTripEqual =
    reportTransportParsed.taskId === reportTransportBefore.taskId &&
    reportTransportParsed.state === reportTransportBefore.state &&
    reportTransportParsed.quoted === reportTransportBefore.quoted &&
    reportTransportParsed.paid === reportTransportBefore.paid &&
    reportTransportParsed.remaining === reportTransportBefore.remaining &&
    reportTransportParsed.payoutRef === reportTransportBefore.payoutRef &&
    reportTransportParsed.mismatch === reportTransportBefore.mismatch &&
    reportTransportParsed.complete === reportTransportBefore.complete;
  reportTransportTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-06T09:40:00.000Z",
    payoutAmount: DEMO_REPORT_TRANSPORT_FINAL,
    payoutRef: DEMO_REPORT_TRANSPORT_FINAL_REF,
  });
  const reportTransportAfter =
    buildTaskSettlementReport(reportTransportTask);
  const reportTransportDiff = diffTaskSettlementReport(
    reportTransportBefore,
    reportTransportAfter,
  );
  const reportTransportBatch: TaskSettlementReportResult[] = [
    {
      taskId: DEMO_EXACT_PAYOUT_TASK_ID,
      report: buildTaskSettlementReport(exactPayoutTask),
    },
    { taskId: DEMO_PARTIAL_PAYOUT_TASK_ID, report: partialPayoutReport },
    { taskId: DEMO_REPORT_TRANSPORT_TASK_ID, report: reportTransportAfter },
  ];
  const reportTransportNdjson =
    taskSettlementReportsToNdjson(reportTransportBatch);
  const reportTransportImported =
    taskSettlementReportsFromNdjson(reportTransportNdjson);
  const reportTransportReExported =
    taskSettlementReportsToNdjson(reportTransportImported);
  const reportTransportNdjsonLines = reportTransportNdjson
    .split("\n")
    .filter((line) => line !== "");
  const reportTransportBatchRoundTripEqual =
    reportTransportImported.length === reportTransportBatch.length &&
    reportTransportImported.every((entry, index) => {
      const original = reportTransportBatch[index];
      return (
        original !== undefined &&
        entry.taskId === original.taskId &&
        entry.error === original.error &&
        entry.report?.taskId === original.report?.taskId &&
        entry.report?.state === original.report?.state &&
        entry.report?.quoted === original.report?.quoted &&
        entry.report?.paid === original.report?.paid &&
        entry.report?.remaining === original.report?.remaining &&
        entry.report?.payoutRef === original.report?.payoutRef &&
        entry.report?.complete === original.report?.complete
      );
    });
  if (
    reportTransportBefore.taskId !== DEMO_REPORT_TRANSPORT_TASK_ID ||
    reportTransportBefore.state !== "PAYOUT_PENDING" ||
    reportTransportBefore.quoted !== 10000 ||
    reportTransportBefore.paid !== 3000 ||
    reportTransportBefore.remaining !== 7000 ||
    reportTransportBefore.payoutRef !== undefined ||
    reportTransportBefore.mismatch !== undefined ||
    reportTransportBefore.complete !== false ||
    reportTransportJson !==
      '{"complete":false,"paid":3000,"quoted":10000,"remaining":7000,"state":"PAYOUT_PENDING","taskId":"DEMO-120"}' ||
    reportTransportRoundTripEqual !== true ||
    reportTransportReRendered !== reportTransportJson ||
    reportTransportTask.state !== "PAID" ||
    reportTransportTask.history.length !== 9 ||
    reportTransportAfter.taskId !== DEMO_REPORT_TRANSPORT_TASK_ID ||
    reportTransportAfter.state !== "PAID" ||
    reportTransportAfter.quoted !== 10000 ||
    reportTransportAfter.paid !== 10000 ||
    reportTransportAfter.remaining !== 0 ||
    reportTransportAfter.payoutRef !== DEMO_REPORT_TRANSPORT_FINAL_REF ||
    reportTransportAfter.mismatch !== undefined ||
    reportTransportAfter.complete !== true ||
    reportTransportDiff.stateChanged?.from !== "PAYOUT_PENDING" ||
    reportTransportDiff.stateChanged?.to !== "PAID" ||
    reportTransportDiff.quotedChanged !== undefined ||
    reportTransportDiff.paidChanged?.from !== 3000 ||
    reportTransportDiff.paidChanged?.to !== 10000 ||
    reportTransportDiff.remainingChanged?.from !== 7000 ||
    reportTransportDiff.remainingChanged?.to !== 0 ||
    reportTransportDiff.payoutRefChanged?.from !== undefined ||
    reportTransportDiff.payoutRefChanged?.to !==
      DEMO_REPORT_TRANSPORT_FINAL_REF ||
    reportTransportDiff.mismatchChanged !== undefined ||
    reportTransportDiff.completeChanged?.from !== false ||
    reportTransportDiff.completeChanged?.to !== true ||
    reportTransportNdjsonLines.length !== 3 ||
    reportTransportBatchRoundTripEqual !== true ||
    reportTransportReExported !== reportTransportNdjson
  ) {
    throw new Error(
      "demo fixture broken: settlement report transport does not match the hand-pinned contract (the mid-installment report must read paid 3000, remaining 7000, complete false with no payoutRef, must render to the pinned canonical JSON and parse back deep-equal with a byte-identical re-render; the closing payment must land PAID with the after report reading paid 10000, remaining 0, complete true; the diff must report exactly state, paid, remaining, payoutRef and complete moving with no quotedChanged; and the three-report NDJSON batch must import back deep-equal and re-export byte-identically)",
    );
  }
  lines.push(
    "",
    "Settlement report transport (one report as JSON, the before/after diff across the closing payment, and a three-report NDJSON batch):",
    `  ${DEMO_REPORT_TRANSPORT_TASK_ID} (quoted ${DEMO_REPORT_TRANSPORT_QUOTED} — 10000 minor units): PARTIAL_PAYOUT payoutAmount ${DEMO_REPORT_TRANSPORT_INSTALLMENT} payoutRef ${DEMO_REPORT_TRANSPORT_INSTALLMENT_REF} -> ${reportTransportBefore.state}; buildTaskSettlementReport -> ${JSON.stringify(reportTransportBefore)} (no payoutRef yet — only the closing entry evidences the settlement)`,
    `  renderTaskSettlementReportJson(before) -> ${reportTransportJson}; parseTaskSettlementReportJson parses it back deep-equal: ${reportTransportRoundTripEqual}; re-render byte-identical: ${reportTransportReRendered === reportTransportJson} (canonical JSON, keys sorted)`,
    `  ${DEMO_REPORT_TRANSPORT_TASK_ID}: PAYOUT_COMPLETE payoutAmount ${DEMO_REPORT_TRANSPORT_FINAL} payoutRef ${DEMO_REPORT_TRANSPORT_FINAL_REF} -> ${reportTransportTask.state}; buildTaskSettlementReport -> ${JSON.stringify(reportTransportAfter)}`,
    `  diffTaskSettlementReport(before, after) -> state ${reportTransportDiff.stateChanged?.from} -> ${reportTransportDiff.stateChanged?.to}, paid ${reportTransportDiff.paidChanged?.from} -> ${reportTransportDiff.paidChanged?.to}, remaining ${reportTransportDiff.remainingChanged?.from} -> ${reportTransportDiff.remainingChanged?.to}, payoutRef ${reportTransportDiff.payoutRefChanged?.from} -> ${reportTransportDiff.payoutRefChanged?.to}, complete ${reportTransportDiff.completeChanged?.from} -> ${reportTransportDiff.completeChanged?.to} (no quotedChanged — the quote did not move)`,
    `  taskSettlementReportsToNdjson([${DEMO_EXACT_PAYOUT_TASK_ID}, ${DEMO_PARTIAL_PAYOUT_TASK_ID}, ${DEMO_REPORT_TRANSPORT_TASK_ID}] reports) -> ${reportTransportNdjsonLines.length} lines:`,
    ...reportTransportNdjsonLines.map((line) => `    ${line}`),
    `  taskSettlementReportsFromNdjson imports the batch back deep-equal: ${reportTransportBatchRoundTripEqual}; re-export byte-identical: ${reportTransportReExported === reportTransportNdjson}`,
  );

  // Quorum snapshot restore segment (backlog #1675):
  // the signed quorum segment restores through an HMAC envelope,
  // but the plain `restoreQuorum` — the form a process restart
  // uses for a snapshot it stored itself — never appeared in the
  // demo. A 2-of-3 moderator quorum collects one plain approval
  // under a fixed clock, snapshots, and is restored from the
  // snapshot after a JSON round-trip; the restored quorum reads
  // exactly what the pre-restart one read (one vote, no quorum)
  // and then reaches threshold on the second vote. Restoring
  // under a mismatched threshold is refused with the pinned
  // error. The plain snapshot carries no MAC — a rewritten file
  // would restore silently — so the printed line says plainly
  // that only trusted snapshots belong in this form, with the
  // signed envelope as the authenticated alternative.
  // Hand-written expectations — fixed clock, fixed signer ids,
  // no key material, no randomness.
  const restoreQuorumConfig = {
    threshold: DEMO_RESTORE_QUORUM_THRESHOLD,
    signers: DEMO_RESTORE_QUORUM_SIGNERS,
    now: () => Date.parse(DEMO_RESTORE_QUORUM_NOW),
  };
  const restoreQuorumSource = createQuorum(restoreQuorumConfig);
  restoreQuorumSource.approve("mod-1");
  const restoreQuorumBeforeCount = restoreQuorumSource.approvalCount();
  const restoreQuorumBeforeHasQuorum = restoreQuorumSource.hasQuorum();
  const restoreQuorumSnapshot = restoreQuorumSource.snapshot();
  let restoreQuorumMismatchError = "";
  try {
    restoreQuorum(
      { ...restoreQuorumConfig, threshold: 3 },
      JSON.parse(JSON.stringify(restoreQuorumSnapshot)) as unknown,
    );
  } catch (err) {
    restoreQuorumMismatchError =
      err instanceof Error ? err.message : String(err);
  }
  const restoreQuorumRestored = restoreQuorum(
    restoreQuorumConfig,
    JSON.parse(JSON.stringify(restoreQuorumSnapshot)) as unknown,
  );
  const restoreQuorumAfterRestoreCount =
    restoreQuorumRestored.approvalCount();
  const restoreQuorumAfterRestoreHasQuorum =
    restoreQuorumRestored.hasQuorum();
  restoreQuorumRestored.approve("mod-2");
  const restoreQuorumReadings = {
    beforeCount: restoreQuorumBeforeCount,
    beforeHasQuorum: restoreQuorumBeforeHasQuorum,
    afterRestoreCount: restoreQuorumAfterRestoreCount,
    afterRestoreHasQuorum: restoreQuorumAfterRestoreHasQuorum,
    afterSecondVoteCount: restoreQuorumRestored.approvalCount(),
    afterSecondVoteHasQuorum: restoreQuorumRestored.hasQuorum(),
  };
  if (
    JSON.stringify(restoreQuorumSnapshot) !==
      `{"v":1,"threshold":2,"signers":["mod-1","mod-2","mod-3"],"approvals":[{"signerId":"mod-1","at":"${DEMO_RESTORE_QUORUM_NOW}"}]}` ||
    restoreQuorumReadings.beforeCount !== 1 ||
    restoreQuorumReadings.beforeHasQuorum !== false ||
    restoreQuorumReadings.afterRestoreCount !== 1 ||
    restoreQuorumReadings.afterRestoreHasQuorum !== false ||
    restoreQuorumReadings.afterSecondVoteCount !== 2 ||
    restoreQuorumReadings.afterSecondVoteHasQuorum !== true ||
    restoreQuorumMismatchError !==
      "invalid quorum snapshot: threshold 2 does not match config threshold 3"
  ) {
    throw new Error(
      "demo fixture broken: quorum snapshot restore does not match the hand-pinned contract (the snapshot is exactly the pinned v1 document with mod-1's approval at the fixed clock; the quorum reads 1 vote and no quorum both before the snapshot and right after the JSON round-trip restore; mod-2's vote on the restored quorum brings it to 2 with quorum reached; restoring under threshold 3 is refused with the pinned mismatch error)",
    );
  }
  lines.push(
    "",
    "Quorum snapshot restore (restoreQuorum across a restart — the plain, unauthenticated form):",
    `  2-of-3 moderator quorum: mod-1 approves at ${DEMO_RESTORE_QUORUM_NOW} -> approvalCount ${restoreQuorumReadings.beforeCount}, hasQuorum ${restoreQuorumReadings.beforeHasQuorum} (one vote short of threshold ${DEMO_RESTORE_QUORUM_THRESHOLD})`,
    `  snapshot() -> ${JSON.stringify(restoreQuorumSnapshot)}; JSON round-trip + restoreQuorum(config, parsed) -> approvalCount ${restoreQuorumReadings.afterRestoreCount}, hasQuorum ${restoreQuorumReadings.afterRestoreHasQuorum} — the recorded vote survived the restart unchanged`,
    `  restored quorum: mod-2 approves -> approvalCount ${restoreQuorumReadings.afterSecondVoteCount}, hasQuorum ${restoreQuorumReadings.afterSecondVoteHasQuorum} — collection continues where the pre-restart quorum left off`,
    `  config mismatch rejected: restoring under threshold 3 throws "${restoreQuorumMismatchError}" — but the plain snapshot carries no MAC, so restore only snapshots you trust (the signed envelope above is the authenticated form)`,
  );

  // Settlement report CSV segment (closing, backlog #1684):
  // the transport segment above shows one report as JSON and a
  // batch as NDJSON, but the single-report CSV — the form a
  // finance spreadsheet actually ingests — never appeared in
  // the demo. DEMO-121 is quoted 100 and settled underpaid at
  // 90, so its PAID report carries every field including the
  // nested mismatch; the CSV flattens that mismatch into the
  // mismatchQuoted/mismatchPaid/mismatchDelta cells, parses
  // back deep-equal across all eight fields, and re-renders
  // byte-identically. Hand-written expectations — the CSV text
  // below is written out from the report CSV tests and the
  // settlementSummary source, never derived by calling the
  // renderer.
  const reportCsvTask = new TaskLifecycle(DEMO_REPORT_CSV_TASK_ID);
  for (const [event, actor, at, extra] of [
    ["PUBLISH", "researcher", "2026-04-06T10:00:00.000Z", undefined],
    [
      "ACCEPT",
      "contributor",
      "2026-04-06T10:05:00.000Z",
      { quotedAmount: DEMO_REPORT_CSV_QUOTED },
    ],
    ["START_CAPTURE", "contributor", "2026-04-06T10:10:00.000Z", undefined],
    ["SUBMIT", "contributor", "2026-04-06T10:15:00.000Z", undefined],
    ["BEGIN_REVIEW", "reviewer", "2026-04-06T10:20:00.000Z", undefined],
    ["APPROVE", "reviewer", "2026-04-06T10:25:00.000Z", undefined],
    ["REQUEST_PAYOUT", "contributor", "2026-04-06T10:30:00.000Z", undefined],
  ] as const) {
    reportCsvTask.dispatch(event, { actor, at, ...extra });
  }
  reportCsvTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-06T10:35:00.000Z",
    payoutAmount: DEMO_REPORT_CSV_SETTLED,
    payoutRef: DEMO_REPORT_CSV_PAYOUT_REF,
  });
  const reportCsvReport = buildTaskSettlementReport(reportCsvTask);
  const reportCsvText = renderTaskSettlementReportCsv(reportCsvReport);
  const reportCsvParsed = parseTaskSettlementReportCsv(reportCsvText);
  const reportCsvReRendered = renderTaskSettlementReportCsv(reportCsvParsed);
  const reportCsvRoundTripEqual =
    reportCsvParsed.taskId === reportCsvReport.taskId &&
    reportCsvParsed.state === reportCsvReport.state &&
    reportCsvParsed.quoted === reportCsvReport.quoted &&
    reportCsvParsed.paid === reportCsvReport.paid &&
    reportCsvParsed.remaining === reportCsvReport.remaining &&
    reportCsvParsed.payoutRef === reportCsvReport.payoutRef &&
    reportCsvParsed.mismatch?.quoted === reportCsvReport.mismatch?.quoted &&
    reportCsvParsed.mismatch?.paid === reportCsvReport.mismatch?.paid &&
    reportCsvParsed.mismatch?.delta === reportCsvReport.mismatch?.delta &&
    reportCsvParsed.complete === reportCsvReport.complete;
  const reportCsvLines = reportCsvText.split("\n");
  if (
    reportCsvTask.state !== "PAID" ||
    reportCsvReport.taskId !== DEMO_REPORT_CSV_TASK_ID ||
    reportCsvReport.state !== "PAID" ||
    reportCsvReport.quoted !== 10000 ||
    reportCsvReport.paid !== 9000 ||
    reportCsvReport.remaining !== 1000 ||
    reportCsvReport.payoutRef !== DEMO_REPORT_CSV_PAYOUT_REF ||
    reportCsvReport.mismatch?.quoted !== 100 ||
    reportCsvReport.mismatch?.paid !== 90 ||
    reportCsvReport.mismatch?.delta !== -10 ||
    reportCsvReport.complete !== true ||
    reportCsvText !==
      "taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted," +
        "mismatchPaid,mismatchDelta,complete\n" +
        `${DEMO_REPORT_CSV_TASK_ID},PAID,10000,9000,1000,` +
        `${DEMO_REPORT_CSV_PAYOUT_REF},100,90,-10,true` ||
    reportCsvRoundTripEqual !== true ||
    reportCsvReRendered !== reportCsvText
  ) {
    throw new Error(
      "demo fixture broken: settlement report CSV does not match the hand-pinned contract (the underpaid PAID report reads quoted 10000, paid 9000, remaining 1000, payoutRef xfer-demo-report-csv, mismatch 100/90/-10, complete true; it renders to exactly the pinned two-line CSV with the mismatch flattened into three cells, parses back deep-equal across all eight fields, and re-renders byte-identically)",
    );
  }
  lines.push(
    "",
    "Settlement report CSV (one underpaid report as a spreadsheet row — render, parse back, re-render):",
    `  ${DEMO_REPORT_CSV_TASK_ID} (quoted ${DEMO_REPORT_CSV_QUOTED} — 10000 minor units): PAYOUT_COMPLETE payoutAmount ${DEMO_REPORT_CSV_SETTLED} payoutRef ${DEMO_REPORT_CSV_PAYOUT_REF} -> ${reportCsvTask.state}; buildTaskSettlementReport -> ${JSON.stringify(reportCsvReport)} (underpaid: mismatch quoted 100, paid 90, delta -10)`,
    "  renderTaskSettlementReportCsv(report) -> 2 lines:",
    ...reportCsvLines.map((line) => `    ${line}`),
    `  parseTaskSettlementReportCsv parses it back deep-equal: ${reportCsvRoundTripEqual} (all eight fields, the mismatch trio flattened into mismatchQuoted/mismatchPaid/mismatchDelta cells); re-render byte-identical: ${reportCsvReRendered === reportCsvText}`,
  );

  // Batch remaining-owed segment (closing, backlog #1687):
  // totalRemainingOwed is the payer-side reconciliation
  // reading — how much the batch still owes in minor units —
  // but the demo only ever showed per-task remainingOwed and
  // the major-unit totalQuoted/totalPaidOut pair. Six tasks
  // cover every contribution rule: exact 0, underpaid 1000,
  // mid-installment 15000, overpaid -2000 (offsets, never
  // clamped), quoted-but-unpaid and quoteless-paid both
  // unobservable and contributing 0. Hand-pinned total:
  // 0 + 1000 + 15000 - 2000 + 0 + 0 = 14000.
  const batchOwedTasks: TaskLifecycle[] = [];
  for (const [index, input] of DEMO_BATCH_OWED_INPUTS.entries()) {
    const task = new TaskLifecycle(input.taskId);
    const at = (minute: number) =>
      `2026-04-07T${String(10 + index).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
    task.dispatch("PUBLISH", { actor: "researcher", at: at(0) });
    task.dispatch("ACCEPT", {
      actor: "contributor",
      at: at(5),
      ...(input.quoted === undefined
        ? {}
        : { quotedAmount: input.quoted }),
    });
    task.dispatch("START_CAPTURE", { actor: "contributor", at: at(10) });
    task.dispatch("SUBMIT", { actor: "contributor", at: at(15) });
    task.dispatch("BEGIN_REVIEW", { actor: "reviewer", at: at(20) });
    task.dispatch("APPROVE", { actor: "reviewer", at: at(25) });
    task.dispatch("REQUEST_PAYOUT", { actor: "contributor", at: at(30) });
    if (input.settle === "partial") {
      task.dispatch("PARTIAL_PAYOUT", {
        actor: "system",
        at: at(35),
        payoutAmount: input.paid,
        payoutRef: `xfer-demo-batch-owed-${input.taskId.toLowerCase()}`,
      });
    } else if (input.settle === "complete") {
      task.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        at: at(35),
        payoutAmount: input.paid,
        payoutRef: `xfer-demo-batch-owed-${input.taskId.toLowerCase()}`,
      });
    }
    batchOwedTasks.push(task);
  }
  const batchOwedReadings = batchOwedTasks.map((task) => ({
    taskId: task.id,
    state: task.state,
    remaining: remainingOwed(task)?.remaining ?? null,
  }));
  const batchOwedTotal = totalRemainingOwed(batchOwedTasks);
  const batchOwedExpected = [
    { taskId: "DEMO-122", state: "PAID", remaining: 0 },
    { taskId: "DEMO-123", state: "PAID", remaining: 1000 },
    { taskId: "DEMO-124", state: "PAYOUT_PENDING", remaining: 15000 },
    { taskId: "DEMO-125", state: "PAID", remaining: -2000 },
    { taskId: "DEMO-126", state: "PAYOUT_PENDING", remaining: null },
    { taskId: "DEMO-127", state: "PAID", remaining: null },
  ];
  if (
    JSON.stringify(batchOwedReadings) !== JSON.stringify(batchOwedExpected) ||
    batchOwedTotal !== 14000 ||
    batchOwedTotal !==
      batchOwedReadings.reduce((sum, r) => sum + (r.remaining ?? 0), 0)
  ) {
    throw new Error(
      "demo fixture broken: batch remaining owed does not match the hand-pinned contract (exact 0, underpaid 1000, mid-installment 15000, overpaid -2000 offsetting, quoted-but-unpaid and quoteless-paid unobservable contributing 0; totalRemainingOwed sums to exactly 14000 minor units, equal to the per-task remaining sum)",
    );
  }
  lines.push(
    "",
    "Batch remaining owed (totalRemainingOwed over six tasks — the payer-side reconciliation reading, minor units):",
    ...batchOwedReadings.map((reading, index) => {
      const input = DEMO_BATCH_OWED_INPUTS[index]!;
      const quote =
        input.quoted === undefined ? "quoteless" : `quoted ${input.quoted}`;
      const paid =
        input.settle === "none"
          ? "no payment recorded"
          : `${input.settle === "partial" ? "PARTIAL_PAYOUT" : "PAYOUT_COMPLETE"} ${input.paid}`;
      const remaining =
        reading.remaining === null
          ? "remainingOwed undefined (balance unobservable, contributes 0)"
          : `remaining ${reading.remaining}`;
      return `  ${reading.taskId} (${quote}, ${paid}) -> ${reading.state}; ${remaining}`;
    }),
    `  totalRemainingOwed(tasks) -> ${batchOwedTotal} minor units (0 + 1000 + 15000 - 2000 + 0 + 0; the overpayment offsets, unobservable balances contribute 0)`,
  );

  return { task, historyChainVerified, tamperedChainVerified, tamperedPayoutAmount, overdueTask, overdueFound, disputeTask, webhook, webhookVerified, payoutPayload, payoutPayloadJson, payoutPayloadKeys, payoutPayloadJsonVerified, payoutPayloadTamperedJsonVerified, ed25519Webhook, ed25519WebhookVerified, ed25519WebhookTamperedVerified, ed25519WebhookWrongKeyIdVerified, dedupeFirst, dedupeRedelivery, dedupeAfterTtl, dedupeProbeHasUnseen, dedupeProbeFirst, dedupeProbeStatsAfterRecord, dedupeProbeHasSeen, dedupeProbeStatsAfterHas, dedupeProbeHasAgain, dedupeProbeHasExpired, batchResults, batchVerified, fanoutResult, fanoutCalls, singleDeliveryEndpoint, singleDeliveryResult, singleDeliveryCalls, singleDeliveryBodyVerifies, onErrorTask, onErrorReports, onErrorProbeTask, dedupeSnapshotSource, dedupeSnapshotFirst, dedupeSnapshotDuplicate, dedupeSnapshot, dedupeSnapshotRestored, dedupeSnapshotStatsAfterRestore, dedupeSnapshotRestoredSeen, dedupeSnapshotRestoredUnseen, dedupeSnapshotTamperedError, dedupeSignedSnapshotSource, dedupeSignedSnapshotFirst, dedupeSignedSnapshotDuplicate, dedupeSignedSnapshot, dedupeSignedSnapshotTamperedError, dedupeSignedSnapshotRestored, dedupeSignedSnapshotStatsAfterRestore, dedupeSignedSnapshotHasSeen, dedupeSignedSnapshotHasUnseen, dedupeSignedSnapshotStatsAfterHas, dedupeSignedSnapshotRestoredSeen, dedupeSignedSnapshotRestoredUnseen, dedupeStatsDedupe, dedupeStatsOutcomes, dedupeStatsSnapshots, dedupeStatsAfterMutation, dedupeClearDedupe, dedupeClearEventId, dedupeClearOutcomes, dedupeClearStatsBefore, dedupeClearStatsAfterClear, dedupeClearStatsAfterReRecord, retryAfterDeliveryEndpoint, retryAfterDeliveryResult, retryAfterDeliveryCalls, retryAfterDeliverySleeps, retryAfterDeliveryBodyVerifies, rotationNewWebhook, rotationOldWebhook, rotationNewUnderRotation, rotationOldUnderRotation, rotationNewUnderOldOnly, rotationUnderUnrelatedList, rotationBothError, abortDeliveryEndpoint, abortPreResult, abortPreFetchCalls, abortWaitResult, abortWaitFetchCalls, abortWaitSleeps, freshnessWebhook, freshnessMaxAgeMs, freshnessMaxFutureSkewMs, freshnessWithinWindow, freshnessAtBoundary, freshnessBeyondWindow, freshnessBeyondWindowSignatureOnly, freshnessFutureBeyondSkew, requireEventIdWebhook, requireEventIdKeyedWithGate, requireEventIdKeyedWithoutGate, requireEventIdKeylessWithGate, requireEventIdKeylessWithoutGate, strictWebhook, strictFresh, strictStale, strictStaleSignatureOnly, strictKeyless, strictMaxAgeMs: STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS, strictAtMaxAgeBoundary, strictPastMaxAgeBoundary, strictMaxFutureSkewMs: STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS, strictWithinFutureSkew, strictAtFutureSkewBoundary, strictPastFutureSkewBoundary, requirePayoutRefTask, requirePayoutRefError, requirePayoutRefStateAfterReject, requirePayoutRefHistoryLengthAfterReject, requirePayoutRefPayoutRef, requirePayoutRefDefaultTask, requirePayoutAmountDefaultTask, requirePayoutAmountTask, requirePayoutAmountError, requirePayoutAmountStateAfterReject, requirePayoutAmountHistoryLengthAfterReject, requirePayoutAmountPayoutAmount, requirePayoutAmountRestoredTask, requirePayoutAmountRestoredError, requireActorDefaultTask, requireActorTask, requireActorError, requireActorStateAfterReject, requireActorHistoryLengthAfterReject, requireActorRestoredTask, requireActorRestoredError, requireActorRestoredStateAfterReject, requireActorRestoredHistoryLengthAfterReject, idempotencyTask, idempotencyPublishKey, idempotencyDuplicateReturn, idempotencyHistoryLengthAfterDuplicate, idempotencyNotificationEvents, idempotencyCrossEventError, idempotencyStaleReturn, idempotencyHistoryLengthAfterRetries, idempotencyRetryTask, idempotencyFailedError, idempotencyRetryKey, auditSecretTask, auditSecretVerified, auditSecretWrongVerified, auditSecretTamperedVerified, auditSecretUnkeyedVerified, rolePolicyTask, rolePolicy: DEMO_ROLE_POLICY, rolePolicyPublishUnauthorizedError, rolePolicyPublishMissingActorError, rolePolicyStateAfterPublishRejects, rolePolicyHistoryLengthAfterPublishRejects, rolePolicyArbitrateUnauthorizedError, rolePolicyArbitrateMissingActorError, rolePolicyStateAfterArbitrateRejects, rolePolicyHistoryLengthAfterArbitrateRejects, rolePolicyDefaultTask, seededIdempotencyTask, seededIdempotencyKeys: DEMO_SEEDED_IDEMPOTENCY_KEYS, seededIdempotencySnapshotKeysAfterSeed, seededIdempotencyNoopReturn, seededIdempotencyStateAfterNoop, seededIdempotencyHistoryLengthAfterNoop, seededIdempotencyNotificationCountAfterNoop, seededIdempotencyNotificationEvents, seededIdempotencySnapshotKeysAfterFreshKeys, seededIdempotencyEmptySeedError, seededIdempotencyDefaultTask, seededIdempotencyDefaultSnapshotKeys, timeoutDeliveryEndpoint, timeoutDeliveryTimeoutMs, timeoutDeliveryResult, timeoutDeliveryFetchCalls, timeoutDeliveryInvalidError, timeoutDeliveryInvalidFetchCalls, timeoutDeliveryLooseResult, timeoutDeliveryLooseFetchCalls, fanoutTimeoutCallTimeoutMs, fanoutTimeoutOverrideMs, fanoutTimeoutResult, fanoutTimeoutHangFetchCalls, fanoutTimeoutFastFetchCalls, fanoutTimeoutInvalidResult, fanoutTimeoutInvalidFetchCalls, fanoutTimeoutPlainResult, fanoutLimitsMaxEndpoints, fanoutLimitsOverallDeadlineMs, fanoutLimitsOverCapError, fanoutLimitsOverCapFetchCalls, fanoutLimitsDeadlineResult, fanoutLimitsDeadlineFetchCalls, fanoutConcurrencyMaxConcurrency, fanoutConcurrencyPeak, fanoutConcurrencyResult, fanoutConcurrencyFetchCalls, fanoutConcurrencyCallOrder, fanoutSerialPeak, fanoutSerialResult, fanoutSerialFetchCalls, fanoutSerialCallOrder, expectedSeqTask, expectedSeqGuardedReturn, expectedSeqConflictTask, expectedSeqConflictError, expectedSeqConflictStateAfter, expectedSeqConflictHistoryLengthAfter, expectedSeqEmptyTask, expectedSeqEmptyReturn, expectedSeqIllegalTask, expectedSeqNegativeError, expectedSeqFractionError, expectedSeqUnguardedTask, expectedSeqUnguardedReturn, settlementGuardTask, settlementGuardConflictError, settlementGuardStateAfterConflict, settlementGuardHistoryLengthAfterConflict, settlementGuardWebhookRefusalError, settlementGuardPaidReturn, settlementGuardKey, settlementGuardWebhook, settlementGuardWebhookVerified, settlementGuardRepeatReturn, settlementGuardHistoryLengthAfterRepeat, patrolTasks, patrolStaleSelected, patrolStaleActionResults, patrolStaleNotifiedIds, patrolStaleConfigError, constructorGuardChecks, constructorGuardTask, historyImmutabilityChecks, retryAfterParsed, unreconciledTask, mismatchedTask, refNoAmountTask, quotedRejectedTask, unreconciledFound, mismatchedFound, settlementCompleteVerdicts, totalPaid, totalQuoted: totalQuotedValue, formatMinorUnitsCases, formatMinorUnitsTotal, minorUnitsConversion: { major: totalPaid, minor: minorUnitsMinor, roundTrip: minorUnitsRoundTrip }, minorUnitsFractionalError, parseMinorUnitsCases, parseMinorUnitsTotal, parseMinorUnitsQuotedTotal, parseMinorUnitsRejected, settlementSummaryBefore, settlementSummaryAfter, settlementSummaryDiff, settlementSummaryCorrectedTask, settlementSummaryRenderedBefore, settlementSummaryRenderedAfter, settlementSummaryCsv, settlementSummaryJson, settlementSummaryCsvRoundTrip, settlementSummaryCsvReRendered, settlementSummaryJsonRoundTrip, settlementSummaryJsonReRendered, settlementSummaryRejectedCsvError, subscriptionTask, subscriptionNotifications, subscriptionMatchesHistory, subscriptionCountAfterUnsubscribe, listenerCountTask, listenerCountTimeline, listenerCountKept, listenerCountDropped, staleDwellTasks, staleFound, staleExpiredFound, approachingTasks, approachingFound, approachingOverdueFound, nextSlaTasks, nextSlaNext, nextSlaTieTasks, nextSlaTieNext, nextTaskNext, actorFilterTasks, actorFilterModerator, actorFilterContributor, actorFilterOpenState, eventFilterTasks, eventFilterDisputed, eventFilterResubmitted, eventFilterExpired, combinedFilterTasks, combinedFilterReviewedRejected, combinedFilterReviewed, payoutRefTasks, payoutRefFound, payoutRefOtherFound, visitBudgetTask, visitBudgetCap: VISIT_BUDGET_CAP, visitBudgetError, visitBudgetStateAfterReject, visitBudgetHistoryLengthAfterReject, visitBudgetDefaultTask, visitBudgetDefaultResubmitRounds, remainingBudgetTask, remainingBudgetInitial, remainingBudgetInRejected, remainingBudgetAfterResubmit, remainingBudgetResubmitError, remainingBudgetStateAfterResubmitReject, remainingBudgetHistoryLengthAfterResubmitReject, remainingBudgetAfterDispute, remainingBudgetDisputeError, remainingBudgetStateAfterDisputeReject, remainingBudgetHistoryLengthAfterDisputeReject, remainingBudgetDefaultTask, remainingBudgetDefaultReadings, budgetUsedTask, budgetUsedInitial, budgetUsedInRejected, budgetUsedAfterResubmit, budgetUsedAfterResubmitRemaining, budgetUsedAfterDispute, budgetUsedDefaultTask, budgetUsedDefaultInitial, budgetUsedDefaultReadings, staleActionTasks, staleActionResults, expireExecutionTasks, expireExecutionFound, expireExecutionResults, expireExecutionEntryRefs, stuckBatchTasks, stuckBatchOverdue, stuckBatchStuck, stuckBatchExpirable, stuckBatchPartitionHolds, ndjsonText, replayedTask, replayDerivedState, stateAtTask, stateAtBeforeFirst, stateAtAtPublish, stateAtBetweenAcceptAndCapture, stateAtAtCapture, stateAtAfterCapture, stateAtFromHistoryAtCapture, stateAtInvalidError, allowedEventsByState, mainTaskAllowedEvents, parsedHistoryEntries, parsedHistoryMatchesMainPrefix, parsedHistoryInvalidRejected, parsedHistoryInvalidError, transitionTableJsonText, transitionTableEdges, stateDiagramText, stateDiagramEdgeCount, readmeDiagramInSync: readmeDiagramInSyncValue, snapshotJsonText, snapshotBytes, restoredTask, snapshotResubmitUsed, payoutMismatchDetail, payoutMismatchSettled, snapshotVersion, snapshotVersionFutureError, snapshotVersionRestoredState, noteLimitTask, noteLengthLimit, noteLimitBoundaryLength, noteLimitOverLength, noteLimitError, noteLimitStateAfter, noteLimitHistoryLengthAfter, overdueStandaloneTask, overdueStandaloneNoDeadlineTask, overdueStandaloneTerminalTask, overdueStandaloneDeadline, overdueStandaloneVerdicts, terminalByState, terminalStates, noOutEdgeStates, slaClearTask, slaClearDeadline, slaClearOtherDeadlines, slaClearOverdueBefore, slaClearOverdueAfterStateClear, slaClearAcceptedAfterStateClear, slaClearOthersAfterStateClear, slaClearAfterAllClear, idempotencyHeaderTask, idempotencyHeaderWebhook, idempotencyHeaderEventId, idempotencyHeaderFirst, idempotencyHeaderRetry, idempotencyHeaderCalls, idempotencyHeaderFirstResult, idempotencyHeaderRetryResult, idempotencyHeaderBodyVerifies, eventIdHeaderTask, eventIdHeaderWebhook, eventIdHeaderEventId, eventIdHeaderFirst, eventIdHeaderRetry, eventIdHeaderIdempotencyFirst, eventIdHeaderIdempotencyRetry, eventIdHeaderCalls, eventIdHeaderFirstResult, eventIdHeaderRetryResult, eventIdHeaderBodyVerifies, jitterTask, jitterWebhook, jitterEventId, jitterResult, jitterSleeps, jitterCalls, exactResult, exactSleeps, exactCalls, hintResult, hintSleeps, hintCalls, jitterBodyVerifies, watchdogReminderTasks, watchdogReminderSelected, watchdogReminderResults, watchdogReminderNotifiedIds, reconcileTasks, reconcileLedger, reconcileMatched, reconcileTaskOnly, reconcileLedgerOnly, reconcileAmountMismatch, reconcileUnreconciled, snapshotDiffTask, snapshotDiff, snapshotDiffIdentical, payoutAgingTasks, payoutAging: payoutAgingResult, outbox, outboxPendingAfterTwo, outboxDeadAfterTwo, outboxPendingAfterThree, outboxDeadAfterThree, outboxDeadWebhook, outboxRecoveredWebhook, outboxRecoveredDelivery, outboxDeadFetchCalls: outboxDeadCalls.length, outboxRecoveredFetchCalls: outboxRecoveredCalls.length, outboxPendingFinal, outboxDeadFinal, outboxRedriveDeadBefore, outboxRedrivePendingAfter, outboxRedriveDeadAfter, outboxRedrivePendingError, outboxRedriveDelivery, outboxRedriveFetchCalls: outboxRedriveCalls.length, outboxPendingAfterRedrive, outboxDeadAfterRedrive, outboxRetryOutbox, outboxRetrySummary, outboxRetryDeliverCalls, outboxRetryPendingAfterLive, outboxRetryDeadAfterLive, outboxRetryDryRunSummary, outboxRetryDryRunPendingAfter, outboxErrorTruncation, limitActorTask, limitActorError, limitActorStateAfterReject, limitActorHistoryLengthAfterReject, limitActorBoundaryState, limitActorBoundaryHistoryLength, limitEventIdError, limitEventIdWebhook, limitEventIdVerified, limitTaskIdError, limitTaskIdBoundaryTask, limitIdempotencyTask, limitIdempotencyError, limitIdempotencyStateAfterReject, limitIdempotencyHistoryLengthAfterReject, limitIdempotencyDuplicateReturn, limitIdempotencyHistoryLengthAfterDuplicate, limitEvidenceTask, limitEvidenceError, limitEvidenceStateAfterReject, limitEvidenceHistoryLengthAfterReject, limitPayoutRefTask, limitPayoutRefError, limitPayoutRefStateAfterReject, limitPayoutRefHistoryLengthAfterReject, exactPayoutTask, exactPayoutMismatchError, exactPayoutStateAfterReject, exactPayoutHistoryLengthAfterReject, exactPayoutOwedBefore, exactPayoutOwedAfterReject, exactPayoutOwedAfterExact, exactPayoutComplete, exactPayoutCompleteExact, exactPayoutDefaultTask, exactPayoutDefaultOwed, exactPayoutDefaultComplete, exactPayoutDefaultCompleteExact, partialPayoutTask, partialPayoutOwedBefore, partialPayoutOwedAfterFirst, partialPayoutOwedAfterSecond, partialPayoutCompleteAfterSecond, partialPayoutOwedAfterClose, partialPayoutReport, partialPayoutComplete, partialPayoutCompleteExact, payoutCapTask, payoutCap: DEMO_PAYOUT_CAP, payoutCapBelowAmount: DEMO_PAYOUT_CAP_BELOW, payoutCapRejectTask, payoutCapRejectError, payoutCapStateAfterReject, payoutCapHistoryLengthAfterReject, payoutCapBoundaryAmount: DEMO_PAYOUT_CAP, arbitrationEvidenceTask, arbitrationEvidenceMissingError, arbitrationEvidenceStateAfterReject, arbitrationEvidenceHistoryLengthAfterReject, arbitrationEvidenceRecorded, arbitrationEvidenceOtherEventTask, arbitrationEvidenceOtherEventError, arbitrationEvidenceOtherEventStateAfterReject, arbitrationEvidenceOtherEventHistoryLengthAfterReject, signedQuorumTask, signedQuorumEnvelope, signedQuorumRestored, signedQuorumTamperedError, signedQuorumDiff, arbitrationSplitTask, arbitrationSplitSettlement, reportTransportTask, reportTransportBefore, reportTransportJson, reportTransportParsed, reportTransportReRendered, reportTransportAfter, reportTransportDiff, reportTransportBatch, reportTransportNdjson, reportTransportImported, reportTransportReExported, restoreQuorumSnapshot, restoreQuorumRestored, restoreQuorumReadings, restoreQuorumMismatchError, reportCsvTask, reportCsvReport, reportCsvText, reportCsvParsed, reportCsvReRendered, batchOwedTasks, batchOwedReadings, batchOwedTotal, lines };
}

async function main(): Promise<void> {
  console.log((await runDemo()).lines.join("\n"));
}

// Run only when executed directly (`node dist/src/demo.js`), not when
// imported by tests.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  void main();
}
