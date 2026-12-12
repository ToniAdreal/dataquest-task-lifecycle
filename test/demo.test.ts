import { execFileSync } from "node:child_process";
import { createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  runDemo,
  DEMO_ARBITRATION_EVIDENCE,
  DEMO_ARBITRATION_EVIDENCE_OTHER_EVENT_TASK_ID,
  DEMO_ARBITRATION_EVIDENCE_TASK_ID,
  DEMO_ARBITRATION_SPLIT_EVIDENCE,
  DEMO_ARBITRATION_SPLIT_GROSS_CENTS,
  DEMO_ARBITRATION_SPLIT_NOW,
  DEMO_ARBITRATION_SPLIT_QUOTED,
  DEMO_ARBITRATION_SPLIT_REFUND_CENTS,
  DEMO_ARBITRATION_SPLIT_TASK_ID,
  DEMO_ARBITRATION_SPLIT_WORKER_CENTS,
  DEMO_AUDIT_SECRET,
  DEMO_AUDIT_WRONG_SECRET,
  DEMO_CONSTRUCTOR_ID_ERROR,
  DEMO_GUARD_TASK_ID,
  DEMO_HISTORY_BASE_AT,
  DEMO_HISTORY_TASK_ID,
  DEMO_EVENT_ID_HEADER_EVENT_ID,
  DEMO_EVENT_ID_HEADER_NOW,
  DEMO_EVENT_ID_HEADER_TASK_ID,
  DEMO_EXACT_PAYOUT_DEFAULT_REF,
  DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID,
  DEMO_EXACT_PAYOUT_QUOTED,
  DEMO_EXACT_PAYOUT_REF,
  DEMO_EXACT_PAYOUT_TASK_ID,
  DEMO_EXACT_PAYOUT_UNDERPAY,
  DEMO_JITTER_EVENT_ID,
  DEMO_JITTER_NOW,
  DEMO_JITTER_TASK_ID,
  DEMO_LIMIT_ACTOR_TASK_ID,
  DEMO_LIMIT_EVENT_ID_NOW,
  DEMO_LIMIT_EVIDENCE_TASK_ID,
  DEMO_LIMIT_IDEMPOTENCY_TASK_ID,
  DEMO_LIMIT_PAYOUT_REF_TASK_ID,
  DEMO_OUTBOX_DEAD_EVENT_ID,
  DEMO_OUTBOX_DEAD_LAST_ERROR,
  DEMO_OUTBOX_ENDPOINT,
  DEMO_OUTBOX_ERROR_CAP_EVENT_ID,
  DEMO_OUTBOX_ERROR_MARKER,
  DEMO_OUTBOX_LONG_ERROR,
  DEMO_OUTBOX_MAX_ATTEMPTS,
  DEMO_OUTBOX_NOW,
  DEMO_OUTBOX_RECOVERED_AT,
  DEMO_OUTBOX_RECOVERED_EVENT_ID,
  DEMO_OUTBOX_REDRIVE_NOW,
  DEMO_OUTBOX_REDRIVE_PENDING_ERROR,
  DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID,
  DEMO_OUTBOX_RETRY_EVENT_ID,
  DEMO_OUTBOX_RETRY_NOW,
  DEMO_IDEMPOTENCY_HEADER_EVENT_ID,
  DEMO_IDEMPOTENCY_HEADER_NOW,
  DEMO_IDEMPOTENCY_HEADER_TASK_ID,
  DEMO_PARTIAL_PAYOUT_FINAL,
  DEMO_PARTIAL_PAYOUT_FINAL_REF,
  DEMO_PARTIAL_PAYOUT_FIRST,
  DEMO_PARTIAL_PAYOUT_FIRST_REF,
  DEMO_PARTIAL_PAYOUT_QUOTED,
  DEMO_PARTIAL_PAYOUT_SECOND,
  DEMO_PARTIAL_PAYOUT_SECOND_REF,
  DEMO_PARTIAL_PAYOUT_TASK_ID,
  DEMO_PAYOUT_CAP,
  DEMO_PAYOUT_CAP_BELOW,
  DEMO_PAYOUT_CAP_OVER,
  DEMO_PAYOUT_CAP_REJECT_REF,
  DEMO_PAYOUT_CAP_REJECT_TASK_ID,
  DEMO_PAYOUT_CAP_REF,
  DEMO_PAYOUT_CAP_TASK_ID,
  DEMO_ROLE_POLICY,
  DEMO_ROTATION_NEW_SECRET,
  DEMO_ROTATION_OLD_SECRET,
  DEMO_PATROL_EXACT_PUBLISH_AT,
  DEMO_PATROL_EXACT_TASK_ID,
  DEMO_PATROL_MAX_AGE_MS,
  DEMO_PATROL_NOW,
  DEMO_PATROL_NO_HISTORY_TASK_ID,
  DEMO_PATROL_STALE_CONFIG_ERROR,
  DEMO_PATROL_STALE_PUBLISH_AT,
  DEMO_PATROL_STALE_TASK_ID,
  DEMO_PATROL_TERMINAL_COMPLETE_AT,
  DEMO_PATROL_TERMINAL_TASK_ID,
  DEMO_REMINDER_FRESH_PUBLISH_AT,
  DEMO_REMINDER_FRESH_TASK_ID,
  DEMO_REMINDER_MAX_AGE_MS,
  DEMO_REMINDER_NOW,
  DEMO_REMINDER_STALE_DEADLINE,
  DEMO_REMINDER_STALE_PUBLISH_AT,
  DEMO_REMINDER_STALE_TASK_ID,
  DEMO_REMINDER_TERMINAL_COMPLETE_AT,
  DEMO_REMINDER_TERMINAL_TASK_ID,
  DEMO_PATROL_UNMAPPED_REVIEW_AT,
  DEMO_PATROL_UNMAPPED_TASK_ID,
  DEMO_REPORT_TRANSPORT_FINAL,
  DEMO_REPORT_TRANSPORT_FINAL_REF,
  DEMO_REPORT_TRANSPORT_INSTALLMENT,
  DEMO_REPORT_TRANSPORT_INSTALLMENT_REF,
  DEMO_REPORT_TRANSPORT_QUOTED,
  DEMO_REPORT_CSV_PAYOUT_REF,
  DEMO_REPORT_CSV_QUOTED,
  DEMO_REPORT_CSV_SETTLED,
  DEMO_BATCH_OWED_INPUTS,
  DEMO_REPORT_CSV_TASK_ID,
  DEMO_REPORT_TRANSPORT_TASK_ID,
  DEMO_RESTORE_QUORUM_NOW,
  DEMO_RESTORE_QUORUM_SIGNERS,
  DEMO_RESTORE_QUORUM_THRESHOLD,
  DEMO_PAYOUT_WEBHOOK_ED25519_EVENT_ID,
  DEMO_PAYOUT_WEBHOOK_ED25519_KEY_ID,
  DEMO_PAYOUT_WEBHOOK_ED25519_NOW,
  DEMO_PAYOUT_WEBHOOK_ED25519_SEED,
  DEMO_SEEDED_IDEMPOTENCY_KEYS,
  DEMO_SIGNED_QUORUM_EVIDENCE,
  DEMO_SIGNED_QUORUM_EXPIRES_AT,
  DEMO_SIGNED_QUORUM_NOW,
  DEMO_SIGNED_QUORUM_SECRET,
  DEMO_SIGNED_QUORUM_TASK_ID,
  DEMO_WEBHOOK_EVENT_ID,
  DEMO_WEBHOOK_NOW,
  DEMO_WEBHOOK_SECRET,
} from "../src/demo.js";
import { readmeDiagramInSync } from "../src/diagram.js";
import {
  MAX_ACTOR_LENGTH,
  MAX_EVENT_ID_LENGTH,
  MAX_EVIDENCE_LENGTH,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_OUTBOX_ERROR_LENGTH,
  MAX_PAYOUT_REF_LENGTH,
  MAX_TASK_ID_LENGTH,
  PayoutEventDedupe,
  PayoutWebhookOutbox,
  SNAPSHOT_VERSION,
  TaskLifecycle,
  actOnStaleTasks,
  allowedEvents,
  approvalStatement,
  createQuorum,
  expireOverdueTasks,
  expiredTasks,
  exportSignedQuorumSnapshot,
  formatMinorUnits,
  fromMinorUnits,
  historyFromNdjson,
  historyToNdjson,
  isOverdue,
  isSettlementComplete,
  isTerminal,
  nextSlaDeadline,
  nextTaskDeadline,
  parseHistory,
  parseMinorUnits,
  parsePayoutRetryAfter,
  parseTaskSettlementsCsv,
  parseTaskSettlementReportCsv,
  parseTaskSettlementReportJson,
  parseTaskSettlementsJson,
  payoutMismatch,
  remainingOwed,
  totalRemainingOwed,
  renderTaskSettlements,
  renderTaskSettlementsCsv,
  renderTaskSettlementReportCsv,
  renderTaskSettlementReportJson,
  renderTaskSettlementsJson,
  restoreQuorum,
  restoreSignedQuorumSnapshot,
  settleArbitrationSplitCents,
  staleTasks,
  stateAtFromHistory,
  stateDiagram,
  taskSettlementReportsFromNdjson,
  taskSettlementReportsToNdjson,
  stuckTasks,
  summarizeTaskSettlements,
  tasksApproachingDeadline,
  tasksByActor,
  tasksByEvent,
  tasksByFilters,
  tasksByPayoutRef,
  tasksByState,
  toMinorUnits,
  transitionTable,
  transitionTableJson,
  truncateOutboxError,
  verifyHistoryChain,
  buildPayoutWebhook,
  buildTaskSettlementReport,
  deliverPayoutWebhook,
  deliverPayoutWebhookToMany,
  diffTaskSnapshots,
  diffTaskSettlementReport,
  diffTaskSettlementsSummaries,
  dispatchArbitration,
  verifyPayoutWebhook,
  verifyPayoutWebhookStrict,
  type TaskEvent,
  type TaskHistoryEntry,
  type TaskState,
} from "../src/index.js";

const repoRoot = path.dirname(
  path.dirname(path.dirname(fileURLToPath(import.meta.url))),
); // dist/test/*.test.js -> repo root

/**
 * Golden output of the pre-refactor top-level demo script, captured
 * from a real `npm run demo` run before the runDemo() refactor. The
 * normalized values are the ones that varied between any two runs
 * of the old script: ISO timestamps (the main task's wall-clock
 * history timestamps, from which the webhook `at` also derived),
 * the webhook eventId (a random UUID then; pinned to
 * `evt_demo_main_webhook_001` since backlog #1248, so the golden
 * carries that literal and the `<uuid>` replacement below is only
 * a guard), and the HMAC signature (a function of those), and the
 * audit hash-chain links (`prevHash` / `hash`) carried by the NDJSON
 * export lines, which are hashes of entries containing those
 * timestamps. Every other byte — wording, spacing, ordering, blank
 * lines — must match exactly.
 */
function normalize(text: string): string {
  return text
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, "<timestamp>")
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g,
      "<uuid>",
    )
    .replace(/sha256=[0-9a-f]{64}/g, "sha256=<signature>")
    .replace(/"(prevHash|hash)":"[0-9a-f]{64}"/g, '"$1":"<hash>"');
}

const GOLDEN_DEMO_OUTPUT = `Task DEMO-001: DRAFT
  PUBLISH         DRAFT        -> OPEN  (system)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)

Final state: PAID (terminal: true)
History (append-only audit trail):
  seq  event            from          -> to             actor        at
    1  PUBLISH          DRAFT         -> OPEN          system       <timestamp>
    2  ACCEPT           OPEN          -> ACCEPTED      contributor  <timestamp>
    3  START_CAPTURE    ACCEPTED      -> CAPTURING     contributor  <timestamp>
    4  SUBMIT           CAPTURING     -> SUBMITTED     contributor  <timestamp>
    5  BEGIN_REVIEW     SUBMITTED     -> IN_REVIEW     reviewer     <timestamp>
    6  REJECT           IN_REVIEW     -> REJECTED      reviewer     <timestamp>
    7  RESUBMIT         REJECTED      -> CAPTURING     contributor  <timestamp>
    8  SUBMIT           CAPTURING     -> SUBMITTED     contributor  <timestamp>
    9  BEGIN_REVIEW     SUBMITTED     -> IN_REVIEW     reviewer     <timestamp>
   10  APPROVE          IN_REVIEW     -> APPROVED      reviewer     <timestamp>
   11  REQUEST_PAYOUT   APPROVED      -> PAYOUT_PENDING contributor  <timestamp>
   12  PAYOUT_COMPLETE  PAYOUT_PENDING -> PAID          system       <timestamp>

Audit hash chain (verifyHistoryChain on the main task history):
  intact history: verifyHistoryChain: true (12 entries, genesis-linked, every hash recomputes)
  tampered copy: PAYOUT_COMPLETE payoutAmount 10098.5 -> 10099.5 — verifyHistoryChain: false (tamper detected: the stored hash no longer recomputes)
  original history after the tamper check: verifyHistoryChain: true (detached copy — the task's own history is untouched)

SLA watchdog branch (second task, advisory deadline):
Task DEMO-002: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  SLA deadline (ACCEPTED): <timestamp>
  expiredTasks([DEMO-001, DEMO-002], <timestamp>): DEMO-002 (1 overdue)
  DEMO-002 still ACCEPTED: the deadline alone never expires a task
  EXPIRE          ACCEPTED     -> EXPIRED  (watchdog)

Final state (SLA branch): EXPIRED (terminal: true)
History (SLA branch, append-only audit trail):
  seq  event            from          -> to             actor        at
    1  PUBLISH          DRAFT         -> OPEN          researcher   <timestamp>
    2  ACCEPT           OPEN          -> ACCEPTED      contributor  <timestamp>
    3  EXPIRE           ACCEPTED      -> EXPIRED       watchdog     <timestamp>

DISPUTE appeal branch (third task, dispute budget):
Task DEMO-003: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  DISPUTE         REJECTED     -> DISPUTED  (contributor)
  ARBITRATE_REJECT DISPUTED     -> REJECTED  (moderator)
  dispute budget: 1 of 1 DISPUTEs used (demo sets maxDisputes: 1; the library default is unlimited)

Final state (DISPUTE branch): REJECTED (terminal: false)
History (DISPUTE branch, append-only audit trail):
  seq  event            from          -> to             actor        at
    1  PUBLISH          DRAFT         -> OPEN          researcher   <timestamp>
    2  ACCEPT           OPEN          -> ACCEPTED      contributor  <timestamp>
    3  START_CAPTURE    ACCEPTED      -> CAPTURING     contributor  <timestamp>
    4  SUBMIT           CAPTURING     -> SUBMITTED     contributor  <timestamp>
    5  BEGIN_REVIEW     SUBMITTED     -> IN_REVIEW     reviewer     <timestamp>
    6  REJECT           IN_REVIEW     -> REJECTED      reviewer     <timestamp>
    7  DISPUTE          REJECTED      -> DISPUTED      contributor  <timestamp>
    8  ARBITRATE_REJECT DISPUTED      -> REJECTED      moderator    <timestamp>

Payout webhook (signed PAYOUT_COMPLETE notification):
  event:        PAYOUT_COMPLETE
  taskId:       DEMO-001
  payoutRef:    xfer-88f2
  payoutAmount: 10098.5
  at:           <timestamp>
  eventId:      evt_demo_main_webhook_001
  signature:    sha256=<signature>
  verifyPayoutWebhook: ok

Payout webhook payload shape (PayoutWebhookPayload — the signed body):
  payload JSON: {"at":"<timestamp>","event":"PAYOUT_COMPLETE","eventId":"evt_demo_main_webhook_001","payoutAmount":10098.5,"payoutRef":"xfer-88f2","taskId":"DEMO-001"}
  field set (canonical key order): at, event, eventId, payoutAmount, payoutRef, taskId (6 fields; quotedAmount omitted — the main task's ACCEPT entry carries no quote)
  signature coverage: the HMAC-SHA256 signature signs exactly the payload JSON bytes above — every payload field, and nothing else (not the signature itself, not delivery headers); verifyPayoutWebhook(payload JSON, signature, secret): true; the same JSON with payoutAmount 10098.5 -> 10099.5: false (one changed byte breaks it)

Payout webhook, Ed25519 public-key path (signed PAYOUT_COMPLETE notification):
  keyId:       demo-ed25519-key-001 (sent as the X-Key-Id header)
  signature:   ed25519=8XMX2LNr4fk7pH2n…
  verifyPayoutWebhook with publicKey: ok
  tampered payload (payoutAmount 10098.5 -> 10099.5, one byte of the signed body): verifyPayoutWebhook: false
  unknown keyId via keyResolver: verifyPayoutWebhook: false (fail-closed)

Receiver-side dedupe (PayoutEventDedupe on the webhook's eventId):
  dedupe ttl: 60000 ms (demo policy; the library default is 3600000 ms) — clock injected and fixed at <timestamp>
  delivery 1: eventId evt_demo_main_webhook_001 -> checkAndRecord false (new event, payout booked)
  delivery 2: same eventId redelivered -> checkAndRecord true (duplicate, skipped — no second booking)
  delivery 3: clock advanced by exactly the ttl to <timestamp> -> checkAndRecord false (record expired at the ttl boundary, accepted again)

Dedupe read-only probe (PayoutEventDedupe.has(eventId) before verify):
  probe dedupe (fixed clock <timestamp>, TTL 60000 ms): eventId evt_demo_probe_001 — has: false (unseen, records nothing)
  checkAndRecord: false (first sighting, recorded) — stats size 1, hits 0, misses 1, evictions 0
  has: true (seen — the probe moved nothing, stats still size 1, hits 0, misses 1, evictions 0)
  has again: true (probing never consumes the record)
  clock advanced by exactly the ttl to <timestamp> -> has: false (record expired at the ttl boundary, not revived)

Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):
  shared now: <timestamp> (eventIds from a deterministic factory)
  DEMO-001: webhook eventId=evt_demo_batch_001 payoutRef=xfer-88f2 payoutAmount=10098.5 verifyPayoutWebhook: ok
  DEMO-002: error: cannot build payout webhook: task DEMO-002 is in state EXPIRED, only PAID tasks have a completed settlement to announce
  DEMO-003: error: cannot build payout webhook: task DEMO-003 is in state REJECTED, only PAID tasks have a completed settlement to announce
  batch: 1 webhook(s) built, 2 error(s) — a non-PAID task fails only itself and never blocks later tasks

Payout webhook fan-out delivery (deliverPayoutWebhookToMany to 3 endpoints, fake fetch — no real network):
  shared eventId: evt_demo_fanout_001, shared at: <timestamp> (one logical event for all endpoints)
  billing (https://billing.example.com/hooks/payout): ok attempts=1 status=200
  risk (https://risk.example.com/hooks/payout): FAILED attempts=3 status=500 error=server responded with status 500
  notifications (https://notifications.example.com/hooks/payout): ok attempts=1 status=200
  fan-out: 2 delivered, 1 failed — the failing endpoint did not block the others
  shared event check: all endpoints received the same eventId evt_demo_fanout_001: true (identical payload bytes, signed per endpoint with its own secret)

Payout Retry-After parsing (parsePayoutRetryAfter under a fixed now):
  fixed now: <timestamp> (the fan-out segment's shared instant, reused as nowMs; no wall clock)
  parsePayoutRetryAfter("2") -> 2000 ms
  parsePayoutRetryAfter("  30 ") -> 30000 ms
  parsePayoutRetryAfter("Fri, 20 Mar 2026 09:00:05 GMT") -> 5000 ms
  parsePayoutRetryAfter("Fri, 20 Mar 2026 08:59:59 GMT") -> 0 ms
  parsePayoutRetryAfter("banana") -> undefined
  parsePayoutRetryAfter(null) -> undefined
  retry context: the fan-out risk endpoint answered 500, so its retries used exponential backoff; had it answered 429 with a Retry-After header, the parsed wait above (clamped to maxRetryDelayMs) would have set the next attempt's delay — an absent or unparsable header (undefined) falls back to that backoff

Reconciliation screening branch (three more PAID tasks, then the finance pass):
Task DEMO-004: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
  note: PAYOUT_COMPLETE records payoutAmount=2500 and no payoutRef (the ACCEPT quote was also 2500, so the amount itself agrees)
Task DEMO-005: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
  note: ACCEPT quoted 4000 but PAYOUT_COMPLETE settled 3750.5 under payoutRef xfer-91c7 (the amount, not the evidence, is the problem)
Task DEMO-096: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
  note: PAYOUT_COMPLETE records payoutRef xfer-91c8 but no payoutAmount and no ACCEPT quote (a reference with no recorded amount cannot be checked against a ledger by amount)
  screened: DEMO-001, DEMO-002, DEMO-003, DEMO-004, DEMO-005, DEMO-096 (all six demo tasks)
  unreconciledPayouts: DEMO-004, DEMO-096 (2 hits: PAID but the PAYOUT_COMPLETE entry lacks a payoutRef or a payoutAmount)
  mismatchedPayouts: DEMO-005 (quoted 4000, paid 3750.5, delta -249.5) (1 hit: settled amount differs from the ACCEPT quote)
  totalPaidOut: 16349 (10098.5 + 2500 + 3750.5 across the PAID tasks; DEMO-096 settled with no recorded amount and contributes 0, the EXPIRED and REJECTED tasks contribute nothing)

Settlement-complete verdicts (isSettlementComplete over the screened batch):
  DEMO-001: complete (PAID, payoutRef xfer-88f2 + payoutAmount 10098.5)
  DEMO-002: incomplete (EXPIRED, not PAID)
  DEMO-003: incomplete (REJECTED, not PAID)
  DEMO-004: incomplete (PAID, PAYOUT_COMPLETE lacks a payoutRef)
  DEMO-005: complete (PAID, payoutRef xfer-91c7 + payoutAmount 3750.5)
  DEMO-096: incomplete (PAID, PAYOUT_COMPLETE lacks a payoutAmount)
  cross-check: the complete tasks (DEMO-001, DEMO-005) are absent from unreconciledPayouts, and every PAID task the predicate rejects (DEMO-004, DEMO-096) is in it

Quoted-total branch (totalQuoted over the screened batch + one rejected task with a quote):
  DEMO-085: ACCEPT quoted 9999, then REJECTED in review (a quote on a non-PAID task must not enter the owed total)
  totalQuoted: 6500 (2500 + 4000 across the 2 quoted PAID tasks; DEMO-001 has no quote, DEMO-002 and DEMO-003 are not PAID, DEMO-085 was quoted 9999 but rejected)
  quoted-vs-settled gap: totalQuoted - totalPaidOut = 6500 - 16349 = -9849 (negative: the batch settled more than it was quoted — DEMO-001 settled 10098.5 with no recorded quote)

Minor-unit display branch (formatMinorUnits over the settlement amounts):
  formatMinorUnits(10098) = "100.98"
  formatMinorUnits(1) = "0.01"
  formatMinorUnits(100) = "1.00"
  formatMinorUnits(0) = "0.00"
  formatMinorUnits(-0) = "0.00"
  formatMinorUnits(-100) = "-1.00"
  formatMinorUnits(-10098) = "-100.98"
  formatMinorUnits(250000) = "2500.00"
  formatMinorUnits(1000000000) = "10000000.00"
  formatMinorUnits(1234567890123) = "12345678901.23"
  formatMinorUnits(9007199254740991) = "90071992547409.91"
  finance-pass total: formatMinorUnits(1634900) = "16349.00" (totalPaidOut 16349 rendered for a statement)
  format: exactly two decimals, no thousands separator, no currency symbol — -0 renders without a minus sign, large amounts stay exact (integer arithmetic)

Minor-unit conversion branch (toMinorUnits/fromMinorUnits over the finance-pass total):
  toMinorUnits(16349) = 1634900 (finance-pass totalPaidOut in integer cents)
  fromMinorUnits(1634900) = 16349 (round-trip back to totalPaidOut, no float drift)
  fromMinorUnits(1634900.5) rejected: "minor units must be an integer, got 1634900.5" (a fractional minor unit is a caller error, not a representable amount)

Minor-unit parsing branch (parseMinorUnits over the reconciliation strings):
  parseMinorUnits("12.34") = 1234
  parseMinorUnits("-0.50") = -50
  parseMinorUnits("0") = 0
  parseMinorUnits("0.00") = 0
  parseMinorUnits("12.3") = 1230
  parseMinorUnits("2500") = 250000
  parseMinorUnits("-10098.50") = -1009850
  parseMinorUnits("  12.34  ") = 1234
  parseMinorUnits("-0.00") = 0
  finance-pass total: parseMinorUnits("16349.00") = 1634900 (the same 1634900 integer cents the conversion branch computed from totalPaidOut 16349)
  quoted total: parseMinorUnits("6500.00") = 650000 (the same 650000 integer cents toMinorUnits(totalQuotedValue) computed from totalQuoted 6500)
  parseMinorUnits("12.345") rejected: invalid minor units amount: "12.345" is not a strict decimal amount (optional minus, at most 2 decimal places, no thousands separator, no scientific notation) (sub-cent precision is a caller error, not a rounded amount)
  parseMinorUnits("1,234.56") rejected: invalid minor units amount: "1,234.56" is not a strict decimal amount (optional minus, at most 2 decimal places, no thousands separator, no scientific notation) (a thousands separator is not a strict decimal amount)
  parseMinorUnits("1.2e3") rejected: invalid minor units amount: "1.2e3" is not a strict decimal amount (optional minus, at most 2 decimal places, no thousands separator, no scientific notation) (scientific notation is not a strict decimal amount)
  parse: strict decimal only — optional minus, at most 2 decimal places, no thousands separator, no scientific notation; -0.00 parses to 0, never -0

Settlement summary diff + rendering branch (summarizeTaskSettlements over the screened batch, twice):
  corrected: DEMO-087 re-drives DEMO-001's chain with payoutAmount 100 (the unquoted settlement was corrected from 10098.5 to 100.00)
  diff: {"paidTotalChanged":{"from":1634900,"to":635050},"gapChanged":{"from":-984900,"to":14950},"unquotedPaidTotalChanged":{"from":1009850,"to":10000}} (only the payout-linked fields moved — tasks, paid, quotedTotal, mismatched and unquotedPaid did not; gap is its own entry)
  rendered before (renderTaskSettlements, as recorded):
    Task settlements summary
    Tasks: 6 (paid: 4)
    Quoted total: 6500.00
    Paid total: 16349.00
    Gap: -9849.00 (overpaid)
    Mismatched payouts: 1
    Unquoted paid tasks: 2
    Unquoted paid total: 10098.50
    Amounts are integer minor units (cents).
  rendered after (renderTaskSettlements, payout corrected):
    Task settlements summary
    Tasks: 6 (paid: 4)
    Quoted total: 6500.00
    Paid total: 6350.50
    Gap: 149.50 (underpaid)
    Mismatched payouts: 1
    Unquoted paid tasks: 2
    Unquoted paid total: 100.00
    Amounts are integer minor units (cents).

Settlement summary CSV/JSON export + import branch (renderTaskSettlementsCsv/Json over the recorded summary, then parse back):
  exported CSV (renderTaskSettlementsCsv, as recorded):
    tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal
    6,4,650000,1634900,-984900,1,2,1009850
  exported JSON (renderTaskSettlementsJson, as recorded):
    {"tasks":6,"paid":4,"quotedTotal":650000,"paidTotal":1634900,"gap":-984900,"mismatched":1,"unquotedPaid":2,"unquotedPaidTotal":1009850}
  CSV round-trip: parsed back deep-equal and re-rendered byte-identical: true
  JSON round-trip: parsed back deep-equal and re-rendered byte-identical: true
  rejected CSV (header tampered): cannot parse task settlements CSV: header must be exactly "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal"

Dispatch subscription branch (sixth task, in-process fan-out):
Task DEMO-006: DRAFT
  subscribed: 1 collecting listener (notified after each audit append, in subscription order)
  listener received 3 notification(s), in dispatch order:
    notification 1: PUBLISH DRAFT -> OPEN (entry seq 1)
    notification 2: ACCEPT OPEN -> ACCEPTED (entry seq 2)
    notification 3: START_CAPTURE ACCEPTED -> CAPTURING (entry seq 3)
  notifications match the task history: true (each (event, from, to) equals the history entry with the same seq)
  unsubscribed: listenerCount 0
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  listener received after unsubscribe: 3 notification(s) (unchanged — SUBMIT produced no new notification)

Final state (subscription branch): SUBMITTED (terminal: false)

listenerCount lifecycle (subscription registry observability):
Task DEMO-043: DRAFT
  listenerCount with no subscriptions: 0
  subscribed: 2 collecting listeners (listenerCount 2)
  unsubscribed one listener (listenerCount 1)
  PUBLISH         DRAFT        -> OPEN  (researcher)
  surviving listener heard 1 notification(s): PUBLISH DRAFT -> OPEN (entry seq 1); departed listener heard 0
  unsubscribed the survivor (listenerCount 0)
  second call of the same unsubscribe is idempotent (listenerCount 0)

Final state (listenerCount branch): OPEN (listenerCount 0)

Stale-task dwell screening branch (three more tasks, dwell vs deadline):
  screened at: <timestamp> (fixed now; no wall clock)
  budgets: OPEN 604800000 ms (7 days), IN_REVIEW 432000000 ms (5 days) — dwell is now minus the last history entry's at
Task DEMO-007: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-008: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  SLA deadline (IN_REVIEW): <timestamp>
Task DEMO-009: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): none
  DEMO-007: state OPEN, entered at <timestamp>, dwell 1814400000 ms (21 days) vs OPEN budget 604800000 ms -> stale: true, overdue: false
  DEMO-008: state IN_REVIEW, entered at <timestamp>, dwell 86400000 ms (1 day) vs IN_REVIEW budget 432000000 ms -> stale: false, overdue: true
  DEMO-009: state OPEN, entered at <timestamp>, dwell 86400000 ms (1 day) vs OPEN budget 604800000 ms -> stale: false, overdue: false
  staleTasks([DEMO-007, DEMO-008, DEMO-009], budgets, <timestamp>): DEMO-007 (1 stale)
  expiredTasks([DEMO-007, DEMO-008, DEMO-009], <timestamp>): DEMO-008 (1 overdue)
  contrast: the two screens disagree on the same batch — DEMO-007 is stale but not overdue (dwell past budget, deadline still ahead), DEMO-008 is overdue but not stale (deadline passed, dwell within budget), DEMO-009 is neither
  screening is pure: no task was dispatched or mutated by either screen

Approaching-deadline screening branch (four more tasks, warning window vs deadline):
  screened at: <timestamp> (fixed now; no wall clock)
  window: (now, now + 86400000 ms] (24 hours) — lower bound exclusive, upper bound inclusive
Task DEMO-046: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-047: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-048: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-049: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
  DEMO-046: state OPEN, deadline <timestamp> -> approaching: true, overdue: false
  DEMO-047: state OPEN, deadline <timestamp> -> approaching: true, overdue: false
  DEMO-048: state OPEN, deadline <timestamp> -> approaching: false, overdue: true
  DEMO-049: state OPEN, deadline <timestamp> -> approaching: false, overdue: true
  tasksApproachingDeadline([DEMO-046, DEMO-047, DEMO-048, DEMO-049], 86400000, <timestamp>): DEMO-046, DEMO-047 (2 approaching)
  expiredTasks([DEMO-046, DEMO-047, DEMO-048, DEMO-049], <timestamp>): DEMO-048, DEMO-049 (2 overdue)
  contrast: the window's bounds decide membership — DEMO-047 lands exactly on now + 24 hours and is approaching (upper bound inclusive), DEMO-048 lands exactly on now and is overdue instead (lower bound exclusive), DEMO-049 is overdue, DEMO-046 is approaching from inside the window
  screening is pure: no task was dispatched or mutated by either screen

Next-SLA-deadline scheduler branch (seven more tasks, earliest future current-state deadline):
  screened at: <timestamp> (fixed now; no wall clock)
Task DEMO-061: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-062: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-063: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (researcher)
  ABANDON         ACCEPTED     -> ABANDONED  (researcher)
  SLA deadline (ABANDONED): <timestamp>
Task DEMO-064: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-065: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): none
Task DEMO-066: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-067: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
  DEMO-061: state OPEN, current-state deadline <timestamp> -> candidate (future deadline on the current state)
  DEMO-062: state ACCEPTED, current-state deadline none -> excluded: its <timestamp> deadline sits on OPEN, a state already left
  DEMO-063: state ABANDONED, current-state deadline <timestamp> -> excluded: terminal task (ABANDONED)
  DEMO-064: state OPEN, current-state deadline <timestamp> -> excluded: overdue (belongs to expiredTasks)
  DEMO-065: state OPEN, current-state deadline none -> excluded: no deadline on any state
  nextSlaDeadline([DEMO-061, DEMO-062, DEMO-063, DEMO-064, DEMO-065], <timestamp>): DEMO-061 @ <timestamp>
  tie-break: nextSlaDeadline([DEMO-066, DEMO-067], <timestamp>): DEMO-066 @ <timestamp> (same deadline — input order wins)
  contrast: the earliest timestamp in the batch does not win — DEMO-063's 1-hour-out deadline is terminal and DEMO-062's 3-hour-out deadline is on a left state, so the scheduler wakes for DEMO-061 at 12 hours out, and DEMO-064's past deadline stays with expiredTasks
  scheduling is pure: no task was dispatched or mutated by either call

Whole-map next-deadline scheduler branch (same five tasks, earliest future deadline anywhere in the SLA map):
  screened at: <timestamp> (fixed now; no wall clock)
  DEMO-061: state OPEN, earliest whole-map deadline <timestamp> (OPEN) -> candidate, loses on lateness (its <timestamp> OPEN deadline is not the earliest)
  DEMO-062: state ACCEPTED, earliest whole-map deadline <timestamp> (OPEN) -> winner: its <timestamp> deadline sits on OPEN, a state already left — counted here, ignored by nextSlaDeadline
  DEMO-063: state ABANDONED, earliest whole-map deadline none -> excluded: terminal task (ABANDONED)
  DEMO-064: state OPEN, earliest whole-map deadline none -> excluded: overdue (belongs to expiredTasks)
  DEMO-065: state OPEN, earliest whole-map deadline none -> excluded: no deadline on any state
  nextTaskDeadline([DEMO-061, DEMO-062, DEMO-063, DEMO-064, DEMO-065], <timestamp>): DEMO-062 (OPEN) @ <timestamp>
  contrast: nextSlaDeadline over the same batch picks DEMO-061 @ <timestamp> — the earliest deadline on a CURRENT state — while nextTaskDeadline picks DEMO-062 @ <timestamp>, because a departed-state deadline counts in the whole map and not in the current-state lens; the terminal deadline counts in neither
  planning is pure: no task was dispatched or mutated by the call

Actor-filter branch (tasksByActor over four more tasks, audit history vs state):
Task DEMO-050: DRAFT
  PUBLISH         DRAFT        -> OPEN  (moderator)
Task DEMO-051: DRAFT
  PUBLISH         DRAFT        -> OPEN  (contributor)
  ACCEPT          OPEN         -> ACCEPTED  (moderator)
Task DEMO-052: DRAFT
  PUBLISH         DRAFT        -> OPEN  (anonymous)
Task DEMO-053: DRAFT
  PUBLISH         DRAFT        -> OPEN  (moderator)
  ACCEPT          OPEN         -> ACCEPTED  (moderator)
  DEMO-050: state OPEN, actors moderator
  DEMO-051: state ACCEPTED, actors contributor, moderator
  DEMO-052: state OPEN, actors anonymous
  DEMO-053: state ACCEPTED, actors moderator
  tasksByActor([DEMO-050, DEMO-051, DEMO-052, DEMO-053], "moderator"): DEMO-050, DEMO-051, DEMO-053 (3 tasks)
  tasksByActor([DEMO-050, DEMO-051, DEMO-052, DEMO-053], "contributor"): DEMO-051 (1 task)
  contrast: tasksByState([DEMO-050, DEMO-051, DEMO-052, DEMO-053], "OPEN"): DEMO-050, DEMO-052 (2 tasks) — the two slices are orthogonal: DEMO-052 is OPEN but anonymous so no actor filter claims it, DEMO-051 and DEMO-053 are ACCEPTED yet moderator-touched, and DEMO-053 matches once despite two moderator entries
  filtering is pure: no task was dispatched or mutated by either filter

Event-filter branch (tasksByEvent over four more tasks, audit history vs state):
Task DEMO-086: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  DISPUTE         REJECTED     -> DISPUTED  (contributor)
Task DEMO-087: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
Task DEMO-088: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  EXPIRE          OPEN         -> EXPIRED  (system)
Task DEMO-089: DRAFT
  DEMO-086: state DISPUTED, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT, DISPUTE
  DEMO-087: state CAPTURING, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT, RESUBMIT
  DEMO-088: state EXPIRED, events PUBLISH, EXPIRE
  DEMO-089: state DRAFT, events none
  tasksByEvent([DEMO-086, DEMO-087, DEMO-088, DEMO-089], "DISPUTE"): DEMO-086 (1 task)
  tasksByEvent([DEMO-086, DEMO-087, DEMO-088, DEMO-089], "RESUBMIT"): DEMO-087 (1 task)
  tasksByEvent([DEMO-086, DEMO-087, DEMO-088, DEMO-089], "EXPIRE"): DEMO-088 (1 task)
  contrast: the event slice cuts across states — DEMO-086 is DISPUTED, DEMO-087 is CAPTURING after its second resubmit, DEMO-088 is EXPIRED, and DEMO-089 has no history, so no state filter could reproduce any of the three slices
  filtering is pure: no task was dispatched or mutated by any filter

Payout-reference reverse-lookup branch (tasksByPayoutRef over six more tasks, settlement evidence vs request):
Task DEMO-077: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-078: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-079: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-080: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-081: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  DEMO-077: state PAID, PAYOUT_COMPLETE payoutRef xfer-88f2
  DEMO-078: state PAID, PAYOUT_COMPLETE payoutRef xfer-88f2
  DEMO-079: state PAID, PAYOUT_COMPLETE payoutRef xfer-99g3
  DEMO-080: state PAID, PAYOUT_COMPLETE payoutRef none
  DEMO-081: state PAYOUT_PENDING, PAYOUT_COMPLETE payoutRef none (REQUEST_PAYOUT names xfer-88f2, but the request is not the settlement)
  DEMO-082: state DRAFT, PAYOUT_COMPLETE payoutRef none (no history at all)
  tasksByPayoutRef([DEMO-077, DEMO-078, DEMO-079, DEMO-080, DEMO-081, DEMO-082], "xfer-88f2"): DEMO-077, DEMO-078 (2 tasks)
  tasksByPayoutRef([DEMO-077, DEMO-078, DEMO-079, DEMO-080, DEMO-081, DEMO-082], "xfer-99g3"): DEMO-079 (1 task)
  contrast: only a PAYOUT_COMPLETE entry counts — DEMO-080 settled ref-less, DEMO-081 only names xfer-88f2 on its REQUEST_PAYOUT, and DEMO-082 has no history, so none of the three matches either lookup
  reverse lookup is pure: no task was dispatched or mutated by either call

Combined-filter branch (tasksByFilters over six more tasks, one pass, all four axes):
Task DEMO-090: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
Task DEMO-091: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  DISPUTE         REJECTED     -> DISPUTED  (moderator)
Task DEMO-092: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  DISPUTE         REJECTED     -> DISPUTED  (moderator)
  ARBITRATE_REJECT DISPUTED     -> REJECTED  (moderator)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
Task DEMO-093: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-094: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-095: DRAFT
  DEMO-090: state IN_REVIEW, actors researcher, contributor, reviewer, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW
  DEMO-091: state DISPUTED, actors researcher, contributor, reviewer, moderator, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT, DISPUTE
  DEMO-092: state IN_REVIEW, actors researcher, contributor, reviewer, moderator, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT, DISPUTE, ARBITRATE_REJECT, RESUBMIT
  DEMO-093: state PAID, actors researcher, contributor, reviewer, system, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, APPROVE, REQUEST_PAYOUT, PAYOUT_COMPLETE
  DEMO-094: state PAID, actors researcher, contributor, reviewer, system, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, APPROVE, REQUEST_PAYOUT, PAYOUT_COMPLETE
  DEMO-095: state DRAFT, actors none, events none
  tasksByFilters([DEMO-090, DEMO-091, DEMO-092, DEMO-093, DEMO-094, DEMO-095], { state: "IN_REVIEW", actor: "reviewer", event: "REJECT" }): DEMO-092 (1 task)
  tasksByFilters([DEMO-090, DEMO-091, DEMO-092, DEMO-093, DEMO-094, DEMO-095], { state: "IN_REVIEW", actor: "reviewer" }): DEMO-090, DEMO-092 (2 tasks)
  contrast: each condition narrows the slice — DEMO-090 is IN_REVIEW and reviewer-touched but was never rejected, DEMO-091 was rejected by the reviewer yet sits DISPUTED, DEMO-093 and DEMO-094 are PAID, and DEMO-095 has no history, so only DEMO-092 survives all three conditions; dropping the REJECT condition widens the hit list to DEMO-090 and DEMO-092
  filtering is pure: no task was dispatched or mutated by either call

State visit budget branch (maxVisitsByState caps re-entries into a state — the budget counts total visits, not re-entries):
Task DEMO-083: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  CAPTURING visits: 2 of 2 used (demo sets maxVisitsByState: { CAPTURING: 2 }; the first pass spent 1, this RESUBMIT round spent the second)
  second RESUBMIT -> rejected: "state visit budget exhausted: CAPTURING already visited 2 of 2 times"; state after rejection: REJECTED, history entries: 10 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)
Task DEMO-084: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  default task DEMO-084 (no maxVisitsByState — the library default is unlimited): 2 RESUBMIT rounds both pass, state REJECTED, history entries: 14

Budget-remaining read-only API branch (remainingResubmits / remainingDisputes / remainingVisits(state) — the read side of the three budgets):
Task DEMO-100: DRAFT
  remaining at construction: resubmits 1, disputes 1, CAPTURING visits 2 (budgets: maxResubmits 1, maxDisputes 1, maxVisitsByState { CAPTURING: 2 })
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  remaining in REJECTED: resubmits 1, disputes 1, CAPTURING visits 1 (the first pass spent 1 of the 2 CAPTURING visits)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  remaining after one RESUBMIT round: resubmits 0, disputes 1, CAPTURING visits 0 (CAPTURING visits used: 2 of 2 — the same numbers the visit-budget rejection above names)
  second RESUBMIT -> rejected: "resubmit budget exhausted: 1 of 1 RESUBMITs already used"; state after rejection: REJECTED, history entries: 10 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)
  DISPUTE         REJECTED     -> DISPUTED  (contributor)
  ARBITRATE_REJECT DISPUTED     -> REJECTED  (moderator)
  remaining after one DISPUTE round: resubmits 0, disputes 0, CAPTURING visits 0 (appeal rejected — back in REJECTED, the other two budgets untouched)
  second DISPUTE -> rejected: "dispute budget exhausted: 1 of 1 DISPUTEs already used"; state after rejection: REJECTED, history entries: 12 (nothing was appended)
Task DEMO-101: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  default task DEMO-101 (no maxResubmits / maxDisputes / maxVisitsByState — the library defaults are unlimited): remaining resubmits Infinity, disputes Infinity, CAPTURING visits Infinity

Budget-used read-only API branch (resubmitCount / disputeCount / visitCount(state) — the used side of the three budgets):
Task DEMO-102: DRAFT
  used at construction: resubmits 0, disputes 0, CAPTURING visits 0 (budgets: maxResubmits 1, maxDisputes 1, maxVisitsByState { CAPTURING: 2 })
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  used in REJECTED: resubmits 0, disputes 0, CAPTURING visits 1 (the first pass spent 1 of the 2 CAPTURING visits — remaining reads 1 / 1 / 1, so used + remaining = budget on all three)
  RESUBMIT        REJECTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  used after one RESUBMIT round: resubmits 1, disputes 0, CAPTURING visits 2 (used 1 + remaining 0 = budget 1; disputes 0 + remaining 1 = budget 1; CAPTURING visits used 2 + remaining 0 = budget 2)
  DISPUTE         REJECTED     -> DISPUTED  (contributor)
  ARBITRATE_REJECT DISPUTED     -> REJECTED  (moderator)
  used after one DISPUTE round: resubmits 1, disputes 1, CAPTURING visits 2 (the dispute count stepped — the other two are untouched; remaining reads 0 / 0 / 0)
Task DEMO-103: DRAFT
  used at construction: resubmits 0, disputes 0, CAPTURING visits 0 (no maxResubmits / maxDisputes / maxVisitsByState — the library defaults are unlimited)
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  default task DEMO-103 (no budget configured): used resubmits 0, disputes 0, CAPTURING visits 1 (unlimited is not uncounted — the visit counter still steps; remaining reads Infinity for all three)

Stale-task batch execution branch (actOnStaleTasks over four more tasks):
  executed at: <timestamp> (fixed now; no wall clock)
  budgets: ACCEPTED 604800000 ms (7 days), CAPTURING 604800000 ms (7 days), SUBMITTED 604800000 ms (7 days) — action dispatches ABANDON with the fixed execution instant as its audit timestamp
Task DEMO-010: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
Task DEMO-011: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
Task DEMO-012: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
Task DEMO-013: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  DEMO-010: acted=false error="invalid transition: ABANDON from SUBMITTED" -> state SUBMITTED (left untouched — the failure is isolated)
  DEMO-011: acted=true -> state ABANDONED (ABANDON dispatched; the batch kept going)
  DEMO-012: acted=true -> state ABANDONED (ABANDON dispatched; the batch kept going)
  DEMO-013: not stale at the fixed now (dwell 86400000 ms (1 day) within the ACCEPTED budget) -> no result entry, untouched in ACCEPTED
  execution: 3 attempted, 2 acted, 1 failed — one unactionable stale task never blocks the rest of the batch

SLA watchdog batch execution branch (expireOverdueTasks over a rebuilt SLA batch):
  executed at: <timestamp> (the SLA branch's fixed screening now, reused; no new screening instant)
  rebuilt batch: the executor mutates its inputs and the original SLA tasks are already settled, so the batch is rebuilt fresh from the same fixed literals (DEMO-014 mirrors DEMO-002's setup exactly)
Task DEMO-014: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  SLA deadline (ACCEPTED): <timestamp>
Task DEMO-015: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-016: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  SLA deadline (ACCEPTED): <timestamp>
  expiredTasks([DEMO-014, DEMO-015, DEMO-016], <timestamp>): DEMO-014, DEMO-015 (2 overdue)
  DEMO-014: expired=true -> state EXPIRED (EXPIRE dispatched by the executor)
  DEMO-015: expired=true -> state EXPIRED (EXPIRE dispatched by the executor)
  expireOverdueTasks audit entries (result.entry — the EXPIRE audit record, cited without re-reading task.history):
  DEMO-014: entry seq 3 EXPIRE ACCEPTED -> EXPIRED at <timestamp> — matches DEMO-014 history last entry
  DEMO-015: entry seq 2 EXPIRE OPEN -> EXPIRED at <timestamp> — matches DEMO-015 history last entry
  DEMO-016: not overdue at the fixed now (deadline <timestamp> still ahead) -> no result entry, untouched in ACCEPTED
  screening vs execution: expiredTasks subset [DEMO-014, DEMO-015] == expireOverdueTasks acted set [DEMO-014, DEMO-015]: true (same tasks, same batch order)
  execution: 2 attempted, 2 expired, 0 failed — the not-yet-overdue task was never attempted

Stuck-task screening branch (stuckTasks partitions the overdue set):
  screened at: <timestamp> (the SLA branch's fixed screening now, reused; no new screening instant)
Task DEMO-108: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  REJECT          IN_REVIEW    -> REJECTED  (reviewer)
  SLA deadline (REJECTED): <timestamp>
Task DEMO-109: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  SLA deadline (OPEN): <timestamp>
Task DEMO-110: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  SLA deadline (ACCEPTED): <timestamp>
  expiredTasks([DEMO-108, DEMO-109, DEMO-110], <timestamp>): DEMO-108, DEMO-109 (2 overdue)
  stuckTasks([DEMO-108, DEMO-109, DEMO-110], <timestamp>): DEMO-108 (1 stuck)
  expirable overdue: DEMO-109 (1) — overdue minus stuck, the tasks the watchdog can expire
  partition: stuck [DEMO-108] + expirable [DEMO-109] == overdue [DEMO-108, DEMO-109]: true (no overlap, no omission — every overdue task is in exactly one side)
  DEMO-110: not overdue at the fixed now (deadline <timestamp> still ahead) -> selected by neither, untouched in ACCEPTED
  routing: stuck [DEMO-108] -> a human decision; expirable [DEMO-109] -> the watchdog's next expiry round

Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):
  historyToNdjson(DEMO-001): 12 lines (one JSON entry per line, trailing newline)
  {"seq":1,"event":"PUBLISH","from":"DRAFT","to":"OPEN","at":"<timestamp>","actor":"system","note":"Researcher publishes the data-collection task","prevHash":"GENESIS","hash":"<hash>"}
  {"seq":2,"event":"ACCEPT","from":"OPEN","to":"ACCEPTED","at":"<timestamp>","actor":"contributor","note":"Contributor picks up the task","prevHash":"<hash>","hash":"<hash>"}
  {"seq":3,"event":"START_CAPTURE","from":"ACCEPTED","to":"CAPTURING","at":"<timestamp>","actor":"contributor","note":"Data capture begins","prevHash":"<hash>","hash":"<hash>"}
  {"seq":4,"event":"SUBMIT","from":"CAPTURING","to":"SUBMITTED","at":"<timestamp>","actor":"contributor","note":"Batch uploaded for QA","prevHash":"<hash>","hash":"<hash>"}
  {"seq":5,"event":"BEGIN_REVIEW","from":"SUBMITTED","to":"IN_REVIEW","at":"<timestamp>","actor":"reviewer","note":"QA specialist starts review","prevHash":"<hash>","hash":"<hash>"}
  {"seq":6,"event":"REJECT","from":"IN_REVIEW","to":"REJECTED","at":"<timestamp>","actor":"reviewer","note":"Sample fails QA: gaps in the capture","prevHash":"<hash>","hash":"<hash>"}
  {"seq":7,"event":"RESUBMIT","from":"REJECTED","to":"CAPTURING","at":"<timestamp>","actor":"contributor","note":"Contributor fixes the batch and resubmits (uses 1 of the demo's 2 allowed RESUBMITs)","prevHash":"<hash>","hash":"<hash>"}
  {"seq":8,"event":"SUBMIT","from":"CAPTURING","to":"SUBMITTED","at":"<timestamp>","actor":"contributor","note":"Revised batch uploaded for QA","prevHash":"<hash>","hash":"<hash>"}
  {"seq":9,"event":"BEGIN_REVIEW","from":"SUBMITTED","to":"IN_REVIEW","at":"<timestamp>","actor":"reviewer","note":"QA specialist re-reviews the revised batch","prevHash":"<hash>","hash":"<hash>"}
  {"seq":10,"event":"APPROVE","from":"IN_REVIEW","to":"APPROVED","at":"<timestamp>","actor":"reviewer","note":"Revised sample passes QA","prevHash":"<hash>","hash":"<hash>"}
  {"seq":11,"event":"REQUEST_PAYOUT","from":"APPROVED","to":"PAYOUT_PENDING","at":"<timestamp>","actor":"contributor","note":"Contributor requests payout","prevHash":"<hash>","hash":"<hash>"}
  {"seq":12,"event":"PAYOUT_COMPLETE","from":"PAYOUT_PENDING","to":"PAID","at":"<timestamp>","actor":"system","note":"Finance settles the payout","payoutRef":"xfer-88f2","payoutAmount":10098.5,"prevHash":"<hash>","hash":"<hash>"}
  historyFromNdjson: 12 entries parsed back
  TaskLifecycle.fromHistory(DEMO-001, entries): state PAID, 12 history entries
  replay matches the original (state + full history): true — last entry seq 12 PAYOUT_COMPLETE PAYOUT_PENDING -> PAID
  replay(parsedEntries): pure function derives final state PAID — matches task.state (PAID) and fromHistory state (PAID): true
  replay([]): empty history replays to the DRAFT sentinel (no events yet)

Time travel (stateAt over DEMO-099: PUBLISH -> ACCEPT -> START_CAPTURE at fixed 10:00 / 11:00 / 12:00):
  DEMO-099: PUBLISH at <timestamp>, ACCEPT at <timestamp>, START_CAPTURE at <timestamp> — final state CAPTURING, history 3
  stateAt(<timestamp>): DRAFT — before the first entry, the task had not moved yet
  stateAt(<timestamp>): OPEN — exactly on the PUBLISH timestamp (the boundary is inclusive)
  stateAt(<timestamp>): ACCEPTED — between ACCEPT (11:00) and START_CAPTURE (12:00)
  stateAt(<timestamp>): CAPTURING — exactly on the START_CAPTURE timestamp
  stateAt(<timestamp>): CAPTURING — after the last entry, the final state holds
  stateAtFromHistory(history, <timestamp>): CAPTURING — the module-level query over the raw log agrees, no instance needed
  stateAt("not-a-date"): invalid stateAt time: expected a canonical ISO-8601 string or a valid Date, got not-a-date (an unparseable query time fails closed before any history is read)

Allowed events by state (allowedEvents over all 14 states):
  DRAFT           -> PUBLISH
  OPEN            -> ACCEPT, EXPIRE
  ACCEPTED        -> START_CAPTURE, ABANDON, EXPIRE
  CAPTURING       -> SUBMIT, ABANDON, EXPIRE
  SUBMITTED       -> BEGIN_REVIEW, EXPIRE
  IN_REVIEW       -> APPROVE, REJECT, EXPIRE
  APPROVED        -> REQUEST_PAYOUT, EXPIRE
  PAYOUT_PENDING  -> PAYOUT_COMPLETE, PARTIAL_PAYOUT, EXPIRE
  PAID            -> (none — terminal)
  REJECTED        -> DISPUTE, RESUBMIT
  DISPUTED        -> ARBITRATE_APPROVE, ARBITRATE_REJECT, ARBITRATE_SPLIT
  SPLIT_SETTLED   -> (none — terminal)
  ABANDONED       -> (none — terminal)
  EXPIRED         -> (none — terminal)
  main task DEMO-001 (PAID): allowedEvents -> (none) — a terminal task offers no further events, so a task-list UI renders no actions for it

Standalone history parsing (parseHistory on a fixed external history):
  source: fixed JSON text with 5 hashless entries (the PUBLISH..BEGIN_REVIEW chain that opens DEMO-001, fixed timestamps; no TaskLifecycle instance involved)
  entry seq 1: PUBLISH DRAFT -> OPEN (actor system, at <timestamp>)
  entry seq 2: ACCEPT OPEN -> ACCEPTED (actor contributor, at <timestamp>)
  entry seq 3: START_CAPTURE ACCEPTED -> CAPTURING (actor contributor, at <timestamp>)
  entry seq 4: SUBMIT CAPTURING -> SUBMITTED (actor contributor, at <timestamp>)
  entry seq 5: BEGIN_REVIEW SUBMITTED -> IN_REVIEW (actor reviewer, at <timestamp>)
  parsed: 5 entries, final state IN_REVIEW (last entry seq 5 BEGIN_REVIEW SUBMITTED -> IN_REVIEW)
  matches DEMO-001 prefix: true (the parsed seq/event/from/to chain equals the main task history's first 5 entries)
  invalid copy: parseHistory FAILED — invalid history: entry[2]: from OPEN does not continue previous to ACCEPTED (a broken chain is rejected and the original parse is untouched)

Transition table JSON export (transitionTableJson for front-end / docs tooling):
  transitionTableJson(): 24 edges as canonical JSON (2-space indent, trailing newline; parsed back: 24 edges)
  first edge (index 0): DRAFT --PUBLISH--> OPEN
  payout edge (index 16): PAYOUT_PENDING --PAYOUT_COMPLETE--> PAID
  last edge (index 23): DISPUTED --ARBITRATE_SPLIT--> SPLIT_SETTLED
  key order per edge: from, event, to on every edge: true (the canonical field order a consumer can rely on)

State diagram generation (stateDiagram from the transition table):
  stateDiagram(): 29 lines, 24 edges (generated from transitionTable() — the Mermaid block the README embeds verbatim)
  first line: \`\`\`mermaid
  second line: stateDiagram-v2
  initial transition (line 4): [*] --> DRAFT
  first edge (line 5): DRAFT --> OPEN : PUBLISH
  last edge (line 28): DISPUTED --> SPLIT_SETTLED : ARBITRATE_SPLIT
  last line: \`\`\`

README diagram sync check (readmeDiagramInSync on this repo's README):
  readmeDiagramInSync(): true (README.md embeds the exact stateDiagram() block generated above — no diagram drift)
  checked file: README.md (this repo only — the sole file read by the check; no network, no wall clock)
  CLI equivalent: node dist/src/diagram.js --check (exit 0 in sync, exit 1 on drift — the same check test/diagram.test.ts runs)

JSON snapshot round-trip (toJSON/fromJSON on the main task):
  toJSON(): snapshot v1 for DEMO-001 — state PAID, 12 history entries, maxResubmits 2 stored (the finite budget travels in the envelope; the used count is derived from the history, never stored)
  serialized: 3838 bytes (JSON.stringify of the snapshot — the detached plain-JSON form a document store persists)
  TaskLifecycle.fromJSON(parsed snapshot): state PAID, 12 history entries — state and full history match the original: true (entry for entry, hashes included)
  RESUBMIT budget: 1 of 2 used before and after the round-trip (derived from the history on both sides)
  fixed point: re-exporting the restored task yields the identical snapshot content (3838 bytes; fromJSON normalizes history-entry key order — values and hashes unchanged) — a second round-trip changes nothing

Single-task payout reconciliation detail (payoutMismatch on the screened tasks):
  DEMO-005: payoutMismatch -> quoted 4000, paid 3750.5, delta -249.5 (underpaid by 249.5 — the batch screen's one mismatched hit, opened up per task)
  DEMO-004: payoutMismatch -> undefined (quoted 2500, paid 2500 — settled exactly as quoted, so there is no mismatch to report)
  reading the detail: delta = paid - quoted, rounded to cents — negative is an underpayment, positive an overpayment (the per-task follow-up finance runs after mismatchedPayouts flags a task)

Snapshot version envelope (SNAPSHOT_VERSION on the main task snapshot):
  toJSON(): snapshot v is 1 — equals SNAPSHOT_VERSION 1 (the current snapshot schema version written on every export)
  future version: TaskLifecycle.fromJSON(snapshot with v: 2) rejected — invalid snapshot: unsupported snapshot version 2 (a future format is refused, not silently misread)
  original snapshot: TaskLifecycle.fromJSON(snapshot with v: 1) still restores DEMO-001 in state PAID (the rejection touched only the detached copy)

Note length limit (MAX_NOTE_LENGTH on dispatch notes):
  limit: MAX_NOTE_LENGTH is 32768 characters (a note is written verbatim into the append-only audit history, so an oversized note would permanently inflate every export)
  at the limit: dispatch PUBLISH with a 32768-character note succeeded — DEMO-017 in state OPEN, history 1 entry, stored note length 32768 (the note itself is not printed, only its length)
  over the limit: dispatch ACCEPT with a 32769-character note rejected — invalid dispatch options: note must be at most 32768 characters, got 32769 (rejected before anything mutates)
  after the rejection: DEMO-017 still in state OPEN with 1 history entry (the oversized dispatch left no trace — no state change, no history entry, no seq gap)

Standalone overdue judgement (isOverdue on fixed tasks):
  before the deadline: DEMO-018 (ACCEPTED, deadline <timestamp>) at <timestamp> -> isOverdue: false (the deadline has not yet been reached)
  exactly at the deadline: DEMO-018 at <timestamp> -> isOverdue: true (the boundary is inclusive — now >= deadline)
  after the deadline: DEMO-018 at <timestamp> -> isOverdue: true (past the deadline and still non-terminal)
  no deadline set: DEMO-019 (ACCEPTED, no SLA deadline) at <timestamp> -> isOverdue: false (a task with no deadline is never overdue)
  terminal state: DEMO-020 (ABANDONED, deadline <timestamp>) at <timestamp> -> isOverdue: false (a finished task is no longer overdue, even past its deadline)

Terminal-state judgement (isTerminal over all 14 states):
  DRAFT           -> isTerminal: false (1 outgoing edge in transitionTable())
  OPEN            -> isTerminal: false (2 outgoing edges in transitionTable())
  ACCEPTED        -> isTerminal: false (3 outgoing edges in transitionTable())
  CAPTURING       -> isTerminal: false (3 outgoing edges in transitionTable())
  SUBMITTED       -> isTerminal: false (2 outgoing edges in transitionTable())
  IN_REVIEW       -> isTerminal: false (3 outgoing edges in transitionTable())
  APPROVED        -> isTerminal: false (2 outgoing edges in transitionTable())
  PAYOUT_PENDING  -> isTerminal: false (3 outgoing edges in transitionTable())
  PAID            -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())
  REJECTED        -> isTerminal: false (2 outgoing edges in transitionTable())
  DISPUTED        -> isTerminal: false (3 outgoing edges in transitionTable())
  SPLIT_SETTLED   -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())
  ABANDONED       -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())
  EXPIRED         -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())
  terminal states: PAID, SPLIT_SETTLED, ABANDONED, EXPIRED (4 of 14 states)
  cross-check: the isTerminal set equals the transition table's no-outgoing-edge set (PAID, SPLIT_SETTLED, ABANDONED, EXPIRED): true (every terminal state has no outgoing edges, and every state with no outgoing edges is terminal)
  main task DEMO-001 (PAID): isTerminal: true (the standalone function and the instance getter agree — a finished task offers no further events)

SLA deadline clearing (clearSlaDeadline on a fixed task):
  before clearing: DEMO-021 (ACCEPTED, ACCEPTED deadline <timestamp>) at <timestamp> -> isOverdue: true (past its ACCEPTED deadline; CAPTURING and SUBMITTED also carry deadlines)
  clear one state: clearSlaDeadline("ACCEPTED") -> getSlaDeadline("ACCEPTED"): undefined, isOverdue at the same instant: false (a renegotiated or cancelled deadline no longer makes the task overdue)
  other states untouched: getSlaDeadline("CAPTURING"): <timestamp>, getSlaDeadline("SUBMITTED"): <timestamp> (clearing one state leaves the other states' deadlines in place)
  clear all states: clearSlaDeadline() with no argument -> getSlaDeadline("ACCEPTED"): undefined, getSlaDeadline("CAPTURING"): undefined, getSlaDeadline("SUBMITTED"): undefined (every state's deadline is cleared)

Single-target payout webhook delivery (deliverPayoutWebhook to 1 endpoint, fake fetch — no real network):
  endpoint: https://payouts.example.com/hooks/payout (the main task's signed payout webhook, delivered on its own — no fan-out)
  delivery: ok attempts=2 status=200 (the first attempt answered 500 and the retry succeeded; a 429 Retry-After hint would have set that retry's delay, clamped to maxRetryDelayMs — the 500 fell back to exponential backoff, here backoffMs 0 with a no-op sleep, so nothing really waited)
  wire check: 2 POSTs captured with byte-identical bodies: true (a retry re-POSTs the same signed body under the same eventId, so a receiver deduplicates it)
  signature check: verifyPayoutWebhook over the captured wire body: true (the X-Hub-Signature-256 header captured on the wire verifies under the demo secret)

Subscribe onError error routing (a throwing listener routed to onError):
  listener: DEMO-022 carries 1 listener that throws Error("demo listener failure") on every notification, subscribed with a collecting onError hook
  routed errors: onError received 3 report(s); first report: event=PUBLISH from=DRAFT to=OPEN error="demo listener failure" (the dispatch context handed to the hook)
  dispatch unaffected: all 3 dispatches returned normally (OPEN, ACCEPTED, CAPTURING) and the audit history holds all 3 entries — a failing listener is isolated, never breaking dispatch
  final state: CAPTURING (terminal: false)

Payout dedupe snapshot persistence (PayoutEventDedupe exportSnapshot / restore across a restart):
  source dedupe (fixed clock <timestamp>, TTL 60000 ms): eventId evt_demo_payout_001 — checkAndRecord: false (new event), again: true (duplicate); eventId evt_demo_payout_002 — checkAndRecord: false (new event), again: true (duplicate)
  exportSnapshot(): v 1, 2 entries — only the version and entry count are printed, never the full entries (persist the JSON before shutdown)
  after JSON round-trip + PayoutEventDedupe.restore(): stats size 2, hits 0, misses 0, evictions 0 — counters restart at zero, the recorded ids do not
  restored dedupe: eventId evt_demo_payout_001 — checkAndRecord: true (duplicate — the restart did not reopen the dedupe window); eventId evt_demo_payout_002 — checkAndRecord: true (duplicate); eventId evt_demo_payout_003 — checkAndRecord: false (new event, recorded)
  tampered snapshot rejected: a detached copy with v changed to 2 throws "PayoutEventDedupe: invalid snapshot: unsupported snapshot version 2 (expected 1)" — a corrupt snapshot fails loudly at startup instead of silently disabling deduplication

Payout dedupe signed snapshot (PayoutEventDedupe exportSignedSnapshot / restoreSignedSnapshot across a restart):
  source dedupe (fixed clock <timestamp>, TTL 60000 ms): eventId evt_demo_signed_001 — checkAndRecord: false (new event), again: true (duplicate); eventId evt_demo_signed_002 — checkAndRecord: false (new event), again: true (duplicate)
  exportSignedSnapshot(): v 1, mac 70fe5facb48f6505… (64 lowercase hex chars, HMAC-SHA256 over the canonical snapshot under the demo secret — the secret is never printed or persisted), 2 entries
  tampered envelope rejected: one byte changed in the first entry's seenAtMs (1774515600000 -> 1774515600001) throws "PayoutEventDedupe: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong" — a rewritten entry fails before any snapshot parsing
  after JSON round-trip + PayoutEventDedupe.restoreSignedSnapshot(): stats size 2, hits 0, misses 0, evictions 0 — counters restart at zero, the recorded ids do not
  restored dedupe: has(evt_demo_signed_001): true, has(evt_demo_signed_002): true, has(evt_demo_signed_003): false — probes record nothing, stats still size 2, hits 0, misses 0, evictions 0
  restored dedupe: eventId evt_demo_signed_001 — checkAndRecord: true (duplicate — the signed restore did not reopen the dedupe window); eventId evt_demo_signed_002 — checkAndRecord: true (duplicate); eventId evt_demo_signed_003 — checkAndRecord: false (new event, recorded)

Payout dedupe stats observability (PayoutEventDedupe.stats() counters over a pinned script):
  dedupe (fixed clock <timestamp>, TTL 60000 ms, maxEntries 3): initial stats size 0, hits 0, misses 0, evictions 0 — no delivery seen yet
  eventId evt_demo_stats_001 — checkAndRecord: false (new event) -> stats size 1, hits 0, misses 1, evictions 0; again: true (duplicate) -> stats size 1, hits 1, misses 1, evictions 0
  eventId evt_demo_stats_002 — checkAndRecord: false (new event) -> stats size 2, hits 1, misses 2, evictions 0; eventId evt_demo_stats_003 — checkAndRecord: false (new event) -> stats size 3, hits 1, misses 3, evictions 0 (store full)
  eventId evt_demo_stats_004 — checkAndRecord: false (new event, evicts least recently seen evt_demo_stats_001) -> stats size 3, hits 1, misses 4, evictions 1
  detached copy: mutating a returned stats() object (hits set to 999) leaves the store's stats unchanged at size 3, hits 1, misses 4, evictions 1 — the snapshot is a copy, not a live view

Payout dedupe clear reset (PayoutEventDedupe.clear() drops every id and zeroes the counters):
  dedupe (fixed clock <timestamp>, TTL 60000 ms): eventId evt_demo_clear_001 — checkAndRecord: false (new event); again: true (duplicate) -> stats size 1, hits 1, misses 1, evictions 0
  clear(): size 0, stats size 0, hits 0, misses 0, evictions 0 — every recorded id dropped and every counter reset in one call (the explicit reset for key rotation, test isolation, or a deliberate window reset)
  same eventId after clear — checkAndRecord: false (new event again — the clear forgot it, no TTL wait needed) -> stats size 1, hits 0, misses 1, evictions 0 (counters re-accumulate from zero)

Payout webhook 429 Retry-After delivery (deliverPayoutWebhook waits the clamped hint before retrying, fake fetch + recording fake sleep — no real network, no real wait):
  endpoint: https://payouts.example.com/hooks/payout (the main task's signed payout webhook, delivered on its own — no fan-out)
  first answer: 429 with Retry-After: 30 (parsed hint 30000 ms, clamped to maxRetryDelayMs 5000) -> recorded sleep: [5000] ms (the recording sleepImpl received exactly the clamped hint — exponential backoff, here backoffMs 100, never ran, and nothing really waited)
  delivery: ok attempts=2 status=200 (the retry after the clamped wait succeeded)
  wire check: 2 POSTs captured with byte-identical bodies: true (a retry re-POSTs the same signed body under the same eventId, so a receiver deduplicates it); signature check: verifyPayoutWebhook over the captured wire body: true (the X-Hub-Signature-256 header captured on the wire verifies under the demo secret)

Payout webhook secret rotation (verifyPayoutWebhook with { secrets: [new, old] } accepts either secret during the rotation window):
  notifications (main task DEMO-001, fixed signing time <timestamp>): eventId evt_demo_rotation_new signed with the new secret; eventId evt_demo_rotation_old signed with the old secret — the secrets themselves are never printed
  rotation window { secrets: [new, old] }: new-signed verifies: true; old-signed verifies: true (in-flight notifications signed before the rotation still pass, and new-signed ones pass as soon as the new secret is listed — any one matching secret authenticates)
  window edges fail closed: new-signed under the old secret alone: false (a receiver that has not adopted the new secret yet rejects it); both under an unrelated secret list: false, false (no listed secret matches, so verification fails closed as false — never a throw, never a pass)
  configuration guard: passing the positional secret together with { secrets: [...] } throws "cannot verify payout webhook: pass either 'secret' or 'secrets', not both" (the two shapes are mutually exclusive, so a misconfigured receiver fails loudly instead of silently picking one)

Payout webhook AbortSignal abort (deliverPayoutWebhook honours an external AbortSignal, fake fetch + hanging fake sleep — no real network, no real wait):
  endpoint: https://payouts.example.com/hooks/payout (the main task's signed payout webhook, delivered on its own — no fan-out)
  pre-aborted signal: delivery ok=false attempts=0 error="payout webhook delivery aborted"; fetch calls: 0 (the caller asked to stop before the delivery started, so no request was made and the abort is reported, not thrown)
  abort during the backoff wait: first answer 500 -> backoff sleep [30000] ms entered, signal aborted inside the sleep; delivery ok=false attempts=1 status=500 error="payout webhook delivery aborted"; fetch calls: 1 (no second attempt was started — the pending wait was cut short, nothing really waited)

Payout webhook freshness window (verifyPayoutWebhook with { maxAgeMs } rejects a validly signed but stale notification):
  notification (main task DEMO-001, fixed signing time <timestamp>): eventId evt_demo_freshness signed with the demo secret; freshness window maxAgeMs 3600000 ms (1 hour) — the secret itself is never printed
  inside the window: receiver now <timestamp> (30 minutes after signing) with maxAgeMs 3600000 -> verifies: true; boundary: receiver now <timestamp> (exactly maxAgeMs after signing) -> verifies: true (the boundary is inclusive — only now - at > maxAgeMs fails)
  stale replay fails closed: receiver now <timestamp> (2 hours after signing, same body and signature) -> verifies: false (the signature alone still verifies: true — only the freshness gate rejects it, bounding replays of a legitimately signed old notification)
  future skew fails closed: receiver now <timestamp> (the payload at lies 2 hours ahead of the receiver) with maxFutureSkewMs 3600000 -> verifies: false (a sender clock set too far ahead gains no unbounded replay window — maxAgeMs alone never bounds the future direction)

Payout webhook event-id gate (verifyPayoutWebhook with { requireEventId: true } rejects a validly signed notification that carries no eventId):
  keyed notification (main task DEMO-001, fixed signing time <timestamp>): eventId evt_demo_require_event_id signed with the demo secret; the keyless copy drops eventId and is signed over its own bytes — the secret itself is never printed
  with the gate: keyed verifies: true; keyless verifies: false (fail-closed — a signed-but-keyless notification would leave a receiver that deduplicates on eventId with no key, silently defeating replay detection)
  without the gate (legacy default): keyed verifies: true; keyless verifies: true (the gate is opt-in — a keyless payload still verifies on its signature alone)

Payout webhook strict verification (verifyPayoutWebhookStrict applies all three gates by default — 5-minute maxAgeMs, 60-second maxFutureSkewMs, requireEventId):
  notification (main task DEMO-001, fixed signing time <timestamp>): eventId evt_demo_strict_webhook signed with the demo secret; strict defaults: maxAgeMs STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS = 300000 ms (5 minutes), maxFutureSkewMs STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS = 60000 ms (60 seconds), requireEventId true — the secret itself is never printed
  fresh: receiver now <timestamp> (1 minute after signing) -> verifies: true; stale replay fails closed: receiver now <timestamp> (10 minutes after signing, same body and signature) -> verifies: false (the signature alone still verifies: true — only the strict age gate rejects it, so a captured webhook cannot be replayed past the 5-minute window)
  max-age boundary: receiver now <timestamp> (exactly STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS after signing) -> verifies: true (inclusive); receiver now <timestamp> (1 ms past the boundary, same body and signature) -> verifies: false (only the strict max-age gate rejects it — the signature alone still verifies: true)
  future-skew boundary: receiver now <timestamp> (payload 30 seconds ahead, inside STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS) -> verifies: true; receiver now <timestamp> (payload exactly STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS ahead) -> verifies: true (inclusive); receiver now <timestamp> (1 ms past the boundary, same body and signature) -> verifies: false (only the strict future-skew gate rejects it — the signature alone still verifies: true)
  keyless fails closed: the same payload with eventId dropped and re-signed over its own bytes, receiver now <timestamp> -> verifies: false (the default requireEventId gate leaves a receiver that deduplicates on eventId with no key — strict is the recommended receiver path, not signature-only verification)

Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):
  enforced task DEMO-024 (constructed with requirePayoutRef: true, driven to PAYOUT_PENDING under fixed timestamps): PAYOUT_COMPLETE without a payoutRef -> rejected: "payout reference required: PAYOUT_COMPLETE must carry a non-empty payoutRef when requirePayoutRef is enabled"; state after rejection: PAYOUT_PENDING, history entries: 7 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)
  enforced task with the reference: PAYOUT_COMPLETE with payoutRef "xfer-demo-require-ref" at <timestamp> -> PAID; history last entry: seq 8 PAYOUT_COMPLETE payoutRef=xfer-demo-require-ref (the audit trail now names the transfer the settlement claims)
  default task DEMO-025 (requirePayoutRef unset — the advisory default): PAYOUT_COMPLETE without a payoutRef -> PAID; history last entry carries no payoutRef (backward compatible: enforcement is opt-in, so an unenforced task still settles on the advisory path)

Payout amount enforcement (requirePayoutAmount: true rejects a PAYOUT_COMPLETE that carries no payoutAmount):
  default task DEMO-104 (requirePayoutAmount unset — the advisory default): PAYOUT_COMPLETE without a payoutAmount -> PAID; history last entry carries no payoutAmount (backward compatible: enforcement is opt-in, so an unenforced task still settles on the advisory path)
  enforced task DEMO-105 (constructed with requirePayoutAmount: true, driven to PAYOUT_PENDING under fixed timestamps): PAYOUT_COMPLETE without a payoutAmount -> rejected: "payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled"; state after rejection: PAYOUT_PENDING, history entries: 7 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)
  snapshot round-trip keeps the gate: toJSON() writes requirePayoutAmount: true, and the restored task's PAYOUT_COMPLETE without a payoutAmount -> rejected: "payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled" (the gate is task configuration persisted in the snapshot, not audit data — a rehydrated task enforces the same rule)
  restored task with the amount: PAYOUT_COMPLETE with payoutAmount 250 at <timestamp> -> PAID; history last entry: seq 8 PAYOUT_COMPLETE payoutAmount=250 (the audit trail now records how much the settlement claims)

Actor attribution enforcement (requireActor: true rejects a dispatch that carries no actor):
  default task DEMO-106 (requireActor unset — the advisory default): PUBLISH without an actor -> OPEN; history last entry carries no actor (backward compatible: enforcement is opt-in, so an unenforced task still attributes nothing and dispatches on the advisory path)
  enforced task DEMO-107 (constructed with requireActor: true): PUBLISH without an actor -> rejected: "actor required: dispatch must carry a non-empty actor when requireActor is enabled"; state after rejection: DRAFT, history entries: 0 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)
  enforced task with an actor: PUBLISH with actor "researcher" at <timestamp> -> OPEN; history last entry: seq 1 PUBLISH actor=researcher (the audit trail now names who made the change)
  snapshot round-trip keeps the gate: toJSON() writes requireActor: true, and the restored task's ACCEPT without an actor -> rejected: "actor required: dispatch must carry a non-empty actor when requireActor is enabled" (the gate is task configuration persisted in the snapshot, not audit data — a rehydrated task enforces the same rule); ACCEPT with actor "contributor" at <timestamp> -> ACCEPTED; history last entry: seq 2 ACCEPT actor=contributor

Dispatch idempotency keys (dispatch with { idempotencyKey } makes a retried dispatch a no-op):
  same key, same event (DEMO-026): PUBLISH with idempotencyKey "demo-idem-publish" at <timestamp> -> OPEN, history entries: 1; the same PUBLISH under the same key again -> returns OPEN, history entries: 1 (nothing was appended and the listener was not notified again — a redelivered request is answered from the consumed-key set, not re-executed)
  keys are bound to their dispatch (DEMO-026): ACCEPT under a second key -> ACCEPTED, history entries: 2; START_CAPTURE under the old key "demo-idem-publish" (a different, would-be legal event) -> rejected: "dispatch conflict: idempotency key "demo-idem-publish" was already used for PUBLISH, got START_CAPTURE", history entries: 2; the stale PUBLISH under that same old key (now an illegal transition) -> returns ACCEPTED without throwing (the transition is not even validated for a known key replaying the same dispatch — a late retry is safe to replay); listener notifications: [PUBLISH, ACCEPT] (only the two real dispatches ever notified)
  a failed dispatch consumes no key (DEMO-027): ACCEPT from DRAFT with idempotencyKey "demo-idem-retry" -> rejected: "invalid transition: ACCEPT from DRAFT"; history entries after the failure: 0; the corrected PUBLISH under the same key -> OPEN (the key was still free, so the retry executed instead of deduping)
  no key, no change (DEMO-027): ACCEPT with no idempotencyKey -> ACCEPTED; history entries: 2 (omitting the key preserves the exact pre-idempotency behavior — every keyless dispatch still validates and appends normally)

Keyed audit hash chain (verifyHistoryChain with { auditSecret } verifies an HMAC-chained history only under its secret):
  keyed task DEMO-028 (constructed with auditSecret, driven PUBLISH -> SUBMIT under fixed timestamps): history entries: 4; verifyHistoryChain with the correct secret: true (every link is HMAC-SHA256 keyed by the pinned secret — the secret itself is never printed)
  wrong secret: verifyHistoryChain: false (the same history under a different secret recomputes no link — verification fails closed as false, never a throw)
  tampered copy: middle entry START_CAPTURE gains payoutAmount 999 — verifyHistoryChain with the correct secret: false (tamper detected: the stored HMAC no longer recomputes); original history after the tamper check: verifyHistoryChain: true (detached copy — the keyed task's own history is untouched)
  no secret: verifyHistoryChain without a secret: false (a keyed chain never verifies unkeyed — fail-closed both ways, exactly as an unkeyed chain never verifies under a secret)

Event-level RBAC (rolePolicy gates covered events to the listed actors):
  policy task DEMO-029 (constructed with rolePolicy { PUBLISH: [researcher], ACCEPT: [contributor], ARBITRATE_APPROVE: [senior-moderator], ARBITRATE_REJECT: [senior-moderator] }): PUBLISH by researcher at <timestamp> -> OPEN; ACCEPT by contributor -> ACCEPTED (the allowlist is an authorization check on the actor name, not identity authentication — a real deployment authenticates its actors itself)
  covered event, wrong or missing actor (DEMO-029): PUBLISH by contributor -> rejected: "actor not authorized for PUBLISH: \"contributor\" is not in [researcher]"; PUBLISH with no actor -> rejected: "actor not authorized for PUBLISH: policy requires an actor in [researcher]"; state after both rejections: DRAFT, history entries: 0 (a rejected dispatch appends nothing — the check runs before the audit entry is written)
  uncovered events are unrestricted (DEMO-029): START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT and DISPUTE with no actor at all -> DISPUTED, history entries: 7 (the policy lists only PUBLISH, ACCEPT and the two arbitration events — every other event skips the check entirely)
  arbitration is moderator-only (DEMO-029): ARBITRATE_APPROVE by contributor -> rejected: "actor not authorized for ARBITRATE_APPROVE: \"contributor\" is not in [senior-moderator]"; ARBITRATE_APPROVE with no actor -> rejected: "actor not authorized for ARBITRATE_APPROVE: policy requires an actor in [senior-moderator]"; state after both rejections: DISPUTED, history entries: 7; ARBITRATE_APPROVE by senior-moderator -> APPROVED, history entries: 8
  no policy, no check (DEMO-030): a task constructed without rolePolicy is driven to DISPUTED and arbitrated with no actor at all -> APPROVED, history entries: 8 (omitting the policy preserves the exact pre-policy behavior — no event requires an actor anywhere)

Preseeded idempotency keys (idempotencyKeys seeds a task with already-consumed dispatch keys):
  seeded task DEMO-031 (constructed with idempotencyKeys ["demo-seed-publish", "demo-seed-publish", "demo-seed-accept"]): duplicate seed entries are deduped, first occurrence wins — snapshot idempotencyKeys: ["demo-seed-publish","demo-seed-accept"] (the re-attachment path for fromHistory(), whose audit log cannot carry the key set — keys are dispatch configuration, not audit data)
  seeded key, illegal event (DEMO-031): ACCEPT with idempotencyKey "demo-seed-accept" from DRAFT (no ACCEPT edge leaves DRAFT) -> returns DRAFT; state after: DRAFT, history entries: 0, listener notifications: 0 (a consumed key is a complete no-op — the transition is not even validated, nothing is appended, no listener is notified)
  same event, fresh keys (DEMO-031): PUBLISH with idempotencyKey "demo-fresh-publish" -> OPEN; ACCEPT with idempotencyKey "demo-fresh-accept" -> ACCEPTED, history entries: 2; snapshot idempotencyKeys after both: ["demo-seed-publish","demo-seed-accept","demo-fresh-publish","demo-fresh-accept"] (each fresh key is consumed by its successful dispatch — a later retry under either is a no-op)
  invalid seed (construction): idempotencyKeys [""] -> rejected: "invalid option: idempotencyKeys entries must be non-empty strings, got """ (every seed must be a non-empty string — the same bar dispatch applies to a single key, checked at construction before any task exists)
  no seed, no change (DEMO-032): a task constructed without idempotencyKeys dispatches PUBLISH with no key at all -> OPEN, history entries: 1; snapshot idempotencyKeys: undefined (omitting the seed preserves the exact pre-seeding behavior — the snapshot omits the field while the key set is empty)

Payout webhook timeout (deliverPayoutWebhook enforces a per-attempt timeoutMs, injected hanging fetch — no real network):
  endpoint: https://payouts.example.com/hooks/payout (the main task's signed payout webhook, delivered on its own — no fan-out)
  hanging receiver, pinned timeout: timeoutMs 50 with maxAttempts 1; the injected fetch never answers on its own and only settles when the per-attempt abort fires -> delivery ok=false attempts=1 error="webhook delivery timed out after 50ms"; fetch calls: 1 (the timeout is reported in the result, never thrown — the 50 ms wait is the behaviour under test itself, at its pinned short length, and no elapsed duration is asserted)
  invalid timeout (configuration): timeoutMs 0 -> rejected: "cannot deliver payout webhook: timeoutMs must be a positive number, got 0"; fetch calls: 0 (an invalid timeout is a caller bug, so it throws before any request is made — a delivery outcome, by contrast, is only ever reported)
  loose timeout, immediate answer: timeoutMs 5000 and the endpoint answers 200 at once -> delivery ok=true attempts=1 status=200; fetch calls: 1 (a generous deadline changes nothing when the receiver is fast — the success shape is exactly the untimed one)

Payout webhook fan-out timeout overrides (deliverPayoutWebhookToMany resolves timeoutMs per endpoint — endpoint.timeoutMs ?? call-level timeoutMs, injected fetches — no real network):
  shared eventId: evt_demo_fanout_timeout_001, shared at: <timestamp> (one logical event for all three endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)
  pinned override, hanging receiver (slow, https://slow.example.com/hooks/payout): per-endpoint timeoutMs 50 overrides the call-level 5000; the endpoint's own injected fetch never answers on its own and only settles when the per-attempt abort fires -> ok=false attempts=3 error="webhook delivery timed out after 50ms"; fetch calls: 3 (a timeout is a retryable failure, so the endpoint burns all 3 attempts at 50 ms each — the waits are the behaviour under test itself, at their pinned short length, and no elapsed duration is asserted)
  no override, same call (billing + notifications): neither endpoint pins timeoutMs, so the call-level 5000 applies and both answer 200 at once -> billing ok=true attempts=1 status=200, notifications ok=true attempts=1 status=200; fan-out: 2 delivered, 1 failed — results stay in input order (billing, slow, notifications) and the timed-out endpoint did not block the others
  invalid override, isolated failure (notifications): per-endpoint timeoutMs 0 -> its result is exactly { ok: false, attempts: 0, error: "cannot deliver payout webhook: timeoutMs must be a positive number, got 0" }; fetch calls to that endpoint: 0; billing and slow (answering 200 at once in this call) are unchanged at ok=true attempts=1 status=200 — a bad per-endpoint override is reported for its own endpoint only, where the same value at call level would throw for the whole call before any request
  no overrides anywhere: no endpoint pins timeoutMs and the call sets none either (the 5000 ms default applies) -> all three endpoints ok=true attempts=1 status=200; fan-out: 3 delivered, 0 failed (omitting the override preserves the exact pre-override fan-out behaviour)

Payout webhook fan-out limits (deliverPayoutWebhookToMany maxEndpoints / overallDeadlineMs guards — injected fetches, no real network):
  shared eventId: evt_demo_fanout_limits_001, shared at: <timestamp> (one logical event for all three endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)
  over-cap, fail-fast (maxEndpoints 2 for 3 endpoints): the call throws before any request -> error="cannot deliver payout webhook to many endpoints: 3 endpoints exceed maxEndpoints 2"; fetch calls: 0 (the cap is call-level configuration, not a per-endpoint outcome — a caller that miscounts its receivers learns it before a single endpoint is contacted)
  deadline, stopped endpoint kept honest (overallDeadlineMs 50): billing ok=true attempts=1 status=200, notifications ok=true attempts=1 status=200 — both completed before the budget expired and keep their results; risk ok=false attempts=1 error="payout webhook delivery timed out: overall deadline of 50ms exceeded" (the deadline timeout text, not the plain abort text); fan-out: 2 delivered, 1 failed, deadlineExceeded=true; fetch calls: 3 (one per endpoint — the deadline aborts the in-flight attempt, it does not retry it)

Payout webhook fan-out concurrency (deliverPayoutWebhookToMany maxConcurrency bounded pool — injected fetches, no real network):
  shared eventId: evt_demo_fanout_concurrency_001, shared at: <timestamp> (one logical event for all five endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)
  capped pool (maxConcurrency 2 over 5 endpoints): in-flight peak 2 (never 5) — billing is slow (250 ms) while risk, notifications, audit and archive answer at once, so the pool keeps exactly two deliveries in flight; fan-out: 5 delivered, 0 failed; fetch calls: 5, in call order billing, risk, notifications, audit, archive — results stay in input order
  strictly serial (maxConcurrency 1): in-flight peak 1; fetch calls: 5, in call order billing, risk, notifications, audit, archive; fan-out: 5 delivered, 0 failed — a cap of 1 is the serial fallback for receivers that must never be contacted in parallel

Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):
  correct guard (DEMO-033): driven PUBLISH -> ACCEPT under fixed timestamps to seq 2 (state ACCEPTED, history entries: 2); START_CAPTURE with expectedSeq 2 at <timestamp> -> CAPTURING, history entries: 3; last entry: seq 3 START_CAPTURE ACCEPTED -> CAPTURING by contributor (the caller pinned the seq it based its decision on and the task was still there, so exactly one step advances)
  stale guard (DEMO-034): the same pinned 2-entry history; START_CAPTURE with expectedSeq 1 -> rejected: "dispatch conflict: expected seq 1 but task is at seq 2"; state after: ACCEPTED, history entries: 2 (the guard runs before every other dispatch check and changes nothing — no state move, no history entry — so a writer holding a stale snapshot fails loudly instead of advancing a state it never saw, and re-reading the task and retrying with the fresh seq works)
  empty history (DEMO-035): a fresh task (history entries: 0); PUBLISH with expectedSeq 0 -> OPEN, history entries: 1 (0 is the guard for an empty history — the seq is the history length, which is the last entry's seq once entries exist)
  illegal guards (DEMO-036): PUBLISH with expectedSeq -1 -> rejected: "invalid dispatch options: expectedSeq must be a non-negative integer, got -1"; PUBLISH with expectedSeq 1.5 -> rejected: "invalid dispatch options: expectedSeq must be a non-negative integer, got 1.5"; state after both: DRAFT, history entries: 0 (a non-integer or negative expectedSeq is a caller configuration error, thrown up front before anything mutates)
  no guard (DEMO-037): the same pinned 2-entry history; START_CAPTURE with no expectedSeq -> CAPTURING, history entries: 3 (omitting expectedSeq preserves the exact pre-guard behavior)

Dispatch expectedSeq guard through settlement (a stale settlement attempt builds no webhook — fixed timestamps, no network):
  driven to payout (DEMO-060): PUBLISH -> ACCEPT -> START_CAPTURE -> SUBMIT -> BEGIN_REVIEW -> APPROVE -> REQUEST_PAYOUT under fixed timestamps to seq 7 (state PAYOUT_PENDING, history entries: 7)
  stale settlement (DEMO-060): PAYOUT_COMPLETE with expectedSeq 6 and idempotencyKey "demo-seq-settle" -> rejected: "dispatch conflict: expected seq 6 but task is at seq 7"; state after: PAYOUT_PENDING, history entries: 7 (the guard runs before the idempotency dedupe, so the conflict consumes nothing — not even the key — and the same key stays free for the retry)
  webhook refused before settlement (DEMO-060): buildPayoutWebhook on the PAYOUT_PENDING task -> rejected: "cannot build payout webhook: task DEMO-060 is in state PAYOUT_PENDING, only PAID tasks have a completed settlement to announce" (only a PAID task has a completed settlement to announce)
  fresh retry settles (DEMO-060): PAYOUT_COMPLETE with expectedSeq 7 and the same idempotencyKey "demo-seq-settle" -> PAID, history entries: 8; last entry: seq 8 PAYOUT_COMPLETE PAYOUT_PENDING -> PAID carrying payoutRef xfer-demo-seq-settle and payoutAmount 106.3 (the conflict above consumed nothing, which is why this retry could run at all)
  webhook after settlement (DEMO-060): buildPayoutWebhook -> event PAYOUT_COMPLETE, taskId DEMO-060, payoutRef xfer-demo-seq-settle, payoutAmount 106.3, eventId evt_demo_seq_settle_001; verifyPayoutWebhook over the payload: true (the receiver checks the signed bytes, not the story around them)
  same-key repeat (DEMO-060): PAYOUT_COMPLETE with expectedSeq 8 and idempotencyKey "demo-seq-settle" -> PAID, history entries: 8 (the successful retry consumed the key, so the repeat is a no-op — no second entry, no second settlement)

Constructor id fail-fast (the first door of the audit chain):
  new TaskLifecycle("") throws: invalid task: id must be a non-empty string
  new TaskLifecycle(undefined) throws: invalid task: id must be a non-empty string
  new TaskLifecycle(123) throws: invalid task: id must be a non-empty string
  new TaskLifecycle("DEMO-044") constructs and dispatches PUBLISH → OPEN

History getter immutability (the audit trail cannot be rewritten at runtime — fixed timestamps, no network):
  push a forged entry onto the history snapshot (DEMO-045): throws TypeError; internal history still 2 entries
  splice the history snapshot: throws TypeError; internal history still 2 entries
  rewrite entry.note on the history snapshot: throws TypeError; internal entry unchanged
  two history getter calls return deep-equal but reference-independent snapshots (the array is never handed out twice)
  dispatch START_CAPTURE after the snapshot: the old snapshot stays at 2 entries, the live history grows to 3 — a frozen detached copy; dispatch() is the only append path

Stale patrol (staleTasks / maxAgeByState screening, notify-only action):
  fixed now: <timestamp> — patrol budgets: DRAFT 7 days, OPEN 7 days, PAID 7 days (IN_REVIEW has no budget; dwell from the last history entry, strictly past the budget)
  DEMO-038: state OPEN, entered <timestamp>, dwell 21 days — stale: true
  DEMO-039: state OPEN, entered <timestamp>, dwell 7 days — stale: false
  DEMO-040: state PAID, entered <timestamp>, dwell 22 days — stale: false
  DEMO-041: state DRAFT, no history (no measurable dwell) — stale: false
  DEMO-042: state IN_REVIEW, entered <timestamp>, dwell 35 days — stale: false
  staleTasks selection: [DEMO-038] — exactly-at-budget (DEMO-039), terminal (DEMO-040), no-history (DEMO-041) and unmapped-state (DEMO-042) tasks are not selected
  actOnStaleTasks (action: notify the assignee, dispatch nothing): 1 attempted
  DEMO-038: acted true — notified, task unchanged at OPEN
  invalid patrol configuration fails fast: staleTasks with an unknown state name throws invalid maxAgeByState: unknown state "BOGUS" before any task is read

Payout webhook Idempotency-Key header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):
  event: PAYOUT_COMPLETE for DEMO-054, pinned eventId evt_demo_idempotency_key_001 (deliverPayoutWebhook carries no separate idempotency-key option — the payload eventId IS the idempotency key)
  first delivery: ok attempts=1 status=200; captured Idempotency-Key: evt_demo_idempotency_key_001
  redelivery (the same webhook object delivered a second time): ok attempts=1 status=200; captured Idempotency-Key: evt_demo_idempotency_key_001 (unchanged — a receiver deduplicating on the header drops the redelivery without parsing the body)
  body check: verifyPayoutWebhook over the captured wire body: true; the verified body's eventId evt_demo_idempotency_key_001 equals both captured headers (the header is an unsigned transport hint — the verified body's eventId is the authoritative dedup key)

Payout webhook X-Event-Id header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):
  event: PAYOUT_COMPLETE for DEMO-055, pinned eventId evt_demo_x_event_id_001 (deliverPayoutWebhook carries no separate event-id option — the payload eventId IS the X-Event-Id header value)
  first delivery: ok attempts=1 status=200; captured X-Event-Id: evt_demo_x_event_id_001
  redelivery (the same webhook object delivered a second time): ok attempts=1 status=200; captured X-Event-Id: evt_demo_x_event_id_001 (unchanged — a receiver deduplicating on the header drops the redelivery without parsing the body)
  coexistence: both captured requests also carry Idempotency-Key: evt_demo_x_event_id_001 (first) / evt_demo_x_event_id_001 (redelivery) — the same pinned eventId under the standard idempotency header name
  body check: verifyPayoutWebhook over the captured wire body: true; the verified body's eventId evt_demo_x_event_id_001 equals both captured headers (the headers are unsigned transport hints — the verified body's eventId is the authoritative dedup key)

Payout webhook jitter backoff (deliverPayoutWebhook spreads retries with jitterMs — loopback receiver + recording sleep, no real wait):
  event: PAYOUT_COMPLETE for DEMO-056, pinned eventId evt_demo_jitter_backoff_001 (backoffMs 100, maxAttempts 3 — the same signed webhook delivered three times, once per script)
  jittered (jitterMs 1000, 500/500/200): ok attempts=3 status=200; recorded waits: 2, inside [100, 1100] then [200, 1200] (exact waits vary run to run — only the intervals are pinned, never the random draw)
  control (jitterMs 0, same 500/500/200 script): ok attempts=3 status=200; recorded waits: [100, 200] ms exactly — jitterMs 0 falls back to the pure exponential schedule
  429 hint (jitterMs 1000, 429 with Retry-After: 30 then 200): ok attempts=2 status=200; recorded wait: [30000] ms exactly — the receiver's prescribed time is waited verbatim, no jitter added on top
  body check: verifyPayoutWebhook over the captured wire body: true; all three scripts re-POSTed the byte-identical signed payload under the same eventId evt_demo_jitter_backoff_001

Snapshot diff (diffTaskSnapshots compares two snapshots of the same task and reports only what changed):
Task DEMO-072: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  snapshot before: state APPROVED, 6 history entries, no settled payout, no SLA deadlines
  setSlaDeadline(PAYOUT_PENDING, <timestamp>), advisory only, appends no history entry
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
  diffTaskSnapshots(before, after): changed keys: stateChanged, payoutChanged, historyAppended, slaChanged
  stateChanged: APPROVED -> PAID
  payoutChanged: no settled payout -> 900
  historyAppended: seq 7..8 (REQUEST_PAYOUT, PAYOUT_COMPLETE)
  slaChanged: PAYOUT_PENDING deadline set to <timestamp>
  identical snapshots diff to {} (no keys changed)

External-ledger reconciliation (reconcilePayouts pairs PAID tasks against an external payout ledger):
Task DEMO-068: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-069: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-070: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-071: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
  reconcilePayouts over 4 PAID tasks and 3 ledger rows: matched 1, taskOnly 1, ledgerOnly 1, amountMismatch 1, unreconciled 1
  matched: DEMO-068 (ref xfer-rec-01, task 1200 = ledger 1200)
  taskOnly: DEMO-069 (ref xfer-rec-02, paid 800, no ledger row carries this ref)
  ledgerOnly: xfer-rec-04 (ledger 950, no PAID task carries this ref)
  amountMismatch: DEMO-070 (ref xfer-rec-03, task 1500 vs ledger 1400)
  unreconciled: DEMO-071 (PAID but no payoutRef on the PAYOUT_COMPLETE entry — the same population unreconciledPayouts returns)

Payout aging (payoutAging buckets unreconciled PAID tasks by days since PAYOUT_COMPLETE, so finance chases the oldest first):
Task DEMO-073: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-074: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
Task DEMO-075: DRAFT
  PUBLISH         DRAFT        -> OPEN  (researcher)
  ACCEPT          OPEN         -> ACCEPTED  (contributor)
  START_CAPTURE   ACCEPTED     -> CAPTURING  (contributor)
  SUBMIT          CAPTURING    -> SUBMITTED  (contributor)
  BEGIN_REVIEW    SUBMITTED    -> IN_REVIEW  (reviewer)
  APPROVE         IN_REVIEW    -> APPROVED  (reviewer)
  REQUEST_PAYOUT  APPROVED     -> PAYOUT_PENDING  (contributor)
  PAYOUT_COMPLETE PAYOUT_PENDING -> PAID  (system)
  fixed now: <timestamp> — buckets: under 7 days, 7–30 days, over 30 days, unknown (whole days from the PAYOUT_COMPLETE entry, floor; exactly 7 days lands in 7–30, exactly 30 in over 30)
  DEMO-076: PAID with no PAYOUT_COMPLETE entry (defensive stand-in: validated construction always writes one, so this shape is unreachable via dispatch — payoutAging reports it as unknown instead of dropping it)
  payoutAging over 4 tasks: under7Days 1, days7To30 1, over30Days 1, unknown 1
  under7Days: DEMO-073 (1 day)
  days7To30: DEMO-074 (15 days)
  over30Days: DEMO-075 (41 days)
  unknown: DEMO-076 (no usable completion timestamp)

Stale-task watchdog reminder loop (staleTasks screening + notify-only action — a stale task is nudged, never expired):
  fixed now: <timestamp> — budgets: OPEN 7 days, PAID 7 days (dwell from the last history entry, strictly past the budget; terminal tasks are never stale even with a budget)
  DEMO-057: state OPEN, entered <timestamp>, dwell 21 days, SLA deadline <timestamp> — stale: true, overdue: false
  DEMO-058: state OPEN, entered <timestamp>, dwell 1 day — stale: false
  DEMO-059: state PAID, entered <timestamp>, dwell 22 days — stale: false (terminal beats the budget)
  staleTasks selection: [DEMO-057] — the fresh task is within budget, the terminal task is excluded despite its dwell
  actOnStaleTasks (action: notify the assignee, dispatch nothing): 1 attempted
  DEMO-057: acted true — notified, task unchanged at OPEN (no EXPIRE dispatched: stale is not overdue, and the state machine has no REMIND event — the reminder is an out-of-band notification, and the disposition is the caller's choice)

Payout webhook outbox (PayoutWebhookOutbox: failed deliveries stay pending, then dead-letter):
  https://billing.example.com/hooks/payout — event evt_demo_outbox_001: 3 scripted 500s, no retries (maxAttempts 1, backoffMs 0), each recorded in the outbox
  after 2 failures: pending 1 (attempts 2), dead letter 0 — still retryable
  after 3 failures: pending 0, dead letter 1 (attempts 3, capped at maxAttempts 3) — needs a human
  recovered event evt_demo_outbox_002: 1 failure (pending, attempts 1), then 200 — the success cleared the pair; ledger ends pending 0, dead letter 1

Payout webhook outbox error cap (truncateOutboxError: a stored lastError never exceeds 1024 characters):
  1500-character error truncated to 1024 characters, ending in "…[truncated]"
  short error passes through verbatim: server responded with status 500
  recorded in a fresh outbox, the stored lastError is the 1024-character capped form — never the 1500-character original

Payout webhook outbox redrive (PayoutWebhookOutbox.redrive: the dead letter comes back to pending):
  https://billing.example.com/hooks/payout — event evt_demo_outbox_001: dead-lettered at attempts 3, redriven at <timestamp> — back to pending, attempts reset to 0, lastAt stamped with the redrive time
  redriving the pending pair again rejected: PayoutWebhookOutbox: cannot redrive a pending pair (only dead-lettered pairs can be redriven)
  redelivery after the fix: 200 on the first attempt — the success cleared the pair; ledger ends pending 0, dead letter 0

Payout webhook outbox retry (retryPayoutWebhookOutbox: the opt-in retry loop over the pending ledger):
  https://billing.example.com/hooks/payout — event evt_demo_outbox_003: 1 recorded failure (pending, attempts 1), then the retry runner with maxRounds 2, backoffMs 0, jitterMs 0
  round 1: re-delivery 500 — recorded, attempts 2; round 2: re-delivery 200 — acknowledged; summary attempted 2, acknowledged 1, still pending 0, dead letter 0
  dry run rehearsal on event evt_demo_outbox_004: 1 pending pair, wouldRetry 1 — attempted 0, acknowledged 0, ledger unchanged (pending 1, attempts 1)

Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):
  DEMO-097: actor of 257 characters rejected — invalid dispatch options: actor must be at most 256 characters, got 257 (state DRAFT, history 0)
  DEMO-097: actor of exactly 256 characters accepted verbatim — PUBLISH lands, state OPEN, history 1
  buildPayoutWebhook: eventId of 257 characters rejected — cannot build payout webhook: 'eventId' must be at most 256 characters, got 257 for task DEMO-001 (the main task is untouched)
  buildPayoutWebhook: eventId of exactly 256 characters builds and verifies under the demo secret
  constructor: task id of 257 characters rejected — invalid task: id must be at most 256 characters, got 257
  constructor: task id of exactly 256 characters accepted verbatim — state DRAFT, history 0
  DEMO-098: idempotencyKey of 257 characters rejected — invalid dispatch options: idempotencyKey must be at most 256 characters, got 257 (state DRAFT, history 0, key unconsumed)
  DEMO-098: idempotencyKey of exactly 256 characters accepted — PUBLISH lands, and the same-key retry is a no-op (state OPEN, history 1)
  DEMO-128: evidence of 32769 characters rejected — invalid dispatch options: evidence must be at most 32768 characters, got 32769 (state DISPUTED, history 7)
  DEMO-128: evidence of exactly 32768 characters accepted verbatim — ARBITRATE_APPROVE lands, state APPROVED, history 8
  DEMO-129: payoutRef of 257 characters rejected — invalid dispatch options: payoutRef must be at most 256 characters, got 257 (state PAYOUT_PENDING, history 7)
  DEMO-129: payoutRef of exactly 256 characters accepted verbatim — PAYOUT_COMPLETE lands, state PAID, history 8

Exact-payout gate (requireExactPayout: an underpayment is refused at dispatch, and remainingOwed reads the outstanding balance):
  DEMO-111 (constructed with requireExactPayout: true, quoted 6000): PAYOUT_COMPLETE payoutAmount 5900 -> rejected: "payout amount mismatch: PAYOUT_COMPLETE payoutAmount 5900 does not match quotedAmount 6000 from the last ACCEPT entry when requireExactPayout is enabled"; state after rejection: PAYOUT_PENDING, history entries: 7 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)
  DEMO-111: remainingOwed before any payment -> undefined (no PAYOUT_COMPLETE entry yet, so there is no balance to report), and still undefined after the refused attempt (the rejection left no trace)
  DEMO-111: PAYOUT_COMPLETE payoutAmount 6000 -> PAID; remainingOwed -> quoted 600000, paid 600000, remaining 0 (minor units — settled exactly as quoted)
  DEMO-111: isSettlementComplete -> true, and with { exact: true } -> true (the strict reading agrees once the amounts match)
  DEMO-112 (requireExactPayout unset — the advisory default): the same underpayment (quoted 6000, paid 5900) lands in PAID; remainingOwed -> quoted 600000, paid 590000, remaining 10000 minor units (100.00 still owed)
  DEMO-112: isSettlementComplete -> true, but with { exact: true } -> false (the default reading only needs a recorded amount; the strict reading compares it to the quote)

Installment payout (PARTIAL_PAYOUT: a quote settles in tranches, and remainingOwed shrinks with each one):
  DEMO-119 (quoted 100 — 10000 minor units): remainingOwed before any payment -> undefined (no installment recorded yet, so there is no balance to report)
  DEMO-119: PARTIAL_PAYOUT payoutAmount 30 payoutRef xfer-demo-part-1 -> PAYOUT_PENDING; remainingOwed -> quoted 10000, paid 3000, remaining 7000 (minor units)
  DEMO-119: PARTIAL_PAYOUT payoutAmount 30 payoutRef xfer-demo-part-2 -> PAYOUT_PENDING; remainingOwed -> quoted 10000, paid 6000, remaining 4000 (minor units); isSettlementComplete -> false (installments alone never close a settlement)
  DEMO-119: PAYOUT_COMPLETE payoutAmount 40 payoutRef xfer-demo-part-final -> PAID; remainingOwed -> quoted 10000, paid 10000, remaining 0 (minor units — settled exactly as quoted)
  DEMO-119: buildTaskSettlementReport -> {"taskId":"DEMO-119","state":"PAID","quoted":10000,"paid":10000,"remaining":0,"payoutRef":"xfer-demo-part-final","complete":true}; isSettlementComplete -> true, and with { exact: true } -> true (the strict reading agrees once the cumulative amount matches the quote)

Payout-amount cap (maxPayoutAmount: a settlement above the cap is refused at dispatch, exactly at the cap settles):
  DEMO-115 (constructed with maxPayoutAmount: 5000): PAYOUT_COMPLETE payoutAmount 4000 -> PAID; history entries: 8 (below the cap — the settlement lands as an ordinary PAYOUT_COMPLETE)
  DEMO-116 (constructed with maxPayoutAmount: 5000): PAYOUT_COMPLETE payoutAmount 6000 -> rejected: "payout amount exceeds maxPayoutAmount: PAYOUT_COMPLETE payoutAmount 6000 exceeds maxPayoutAmount 5000"; state after rejection: PAYOUT_PENDING, history entries: 7 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)
  DEMO-116: PAYOUT_COMPLETE payoutAmount 5000 -> PAID; history entries: 8 (exactly at the cap settles — the boundary is inclusive)

Arbitration evidence gate (requireArbitrationEvidence: an unevidenced ruling is refused at dispatch, and the evidence reference lands verbatim on the audit entry):
  DEMO-113 (constructed with requireArbitrationEvidence: true): ARBITRATE_APPROVE with no evidence -> rejected: "arbitration evidence required: dispatch("ARBITRATE_APPROVE") requires a non-empty evidence reference when requireArbitrationEvidence is enabled"; state after rejection: DISPUTED, history entries: 7 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)
  DEMO-113: ARBITRATE_APPROVE with evidence "review-notes#42" -> APPROVED; audit entry evidence -> "review-notes#42" (recorded verbatim on the ruling's history entry)
  DEMO-114 (requireArbitrationEvidence unset — the arbitration-only rule holds with the gate off too): PUBLISH with evidence -> rejected: "invalid dispatch options: evidence only allowed on ARBITRATE_APPROVE/ARBITRATE_REJECT/ARBITRATE_SPLIT events, got PUBLISH"; state after rejection: DRAFT, history entries: 0 (evidence is only allowed on ARBITRATE_APPROVE / ARBITRATE_REJECT / ARBITRATE_SPLIT)

Signed quorum snapshot (exportSignedQuorumSnapshot / restoreSignedQuorumSnapshot across a restart, with the verified-vote arbitration gate):
  DEMO-117: 2-of-3 moderator quorum — mod-1 and mod-2 approved with Ed25519 signatures at <timestamp> (verified: true; mod-2 with evidence "review-notes#117"); threshold 2 reached
  exportSignedQuorumSnapshot(): v 1, mac 3145099661050a86… (64 lowercase hex chars, HMAC-SHA256 over the canonical snapshot under the demo secret — the secret is never printed or persisted), expiresAt <timestamp>, 2 approvals (2 verified)
  tampered envelope rejected: flipping mod-2's verified flag throws "Quorum: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong" — a rewritten snapshot fails before any snapshot parsing
  after JSON round-trip + restoreSignedQuorumSnapshot(): hasQuorum true, approvalCount 2, verifiedApprovalCount 2 — the verified flags survived the restart because the MAC proves they were written by a holder of the secret
  restored quorum: mod-3 approves (plain claim) -> approvalCount 3, verifiedApprovalCount still 2; dispatchArbitration(..., "approve", { requireVerifiedApprovals: true }) -> APPROVED (history entries: 8)
  diffQuorumSnapshots(exported, restored): approvalsChanged true, approvalsAdded mod-3 at <timestamp> — the restored quorum's extra vote shows up as a diff, not a rewrite

Arbitrated split (a disputed task split 70/30 by 5-of-5 quorum — the third arbitration outcome):
  DEMO-118 (quoted 106.3): PUBLISH -> ACCEPT -> START_CAPTURE -> SUBMIT -> BEGIN_REVIEW -> REJECT -> DISPUTE -> ARBITRATE_SPLIT by quorum 5/5 — final state SPLIT_SETTLED (8 audit entries)
  split recorded on the audit entry: worker 7441 cents / refund 3189 cents — the two shares sum to the quoted 10630 cents, nothing stays payable
  settleArbitrationSplitCents(grossCents 10630, workerCents 7441) -> workerCents 7441, refundCents 3189, balanced true — the same division the ruling recorded, recomputed from the quote alone (no fee leg: the worker is paid in full, the remainder refunded in full)
  evidence "review-notes#118" recorded verbatim on the ruling entry; verifyHistoryChain: true (the split entry is covered by the audit hash chain)

Settlement report transport (one report as JSON, the before/after diff across the closing payment, and a three-report NDJSON batch):
  DEMO-120 (quoted 100 — 10000 minor units): PARTIAL_PAYOUT payoutAmount 30 payoutRef xfer-demo-report-part -> PAYOUT_PENDING; buildTaskSettlementReport -> {"taskId":"DEMO-120","state":"PAYOUT_PENDING","quoted":10000,"paid":3000,"remaining":7000,"complete":false} (no payoutRef yet — only the closing entry evidences the settlement)
  renderTaskSettlementReportJson(before) -> {"complete":false,"paid":3000,"quoted":10000,"remaining":7000,"state":"PAYOUT_PENDING","taskId":"DEMO-120"}; parseTaskSettlementReportJson parses it back deep-equal: true; re-render byte-identical: true (canonical JSON, keys sorted)
  DEMO-120: PAYOUT_COMPLETE payoutAmount 70 payoutRef xfer-demo-report-final -> PAID; buildTaskSettlementReport -> {"taskId":"DEMO-120","state":"PAID","quoted":10000,"paid":10000,"remaining":0,"payoutRef":"xfer-demo-report-final","complete":true}
  diffTaskSettlementReport(before, after) -> state PAYOUT_PENDING -> PAID, paid 3000 -> 10000, remaining 7000 -> 0, payoutRef undefined -> xfer-demo-report-final, complete false -> true (no quotedChanged — the quote did not move)
  taskSettlementReportsToNdjson([DEMO-111, DEMO-119, DEMO-120] reports) -> 3 lines:
    {"report":{"complete":true,"paid":600000,"payoutRef":"xfer-demo-exact-111","quoted":600000,"remaining":0,"state":"PAID","taskId":"DEMO-111"},"taskId":"DEMO-111"}
    {"report":{"complete":true,"paid":10000,"payoutRef":"xfer-demo-part-final","quoted":10000,"remaining":0,"state":"PAID","taskId":"DEMO-119"},"taskId":"DEMO-119"}
    {"report":{"complete":true,"paid":10000,"payoutRef":"xfer-demo-report-final","quoted":10000,"remaining":0,"state":"PAID","taskId":"DEMO-120"},"taskId":"DEMO-120"}
  taskSettlementReportsFromNdjson imports the batch back deep-equal: true; re-export byte-identical: true

Quorum snapshot restore (restoreQuorum across a restart — the plain, unauthenticated form):
  2-of-3 moderator quorum: mod-1 approves at <timestamp> -> approvalCount 1, hasQuorum false (one vote short of threshold 2)
  snapshot() -> {"v":1,"threshold":2,"signers":["mod-1","mod-2","mod-3"],"approvals":[{"signerId":"mod-1","at":"<timestamp>"}]}; JSON round-trip + restoreQuorum(config, parsed) -> approvalCount 1, hasQuorum false — the recorded vote survived the restart unchanged
  restored quorum: mod-2 approves -> approvalCount 2, hasQuorum true — collection continues where the pre-restart quorum left off
  config mismatch rejected: restoring under threshold 3 throws "invalid quorum snapshot: threshold 2 does not match config threshold 3" — but the plain snapshot carries no MAC, so restore only snapshots you trust (the signed envelope above is the authenticated form)

Settlement report CSV (one underpaid report as a spreadsheet row — render, parse back, re-render):
  DEMO-121 (quoted 100 — 10000 minor units): PAYOUT_COMPLETE payoutAmount 90 payoutRef xfer-demo-report-csv -> PAID; buildTaskSettlementReport -> {"taskId":"DEMO-121","state":"PAID","quoted":10000,"paid":9000,"remaining":1000,"payoutRef":"xfer-demo-report-csv","mismatch":{"quoted":100,"paid":90,"delta":-10},"complete":true} (underpaid: mismatch quoted 100, paid 90, delta -10)
  renderTaskSettlementReportCsv(report) -> 2 lines:
    taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted,mismatchPaid,mismatchDelta,complete
    DEMO-121,PAID,10000,9000,1000,xfer-demo-report-csv,100,90,-10,true
  parseTaskSettlementReportCsv parses it back deep-equal: true (all eight fields, the mismatch trio flattened into mismatchQuoted/mismatchPaid/mismatchDelta cells); re-render byte-identical: true

Batch remaining owed (totalRemainingOwed over six tasks — the payer-side reconciliation reading, minor units):
  DEMO-122 (quoted 120, PAYOUT_COMPLETE 120) -> PAID; remaining 0
  DEMO-123 (quoted 100, PAYOUT_COMPLETE 90) -> PAID; remaining 1000
  DEMO-124 (quoted 200, PARTIAL_PAYOUT 50) -> PAYOUT_PENDING; remaining 15000
  DEMO-125 (quoted 80, PAYOUT_COMPLETE 100) -> PAID; remaining -2000
  DEMO-126 (quoted 60, no payment recorded) -> PAYOUT_PENDING; remainingOwed undefined (balance unobservable, contributes 0)
  DEMO-127 (quoteless, PAYOUT_COMPLETE 45) -> PAID; remainingOwed undefined (balance unobservable, contributes 0)
  totalRemainingOwed(tasks) -> 14000 minor units (0 + 1000 + 15000 - 2000 + 0 + 0; the overpayment offsets, unobservable balances contribute 0)`;

test("demo lines match the pre-refactor golden output, line for line", async () => {
  const { lines } = await runDemo();
  assert.equal(lines.length, 1253);
  assert.equal(normalize(lines.join("\n")), GOLDEN_DEMO_OUTPUT);
});

test("demo output is byte-identical across two full runs (backlog #1248)", async () => {
  const a = await runDemo();
  const b = await runDemo();
  // The whole CLI output — every timestamp and event id is a fixed
  // literal now (main chain 2026-03-09, main webhook pinned
  // DEMO_WEBHOOK_NOW / DEMO_WEBHOOK_EVENT_ID, expireOverdueTasks
  // pinned to the fixed screening now) — so two runs must agree
  // byte for byte with no normalization at all. The NDJSON export
  // and the webhook signature are part of the printed lines, and
  // are also pinned as structured values.
  assert.equal(a.lines.join("\n"), b.lines.join("\n"));
  assert.equal(a.ndjsonText, b.ndjsonText);
  assert.equal(a.webhook.signature, b.webhook.signature);
  assert.equal(a.webhook.payload.at, DEMO_WEBHOOK_NOW);
  assert.equal(a.webhook.payload.eventId, DEMO_WEBHOOK_EVENT_ID);
});

test("demo runs the DRAFT -> PAID chain with a REJECT -> RESUBMIT loop in-process", async () => {
  const { task, lines } = await runDemo();
  const text = lines.join("\n");

  assert.equal(task.id, "DEMO-001");
  assert.equal(task.state, "PAID");
  assert.equal(task.isTerminal, true);
  // Exactly 12 entries: the happy path plus REJECT + RESUBMIT and the
  // second SUBMIT + second BEGIN_REVIEW of the re-review round.
  assert.equal(task.history.length, 12);
  assert.deepEqual(
    task.history.map((h) => [h.event, h.from, h.to]),
    [
      ["PUBLISH", "DRAFT", "OPEN"],
      ["ACCEPT", "OPEN", "ACCEPTED"],
      ["START_CAPTURE", "ACCEPTED", "CAPTURING"],
      ["SUBMIT", "CAPTURING", "SUBMITTED"],
      ["BEGIN_REVIEW", "SUBMITTED", "IN_REVIEW"],
      ["REJECT", "IN_REVIEW", "REJECTED"],
      ["RESUBMIT", "REJECTED", "CAPTURING"],
      ["SUBMIT", "CAPTURING", "SUBMITTED"],
      ["BEGIN_REVIEW", "SUBMITTED", "IN_REVIEW"],
      ["APPROVE", "IN_REVIEW", "APPROVED"],
      ["REQUEST_PAYOUT", "APPROVED", "PAYOUT_PENDING"],
      ["PAYOUT_COMPLETE", "PAYOUT_PENDING", "PAID"],
    ],
  );
  // The printed loop is ordered: REJECT before RESUBMIT before APPROVE.
  const rejectAt = text.indexOf("REJECT");
  const resubmitAt = text.indexOf("RESUBMIT");
  const approveAt = text.indexOf("APPROVE");
  assert.ok(rejectAt >= 0 && resubmitAt > rejectAt, "RESUBMIT must follow REJECT");
  assert.ok(approveAt > resubmitAt, "APPROVE must follow the RESUBMIT loop");
  assert.match(text, /Final state: PAID \(terminal: true\)/);
  // Numbered history rows across all printed audit trails: 12 + 3 + 8.
  const seqRows = text.match(/^\s+\d+  /gm) ?? [];
  assert.equal(seqRows.length, 23);
});

test("demo shows the audit hash-chain segment in-process: intact chain passes, tampered payoutAmount is detected, original untouched", async () => {
  const { task, historyChainVerified, tamperedChainVerified, tamperedPayoutAmount, lines } =
    await runDemo();
  const text = lines.join("\n");

  // The structured verdicts are the hand-written expectations:
  // the main task's 12-entry chain verifies, the detached copy
  // with its PAYOUT_COMPLETE payoutAmount raised by 1 does not.
  assert.equal(historyChainVerified, true);
  assert.equal(tamperedChainVerified, false);
  assert.equal(tamperedPayoutAmount, 10099.5);
  // An independent re-verification of the returned task agrees,
  // and a hand-built tamper in the test (not the demo's own copy)
  // is detected the same way — the segment is not self-certifying.
  assert.equal(verifyHistoryChain(task.history), true);
  const crossCheck = task.history.map((entry) => ({ ...entry }));
  const crossEntry = crossCheck.find((e) => e.event === "PAYOUT_COMPLETE")!;
  crossEntry.payoutAmount = crossEntry.payoutAmount! + 1;
  assert.equal(verifyHistoryChain(crossCheck), false);
  // The original is untouched: its PAYOUT_COMPLETE amount is
  // still the fixture value and its chain still verifies.
  assert.equal(
    task.history.find((h) => h.event === "PAYOUT_COMPLETE")!.payoutAmount,
    10098.5,
  );
  assert.equal(task.history.length, 12);
  // The segment is printed after the main history and before the
  // SLA branch, with its three lines verbatim.
  const chainAt = text.indexOf("Audit hash chain (verifyHistoryChain on the main task history):");
  assert.ok(
    chainAt > text.indexOf("History (append-only audit trail):"),
    "chain segment must follow the main history",
  );
  assert.ok(
    text.indexOf("SLA watchdog branch") > chainAt,
    "SLA branch must follow the chain segment",
  );
  assert.match(
    text,
    /intact history: verifyHistoryChain: true \(12 entries, genesis-linked, every hash recomputes\)/,
  );
  assert.match(
    text,
    /tampered copy: PAYOUT_COMPLETE payoutAmount 10098\.5 -> 10099\.5 — verifyHistoryChain: false \(tamper detected: the stored hash no longer recomputes\)/,
  );
  assert.match(
    text,
    /original history after the tamper check: verifyHistoryChain: true \(detached copy — the task's own history is untouched\)/,
  );
});

test("demo audit hash-chain segment is deterministic in outcome: two runs agree on all three verdicts and lines", async () => {
  const chainLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Audit hash chain (verifyHistoryChain on the main task history):"),
      ls.indexOf("SLA watchdog branch (second task, advisory deadline):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = chainLines(a.lines);
  // Header + intact + tampered + original lines; the segment
  // prints no timestamps or hashes (only verdicts and the fixed
  // fixture amounts), so no normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, chainLines(b.lines));
  assert.deepEqual(
    [a.historyChainVerified, a.tamperedChainVerified, a.tamperedPayoutAmount],
    [b.historyChainVerified, b.tamperedChainVerified, b.tamperedPayoutAmount],
  );
});

test("demo builds the payout webhook from the settled task and verifies it (structured)", async () => {
  const { webhook, webhookVerified, lines } = await runDemo();
  const { payload, signature } = webhook;

  // Payload fields derive from the PAYOUT_COMPLETE audit entry — the
  // structured values the old subprocess test could only regex-shape.
  // The signing instant and event id are the demo's pinned literals
  // (DEMO_WEBHOOK_NOW / DEMO_WEBHOOK_EVENT_ID), so the payload — and
  // the signature over it — is identical on every run.
  assert.equal(payload.event, "PAYOUT_COMPLETE");
  assert.equal(payload.taskId, "DEMO-001");
  assert.equal(payload.payoutRef, "xfer-88f2");
  assert.equal(payload.payoutAmount, 10098.5);
  assert.equal(payload.at, DEMO_WEBHOOK_NOW);
  assert.equal(payload.eventId, DEMO_WEBHOOK_EVENT_ID);
  assert.match(signature, /^sha256=[0-9a-f]{64}$/);
  // The demo's own receiver-side check passes, and an independent
  // re-verification agrees; tampering with a signed field breaks it.
  assert.equal(webhookVerified, true);
  assert.equal(verifyPayoutWebhook(payload, signature, DEMO_WEBHOOK_SECRET), true);
  assert.equal(
    verifyPayoutWebhook(
      { ...payload, payoutAmount: 1 },
      signature,
      DEMO_WEBHOOK_SECRET,
    ),
    false,
  );
  // The webhook section is printed after the SLA branch.
  const text = lines.join("\n");
  assert.ok(
    text.indexOf("Payout webhook (signed PAYOUT_COMPLETE notification):") >
      text.indexOf("SLA watchdog branch"),
    "payout webhook section must follow the SLA branch",
  );
  assert.match(text, /verifyPayoutWebhook: ok/);
});

test("demo shows the PayoutWebhookPayload shape segment: complete signed-body JSON, field set and signature coverage (structured)", async () => {
  const {
    webhook,
    payoutPayload,
    payoutPayloadJson,
    payoutPayloadKeys,
    payoutPayloadJsonVerified,
    payoutPayloadTamperedJsonVerified,
    lines,
  } = await runDemo();

  // The typed payload is the main webhook's payload, with the
  // hand-pinned field set in canonical (signed) key order and
  // every value at its JSON type: payoutAmount is a number, the
  // rest are strings, and quotedAmount is absent because the
  // main task's ACCEPT entry carries no quote.
  assert.equal(payoutPayload, webhook.payload);
  assert.deepEqual(payoutPayloadKeys, [
    "at",
    "event",
    "eventId",
    "payoutAmount",
    "payoutRef",
    "taskId",
  ]);
  assert.equal(payoutPayload.event, "PAYOUT_COMPLETE");
  assert.equal(payoutPayload.taskId, "DEMO-001");
  assert.equal(payoutPayload.payoutRef, "xfer-88f2");
  assert.equal(payoutPayload.payoutAmount, 10098.5);
  assert.equal(typeof payoutPayload.payoutAmount, "number");
  assert.equal(payoutPayload.quotedAmount, undefined);
  assert.equal(payoutPayload.at, DEMO_WEBHOOK_NOW);
  assert.equal(payoutPayload.eventId, DEMO_WEBHOOK_EVENT_ID);

  // The printed JSON is the exact signed body: it round-trips to
  // the payload, verifies as a raw string body under the demo
  // secret, and a one-byte tamper of the amount inside the
  // string breaks verification — the signature covers every
  // payload field in these bytes.
  assert.equal(
    payoutPayloadJson,
    `{"at":"${DEMO_WEBHOOK_NOW}","event":"PAYOUT_COMPLETE","eventId":"${DEMO_WEBHOOK_EVENT_ID}","payoutAmount":10098.5,"payoutRef":"xfer-88f2","taskId":"DEMO-001"}`,
  );
  assert.deepEqual(JSON.parse(payoutPayloadJson), payoutPayload);
  assert.equal(payoutPayloadJsonVerified, true);
  assert.equal(payoutPayloadTamperedJsonVerified, false);
  assert.equal(
    verifyPayoutWebhook(payoutPayloadJson, webhook.signature, DEMO_WEBHOOK_SECRET),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(
      payoutPayloadJson.replace("10098.5", "10099.5"),
      webhook.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    false,
  );
  // The parsed body verifies through the object path too, which
  // canonicalizes before comparing.
  assert.equal(
    verifyPayoutWebhook(
      JSON.parse(payoutPayloadJson),
      webhook.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    true,
  );

  // The segment is printed after the HMAC webhook section and
  // before the Ed25519 segment, with the printed lines verbatim.
  const text = lines.join("\n");
  const segAt = text.indexOf(
    "Payout webhook payload shape (PayoutWebhookPayload — the signed body):",
  );
  assert.ok(
    segAt > text.indexOf("Payout webhook (signed PAYOUT_COMPLETE notification):"),
    "payload shape segment must follow the HMAC webhook section",
  );
  assert.ok(
    text.indexOf("Payout webhook, Ed25519 public-key path") > segAt,
    "Ed25519 segment must follow the payload shape segment",
  );
  assert.ok(text.includes(`  payload JSON: ${payoutPayloadJson}`));
  assert.ok(
    text.includes(
      "  field set (canonical key order): at, event, eventId, payoutAmount, payoutRef, taskId (6 fields; quotedAmount omitted — the main task's ACCEPT entry carries no quote)",
    ),
  );
  assert.ok(
    text.includes(
      "  signature coverage: the HMAC-SHA256 signature signs exactly the payload JSON bytes above — every payload field, and nothing else (not the signature itself, not delivery headers); verifyPayoutWebhook(payload JSON, signature, secret): true; the same JSON with payoutAmount 10098.5 -> 10099.5: false (one changed byte breaks it)",
    ),
  );
});

test("demo PayoutWebhookPayload shape segment is deterministic: two runs print byte-identical segment lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout webhook payload shape (PayoutWebhookPayload — the signed body):",
      ) - 1,
      ls.indexOf(
        "Payout webhook, Ed25519 public-key path (signed PAYOUT_COMPLETE notification):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  // Blank line + header + payload JSON / field set / coverage
  // lines; every value is a fixed literal, so no normalization
  // is needed.
  assert.equal(segment(a.lines).length, 5);
  assert.deepEqual(segment(a.lines), segment(b.lines));
  assert.equal(a.payoutPayloadJson, b.payoutPayloadJson);
  assert.deepEqual(a.payoutPayloadKeys, b.payoutPayloadKeys);
  assert.equal(a.payoutPayloadJsonVerified, b.payoutPayloadJsonVerified);
  assert.equal(
    a.payoutPayloadTamperedJsonVerified,
    b.payoutPayloadTamperedJsonVerified,
  );
});

test("demo shows the Ed25519 public-key payout webhook segment: keyId travels, public key verifies, tamper and unknown keyId fail closed (structured)", async () => {
  const {
    ed25519Webhook,
    ed25519WebhookVerified,
    ed25519WebhookTamperedVerified,
    ed25519WebhookWrongKeyIdVerified,
    lines,
  } = await runDemo();
  const { payload, signature, keyId } = ed25519Webhook;

  // Payload fields derive from the same PAYOUT_COMPLETE audit entry
  // as the HMAC webhook — only `at` / `eventId` differ (the
  // segment's own pinned literals), so the payload — and the
  // signature over it — is identical on every run.
  assert.equal(keyId, DEMO_PAYOUT_WEBHOOK_ED25519_KEY_ID);
  assert.equal(payload.event, "PAYOUT_COMPLETE");
  assert.equal(payload.taskId, "DEMO-001");
  assert.equal(payload.payoutRef, "xfer-88f2");
  assert.equal(payload.payoutAmount, 10098.5);
  assert.equal(payload.at, DEMO_PAYOUT_WEBHOOK_ED25519_NOW);
  assert.equal(payload.eventId, DEMO_PAYOUT_WEBHOOK_ED25519_EVENT_ID);
  assert.match(signature, /^ed25519=[A-Za-z0-9+/]{86}==$/);
  // The demo's own receiver-side checks: the public key verifies,
  // the one-byte-tampered copy does not, and an unknown keyId
  // fails closed through the resolver.
  assert.equal(ed25519WebhookVerified, true);
  assert.equal(ed25519WebhookTamperedVerified, false);
  assert.equal(ed25519WebhookWrongKeyIdVerified, false);
  // An independent re-derivation of the demo key pair from the
  // published seed agrees, and the printed signature prefix is
  // the live signature's first 16 base64 characters — the demo
  // segment is not self-certifying.
  const privateKey = createPrivateKey({
    key: Buffer.concat([
      Buffer.from("302e020100300506032b657004220420", "hex"),
      Buffer.from(DEMO_PAYOUT_WEBHOOK_ED25519_SEED, "utf8"),
    ]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey(privateKey);
  assert.equal(
    verifyPayoutWebhook(payload, signature, undefined, { publicKey }),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(
      { ...payload, payoutAmount: 10099.5 },
      signature,
      undefined,
      { publicKey },
    ),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(payload, signature, undefined, {
      keyResolver: (id) =>
        id === DEMO_PAYOUT_WEBHOOK_ED25519_KEY_ID ? publicKey : undefined,
      keyId: "demo-unknown-key-999",
    }),
    false,
  );
  // The segment is printed after the HMAC webhook section and
  // before the dedupe segment, with the printed lines verbatim
  // (the keyId travels as the X-Key-Id header; only the signature
  // prefix is printed, marked with an ellipsis).
  const text = lines.join("\n");
  const segAt = text.indexOf(
    "Payout webhook, Ed25519 public-key path (signed PAYOUT_COMPLETE notification):",
  );
  assert.ok(
    segAt > text.indexOf("Payout webhook (signed PAYOUT_COMPLETE notification):"),
    "Ed25519 segment must follow the HMAC webhook section",
  );
  assert.ok(
    text.indexOf("Receiver-side dedupe (PayoutEventDedupe on the webhook's eventId):") >
      segAt,
    "dedupe segment must follow the Ed25519 segment",
  );
  assert.match(text, /keyId:       demo-ed25519-key-001 \(sent as the X-Key-Id header\)/);
  assert.ok(text.includes(`signature:   ${signature.slice(0, 24)}…`));
  assert.match(text, /verifyPayoutWebhook with publicKey: ok/);
  assert.match(
    text,
    /tampered payload \(payoutAmount 10098\.5 -> 10099\.5, one byte of the signed body\): verifyPayoutWebhook: false/,
  );
  assert.match(
    text,
    /unknown keyId via keyResolver: verifyPayoutWebhook: false \(fail-closed\)/,
  );
});

test("demo Ed25519 webhook segment is deterministic: two runs print byte-identical segment lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout webhook, Ed25519 public-key path (signed PAYOUT_COMPLETE notification):",
      ) - 1,
      ls.indexOf("Receiver-side dedupe (PayoutEventDedupe on the webhook's eventId):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  // Blank line + header + 5 printed lines; the key pair is
  // derived from the fixed demo seed, so the signature prefix is
  // a fixed literal too — no normalization is needed.
  const segA = segment(a.lines);
  assert.equal(segA.length, 7);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.ed25519Webhook.signature, b.ed25519Webhook.signature);
  assert.deepEqual(
    [
      a.ed25519WebhookVerified,
      a.ed25519WebhookTamperedVerified,
      a.ed25519WebhookWrongKeyIdVerified,
    ],
    [
      b.ed25519WebhookVerified,
      b.ed25519WebhookTamperedVerified,
      b.ed25519WebhookWrongKeyIdVerified,
    ],
  );
});

test("demo shows the receiver-side dedupe segment in-process: first delivery booked, redelivery skipped, same id accepted again after the TTL", async () => {
  const { dedupeFirst, dedupeRedelivery, dedupeAfterTtl, webhook, lines } = await runDemo();
  const text = lines.join("\n");

  // The three structured outcomes are the hand-written expectations
  // for checkAndRecord's contract (false = first sighting, true =
  // duplicate within the TTL, false again once the record expired).
  assert.equal(dedupeFirst, false);
  assert.equal(dedupeRedelivery, true);
  assert.equal(dedupeAfterTtl, false);
  // An independent dedupe instance under the same fixed-clock /
  // TTL setup reproduces the same three outcomes for the demo
  // webhook's eventId — the demo segment is not self-certifying.
  let nowMs = Date.parse("2026-03-18T09:00:00.000Z");
  const replay = new PayoutEventDedupe({ ttlMs: 60_000, now: () => nowMs });
  assert.equal(replay.checkAndRecord(webhook.payload.eventId), false);
  assert.equal(replay.checkAndRecord(webhook.payload.eventId), true);
  nowMs += 60_000; // exactly the TTL: the record has expired
  assert.equal(replay.checkAndRecord(webhook.payload.eventId), false);
  // The segment is printed after the single webhook section and
  // before the batch section, with the three delivery lines
  // verbatim (the fixed clock start and the TTL-advanced instant
  // are fixed literals).
  const dedupeAt = text.indexOf("Receiver-side dedupe (PayoutEventDedupe on the webhook's eventId):");
  assert.ok(
    dedupeAt > text.indexOf("Payout webhook (signed PAYOUT_COMPLETE notification):"),
    "dedupe segment must follow the single webhook section",
  );
  assert.ok(
    text.indexOf("Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):") > dedupeAt,
    "batch section must follow the dedupe segment",
  );
  assert.match(
    text,
    /dedupe ttl: 60000 ms \(demo policy; the library default is 3600000 ms\) — clock injected and fixed at 2026-03-18T09:00:00\.000Z/,
  );
  assert.match(text, /delivery 1: eventId \S+ -> checkAndRecord false \(new event, payout booked\)/);
  assert.match(
    text,
    /delivery 2: same eventId redelivered -> checkAndRecord true \(duplicate, skipped — no second booking\)/,
  );
  assert.match(
    text,
    /delivery 3: clock advanced by exactly the ttl to 2026-03-18T09:01:00\.000Z -> checkAndRecord false \(record expired at the ttl boundary, accepted again\)/,
  );
});

test("demo dedupe segment is deterministic in outcome: two runs agree on all three checkAndRecord results", async () => {
  const dedupeLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Receiver-side dedupe (PayoutEventDedupe on the webhook's eventId):"),
      ls.indexOf(
        "Dedupe read-only probe (PayoutEventDedupe.has(eventId) before verify):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  // Header + ttl line + 3 delivery lines; the only varying value
  // is the main webhook's random eventId, normalized away — the
  // segment's clock is injected and fixed, never the wall clock.
  const segA = dedupeLines(a.lines);
  assert.equal(segA.length, 5);
  assert.equal(normalize(segA.join("\n")), normalize(dedupeLines(b.lines).join("\n")));
  assert.deepEqual(
    [a.dedupeFirst, a.dedupeRedelivery, a.dedupeAfterTtl],
    [b.dedupeFirst, b.dedupeRedelivery, b.dedupeAfterTtl],
  );
});

test("demo shows the dedupe read-only probe segment in-process: has is false before recording, true after, stats unmoved, false again at the TTL boundary", async () => {
  const {
    dedupeProbeHasUnseen,
    dedupeProbeFirst,
    dedupeProbeStatsAfterRecord,
    dedupeProbeHasSeen,
    dedupeProbeStatsAfterHas,
    dedupeProbeHasAgain,
    dedupeProbeHasExpired,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations for the probe contract: an unseen id
  // probes false without being recorded (the following
  // checkAndRecord still sees it as first-sighting), a seen id
  // probes true, and an expired id probes false again.
  assert.equal(dedupeProbeHasUnseen, false);
  assert.equal(dedupeProbeFirst, false);
  assert.deepEqual(dedupeProbeStatsAfterRecord, {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
  assert.equal(dedupeProbeHasSeen, true);
  assert.equal(dedupeProbeHasAgain, true);
  // The probes moved nothing: the stats snapshot after them is
  // identical to the post-record snapshot.
  assert.deepEqual(dedupeProbeStatsAfterHas, dedupeProbeStatsAfterRecord);
  assert.equal(dedupeProbeHasExpired, false);
  // An independent dedupe instance under the same fixed-clock /
  // TTL setup reproduces the same probe outcomes — the demo
  // segment is not self-certifying.
  let nowMs = Date.parse("2026-03-18T09:02:00.000Z");
  const replay = new PayoutEventDedupe({ ttlMs: 60_000, now: () => nowMs });
  assert.equal(replay.has("evt_demo_probe_001"), false);
  assert.equal(replay.checkAndRecord("evt_demo_probe_001"), false);
  assert.deepEqual(replay.stats(), {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
  assert.equal(replay.has("evt_demo_probe_001"), true);
  assert.equal(replay.has("evt_demo_probe_001"), true);
  assert.deepEqual(replay.stats(), {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
  nowMs += 60_000; // exactly the TTL: the record has expired
  assert.equal(replay.has("evt_demo_probe_001"), false);
  // The segment is printed after the receiver-side dedupe segment
  // and before the batch section, with its lines verbatim (the
  // fixed clock start and the TTL-advanced instant are fixed
  // literals).
  const probeAt = text.indexOf(
    "Dedupe read-only probe (PayoutEventDedupe.has(eventId) before verify):",
  );
  assert.ok(
    probeAt >
      text.indexOf(
        "Receiver-side dedupe (PayoutEventDedupe on the webhook's eventId):",
      ),
    "probe segment must follow the dedupe segment",
  );
  assert.ok(
    text.indexOf(
      "Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):",
    ) > probeAt,
    "batch section must follow the probe segment",
  );
  assert.match(
    text,
    /probe dedupe \(fixed clock 2026-03-18T09:02:00\.000Z, TTL 60000 ms\): eventId evt_demo_probe_001 — has: false \(unseen, records nothing\)/,
  );
  assert.match(
    text,
    /checkAndRecord: false \(first sighting, recorded\) — stats size 1, hits 0, misses 1, evictions 0/,
  );
  assert.match(
    text,
    /has: true \(seen — the probe moved nothing, stats still size 1, hits 0, misses 1, evictions 0\)/,
  );
  assert.match(text, /has again: true \(probing never consumes the record\)/);
  assert.match(
    text,
    /clock advanced by exactly the ttl to 2026-03-18T09:03:00\.000Z -> has: false \(record expired at the ttl boundary, not revived\)/,
  );
  // Two runs agree on the segment lines and the probe outcomes.
  const probeLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Dedupe read-only probe (PayoutEventDedupe.has(eventId) before verify):",
      ),
      ls.indexOf(
        "Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):",
      ) - 1,
    );
  const b = await runDemo();
  const segA = probeLines(lines);
  assert.equal(segA.length, 6);
  assert.equal(
    normalize(segA.join("\n")),
    normalize(probeLines(b.lines).join("\n")),
  );
  assert.deepEqual(
    [
      dedupeProbeHasUnseen,
      dedupeProbeFirst,
      dedupeProbeHasSeen,
      dedupeProbeHasAgain,
      dedupeProbeHasExpired,
    ],
    [
      b.dedupeProbeHasUnseen,
      b.dedupeProbeFirst,
      b.dedupeProbeHasSeen,
      b.dedupeProbeHasAgain,
      b.dedupeProbeHasExpired,
    ],
  );
});

test("demo shows the SLA watchdog branch in-process: screening finds DEMO-002, then EXPIRE lands it in EXPIRED", async () => {
  const { overdueTask, overdueFound, lines } = await runDemo();
  const text = lines.join("\n");

  assert.deepEqual(
    overdueFound.map((t) => t.id),
    ["DEMO-002"],
  );
  assert.equal(overdueTask.id, "DEMO-002");
  assert.equal(overdueTask.state, "EXPIRED");
  assert.equal(overdueTask.isTerminal, true);
  // Fixed-literal branch timestamps: no wall clock anywhere here.
  assert.deepEqual(
    overdueTask.history.map((h) => [h.event, h.from, h.to, h.actor, h.at]),
    [
      ["PUBLISH", "DRAFT", "OPEN", "researcher", "2026-03-01T09:00:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "contributor", "2026-03-01T09:05:00.000Z"],
      ["EXPIRE", "ACCEPTED", "EXPIRED", "watchdog", "2026-03-06T09:00:00.000Z"],
    ],
  );
  assert.equal(overdueTask.getSlaDeadline("ACCEPTED"), "2026-03-03T09:00:00.000Z");
  assert.match(text, /SLA deadline \(ACCEPTED\): 2026-03-03T09:00:00\.000Z/);
  assert.match(
    text,
    /expiredTasks\(\[DEMO-001, DEMO-002\], 2026-03-06T09:00:00\.000Z\): DEMO-002 \(1 overdue\)/,
  );
  assert.match(text, /DEMO-002 still ACCEPTED: the deadline alone never expires a task/);
  assert.match(text, /Final state \(SLA branch\): EXPIRED \(terminal: true\)/);
  const screenAt = text.indexOf("expiredTasks([DEMO-001, DEMO-002]");
  const expireAt = text.indexOf("EXPIRE", screenAt);
  assert.ok(screenAt >= 0 && expireAt > screenAt, "EXPIRE must follow the screening line");
});

test("demo shows the DISPUTE appeal branch in-process: DISPUTE lands DEMO-003 in DISPUTED, arbitration returns it to REJECTED", async () => {
  const { disputeTask, lines } = await runDemo();
  const text = lines.join("\n");

  assert.equal(disputeTask.id, "DEMO-003");
  assert.equal(disputeTask.state, "REJECTED");
  assert.equal(disputeTask.isTerminal, false);
  // Fixed-literal branch timestamps: no wall clock anywhere here.
  assert.deepEqual(
    disputeTask.history.map((h) => [h.event, h.from, h.to, h.actor, h.at]),
    [
      ["PUBLISH", "DRAFT", "OPEN", "researcher", "2026-03-10T09:00:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "contributor", "2026-03-10T09:05:00.000Z"],
      ["START_CAPTURE", "ACCEPTED", "CAPTURING", "contributor", "2026-03-10T09:10:00.000Z"],
      ["SUBMIT", "CAPTURING", "SUBMITTED", "contributor", "2026-03-11T09:00:00.000Z"],
      ["BEGIN_REVIEW", "SUBMITTED", "IN_REVIEW", "reviewer", "2026-03-11T09:05:00.000Z"],
      ["REJECT", "IN_REVIEW", "REJECTED", "reviewer", "2026-03-11T09:10:00.000Z"],
      ["DISPUTE", "REJECTED", "DISPUTED", "contributor", "2026-03-11T10:00:00.000Z"],
      ["ARBITRATE_REJECT", "DISPUTED", "REJECTED", "moderator", "2026-03-12T09:00:00.000Z"],
    ],
  );
  assert.match(text, /DISPUTE\s+REJECTED\s+-> DISPUTED\s+\(contributor\)/);
  assert.match(text, /ARBITRATE_REJECT DISPUTED\s+-> REJECTED\s+\(moderator\)/);
  assert.match(text, /Final state \(DISPUTE branch\): REJECTED \(terminal: false\)/);
  assert.match(
    text,
    /dispute budget: 1 of 1 DISPUTEs used \(demo sets maxDisputes: 1; the library default is unlimited\)/,
  );
  // The appeal consumed the demo's budget of 1: a second DISPUTE throws
  // the explicit budget error and leaves no trace in the history.
  assert.throws(
    () =>
      disputeTask.dispatch("DISPUTE", {
        actor: "contributor",
        at: "2026-03-12T10:00:00.000Z",
      }),
    /dispute budget exhausted: 1 of 1 DISPUTEs already used/,
  );
  assert.equal(disputeTask.state, "REJECTED");
  assert.equal(disputeTask.history.length, 8);
  // The dispute branch is printed after the SLA branch and before the
  // payout webhook section (the reconciliation branch now closes the
  // demo, after the batch section).
  const disputeAt = text.indexOf("DISPUTE appeal branch");
  assert.ok(
    disputeAt > text.indexOf("SLA watchdog branch"),
    "DISPUTE branch must follow the SLA branch",
  );
  assert.ok(
    text.indexOf("Payout webhook (signed PAYOUT_COMPLETE notification):") > disputeAt,
    "payout webhook section must follow the DISPUTE branch",
  );
});

test("demo builds the batch payout webhooks in-process: per-item isolation and per-item verification", async () => {
  const { batchResults, batchVerified, lines } = await runDemo();
  const text = lines.join("\n");

  // One result per demo task, in input order.
  assert.equal(batchResults.length, 3);
  assert.deepEqual(
    batchResults.map((r) => r.taskId),
    ["DEMO-001", "DEMO-002", "DEMO-003"],
  );
  // The PAID main task builds, with the deterministic factory's first
  // eventId, the shared fixed `now`, and the audit-derived settlement
  // fields; it verifies under the demo secret.
  const first = batchResults[0]!;
  assert.ok(first.webhook);
  assert.equal(first.error, undefined);
  assert.equal(first.webhook.payload.eventId, "evt_demo_batch_001");
  assert.equal(first.webhook.payload.at, "2026-03-13T09:00:00.000Z");
  assert.equal(first.webhook.payload.payoutRef, "xfer-88f2");
  assert.equal(first.webhook.payload.payoutAmount, 10098.5);
  assert.deepEqual(batchVerified, [true, undefined, undefined]);
  assert.equal(
    verifyPayoutWebhook(first.webhook.payload, first.webhook.signature, DEMO_WEBHOOK_SECRET),
    true,
  );
  // Each non-PAID branch task lands as { taskId, error } only — the
  // single build's exact error — and DEMO-003 is still attempted
  // after DEMO-002 errors (per-item isolation, never blocking).
  assert.equal(batchResults[1]!.webhook, undefined);
  assert.equal(
    batchResults[1]!.error,
    "cannot build payout webhook: task DEMO-002 is in state EXPIRED, only PAID tasks have a completed settlement to announce",
  );
  assert.equal(batchResults[2]!.webhook, undefined);
  assert.equal(
    batchResults[2]!.error,
    "cannot build payout webhook: task DEMO-003 is in state REJECTED, only PAID tasks have a completed settlement to announce",
  );
  // The batch section is printed after the single webhook section,
  // with one line per result plus the summary (the fan-out delivery
  // segment follows it).
  const batchAt = text.indexOf("Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):");
  assert.ok(
    batchAt > text.indexOf("Payout webhook (signed PAYOUT_COMPLETE notification):"),
    "batch section must follow the single webhook section",
  );
  assert.match(
    text,
    /DEMO-001: webhook eventId=evt_demo_batch_001 payoutRef=xfer-88f2 payoutAmount=10098\.5 verifyPayoutWebhook: ok/,
  );
  assert.match(text, /batch: 1 webhook\(s\) built, 2 error\(s\)/);
});

test("demo batch segment is deterministic: two runs print byte-identical batch lines", async () => {
  const batchLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):"),
      ls.indexOf("Payout webhook fan-out delivery (deliverPayoutWebhookToMany to 3 endpoints, fake fetch — no real network):") - 1,
    );
  const a = batchLines((await runDemo()).lines);
  const b = batchLines((await runDemo()).lines);
  assert.equal(a.length, 6);
  assert.deepEqual(a, b);
  // The fixed shared `now` is printed literally — no wall clock, no
  // random eventId anywhere in the segment.
  assert.match(a.join("\n"), /shared now: 2026-03-13T09:00:00\.000Z/);
});

test("demo shows the reconciliation screening branch in-process: unreconciled, mismatched, and total match the hand-computed expectations", async () => {
  const {
    unreconciledTask,
    mismatchedTask,
    refNoAmountTask,
    unreconciledFound,
    mismatchedFound,
    totalPaid,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // All three branch tasks are driven to PAID under fixed-literal
  // timestamps — no wall clock anywhere in any history.
  for (const [task, firstDay, secondDay] of [
    [unreconciledTask, "2026-03-14", "2026-03-15"],
    [mismatchedTask, "2026-03-16", "2026-03-17"],
    [refNoAmountTask, "2026-03-18", "2026-03-19"],
  ] as const) {
    assert.equal(task.state, "PAID");
    assert.equal(task.isTerminal, true);
    assert.equal(task.history.length, 8);
    assert.ok(task.history.slice(0, 3).every((h) => h.at.startsWith(firstDay)));
    assert.ok(task.history.slice(3).every((h) => h.at.startsWith(secondDay)));
  }
  // DEMO-004's deliberate flaw is evidence only: its PAYOUT_COMPLETE
  // entry records the settled amount but no payoutRef, and its
  // ACCEPT quote equals the settled amount.
  const unreconciledComplete = unreconciledTask.history.at(-1)!;
  assert.equal(unreconciledComplete.event, "PAYOUT_COMPLETE");
  assert.equal(unreconciledComplete.payoutRef, undefined);
  assert.equal(unreconciledComplete.payoutAmount, 2500);
  assert.equal(
    unreconciledTask.history.find((h) => h.event === "ACCEPT")!.quotedAmount,
    2500,
  );
  // DEMO-005's deliberate flaw is the amount only: evidenced under a
  // payoutRef, but settled 249.5 under its ACCEPT quote.
  const mismatchedComplete = mismatchedTask.history.at(-1)!;
  assert.equal(mismatchedComplete.event, "PAYOUT_COMPLETE");
  assert.equal(mismatchedComplete.payoutRef, "xfer-91c7");
  assert.equal(mismatchedComplete.payoutAmount, 3750.5);
  assert.equal(
    mismatchedTask.history.find((h) => h.event === "ACCEPT")!.quotedAmount,
    4000,
  );
  // DEMO-096's deliberate flaw is the amount: it settles under a
  // payoutRef but records no payoutAmount and no ACCEPT quote, so
  // the reference alone cannot evidence the money.
  const refNoAmountComplete = refNoAmountTask.history.at(-1)!;
  assert.equal(refNoAmountComplete.event, "PAYOUT_COMPLETE");
  assert.equal(refNoAmountComplete.payoutRef, "xfer-91c8");
  assert.equal(refNoAmountComplete.payoutAmount, undefined);
  assert.equal(
    refNoAmountTask.history.find((h) => h.event === "ACCEPT")!.quotedAmount,
    undefined,
  );
  // The three screens over all six demo tasks hit exactly the
  // hand-computed expectations written in the demo source: the main
  // task (ref recorded, no quote) is flagged by neither screen, and
  // the EXPIRED / REJECTED tasks contribute nothing to the total —
  // DEMO-096 contributes 0 to it, not a missing amount.
  assert.deepEqual(
    unreconciledFound.map((t) => t.id),
    ["DEMO-004", "DEMO-096"],
  );
  assert.deepEqual(
    mismatchedFound.map((t) => t.id),
    ["DEMO-005"],
  );
  assert.equal(totalPaid, 16349);
  // The screening is pure: every screened task is untouched.
  assert.equal(unreconciledTask.state, "PAID");
  assert.equal(mismatchedTask.state, "PAID");
  assert.equal(refNoAmountTask.state, "PAID");
  assert.equal(unreconciledTask.history.length, 8);
  assert.equal(mismatchedTask.history.length, 8);
  assert.equal(refNoAmountTask.history.length, 8);
  // The branch is printed after the batch section and the fan-out
  // delivery segment (the subscription branch follows it, then the
  // event-sourcing replay segment closes the demo), with the three
  // screening lines verbatim.
  const reconAt = text.indexOf("Reconciliation screening branch (three more PAID tasks, then the finance pass):");
  assert.ok(
    reconAt > text.indexOf("Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):"),
    "reconciliation branch must follow the batch section",
  );
  assert.match(text, /screened: DEMO-001, DEMO-002, DEMO-003, DEMO-004, DEMO-005, DEMO-096 \(all six demo tasks\)/);
  assert.match(
    text,
    /unreconciledPayouts: DEMO-004, DEMO-096 \(2 hits: PAID but the PAYOUT_COMPLETE entry lacks a payoutRef or a payoutAmount\)/,
  );
  assert.match(
    text,
    /mismatchedPayouts: DEMO-005 \(quoted 4000, paid 3750\.5, delta -249\.5\) \(1 hit: settled amount differs from the ACCEPT quote\)/,
  );
  assert.match(text, /totalPaidOut: 16349 \(10098\.5 \+ 2500 \+ 3750\.5 across the PAID tasks; DEMO-096 settled with no recorded amount and contributes 0/);
});

test("demo settlement-complete verdicts pin all four states and agree with unreconciledPayouts", async () => {
  const { settlementCompleteVerdicts, unreconciledFound, lines } = await runDemo();
  const text = lines.join("\n");

  // All four verdicts over the same six demo tasks, in batch order:
  // complete PAID (DEMO-001, DEMO-005), PAID missing a payoutRef
  // (DEMO-004), PAID missing a payoutAmount (DEMO-096), and not
  // PAID at all (DEMO-002 EXPIRED, DEMO-003 REJECTED).
  assert.deepEqual(settlementCompleteVerdicts, [
    { id: "DEMO-001", complete: true },
    { id: "DEMO-002", complete: false },
    { id: "DEMO-003", complete: false },
    { id: "DEMO-004", complete: false },
    { id: "DEMO-005", complete: true },
    { id: "DEMO-096", complete: false },
  ]);
  // Cross-check against the screen the demo just printed: the
  // complete tasks are absent from unreconciledPayouts, and every
  // PAID task the predicate rejects is in it (the non-PAID tasks
  // are never in the screen, so they are excluded from this check).
  const unreconciledIds = unreconciledFound.map((t) => t.id);
  assert.deepEqual(unreconciledIds, ["DEMO-004", "DEMO-096"]);
  for (const { id, complete } of settlementCompleteVerdicts) {
    if (complete) {
      assert.ok(!unreconciledIds.includes(id), `${id} is complete and must not be unreconciled`);
    }
  }
  assert.ok(unreconciledIds.includes("DEMO-004"), "DEMO-004 is PAID without a payoutRef and must be flagged");
  assert.ok(unreconciledIds.includes("DEMO-096"), "DEMO-096 is PAID without a payoutAmount and must be flagged");
  // The branch prints after the finance pass and before the
  // quoted-total branch, with the four verdicts verbatim.
  const verdictsAt = text.indexOf(
    "Settlement-complete verdicts (isSettlementComplete over the screened batch):",
  );
  assert.ok(verdictsAt > text.indexOf("totalPaidOut: 16349"), "verdicts branch must follow the finance pass");
  assert.ok(
    verdictsAt <
      text.indexOf(
        "Quoted-total branch (totalQuoted over the screened batch + one rejected task with a quote):",
      ),
    "verdicts branch must precede the quoted-total branch",
  );
  assert.match(text, /DEMO-001: complete \(PAID, payoutRef xfer-88f2 \+ payoutAmount 10098\.5\)/);
  assert.match(text, /DEMO-002: incomplete \(EXPIRED, not PAID\)/);
  assert.match(text, /DEMO-003: incomplete \(REJECTED, not PAID\)/);
  assert.match(text, /DEMO-004: incomplete \(PAID, PAYOUT_COMPLETE lacks a payoutRef\)/);
  assert.match(text, /DEMO-005: complete \(PAID, payoutRef xfer-91c7 \+ payoutAmount 3750\.5\)/);
  assert.match(text, /DEMO-096: incomplete \(PAID, PAYOUT_COMPLETE lacks a payoutAmount\)/);
  assert.match(
    text,
    /cross-check: the complete tasks \(DEMO-001, DEMO-005\) are absent from unreconciledPayouts, and every PAID task the predicate rejects \(DEMO-004, DEMO-096\) is in it/,
  );
});

test("demo settlement-complete segment is deterministic: two runs print byte-identical verdict lines", async () => {
  const verdictLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Settlement-complete verdicts (isSettlementComplete over the screened batch):"),
      ls.indexOf("Quoted-total branch (totalQuoted over the screened batch + one rejected task with a quote):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = verdictLines(a.lines);
  // Header + 6 verdicts + cross-check; every value is a fixed
  // fixture, so no normalization is needed.
  assert.equal(segA.length, 8);
  assert.deepEqual(segA, verdictLines(b.lines));
  assert.deepEqual(a.settlementCompleteVerdicts, b.settlementCompleteVerdicts);
});

test("demo quotes the owed half of the finance pass: totalQuoted pins 6500 and the gap -9849", async () => {
  const { quotedRejectedTask, totalPaid, totalQuoted, lines } = await runDemo();
  const text = lines.join("\n");

  // The owed half sums only PAID tasks' last ACCEPT quotes: 2500
  // (DEMO-004) + 4000 (DEMO-005). DEMO-001 is PAID but quoteless,
  // DEMO-096 is PAID with a reference but no quote and no amount,
  // DEMO-002/DEMO-003 are not PAID.
  assert.equal(totalQuoted, 6500);
  // The exclusion probe: DEMO-085 was ACCEPTed with a quote of 9999
  // and then REJECTed in review, so its quote never settles — adding
  // it to the batch leaves the total unchanged (the demo's own
  // fail-fast check pins the same equality in-process).
  assert.equal(quotedRejectedTask.id, "DEMO-085");
  assert.equal(quotedRejectedTask.state, "REJECTED");
  assert.equal(quotedRejectedTask.isTerminal, false);
  assert.equal(quotedRejectedTask.history.length, 6);
  assert.deepEqual(
    quotedRejectedTask.history.map((h) => [h.event, h.from, h.to]),
    [
      ["PUBLISH", "DRAFT", "OPEN"],
      ["ACCEPT", "OPEN", "ACCEPTED"],
      ["START_CAPTURE", "ACCEPTED", "CAPTURING"],
      ["SUBMIT", "CAPTURING", "SUBMITTED"],
      ["BEGIN_REVIEW", "SUBMITTED", "IN_REVIEW"],
      ["REJECT", "IN_REVIEW", "REJECTED"],
    ],
  );
  assert.equal(
    quotedRejectedTask.history.find((h) => h.event === "ACCEPT")!.quotedAmount,
    9999,
  );
  // The batch settled more than it was quoted, because DEMO-001
  // settled 10098.5 with no recorded quote: 6500 - 16349 = -9849.
  assert.equal(totalPaid, 16349);
  assert.equal(totalQuoted - totalPaid, -9849);
  // The branch prints after the totalPaidOut line and before the
  // minor-unit display branch, with the pinned numbers verbatim.
  const quotedAt = text.indexOf(
    "Quoted-total branch (totalQuoted over the screened batch + one rejected task with a quote):",
  );
  assert.ok(quotedAt > text.indexOf("totalPaidOut: 16349"), "quoted branch must follow the finance pass");
  assert.ok(
    quotedAt < text.indexOf("Minor-unit display branch (formatMinorUnits over the settlement amounts):"),
    "quoted branch must precede the minor-unit display branch",
  );
  assert.match(
    text,
    /DEMO-085: ACCEPT quoted 9999, then REJECTED in review \(a quote on a non-PAID task must not enter the owed total\)/,
  );
  assert.match(
    text,
    /totalQuoted: 6500 \(2500 \+ 4000 across the 2 quoted PAID tasks; DEMO-001 has no quote, DEMO-002 and DEMO-003 are not PAID, DEMO-085 was quoted 9999 but rejected\)/,
  );
  assert.match(
    text,
    /quoted-vs-settled gap: totalQuoted - totalPaidOut = 6500 - 16349 = -9849 \(negative: the batch settled more than it was quoted — DEMO-001 settled 10098\.5 with no recorded quote\)/,
  );
});

test("demo reconciliation segment is deterministic: two runs print byte-identical reconciliation lines", async () => {
  const reconLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Reconciliation screening branch (three more PAID tasks, then the finance pass):"),
      ls.indexOf("Minor-unit display branch (formatMinorUnits over the settlement amounts):") - 1,
    );
  const a = reconLines((await runDemo()).lines);
  const b = reconLines((await runDemo()).lines);
  // Header + (task header + 8 transitions + note) x3 + 4 screening
  // lines + 9 settlement-complete lines (blank, header, 6 verdicts,
  // cross-check) + 5 quoted-total lines (blank, header, DEMO-085
  // note, totalQuoted, gap); every timestamp in the segment is a
  // fixed literal that never reaches the printed lines, so no
  // normalization is needed.
  assert.equal(a.length, 49);
  assert.deepEqual(a, b);
});

test("demo shows the minor-unit display branch in-process: #577 vectors render exactly", async () => {
  const { formatMinorUnitsCases, formatMinorUnitsTotal, totalPaid, lines } =
    await runDemo();
  const text = lines.join("\n");
  // Hand-written expectations, independent of the demo's own table:
  // the same vectors the #577 unit tests pin (positive, zero,
  // negative, large), so a drift in either place shows up here.
  const expectedFormatted = [
    "100.98",
    "0.01",
    "1.00",
    "0.00",
    "0.00",
    "-1.00",
    "-100.98",
    "2500.00",
    "10000000.00",
    "12345678901.23",
    "90071992547409.91",
  ];
  assert.equal(formatMinorUnitsCases.length, expectedFormatted.length);
  assert.deepEqual(
    formatMinorUnitsCases.map((c) => c.formatted),
    expectedFormatted,
  );
  assert.ok(Object.is(formatMinorUnitsCases[4]!.input, -0));
  assert.equal(formatMinorUnitsTotal, "16349.00");
  assert.equal(totalPaid, 16349);
  assert.equal(Number(formatMinorUnitsTotal), totalPaid);
  // The structured cases agree with the library directly.
  for (const { input, formatted } of formatMinorUnitsCases) {
    assert.equal(formatMinorUnits(input), formatted);
  }
  const displayAt = text.indexOf(
    "Minor-unit display branch (formatMinorUnits over the settlement amounts):",
  );
  assert.ok(
    displayAt > text.indexOf("totalPaidOut: 16349"),
    "display branch must follow the finance pass",
  );
  assert.ok(
    text.indexOf("Dispatch subscription branch (sixth task, in-process fan-out):") >
      displayAt,
    "subscription branch must follow the display branch",
  );
  assert.match(
    text,
    /finance-pass total: formatMinorUnits\(1634900\) = "16349\.00" \(totalPaidOut 16349 rendered for a statement\)/,
  );
});

test("demo minor-unit display segment is deterministic: two runs print byte-identical display lines", async () => {
  const displayLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Minor-unit display branch (formatMinorUnits over the settlement amounts):"),
      ls.indexOf("Minor-unit conversion branch (toMinorUnits/fromMinorUnits over the finance-pass total):") - 1,
    );
  const a = displayLines((await runDemo()).lines);
  const b = displayLines((await runDemo()).lines);
  // Header + 11 vector lines + finance-pass total line + format
  // note; every value is a pinned literal, so no normalization is
  // needed.
  assert.equal(a.length, 14);
  assert.deepEqual(a, b);
});

test("demo shows the minor-unit conversion branch in-process: finance-pass total converts both ways, fractional minor units rejected", async () => {
  const { minorUnitsConversion, minorUnitsFractionalError, totalPaid, lines } =
    await runDemo();
  const text = lines.join("\n");
  // Hand-written expectations, independent of the demo's own
  // cross-check: the finance-pass total 16349 major units is
  // 1634900 minor units, and back.
  assert.deepEqual(minorUnitsConversion, {
    major: 16349,
    minor: 1634900,
    roundTrip: 16349,
  });
  assert.equal(totalPaid, 16349);
  assert.equal(
    minorUnitsFractionalError,
    "minor units must be an integer, got 1634900.5",
  );
  // The structured conversion agrees with the library directly.
  assert.equal(toMinorUnits(16349), 1634900);
  assert.equal(fromMinorUnits(1634900), 16349);
  assert.throws(
    () => fromMinorUnits(1634900.5),
    /minor units must be an integer, got 1634900\.5/,
  );
  const conversionAt = text.indexOf(
    "Minor-unit conversion branch (toMinorUnits/fromMinorUnits over the finance-pass total):",
  );
  assert.ok(
    conversionAt >
      text.indexOf("Minor-unit display branch (formatMinorUnits over the settlement amounts):"),
    "conversion branch must follow the display branch",
  );
  assert.ok(
    text.indexOf("Dispatch subscription branch (sixth task, in-process fan-out):") >
      conversionAt,
    "subscription branch must follow the conversion branch",
  );
  assert.match(
    text,
    /toMinorUnits\(16349\) = 1634900 \(finance-pass totalPaidOut in integer cents\)/,
  );
  assert.match(
    text,
    /fromMinorUnits\(1634900\) = 16349 \(round-trip back to totalPaidOut, no float drift\)/,
  );
  assert.match(
    text,
    /fromMinorUnits\(1634900\.5\) rejected: "minor units must be an integer, got 1634900\.5"/,
  );
});

test("demo minor-unit conversion segment is deterministic: two runs print byte-identical conversion lines", async () => {
  const conversionLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Minor-unit conversion branch (toMinorUnits/fromMinorUnits over the finance-pass total):"),
      ls.indexOf("Minor-unit parsing branch (parseMinorUnits over the reconciliation strings):") - 1,
    );
  const a = conversionLines((await runDemo()).lines);
  const b = conversionLines((await runDemo()).lines);
  // Header + toMinorUnits line + fromMinorUnits line + fractional
  // rejection line; every value is a pinned literal, so no
  // normalization is needed.
  assert.equal(a.length, 4);
  assert.deepEqual(a, b);
});

test("demo shows the minor-unit parsing branch in-process: reconciliation strings parse exactly, illegal shapes rejected verbatim", async () => {
  const {
    parseMinorUnitsCases,
    parseMinorUnitsTotal,
    parseMinorUnitsQuotedTotal,
    parseMinorUnitsRejected,
    minorUnitsConversion,
    totalQuoted,
    lines,
  } = await runDemo();
  const text = lines.join("\n");
  // Hand-written expectations, independent of the demo's own table:
  // the same vectors the #853 unit tests pin (positive, zero,
  // negative, trimmed, -0.00), so a drift in either place shows up
  // here.
  const expectedCases: Array<{ input: string; minor: number }> = [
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
  assert.deepEqual(parseMinorUnitsCases, expectedCases);
  assert.equal(parseMinorUnitsTotal, 1634900);
  // The parsed finance-pass total is the same integer the conversion
  // branch computed from the numeric total — the two directions of
  // the money pipeline agree.
  assert.equal(parseMinorUnitsTotal, minorUnitsConversion.minor);
  // The quoted total gets the same string cross-check, pinned right
  // after the finance-pass total row: "6500.00" must parse to the
  // integer `toMinorUnits(totalQuoted)` computes, so a drift in
  // either the quoted-total branch or the parser shows up here.
  assert.equal(parseMinorUnitsQuotedTotal, 650000);
  assert.equal(parseMinorUnitsQuotedTotal, toMinorUnits(totalQuoted));
  assert.equal(parseMinorUnits("6500.00"), parseMinorUnitsQuotedTotal);
  assert.deepEqual(
    parseMinorUnitsRejected.map((r) => r.input),
    ["12.345", "1,234.56", "1.2e3"],
  );
  for (const { input, error } of parseMinorUnitsRejected) {
    assert.equal(
      error,
      `invalid minor units amount: ${JSON.stringify(input)} is not a strict decimal amount (optional minus, at most 2 decimal places, no thousands separator, no scientific notation)`,
    );
  }
  // The structured cases agree with the library directly, and the
  // -0.00 vector parses to 0, never -0.
  for (const { input, minor } of parseMinorUnitsCases) {
    assert.equal(parseMinorUnits(input), minor);
  }
  assert.ok(!Object.is(parseMinorUnits("-0.00"), -0));
  assert.equal(parseMinorUnits("16349.00"), parseMinorUnitsTotal);
  for (const { input, error } of parseMinorUnitsRejected) {
    assert.throws(() => parseMinorUnits(input), (err: unknown) => {
      assert.equal((err as Error).message, error);
      return true;
    });
  }
  const parsingAt = text.indexOf(
    "Minor-unit parsing branch (parseMinorUnits over the reconciliation strings):",
  );
  assert.ok(
    parsingAt >
      text.indexOf(
        "Minor-unit conversion branch (toMinorUnits/fromMinorUnits over the finance-pass total):",
      ),
    "parsing branch must follow the conversion branch",
  );
  assert.ok(
    text.indexOf("Dispatch subscription branch (sixth task, in-process fan-out):") >
      parsingAt,
    "subscription branch must follow the parsing branch",
  );
  assert.match(text, /parseMinorUnits\("12\.34"\) = 1234/);
  assert.match(text, /parseMinorUnits\("-0\.00"\) = 0/);
  assert.match(
    text,
    /finance-pass total: parseMinorUnits\("16349\.00"\) = 1634900 \(the same 1634900 integer cents the conversion branch computed from totalPaidOut 16349\)/,
  );
  assert.match(
    text,
    /quoted total: parseMinorUnits\("6500\.00"\) = 650000 \(the same 650000 integer cents toMinorUnits\(totalQuotedValue\) computed from totalQuoted 6500\)/,
  );
  assert.ok(
    text.indexOf('quoted total: parseMinorUnits("6500.00")') >
      text.indexOf('finance-pass total: parseMinorUnits("16349.00")'),
    "quoted-total cross-check line must follow the finance-pass total line",
  );
  assert.match(
    text,
    /parseMinorUnits\("12\.345"\) rejected: invalid minor units amount: "12\.345" is not a strict decimal amount \(optional minus, at most 2 decimal places, no thousands separator, no scientific notation\) \(sub-cent precision is a caller error, not a rounded amount\)/,
  );
  assert.match(
    text,
    /parseMinorUnits\("1,234\.56"\) rejected: invalid minor units amount: "1,234\.56" is not a strict decimal amount \(optional minus, at most 2 decimal places, no thousands separator, no scientific notation\) \(a thousands separator is not a strict decimal amount\)/,
  );
  assert.match(
    text,
    /parseMinorUnits\("1\.2e3"\) rejected: invalid minor units amount: "1\.2e3" is not a strict decimal amount \(optional minus, at most 2 decimal places, no thousands separator, no scientific notation\) \(scientific notation is not a strict decimal amount\)/,
  );
});

test("demo minor-unit parsing segment is deterministic: two runs print byte-identical parsing lines", async () => {
  const parsingLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Minor-unit parsing branch (parseMinorUnits over the reconciliation strings):"),
      ls.indexOf("Settlement summary diff + rendering branch (summarizeTaskSettlements over the screened batch, twice):") - 1,
    );
  const a = parsingLines((await runDemo()).lines);
  const b = parsingLines((await runDemo()).lines);
  // Header + 9 vector lines + finance-pass total line + quoted-total
  // line + 3 rejection lines + parse note; every value is a pinned
  // literal, so no normalization is needed.
  assert.equal(a.length, 16);
  assert.deepEqual(a, b);
});

test("demo shows the settlement summary diff + rendering branch in-process: one payout corrected, three fields move", async () => {
  const {
    settlementSummaryBefore,
    settlementSummaryAfter,
    settlementSummaryDiff,
    settlementSummaryCorrectedTask,
    settlementSummaryRenderedBefore,
    settlementSummaryRenderedAfter,
    lines,
  } = await runDemo();
  const text = lines.join("\n");
  // Hand-written expectations, independent of the demo's own
  // literals: the screened batch as recorded — DEMO-096 counts as
  // a fourth PAID task (settled under a payoutRef with no recorded
  // amount, so it is a second unquoted PAID task holding 0) — and
  // the same batch with DEMO-001's payout corrected from 10098.5
  // to 100.00.
  assert.deepEqual(settlementSummaryBefore, {
    tasks: 6,
    paid: 4,
    quotedTotal: 650000,
    paidTotal: 1634900,
    gap: -984900,
    mismatched: 1,
    unquotedPaid: 2,
    unquotedPaidTotal: 1009850,
  });
  assert.deepEqual(settlementSummaryAfter, {
    tasks: 6,
    paid: 4,
    quotedTotal: 650000,
    paidTotal: 635050,
    gap: 14950,
    mismatched: 1,
    unquotedPaid: 2,
    unquotedPaidTotal: 10000,
  });
  assert.deepEqual(settlementSummaryDiff, {
    paidTotalChanged: { from: 1634900, to: 635050 },
    gapChanged: { from: -984900, to: 14950 },
    unquotedPaidTotalChanged: { from: 1009850, to: 10000 },
  });
  // The corrected task is DEMO-001's chain re-driven: the same 12
  // steps, only the payout differs.
  assert.equal(settlementSummaryCorrectedTask.id, "DEMO-087");
  assert.equal(settlementSummaryCorrectedTask.state, "PAID");
  assert.equal(settlementSummaryCorrectedTask.history.length, 12);
  assert.equal(
    settlementSummaryCorrectedTask.history.find(
      (entry) => entry.event === "PAYOUT_COMPLETE",
    )?.payoutAmount,
    100,
  );
  // The structured values agree with the library directly, and the
  // gap identity holds on both sides of the correction.
  assert.deepEqual(
    diffTaskSettlementsSummaries(
      settlementSummaryBefore,
      settlementSummaryAfter,
    ),
    settlementSummaryDiff,
  );
  assert.equal(
    renderTaskSettlements(settlementSummaryBefore),
    settlementSummaryRenderedBefore,
  );
  assert.equal(
    renderTaskSettlements(settlementSummaryAfter),
    settlementSummaryRenderedAfter,
  );
  assert.equal(
    settlementSummaryBefore.gap + settlementSummaryBefore.unquotedPaidTotal,
    24950,
  );
  assert.equal(
    settlementSummaryAfter.gap + settlementSummaryAfter.unquotedPaidTotal,
    24950,
  );
  // Order: the summary branch follows the parsing branch and
  // precedes the subscription branch.
  const summaryAt = text.indexOf(
    "Settlement summary diff + rendering branch",
  );
  assert.ok(
    summaryAt >
      text.indexOf(
        "Minor-unit parsing branch (parseMinorUnits over the reconciliation strings):",
      ),
    "summary branch must follow the parsing branch",
  );
  assert.ok(
    text.indexOf(
      "Dispatch subscription branch (sixth task, in-process fan-out):",
    ) > summaryAt,
    "subscription branch must follow the summary branch",
  );
  assert.match(
    text,
    /corrected: DEMO-087 re-drives DEMO-001's chain with payoutAmount 100/,
  );
  assert.match(
    text,
    /diff: \{"paidTotalChanged":\{"from":1634900,"to":635050\},"gapChanged":\{"from":-984900,"to":14950\},"unquotedPaidTotalChanged":\{"from":1009850,"to":10000\}\}/,
  );
});

test("demo settlement summary renders are verbatim: the recorded summary reads overpaid, the recomputed one underpaid", async () => {
  const {
    settlementSummaryRenderedBefore,
    settlementSummaryRenderedAfter,
  } = await runDemo();
  assert.equal(
    settlementSummaryRenderedBefore,
    [
      "Task settlements summary",
      "Tasks: 6 (paid: 4)",
      "Quoted total: 6500.00",
      "Paid total: 16349.00",
      "Gap: -9849.00 (overpaid)",
      "Mismatched payouts: 1",
      "Unquoted paid tasks: 2",
      "Unquoted paid total: 10098.50",
      "Amounts are integer minor units (cents).",
    ].join("\n"),
  );
  assert.equal(
    settlementSummaryRenderedAfter,
    [
      "Task settlements summary",
      "Tasks: 6 (paid: 4)",
      "Quoted total: 6500.00",
      "Paid total: 6350.50",
      "Gap: 149.50 (underpaid)",
      "Mismatched payouts: 1",
      "Unquoted paid tasks: 2",
      "Unquoted paid total: 100.00",
      "Amounts are integer minor units (cents).",
    ].join("\n"),
  );
});

test("demo settlement summary segment is deterministic: two runs print byte-identical summary lines", async () => {
  const summaryLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Settlement summary diff + rendering branch (summarizeTaskSettlements over the screened batch, twice):",
      ),
      ls.indexOf(
        "Dispatch subscription branch (sixth task, in-process fan-out):",
      ) - 1,
    );
  const a = summaryLines((await runDemo()).lines);
  const b = summaryLines((await runDemo()).lines);
  // Header + corrected line + diff line + rendered-before header +
  // 9 rendered lines + rendered-after header + 9 rendered lines +
  // blank line + export/import header + CSV header line + 2 CSV
  // lines + JSON header line + 1 JSON line + 2 round-trip lines +
  // 1 rejection line; every value is a pinned literal, so no
  // normalization is needed.
  assert.equal(a.length, 33);
  assert.deepEqual(a, b);
});

test("demo settlement summary segment prints the full branch verbatim: corrected line, diff line, both renders", async () => {
  const { lines } = await runDemo();
  const start = lines.indexOf(
    "Settlement summary diff + rendering branch (summarizeTaskSettlements over the screened batch, twice):",
  );
  assert.ok(start > 0);
  assert.deepEqual(lines.slice(start, start + 33), [
    "Settlement summary diff + rendering branch (summarizeTaskSettlements over the screened batch, twice):",
    "  corrected: DEMO-087 re-drives DEMO-001's chain with payoutAmount 100 (the unquoted settlement was corrected from 10098.5 to 100.00)",
    '  diff: {"paidTotalChanged":{"from":1634900,"to":635050},"gapChanged":{"from":-984900,"to":14950},"unquotedPaidTotalChanged":{"from":1009850,"to":10000}} (only the payout-linked fields moved — tasks, paid, quotedTotal, mismatched and unquotedPaid did not; gap is its own entry)',
    "  rendered before (renderTaskSettlements, as recorded):",
    "    Task settlements summary",
    "    Tasks: 6 (paid: 4)",
    "    Quoted total: 6500.00",
    "    Paid total: 16349.00",
    "    Gap: -9849.00 (overpaid)",
    "    Mismatched payouts: 1",
    "    Unquoted paid tasks: 2",
    "    Unquoted paid total: 10098.50",
    "    Amounts are integer minor units (cents).",
    "  rendered after (renderTaskSettlements, payout corrected):",
    "    Task settlements summary",
    "    Tasks: 6 (paid: 4)",
    "    Quoted total: 6500.00",
    "    Paid total: 6350.50",
    "    Gap: 149.50 (underpaid)",
    "    Mismatched payouts: 1",
    "    Unquoted paid tasks: 2",
    "    Unquoted paid total: 100.00",
    "    Amounts are integer minor units (cents).",
    "",
    "Settlement summary CSV/JSON export + import branch (renderTaskSettlementsCsv/Json over the recorded summary, then parse back):",
    "  exported CSV (renderTaskSettlementsCsv, as recorded):",
    "    tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal",
    "    6,4,650000,1634900,-984900,1,2,1009850",
    "  exported JSON (renderTaskSettlementsJson, as recorded):",
    '    {"tasks":6,"paid":4,"quotedTotal":650000,"paidTotal":1634900,"gap":-984900,"mismatched":1,"unquotedPaid":2,"unquotedPaidTotal":1009850}',
    "  CSV round-trip: parsed back deep-equal and re-rendered byte-identical: true",
    "  JSON round-trip: parsed back deep-equal and re-rendered byte-identical: true",
    '  rejected CSV (header tampered): cannot parse task settlements CSV: header must be exactly "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal"',
  ]);
});

test("demo settlement summary CSV/JSON export + import branch in-process: the recorded summary exports, parses back, and a tampered header is rejected", async () => {
  const {
    settlementSummaryBefore,
    settlementSummaryCsv,
    settlementSummaryJson,
    settlementSummaryCsvRoundTrip,
    settlementSummaryCsvReRendered,
    settlementSummaryJsonRoundTrip,
    settlementSummaryJsonReRendered,
    settlementSummaryRejectedCsvError,
    lines,
  } = await runDemo();
  const text = lines.join("\n");
  // Hand-written expectations, independent of the demo's own
  // literals: the recorded summary (6 tasks, 4 PAID) as one CSV
  // row and one JSON document, in canonical field order.
  assert.equal(
    settlementSummaryCsv,
    "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal\n6,4,650000,1634900,-984900,1,2,1009850",
  );
  assert.equal(
    settlementSummaryJson,
    '{"tasks":6,"paid":4,"quotedTotal":650000,"paidTotal":1634900,"gap":-984900,"mismatched":1,"unquotedPaid":2,"unquotedPaidTotal":1009850}',
  );
  // The round-trips agree with the library directly: parsing the
  // export returns the recorded summary, and re-rendering it is
  // byte-identical to the export.
  assert.deepEqual(settlementSummaryCsvRoundTrip, settlementSummaryBefore);
  assert.equal(
    renderTaskSettlementsCsv(settlementSummaryCsvRoundTrip),
    settlementSummaryCsv,
  );
  assert.equal(settlementSummaryCsvReRendered, settlementSummaryCsv);
  assert.deepEqual(settlementSummaryJsonRoundTrip, settlementSummaryBefore);
  assert.equal(
    renderTaskSettlementsJson(settlementSummaryJsonRoundTrip),
    settlementSummaryJson,
  );
  assert.equal(settlementSummaryJsonReRendered, settlementSummaryJson);
  // The tampered header is rejected with the library's exact
  // wording — re-derived here from the library, not just trusted
  // from the demo's own error string.
  assert.equal(
    settlementSummaryRejectedCsvError,
    'cannot parse task settlements CSV: header must be exactly "tasks,paid,quotedTotal,paidTotal,gap,mismatched,unquotedPaid,unquotedPaidTotal"',
  );
  let tamperedError = "";
  try {
    parseTaskSettlementsCsv(settlementSummaryCsv.replace("tasks,", "task,"));
  } catch (err) {
    tamperedError = err instanceof Error ? err.message : String(err);
  }
  assert.equal(tamperedError, settlementSummaryRejectedCsvError);
  // Order: the export branch follows the rendering branch and
  // precedes the subscription branch.
  const exportAt = text.indexOf(
    "Settlement summary CSV/JSON export + import branch",
  );
  assert.ok(
    exportAt >
      text.indexOf(
        "  rendered after (renderTaskSettlements, payout corrected):",
      ),
    "export branch must follow the rendering branch",
  );
  assert.ok(
    text.indexOf(
      "Dispatch subscription branch (sixth task, in-process fan-out):",
    ) > exportAt,
    "subscription branch must follow the export branch",
  );
  assert.match(text, /exported CSV \(renderTaskSettlementsCsv, as recorded\):/);
  assert.match(text, /exported JSON \(renderTaskSettlementsJson, as recorded\):/);
});


test("demo shows the dispatch subscription branch in-process: ordered notifications match history, silence after unsubscribe", async () => {
  const {
    subscriptionTask,
    subscriptionNotifications,
    subscriptionMatchesHistory,
    subscriptionCountAfterUnsubscribe,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The branch task ends in SUBMITTED (not terminal) with four
  // fixed-literal history entries — three subscribed dispatches
  // plus the post-unsubscribe SUBMIT.
  assert.equal(subscriptionTask.id, "DEMO-006");
  assert.equal(subscriptionTask.state, "SUBMITTED");
  assert.equal(subscriptionTask.isTerminal, false);
  assert.equal(subscriptionTask.listenerCount, 0);
  assert.deepEqual(
    subscriptionTask.history.map((h) => [h.event, h.from, h.to, h.actor, h.at]),
    [
      ["PUBLISH", "DRAFT", "OPEN", "researcher", "2026-03-19T09:00:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "contributor", "2026-03-19T09:05:00.000Z"],
      ["START_CAPTURE", "ACCEPTED", "CAPTURING", "contributor", "2026-03-19T09:10:00.000Z"],
      ["SUBMIT", "CAPTURING", "SUBMITTED", "contributor", "2026-03-19T09:15:00.000Z"],
    ],
  );
  // The collected notifications are exactly the first three
  // dispatches, in order, each carrying its audit entry's seq —
  // independently re-derived from the task history here, not just
  // trusted from the demo's own match flag.
  assert.deepEqual(subscriptionNotifications, [
    { event: "PUBLISH", from: "DRAFT", to: "OPEN", seq: 1 },
    { event: "ACCEPT", from: "OPEN", to: "ACCEPTED", seq: 2 },
    { event: "START_CAPTURE", from: "ACCEPTED", to: "CAPTURING", seq: 3 },
  ]);
  assert.deepEqual(
    subscriptionNotifications,
    subscriptionTask.history
      .slice(0, 3)
      .map((h) => ({ event: h.event, from: h.from, to: h.to, seq: h.seq })),
  );
  assert.equal(subscriptionMatchesHistory, true);
  // After unsubscribe, the SUBMIT dispatch moved the task but
  // produced no fourth notification.
  assert.equal(subscriptionCountAfterUnsubscribe, 3);
  // The branch is printed after the reconciliation branch and
  // before the closing event-sourcing replay segment, with its
  // lines verbatim.
  const subAt = text.indexOf("Dispatch subscription branch (sixth task, in-process fan-out):");
  assert.ok(
    subAt > text.indexOf("Reconciliation screening branch (three more PAID tasks, then the finance pass):"),
    "subscription branch must follow the reconciliation branch",
  );
  assert.ok(
    text.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):") > subAt,
    "event-sourcing segment must follow the subscription branch",
  );
  assert.match(text, /notification 1: PUBLISH DRAFT -> OPEN \(entry seq 1\)/);
  assert.match(text, /notification 3: START_CAPTURE ACCEPTED -> CAPTURING \(entry seq 3\)/);
  assert.match(text, /notifications match the task history: true/);
  assert.match(text, /unsubscribed: listenerCount 0/);
  assert.match(
    text,
    /listener received after unsubscribe: 3 notification\(s\) \(unchanged — SUBMIT produced no new notification\)/,
  );
  assert.match(text, /Final state \(subscription branch\): SUBMITTED \(terminal: false\)/);
});

test("demo subscription segment is deterministic: two runs print byte-identical subscription lines", async () => {
  const subLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Dispatch subscription branch (sixth task, in-process fan-out):"),
      ls.indexOf("Stale-task dwell screening branch (three more tasks, dwell vs deadline):") - 1,
    );
  const a = subLines((await runDemo()).lines);
  const b = subLines((await runDemo()).lines);
  // Header + task header + subscribed line + received header + 3
  // notification lines + match line + unsubscribed line + SUBMIT
  // line + after-unsubscribe line + blank + final-state line + the
  // listenerCount lifecycle segment (blank + header + task header +
  // 7 action lines + blank + final-state line); every timestamp in
  // the segment is a fixed literal that never reaches the printed
  // lines, so no normalization is needed.
  assert.equal(a.length, 25);
  assert.deepEqual(a, b);
});

test("demo listenerCount lifecycle branch: the registry count pins the subscribe/unsubscribe lifecycle", async () => {
  const {
    listenerCountTask,
    listenerCountTimeline,
    listenerCountKept,
    listenerCountDropped,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // DEMO-043 ends in OPEN with a single PUBLISH entry; the registry
  // is empty again after the pinned 0 -> 2 -> 1 -> 0 -> 0 walk.
  assert.equal(listenerCountTask.id, "DEMO-043");
  assert.equal(listenerCountTask.state, "OPEN");
  assert.equal(listenerCountTask.listenerCount, 0);
  assert.deepEqual(listenerCountTimeline, [0, 2, 1, 0, 0]);
  assert.deepEqual(
    listenerCountTask.history.map((h) => [h.event, h.from, h.to, h.actor, h.at]),
    [["PUBLISH", "DRAFT", "OPEN", "researcher", "2026-03-19T09:30:00.000Z"]],
  );
  // Between the two unsubscribes, the survivor heard exactly the
  // one PUBLISH while the departed collector stayed silent.
  assert.deepEqual(listenerCountKept, [
    { event: "PUBLISH", from: "DRAFT", to: "OPEN", seq: 1 },
  ]);
  assert.deepEqual(listenerCountDropped, []);
  // The branch is printed between the subscription branch and the
  // stale-task branch, with its lines verbatim.
  const lcAt = text.indexOf("listenerCount lifecycle (subscription registry observability):");
  assert.ok(
    lcAt > text.indexOf("Dispatch subscription branch (sixth task, in-process fan-out):"),
    "listenerCount branch must follow the subscription branch",
  );
  assert.ok(
    text.indexOf("Stale-task dwell screening branch (three more tasks, dwell vs deadline):") > lcAt,
    "stale-task branch must follow the listenerCount branch",
  );
  assert.match(text, /  listenerCount with no subscriptions: 0/);
  assert.match(text, /  subscribed: 2 collecting listeners \(listenerCount 2\)/);
  assert.match(text, /  unsubscribed one listener \(listenerCount 1\)/);
  assert.match(
    text,
    /  surviving listener heard 1 notification\(s\): PUBLISH DRAFT -> OPEN \(entry seq 1\); departed listener heard 0/,
  );
  assert.match(text, /  unsubscribed the survivor \(listenerCount 0\)/);
  assert.match(text, /  second call of the same unsubscribe is idempotent \(listenerCount 0\)/);
  assert.match(text, /Final state \(listenerCount branch\): OPEN \(listenerCount 0\)/);
});

test("demo shows the stale-task dwell screening branch in-process: stale and overdue subsets disagree on the same batch", async () => {
  const { staleDwellTasks, staleFound, staleExpiredFound, lines } = await runDemo();
  const text = lines.join("\n");
  const NOW = new Date("2026-03-22T09:00:00.000Z");
  const BUDGETS = { OPEN: 7 * 24 * 3600_000, IN_REVIEW: 5 * 24 * 3600_000 };

  // The three branch tasks end in the hand-written states with
  // fixed-literal histories — no wall clock anywhere.
  assert.deepEqual(
    staleDwellTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-007", "OPEN", 1],
      ["DEMO-008", "IN_REVIEW", 5],
      ["DEMO-009", "OPEN", 1],
    ],
  );
  assert.deepEqual(
    staleDwellTasks[1]!.history.map((h) => [h.event, h.from, h.to, h.actor, h.at]),
    [
      ["PUBLISH", "DRAFT", "OPEN", "researcher", "2026-03-20T09:00:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "contributor", "2026-03-20T09:05:00.000Z"],
      ["START_CAPTURE", "ACCEPTED", "CAPTURING", "contributor", "2026-03-20T09:10:00.000Z"],
      ["SUBMIT", "CAPTURING", "SUBMITTED", "contributor", "2026-03-21T08:55:00.000Z"],
      ["BEGIN_REVIEW", "SUBMITTED", "IN_REVIEW", "reviewer", "2026-03-21T09:00:00.000Z"],
    ],
  );
  // The dwell of each task (now minus its last entry's `at`) is the
  // hand-computed value written in the demo source.
  assert.deepEqual(
    staleDwellTasks.map(
      (t) => NOW.getTime() - Date.parse(t.history[t.history.length - 1]!.at),
    ),
    [1814400000, 86400000, 86400000],
  );
  assert.equal(staleDwellTasks[0]!.getSlaDeadline("OPEN"), "2026-03-25T09:00:00.000Z");
  assert.equal(staleDwellTasks[1]!.getSlaDeadline("IN_REVIEW"), "2026-03-21T12:00:00.000Z");
  assert.equal(staleDwellTasks[2]!.getSlaDeadline("OPEN"), undefined);
  // The two screens disagree on the same batch, exactly as the demo
  // source's hand-written expectations say: DEMO-007 is stale only,
  // DEMO-008 is overdue only, DEMO-009 is neither.
  assert.deepEqual(
    staleFound.map((t) => t.id),
    ["DEMO-007"],
  );
  assert.deepEqual(
    staleExpiredFound.map((t) => t.id),
    ["DEMO-008"],
  );
  assert.deepEqual(
    staleDwellTasks.map((t) => isOverdue(t, NOW)),
    [false, true, false],
  );
  // An independent re-screening of the returned tasks under the
  // same fixed now and budgets reproduces both subsets — the demo
  // segment is not self-certifying.
  assert.deepEqual(
    staleTasks(staleDwellTasks, BUDGETS, NOW).map((t) => t.id),
    ["DEMO-007"],
  );
  assert.deepEqual(
    expiredTasks(staleDwellTasks, NOW).map((t) => t.id),
    ["DEMO-008"],
  );
  // Screening is pure: the tasks keep their states and history
  // lengths after both screens ran inside the demo.
  assert.deepEqual(
    staleDwellTasks.map((t) => [t.state, t.history.length]),
    [
      ["OPEN", 1],
      ["IN_REVIEW", 5],
      ["OPEN", 1],
    ],
  );
  // The branch is printed after the subscription branch and before
  // the closing event-sourcing replay segment, with its lines
  // verbatim.
  const staleAt = text.indexOf("Stale-task dwell screening branch (three more tasks, dwell vs deadline):");
  assert.ok(
    staleAt > text.indexOf("Dispatch subscription branch (sixth task, in-process fan-out):"),
    "stale branch must follow the subscription branch",
  );
  assert.ok(
    text.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):") > staleAt,
    "event-sourcing segment must follow the stale branch",
  );
  assert.match(text, /screened at: 2026-03-22T09:00:00\.000Z \(fixed now; no wall clock\)/);
  assert.match(
    text,
    /DEMO-007: state OPEN, entered at 2026-03-01T09:00:00\.000Z, dwell 1814400000 ms \(21 days\) vs OPEN budget 604800000 ms -> stale: true, overdue: false/,
  );
  assert.match(
    text,
    /DEMO-008: state IN_REVIEW, entered at 2026-03-21T09:00:00\.000Z, dwell 86400000 ms \(1 day\) vs IN_REVIEW budget 432000000 ms -> stale: false, overdue: true/,
  );
  assert.match(
    text,
    /staleTasks\(\[DEMO-007, DEMO-008, DEMO-009\], budgets, 2026-03-22T09:00:00\.000Z\): DEMO-007 \(1 stale\)/,
  );
  assert.match(
    text,
    /expiredTasks\(\[DEMO-007, DEMO-008, DEMO-009\], 2026-03-22T09:00:00\.000Z\): DEMO-008 \(1 overdue\)/,
  );
  assert.match(text, /contrast: the two screens disagree on the same batch/);
});

test("demo stale-task segment is deterministic: two runs print byte-identical stale lines", async () => {
  const staleLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Stale-task dwell screening branch (three more tasks, dwell vs deadline):"),
      ls.indexOf("Approaching-deadline screening branch (four more tasks, warning window vs deadline):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = staleLines(a.lines);
  // Header + screened-at + budgets + (task header + 1 transition +
  // SLA line) + (task header + 5 transitions + SLA line) + (task
  // header + 1 transition + SLA line) + 3 dwell lines + stale line
  // + expired line + contrast line + purity line; every timestamp
  // in the segment is a fixed literal, so no normalization is
  // needed.
  assert.equal(segA.length, 23);
  assert.deepEqual(segA, staleLines(b.lines));
  assert.deepEqual(
    a.staleFound.map((t) => t.id),
    b.staleFound.map((t) => t.id),
  );
  assert.deepEqual(
    a.staleExpiredFound.map((t) => t.id),
    b.staleExpiredFound.map((t) => t.id),
  );
});

test("demo shows the approaching-deadline screening branch in-process: window bounds decide membership", async () => {
  const { approachingTasks, approachingFound, approachingOverdueFound, lines } =
    await runDemo();
  const text = lines.join("\n");
  const NOW = new Date("2026-03-22T09:00:00.000Z");
  const WINDOW_MS = 24 * 3600_000;

  // The four branch tasks end in the hand-written states with
  // fixed-literal histories — no wall clock anywhere.
  assert.deepEqual(
    approachingTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-046", "OPEN", 1],
      ["DEMO-047", "OPEN", 1],
      ["DEMO-048", "OPEN", 1],
      ["DEMO-049", "OPEN", 1],
    ],
  );
  assert.deepEqual(
    approachingTasks.map((t) => t.getSlaDeadline("OPEN")),
    [
      "2026-03-22T21:00:00.000Z",
      "2026-03-23T09:00:00.000Z",
      "2026-03-22T09:00:00.000Z",
      "2026-03-21T09:00:00.000Z",
    ],
  );
  // The half-open window (now, now + 24h] selects the in-window
  // task and the exact-upper-bound task, and nothing else: the
  // exact-lower-bound task is overdue instead of approaching.
  assert.deepEqual(
    approachingFound.map((t) => t.id),
    ["DEMO-046", "DEMO-047"],
  );
  assert.deepEqual(
    approachingOverdueFound.map((t) => t.id),
    ["DEMO-048", "DEMO-049"],
  );
  assert.deepEqual(
    approachingTasks.map((t) => isOverdue(t, NOW)),
    [false, false, true, true],
  );
  // An independent re-screening of the returned tasks under the
  // same fixed now and window reproduces both subsets — the demo
  // segment is not self-certifying.
  assert.deepEqual(
    tasksApproachingDeadline(approachingTasks, WINDOW_MS, NOW).map((t) => t.id),
    ["DEMO-046", "DEMO-047"],
  );
  assert.deepEqual(
    expiredTasks(approachingTasks, NOW).map((t) => t.id),
    ["DEMO-048", "DEMO-049"],
  );
  // Screening is pure: the tasks keep their states and history
  // lengths after both screens ran inside the demo.
  assert.deepEqual(
    approachingTasks.map((t) => [t.state, t.history.length]),
    [
      ["OPEN", 1],
      ["OPEN", 1],
      ["OPEN", 1],
      ["OPEN", 1],
    ],
  );
  // The branch is printed after the stale-task dwell screening
  // branch and before the stale-task batch execution branch, with
  // its lines verbatim.
  const approachingAt = text.indexOf(
    "Approaching-deadline screening branch (four more tasks, warning window vs deadline):",
  );
  assert.ok(
    approachingAt >
      text.indexOf("Stale-task dwell screening branch (three more tasks, dwell vs deadline):"),
    "approaching branch must follow the stale screening branch",
  );
  assert.ok(
    text.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):") >
      approachingAt,
    "batch execution branch must follow the approaching branch",
  );
  assert.match(text, /screened at: 2026-03-22T09:00:00\.000Z \(fixed now; no wall clock\)/);
  assert.match(
    text,
    /window: \(now, now \+ 86400000 ms\] \(24 hours\) — lower bound exclusive, upper bound inclusive/,
  );
  assert.match(
    text,
    /DEMO-046: state OPEN, deadline 2026-03-22T21:00:00\.000Z -> approaching: true, overdue: false/,
  );
  assert.match(
    text,
    /DEMO-048: state OPEN, deadline 2026-03-22T09:00:00\.000Z -> approaching: false, overdue: true/,
  );
  assert.match(
    text,
    /tasksApproachingDeadline\(\[DEMO-046, DEMO-047, DEMO-048, DEMO-049\], 86400000, 2026-03-22T09:00:00\.000Z\): DEMO-046, DEMO-047 \(2 approaching\)/,
  );
  assert.match(
    text,
    /expiredTasks\(\[DEMO-046, DEMO-047, DEMO-048, DEMO-049\], 2026-03-22T09:00:00\.000Z\): DEMO-048, DEMO-049 \(2 overdue\)/,
  );
  assert.match(text, /contrast: the window's bounds decide membership/);
});

test("demo approaching-deadline segment is deterministic: two runs print byte-identical approaching lines", async () => {
  const approachingLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Approaching-deadline screening branch (four more tasks, warning window vs deadline):"),
      ls.indexOf("Next-SLA-deadline scheduler branch (seven more tasks, earliest future current-state deadline):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = approachingLines(a.lines);
  // Header + screened-at + window + (task header + 1 transition +
  // SLA line) x 4 + 4 per-task lines + approaching line +
  // expired line + contrast line + purity line; every timestamp
  // in the segment is a fixed literal, so no normalization is
  // needed.
  assert.equal(segA.length, 23);
  assert.deepEqual(segA, approachingLines(b.lines));
  assert.deepEqual(
    a.approachingFound.map((t) => t.id),
    b.approachingFound.map((t) => t.id),
  );
  assert.deepEqual(
    a.approachingOverdueFound.map((t) => t.id),
    b.approachingOverdueFound.map((t) => t.id),
  );
});

test("demo shows the next-SLA-deadline scheduler branch in-process: earliest future current-state deadline wins, ties keep input order", async () => {
  const { nextSlaTasks, nextSlaNext, nextSlaTieTasks, nextSlaTieNext, lines } =
    await runDemo();
  const text = lines.join("\n");
  const NOW = new Date("2026-03-22T09:00:00.000Z");

  // The seven branch tasks end in the hand-written states with
  // fixed-literal histories — no wall clock anywhere.
  assert.deepEqual(
    nextSlaTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-061", "OPEN", 1],
      ["DEMO-062", "ACCEPTED", 2],
      ["DEMO-063", "ABANDONED", 3],
      ["DEMO-064", "OPEN", 1],
      ["DEMO-065", "OPEN", 1],
    ],
  );
  assert.deepEqual(
    nextSlaTasks.map((t) => t.getSlaDeadline(t.state)),
    [
      "2026-03-22T21:00:00.000Z",
      undefined,
      "2026-03-22T10:00:00.000Z",
      "2026-03-21T09:00:00.000Z",
      undefined,
    ],
  );
  // DEMO-062's earlier deadline sits on OPEN, a state it has
  // already left — it is stored, but it is not its current-state
  // deadline, so it never counts.
  assert.equal(
    nextSlaTasks[1]!.getSlaDeadline("OPEN"),
    "2026-03-22T12:00:00.000Z",
  );
  // The left-state deadline and the terminal deadline are both
  // earlier than the winner's, but neither counts — only a future
  // deadline on the current state does.
  assert.equal(nextSlaNext?.task.id, "DEMO-061");
  assert.equal(nextSlaNext?.deadline, "2026-03-22T21:00:00.000Z");
  assert.deepEqual(
    nextSlaTieTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-066", "OPEN", 1],
      ["DEMO-067", "OPEN", 1],
    ],
  );
  assert.equal(nextSlaTieNext?.task.id, "DEMO-066");
  assert.equal(nextSlaTieNext?.deadline, "2026-03-22T15:00:00.000Z");
  // An independent re-screening of the returned tasks reproduces
  // both picks — the demo segment is not self-certifying.
  assert.equal(nextSlaDeadline(nextSlaTasks, NOW)?.task.id, "DEMO-061");
  assert.equal(nextSlaDeadline(nextSlaTieTasks, NOW)?.task.id, "DEMO-066");
  // Scheduling is pure: the tasks keep their states and history
  // lengths after both calls ran inside the demo.
  assert.deepEqual(
    nextSlaTasks.map((t) => [t.state, t.history.length]),
    [
      ["OPEN", 1],
      ["ACCEPTED", 2],
      ["ABANDONED", 3],
      ["OPEN", 1],
      ["OPEN", 1],
    ],
  );
  assert.deepEqual(
    nextSlaTieTasks.map((t) => [t.state, t.history.length]),
    [
      ["OPEN", 1],
      ["OPEN", 1],
    ],
  );
  // The branch is printed after the approaching-deadline
  // screening branch and before the actor-filter branch, with
  // its lines verbatim.
  const nextSlaAt = text.indexOf(
    "Next-SLA-deadline scheduler branch (seven more tasks, earliest future current-state deadline):",
  );
  assert.ok(
    nextSlaAt >
      text.indexOf("Approaching-deadline screening branch (four more tasks, warning window vs deadline):"),
    "next-SLA branch must follow the approaching branch",
  );
  assert.ok(
    text.indexOf("Actor-filter branch (tasksByActor over four more tasks, audit history vs state):") >
      nextSlaAt,
    "actor-filter branch must follow the next-SLA branch",
  );
  assert.match(
    text,
    /DEMO-061: state OPEN, current-state deadline 2026-03-22T21:00:00\.000Z -> candidate \(future deadline on the current state\)/,
  );
  assert.match(
    text,
    /DEMO-062: state ACCEPTED, current-state deadline none -> excluded: its 2026-03-22T12:00:00\.000Z deadline sits on OPEN, a state already left/,
  );
  assert.match(
    text,
    /nextSlaDeadline\(\[DEMO-061, DEMO-062, DEMO-063, DEMO-064, DEMO-065\], 2026-03-22T09:00:00\.000Z\): DEMO-061 @ 2026-03-22T21:00:00\.000Z/,
  );
  assert.match(
    text,
    /tie-break: nextSlaDeadline\(\[DEMO-066, DEMO-067\], 2026-03-22T09:00:00\.000Z\): DEMO-066 @ 2026-03-22T15:00:00\.000Z \(same deadline — input order wins\)/,
  );
  assert.match(text, /contrast: the earliest timestamp in the batch does not win/);
});

test("demo next-SLA-deadline segment is deterministic: two runs print byte-identical scheduler lines", async () => {
  const nextSlaLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Next-SLA-deadline scheduler branch (seven more tasks, earliest future current-state deadline):"),
      ls.indexOf("Whole-map next-deadline scheduler branch (same five tasks, earliest future deadline anywhere in the SLA map):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = nextSlaLines(a.lines);
  // Header + screened-at + (task header + steps + SLA line) x 7
  // + 5 per-task lines + pick line + tie line + contrast line +
  // purity line; every timestamp in the segment is a fixed
  // literal, so no normalization is needed.
  assert.equal(segA.length, 35);
  assert.deepEqual(segA, nextSlaLines(b.lines));
  assert.equal(a.nextSlaNext?.task.id, b.nextSlaNext?.task.id);
  assert.equal(a.nextSlaTieNext?.task.id, b.nextSlaTieNext?.task.id);
});

test("demo shows the whole-map next-deadline scheduler branch in-process: departed-state deadline counts, terminal deadline does not", async () => {
  const a = await runDemo();
  const b = await runDemo();
  const { nextSlaTasks, nextSlaNext, nextTaskNext, lines } = a;
  const text = lines.join("\n");
  const NOW = new Date("2026-03-22T09:00:00.000Z");

  // The same five next-SLA branch tasks, re-screened whole-map:
  // DEMO-062's 3-hour-out OPEN deadline counts here even though
  // it sits on a state the task has already left, so it beats
  // DEMO-061's 12-hour-out current-state deadline; the terminal
  // task's 1-hour-out deadline counts in neither lens.
  assert.equal(nextTaskNext?.task.id, "DEMO-062");
  assert.equal(nextTaskNext?.state, "OPEN");
  assert.equal(nextTaskNext?.deadline, "2026-03-22T12:00:00.000Z");
  // The two lenses disagree on purpose over the same batch.
  assert.equal(nextSlaNext?.task.id, "DEMO-061");
  assert.notEqual(nextTaskNext?.task.id, nextSlaNext?.task.id);
  // An independent re-screening of the returned tasks reproduces
  // the pick — the demo segment is not self-certifying.
  const rescreened = nextTaskDeadline(nextSlaTasks, NOW);
  assert.equal(rescreened?.task.id, "DEMO-062");
  assert.equal(rescreened?.state, "OPEN");
  assert.equal(rescreened?.deadline, "2026-03-22T12:00:00.000Z");
  // Planning is pure: the tasks keep their states and history
  // lengths after the call ran inside the demo.
  assert.deepEqual(
    nextSlaTasks.map((t) => [t.state, t.history.length]),
    [
      ["OPEN", 1],
      ["ACCEPTED", 2],
      ["ABANDONED", 3],
      ["OPEN", 1],
      ["OPEN", 1],
    ],
  );
  // The branch is printed after the next-SLA branch and before
  // the actor-filter branch, with its lines verbatim.
  const nextTaskAt = text.indexOf(
    "Whole-map next-deadline scheduler branch (same five tasks, earliest future deadline anywhere in the SLA map):",
  );
  assert.ok(
    nextTaskAt >
      text.indexOf("Next-SLA-deadline scheduler branch (seven more tasks, earliest future current-state deadline):"),
    "whole-map branch must follow the next-SLA branch",
  );
  assert.ok(
    text.indexOf("Actor-filter branch (tasksByActor over four more tasks, audit history vs state):") >
      nextTaskAt,
    "actor-filter branch must follow the whole-map branch",
  );
  assert.match(
    text,
    /DEMO-061: state OPEN, earliest whole-map deadline 2026-03-22T21:00:00\.000Z \(OPEN\) -> candidate, loses on lateness \(its 2026-03-22T21:00:00\.000Z OPEN deadline is not the earliest\)/,
  );
  assert.match(
    text,
    /DEMO-062: state ACCEPTED, earliest whole-map deadline 2026-03-22T12:00:00\.000Z \(OPEN\) -> winner: its 2026-03-22T12:00:00\.000Z deadline sits on OPEN, a state already left — counted here, ignored by nextSlaDeadline/,
  );
  assert.match(
    text,
    /DEMO-063: state ABANDONED, earliest whole-map deadline none -> excluded: terminal task \(ABANDONED\)/,
  );
  assert.match(
    text,
    /nextTaskDeadline\(\[DEMO-061, DEMO-062, DEMO-063, DEMO-064, DEMO-065\], 2026-03-22T09:00:00\.000Z\): DEMO-062 \(OPEN\) @ 2026-03-22T12:00:00\.000Z/,
  );
  assert.match(
    text,
    /contrast: nextSlaDeadline over the same batch picks DEMO-061 @ 2026-03-22T21:00:00\.000Z — the earliest deadline on a CURRENT state — while nextTaskDeadline picks DEMO-062 @ 2026-03-22T12:00:00\.000Z/,
  );
  // Determinism: two runs print byte-identical whole-map lines.
  const wholeMapLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Whole-map next-deadline scheduler branch (same five tasks, earliest future deadline anywhere in the SLA map):"),
      ls.indexOf("Actor-filter branch (tasksByActor over four more tasks, audit history vs state):") - 1,
    );
  const segA = wholeMapLines(a.lines);
  // Header + screened-at + 5 per-task lines + pick line +
  // contrast line + purity line; every timestamp in the segment
  // is a fixed literal, so no normalization is needed.
  assert.equal(segA.length, 10);
  assert.deepEqual(segA, wholeMapLines(b.lines));
  assert.equal(a.nextTaskNext?.task.id, b.nextTaskNext?.task.id);
});

test("demo shows the actor-filter branch in-process: moderator and contributor slices disagree with the state slice", async () => {
  const {
    actorFilterTasks,
    actorFilterModerator,
    actorFilterContributor,
    actorFilterOpenState,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The four branch tasks end in the hand-written states with
  // fixed-literal histories — no wall clock anywhere.
  assert.deepEqual(
    actorFilterTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-050", "OPEN", 1],
      ["DEMO-051", "ACCEPTED", 2],
      ["DEMO-052", "OPEN", 1],
      ["DEMO-053", "ACCEPTED", 2],
    ],
  );
  // The actor slices: moderator touched three tasks (twice on
  // DEMO-053, still one match), contributor touched one, and the
  // anonymous task matches no actor at all.
  assert.deepEqual(
    actorFilterModerator.map((t) => t.id),
    ["DEMO-050", "DEMO-051", "DEMO-053"],
  );
  assert.deepEqual(
    actorFilterContributor.map((t) => t.id),
    ["DEMO-051"],
  );
  // The contrast slice: the OPEN pair is a different subset than
  // either actor slice — the two lenses are orthogonal.
  assert.deepEqual(
    actorFilterOpenState.map((t) => t.id),
    ["DEMO-050", "DEMO-052"],
  );
  // An independent re-screening of the returned tasks reproduces
  // all three subsets — the demo segment is not self-certifying.
  assert.deepEqual(
    tasksByActor(actorFilterTasks, "moderator").map((t) => t.id),
    ["DEMO-050", "DEMO-051", "DEMO-053"],
  );
  assert.deepEqual(
    tasksByActor(actorFilterTasks, "contributor").map((t) => t.id),
    ["DEMO-051"],
  );
  assert.deepEqual(
    tasksByState(actorFilterTasks, "OPEN").map((t) => t.id),
    ["DEMO-050", "DEMO-052"],
  );
  // Filtering is pure: the tasks keep their states and history
  // lengths after both filters ran inside the demo.
  assert.deepEqual(
    actorFilterTasks.map((t) => [t.state, t.history.length]),
    [
      ["OPEN", 1],
      ["ACCEPTED", 2],
      ["OPEN", 1],
      ["ACCEPTED", 2],
    ],
  );
  // The branch is printed after the approaching-deadline
  // screening branch and before the stale-task batch execution
  // branch, with its lines verbatim.
  const actorAt = text.indexOf(
    "Actor-filter branch (tasksByActor over four more tasks, audit history vs state):",
  );
  assert.ok(
    actorAt >
      text.indexOf("Approaching-deadline screening branch (four more tasks, warning window vs deadline):"),
    "actor-filter branch must follow the approaching branch",
  );
  assert.ok(
    text.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):") >
      actorAt,
    "batch execution branch must follow the actor-filter branch",
  );
  assert.match(text, /DEMO-051: state ACCEPTED, actors contributor, moderator/);
  assert.match(text, /DEMO-052: state OPEN, actors anonymous/);
  assert.match(
    text,
    /tasksByActor\(\[DEMO-050, DEMO-051, DEMO-052, DEMO-053\], "moderator"\): DEMO-050, DEMO-051, DEMO-053 \(3 tasks\)/,
  );
  assert.match(
    text,
    /contrast: tasksByState\(\[DEMO-050, DEMO-051, DEMO-052, DEMO-053\], "OPEN"\): DEMO-050, DEMO-052 \(2 tasks\)/,
  );
});

test("demo actor-filter segment is deterministic: two runs print byte-identical actor lines", async () => {
  const actorLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Actor-filter branch (tasksByActor over four more tasks, audit history vs state):"),
      ls.indexOf("Event-filter branch (tasksByEvent over four more tasks, audit history vs state):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = actorLines(a.lines);
  // Header + (task header + steps) x 4 + 4 per-task lines +
  // moderator line + contributor line + contrast line + purity
  // line; every timestamp in the segment is a fixed literal, so
  // no normalization is needed.
  assert.equal(segA.length, 19);
  assert.deepEqual(segA, actorLines(b.lines));
  assert.deepEqual(
    a.actorFilterModerator.map((t) => t.id),
    b.actorFilterModerator.map((t) => t.id),
  );
  assert.deepEqual(
    a.actorFilterContributor.map((t) => t.id),
    b.actorFilterContributor.map((t) => t.id),
  );
  assert.deepEqual(
    a.actorFilterOpenState.map((t) => t.id),
    b.actorFilterOpenState.map((t) => t.id),
  );
});

test("demo shows the event-filter branch in-process: dispute, resubmit and expire slices cut across states", async () => {
  const {
    eventFilterTasks,
    eventFilterDisputed,
    eventFilterResubmitted,
    eventFilterExpired,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The four branch tasks end in the hand-written states with
  // fixed-literal histories — no wall clock anywhere.
  assert.deepEqual(
    eventFilterTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-086", "DISPUTED", 7],
      ["DEMO-087", "CAPTURING", 11],
      ["DEMO-088", "EXPIRED", 2],
      ["DEMO-089", "DRAFT", 0],
    ],
  );
  // The event slices: one task per event, and the twice-resubmitted
  // task matches the RESUBMIT slice exactly once; the fresh task
  // matches no event at all.
  assert.deepEqual(
    eventFilterDisputed.map((t) => t.id),
    ["DEMO-086"],
  );
  assert.deepEqual(
    eventFilterResubmitted.map((t) => t.id),
    ["DEMO-087"],
  );
  assert.deepEqual(
    eventFilterExpired.map((t) => t.id),
    ["DEMO-088"],
  );
  // An independent re-screening of the returned tasks reproduces
  // all three slices, holding the same task objects — the demo
  // segment is not self-certifying.
  const rescreened = tasksByEvent(eventFilterTasks, "RESUBMIT");
  assert.deepEqual(
    rescreened.map((t) => t.id),
    ["DEMO-087"],
  );
  assert.equal(rescreened[0], eventFilterTasks[1]);
  assert.deepEqual(
    tasksByEvent(eventFilterTasks, "DISPUTE").map((t) => t.id),
    ["DEMO-086"],
  );
  assert.deepEqual(
    tasksByEvent(eventFilterTasks, "EXPIRE").map((t) => t.id),
    ["DEMO-088"],
  );
  assert.deepEqual(tasksByEvent(eventFilterTasks, "PUBLISH").map((t) => t.id), [
    "DEMO-086",
    "DEMO-087",
    "DEMO-088",
  ]);
  // Filtering is pure: the tasks keep their states and history
  // lengths after all three filters ran inside the demo.
  assert.deepEqual(
    eventFilterTasks.map((t) => [t.state, t.history.length]),
    [
      ["DISPUTED", 7],
      ["CAPTURING", 11],
      ["EXPIRED", 2],
      ["DRAFT", 0],
    ],
  );
  // The branch is printed after the actor-filter branch and
  // before the payout-reference branch, with its lines verbatim.
  const eventAt = text.indexOf(
    "Event-filter branch (tasksByEvent over four more tasks, audit history vs state):",
  );
  assert.ok(
    eventAt >
      text.indexOf("Actor-filter branch (tasksByActor over four more tasks, audit history vs state):"),
    "event-filter branch must follow the actor-filter branch",
  );
  assert.ok(
    text.indexOf("Payout-reference reverse-lookup branch (tasksByPayoutRef over six more tasks, settlement evidence vs request):") >
      eventAt,
    "payout-reference branch must follow the event-filter branch",
  );
  assert.match(text, /DEMO-086: state DISPUTED, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT, DISPUTE/);
  assert.match(text, /DEMO-087: state CAPTURING, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT, RESUBMIT/);
  assert.match(text, /DEMO-089: state DRAFT, events none/);
  assert.match(
    text,
    /tasksByEvent\(\[DEMO-086, DEMO-087, DEMO-088, DEMO-089\], "DISPUTE"\): DEMO-086 \(1 task\)/,
  );
  assert.match(
    text,
    /tasksByEvent\(\[DEMO-086, DEMO-087, DEMO-088, DEMO-089\], "RESUBMIT"\): DEMO-087 \(1 task\)/,
  );
  assert.match(
    text,
    /tasksByEvent\(\[DEMO-086, DEMO-087, DEMO-088, DEMO-089\], "EXPIRE"\): DEMO-088 \(1 task\)/,
  );
});

test("demo event-filter segment is deterministic: two runs print byte-identical event lines", async () => {
  const eventLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Event-filter branch (tasksByEvent over four more tasks, audit history vs state):"),
      ls.indexOf("Payout-reference reverse-lookup branch (tasksByPayoutRef over six more tasks, settlement evidence vs request):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = eventLines(a.lines);
  // Header + (task header + steps) x 4 + 4 per-task lines +
  // three selection lines + contrast line + purity line; every
  // timestamp in the segment is a fixed literal, so no
  // normalization is needed.
  assert.equal(segA.length, 34);
  assert.deepEqual(segA, eventLines(b.lines));
  assert.deepEqual(
    a.eventFilterDisputed.map((t) => t.id),
    b.eventFilterDisputed.map((t) => t.id),
  );
  assert.deepEqual(
    a.eventFilterResubmitted.map((t) => t.id),
    b.eventFilterResubmitted.map((t) => t.id),
  );
  assert.deepEqual(
    a.eventFilterExpired.map((t) => t.id),
    b.eventFilterExpired.map((t) => t.id),
  );
});

test("demo shows the payout-reference reverse-lookup branch in-process: two settlements under one transfer, one under another, the rest excluded", async () => {
  const { payoutRefTasks, payoutRefFound, payoutRefOtherFound, lines } =
    await runDemo();
  const text = lines.join("\n");

  // The six branch tasks end in the hand-written states with
  // fixed-literal histories — no wall clock anywhere.
  assert.deepEqual(
    payoutRefTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-077", "PAID", 8],
      ["DEMO-078", "PAID", 8],
      ["DEMO-079", "PAID", 8],
      ["DEMO-080", "PAID", 8],
      ["DEMO-081", "PAYOUT_PENDING", 7],
      ["DEMO-082", "DRAFT", 0],
    ],
  );
  // The reverse lookup: both settlements under "xfer-88f2" match,
  // the one under "xfer-99g3" matches only its own lookup, and
  // the ref-less settlement, the request-only task, and the fresh
  // task match neither.
  assert.deepEqual(
    payoutRefFound.map((t) => t.id),
    ["DEMO-077", "DEMO-078"],
  );
  assert.deepEqual(
    payoutRefOtherFound.map((t) => t.id),
    ["DEMO-079"],
  );
  // An independent re-screening of the returned tasks reproduces
  // both slices, holding the same task objects — the demo segment
  // is not self-certifying.
  const rescreened = tasksByPayoutRef(payoutRefTasks, "xfer-88f2");
  assert.deepEqual(
    rescreened.map((t) => t.id),
    ["DEMO-077", "DEMO-078"],
  );
  assert.equal(rescreened[0], payoutRefTasks[0]);
  assert.equal(rescreened[1], payoutRefTasks[1]);
  assert.deepEqual(
    tasksByPayoutRef(payoutRefTasks, "xfer-99g3").map((t) => t.id),
    ["DEMO-079"],
  );
  assert.deepEqual(tasksByPayoutRef(payoutRefTasks, "xfer-nope"), []);
  // Reverse lookup is pure: the tasks keep their states and
  // history lengths after both lookups ran inside the demo.
  assert.deepEqual(
    payoutRefTasks.map((t) => [t.state, t.history.length]),
    [
      ["PAID", 8],
      ["PAID", 8],
      ["PAID", 8],
      ["PAID", 8],
      ["PAYOUT_PENDING", 7],
      ["DRAFT", 0],
    ],
  );
  // The branch is printed after the actor-filter branch and
  // before the stale-task batch execution branch, with its lines
  // verbatim.
  const refAt = text.indexOf(
    "Payout-reference reverse-lookup branch (tasksByPayoutRef over six more tasks, settlement evidence vs request):",
  );
  assert.ok(
    refAt >
      text.indexOf("Actor-filter branch (tasksByActor over four more tasks, audit history vs state):"),
    "payout-reference branch must follow the actor-filter branch",
  );
  assert.ok(
    text.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):") >
      refAt,
    "batch execution branch must follow the payout-reference branch",
  );
  assert.match(
    text,
    /DEMO-081: state PAYOUT_PENDING, PAYOUT_COMPLETE payoutRef none \(REQUEST_PAYOUT names xfer-88f2, but the request is not the settlement\)/,
  );
  assert.match(
    text,
    /tasksByPayoutRef\(\[DEMO-077, DEMO-078, DEMO-079, DEMO-080, DEMO-081, DEMO-082\], "xfer-88f2"\): DEMO-077, DEMO-078 \(2 tasks\)/,
  );
  assert.match(
    text,
    /tasksByPayoutRef\(\[DEMO-077, DEMO-078, DEMO-079, DEMO-080, DEMO-081, DEMO-082\], "xfer-99g3"\): DEMO-079 \(1 task\)/,
  );
});

test("demo payout-reference segment is deterministic: two runs print byte-identical lookup lines", async () => {
  const refLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout-reference reverse-lookup branch (tasksByPayoutRef over six more tasks, settlement evidence vs request):"),
      ls.indexOf("Combined-filter branch (tasksByFilters over six more tasks, one pass, all four axes):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = refLines(a.lines);
  // Header + (task header + steps) x 5 + 6 per-task lines +
  // two lookup lines + contrast line + purity line; every
  // timestamp in the segment is a fixed literal, so no
  // normalization is needed.
  assert.equal(segA.length, 55);
  assert.deepEqual(segA, refLines(b.lines));
  assert.deepEqual(
    a.payoutRefFound.map((t) => t.id),
    b.payoutRefFound.map((t) => t.id),
  );
  assert.deepEqual(
    a.payoutRefOtherFound.map((t) => t.id),
    b.payoutRefOtherFound.map((t) => t.id),
  );
});

test("demo shows the combined-filter branch in-process: reviewer-rejected tasks back in review, one pass, each condition narrows", async () => {
  const {
    combinedFilterTasks,
    combinedFilterReviewedRejected,
    combinedFilterReviewed,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The six branch tasks end in the hand-written states with
  // fixed-literal histories — the same mixed batch shape as the
  // `tasksByFilters` tests.
  assert.deepEqual(
    combinedFilterTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-090", "IN_REVIEW", 5],
      ["DEMO-091", "DISPUTED", 7],
      ["DEMO-092", "IN_REVIEW", 11],
      ["DEMO-093", "PAID", 8],
      ["DEMO-094", "PAID", 8],
      ["DEMO-095", "DRAFT", 0],
    ],
  );
  // The board query from the backlog: IN_REVIEW tasks the
  // reviewer rejected — only the task that went through a full
  // dispute round and came back to review survives all three
  // conditions.
  assert.deepEqual(
    combinedFilterReviewedRejected.map((t) => t.id),
    ["DEMO-092"],
  );
  // Dropping the REJECT condition widens the slice to the plain
  // in-review task as well — each condition narrows.
  assert.deepEqual(
    combinedFilterReviewed.map((t) => t.id),
    ["DEMO-090", "DEMO-092"],
  );
  // An independent re-screening of the returned tasks reproduces
  // both slices, holding the same task objects — the demo
  // segment is not self-certifying.
  const rescreened = tasksByFilters(combinedFilterTasks, {
    state: "IN_REVIEW",
    actor: "reviewer",
    event: "REJECT",
  });
  assert.deepEqual(
    rescreened.map((t) => t.id),
    ["DEMO-092"],
  );
  assert.equal(rescreened[0], combinedFilterTasks[2]);
  assert.deepEqual(
    tasksByFilters(combinedFilterTasks, {
      state: "IN_REVIEW",
      actor: "reviewer",
    }).map((t) => t.id),
    ["DEMO-090", "DEMO-092"],
  );
  // The same hit under the `tasksByFilters` tests' own board
  // query (moderator-disputed tasks back in review).
  assert.deepEqual(
    tasksByFilters(combinedFilterTasks, {
      state: "IN_REVIEW",
      actor: "moderator",
      event: "DISPUTE",
    }).map((t) => t.id),
    ["DEMO-092"],
  );
  // Filtering is pure: the tasks keep their states and history
  // lengths after both filters ran inside the demo.
  assert.deepEqual(
    combinedFilterTasks.map((t) => [t.state, t.history.length]),
    [
      ["IN_REVIEW", 5],
      ["DISPUTED", 7],
      ["IN_REVIEW", 11],
      ["PAID", 8],
      ["PAID", 8],
      ["DRAFT", 0],
    ],
  );
  // The branch is printed after the payout-reference branch and
  // before the state visit budget branch, with its lines verbatim.
  const combinedAt = text.indexOf(
    "Combined-filter branch (tasksByFilters over six more tasks, one pass, all four axes):",
  );
  assert.ok(
    combinedAt >
      text.indexOf("Payout-reference reverse-lookup branch (tasksByPayoutRef over six more tasks, settlement evidence vs request):"),
    "combined-filter branch must follow the payout-reference branch",
  );
  assert.ok(
    text.indexOf("State visit budget branch (maxVisitsByState caps re-entries into a state — the budget counts total visits, not re-entries):") >
      combinedAt,
    "state visit budget branch must follow the combined-filter branch",
  );
  assert.match(text, /DEMO-090: state IN_REVIEW, actors researcher, contributor, reviewer, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW/);
  assert.match(text, /DEMO-092: state IN_REVIEW, actors researcher, contributor, reviewer, moderator, events PUBLISH, ACCEPT, START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT, DISPUTE, ARBITRATE_REJECT, RESUBMIT/);
  assert.match(text, /DEMO-095: state DRAFT, actors none, events none/);
  assert.match(
    text,
    /tasksByFilters\(\[DEMO-090, DEMO-091, DEMO-092, DEMO-093, DEMO-094, DEMO-095\], \{ state: "IN_REVIEW", actor: "reviewer", event: "REJECT" \}\): DEMO-092 \(1 task\)/,
  );
  assert.match(
    text,
    /tasksByFilters\(\[DEMO-090, DEMO-091, DEMO-092, DEMO-093, DEMO-094, DEMO-095\], \{ state: "IN_REVIEW", actor: "reviewer" \}\): DEMO-090, DEMO-092 \(2 tasks\)/,
  );
});

test("demo combined-filter segment is deterministic: two runs print byte-identical combined lines", async () => {
  const combinedLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Combined-filter branch (tasksByFilters over six more tasks, one pass, all four axes):"),
      ls.indexOf("State visit budget branch (maxVisitsByState caps re-entries into a state — the budget counts total visits, not re-entries):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = combinedLines(a.lines);
  // Header + (task header + steps) for six tasks (one
  // header-only) + 6 per-task lines + two selection lines +
  // contrast line + purity line; every timestamp in the segment
  // is a fixed literal, so no normalization is needed.
  assert.equal(segA.length, 56);
  assert.deepEqual(segA, combinedLines(b.lines));
  assert.deepEqual(
    a.combinedFilterReviewedRejected.map((t) => t.id),
    b.combinedFilterReviewedRejected.map((t) => t.id),
  );
  assert.deepEqual(
    a.combinedFilterReviewed.map((t) => t.id),
    b.combinedFilterReviewed.map((t) => t.id),
  );
});

test("demo shows the state visit budget branch in-process: one RESUBMIT round inside the budget, the second rejected, the unbudgeted task unlimited", async () => {
  const {
    visitBudgetTask,
    visitBudgetCap,
    visitBudgetError,
    visitBudgetStateAfterReject,
    visitBudgetHistoryLengthAfterReject,
    visitBudgetDefaultTask,
    visitBudgetDefaultResubmitRounds,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The budgeted task ends REJECTED with the pinned shape: 6
  // entries to REJECTED, 4 more for the one RESUBMIT round
  // inside the budget, and nothing appended by the rejected
  // second RESUBMIT.
  assert.equal(visitBudgetCap, 2);
  assert.equal(visitBudgetTask.id, "DEMO-083");
  assert.equal(visitBudgetTask.state, "REJECTED");
  assert.equal(visitBudgetTask.history.length, 10);
  assert.equal(
    visitBudgetError,
    "state visit budget exhausted: CAPTURING already visited 2 of 2 times",
  );
  assert.equal(visitBudgetStateAfterReject, "REJECTED");
  assert.equal(visitBudgetHistoryLengthAfterReject, 10);
  // The unbudgeted task runs the same two RESUBMIT rounds and
  // both pass: 6 + 4 + 4 entries, still REJECTED.
  assert.equal(visitBudgetDefaultTask.id, "DEMO-084");
  assert.equal(visitBudgetDefaultTask.state, "REJECTED");
  assert.equal(visitBudgetDefaultTask.history.length, 14);
  assert.equal(visitBudgetDefaultResubmitRounds, 2);
  // An independent re-drive of the same budget reproduces the
  // rejection — the demo segment is not self-certifying.
  const crossCheck = new TaskLifecycle("cross-check", {
    maxVisitsByState: { CAPTURING: 2 },
  });
  for (const event of [
    "PUBLISH",
    "ACCEPT",
    "START_CAPTURE",
    "SUBMIT",
    "BEGIN_REVIEW",
    "REJECT",
    "RESUBMIT",
    "SUBMIT",
    "BEGIN_REVIEW",
    "REJECT",
  ] as const) {
    crossCheck.dispatch(event);
  }
  assert.equal(crossCheck.state, "REJECTED");
  assert.equal(crossCheck.history.length, 10);
  assert.throws(
    () => crossCheck.dispatch("RESUBMIT"),
    (err: unknown) =>
      err instanceof Error && err.message === visitBudgetError,
    "the same budget rejects the same second RESUBMIT outside the demo",
  );
  assert.equal(crossCheck.state, "REJECTED");
  assert.equal(crossCheck.history.length, 10);
  // The branch is printed after the payout-reference branch and
  // before the stale-task batch execution branch, with its lines
  // verbatim.
  const budgetAt = text.indexOf(
    "State visit budget branch (maxVisitsByState caps re-entries into a state — the budget counts total visits, not re-entries):",
  );
  assert.ok(
    budgetAt >
      text.indexOf("Payout-reference reverse-lookup branch (tasksByPayoutRef over six more tasks, settlement evidence vs request):"),
    "state visit budget branch must follow the payout-reference branch",
  );
  assert.ok(
    text.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):") >
      budgetAt,
    "batch execution branch must follow the state visit budget branch",
  );
  assert.match(
    text,
    /CAPTURING visits: 2 of 2 used \(demo sets maxVisitsByState: \{ CAPTURING: 2 \}; the first pass spent 1, this RESUBMIT round spent the second\)/,
  );
  assert.match(
    text,
    /second RESUBMIT -> rejected: "state visit budget exhausted: CAPTURING already visited 2 of 2 times"; state after rejection: REJECTED, history entries: 10/,
  );
  assert.match(
    text,
    /default task DEMO-084 \(no maxVisitsByState — the library default is unlimited\): 2 RESUBMIT rounds both pass, state REJECTED, history entries: 14/,
  );
});

test("demo state visit budget segment is deterministic: two runs print byte-identical budget lines", async () => {
  const budgetLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("State visit budget branch (maxVisitsByState caps re-entries into a state — the budget counts total visits, not re-entries):"),
      ls.indexOf("Budget-remaining read-only API branch (remainingResubmits / remainingDisputes / remainingVisits(state) — the read side of the three budgets):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = budgetLines(a.lines);
  // Header + (task header + steps) for DEMO-083 (1 + 6 + 4) +
  // visits line + rejection line + (task header + steps) for
  // DEMO-084 (1 + 14) + default line; every timestamp in the
  // segment is a fixed literal, so no normalization is needed.
  assert.equal(segA.length, 30);
  assert.deepEqual(segA, budgetLines(b.lines));
  assert.equal(a.visitBudgetError, b.visitBudgetError);
  assert.equal(a.visitBudgetCap, b.visitBudgetCap);
  assert.deepEqual(
    a.visitBudgetTask.history.map((h) => h.seq),
    b.visitBudgetTask.history.map((h) => h.seq),
  );
});

test("demo shows the budget-remaining read-only API branch in-process: readings step 1/1/2 to 0/1/0 to 0/0/0, rejections name the same numbers, unbudgeted reads Infinity", async () => {
  const {
    remainingBudgetTask,
    remainingBudgetInitial,
    remainingBudgetInRejected,
    remainingBudgetAfterResubmit,
    remainingBudgetResubmitError,
    remainingBudgetStateAfterResubmitReject,
    remainingBudgetHistoryLengthAfterResubmitReject,
    remainingBudgetAfterDispute,
    remainingBudgetDisputeError,
    remainingBudgetStateAfterDisputeReject,
    remainingBudgetHistoryLengthAfterDisputeReject,
    remainingBudgetDefaultTask,
    remainingBudgetDefaultReadings,
    visitBudgetError,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The budgeted task ends REJECTED with the pinned shape: 6
  // entries to REJECTED, 4 more for the one RESUBMIT round
  // inside the budget, 2 more for the one DISPUTE round, and
  // nothing appended by either rejected second attempt.
  assert.equal(remainingBudgetTask.id, "DEMO-100");
  assert.deepEqual(remainingBudgetInitial, {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 2,
  });
  assert.deepEqual(remainingBudgetInRejected, {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 1,
  });
  assert.deepEqual(remainingBudgetAfterResubmit, {
    resubmits: 0,
    disputes: 1,
    capturingVisits: 0,
  });
  assert.deepEqual(remainingBudgetAfterDispute, {
    resubmits: 0,
    disputes: 0,
    capturingVisits: 0,
  });
  assert.equal(remainingBudgetTask.state, "REJECTED");
  assert.equal(remainingBudgetTask.history.length, 12);
  assert.equal(remainingBudgetTask.visitCount("CAPTURING"), 2);
  // Exhaustion points and error texts name the same numbers:
  // 0 remaining resubmits with "1 of 1" used, 0 remaining
  // disputes with "1 of 1" used, and the CAPTURING visit count
  // (2 of 2) matches the visit-budget rejection above.
  assert.equal(
    remainingBudgetResubmitError,
    "resubmit budget exhausted: 1 of 1 RESUBMITs already used",
  );
  assert.equal(remainingBudgetStateAfterResubmitReject, "REJECTED");
  assert.equal(remainingBudgetHistoryLengthAfterResubmitReject, 10);
  assert.equal(
    remainingBudgetDisputeError,
    "dispute budget exhausted: 1 of 1 DISPUTEs already used",
  );
  assert.equal(remainingBudgetStateAfterDisputeReject, "REJECTED");
  assert.equal(remainingBudgetHistoryLengthAfterDisputeReject, 12);
  assert.match(visitBudgetError, /CAPTURING already visited 2 of 2 times/);
  // The unbudgeted control reads Infinity for all three even
  // after being driven to REJECTED: 6 entries, still REJECTED.
  assert.equal(remainingBudgetDefaultTask.id, "DEMO-101");
  assert.equal(remainingBudgetDefaultTask.state, "REJECTED");
  assert.equal(remainingBudgetDefaultTask.history.length, 6);
  assert.deepEqual(remainingBudgetDefaultReadings, {
    resubmits: Infinity,
    disputes: Infinity,
    capturingVisits: Infinity,
  });
  // An independent re-drive of the same budgets steps the same
  // way outside the demo — the segment is not self-certifying.
  const crossCheck = new TaskLifecycle("cross-check", {
    maxResubmits: 1,
    maxDisputes: 1,
    maxVisitsByState: { CAPTURING: 2 },
  });
  const crossReadings = () => ({
    resubmits: crossCheck.remainingResubmits,
    disputes: crossCheck.remainingDisputes,
    capturingVisits: crossCheck.remainingVisits("CAPTURING"),
  });
  assert.deepEqual(crossReadings(), {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 2,
  });
  for (const event of [
    "PUBLISH",
    "ACCEPT",
    "START_CAPTURE",
    "SUBMIT",
    "BEGIN_REVIEW",
    "REJECT",
    "RESUBMIT",
    "SUBMIT",
    "BEGIN_REVIEW",
    "REJECT",
  ] as const) {
    crossCheck.dispatch(event);
  }
  assert.deepEqual(crossReadings(), {
    resubmits: 0,
    disputes: 1,
    capturingVisits: 0,
  });
  assert.throws(
    () => crossCheck.dispatch("RESUBMIT"),
    (err: unknown) =>
      err instanceof Error && err.message === remainingBudgetResubmitError,
    "the same budget rejects the same second RESUBMIT outside the demo",
  );
  crossCheck.dispatch("DISPUTE");
  crossCheck.dispatch("ARBITRATE_REJECT");
  assert.equal(crossCheck.remainingDisputes, 0);
  assert.throws(
    () => crossCheck.dispatch("DISPUTE"),
    (err: unknown) =>
      err instanceof Error && err.message === remainingBudgetDisputeError,
    "the same budget rejects the same second DISPUTE outside the demo",
  );
  // The branch is printed after the state visit budget branch
  // and before the stale-task batch execution branch, with its
  // lines verbatim.
  const remainingAt = text.indexOf(
    "Budget-remaining read-only API branch (remainingResubmits / remainingDisputes / remainingVisits(state) — the read side of the three budgets):",
  );
  assert.ok(
    remainingAt >
      text.indexOf("State visit budget branch (maxVisitsByState caps re-entries into a state — the budget counts total visits, not re-entries):"),
    "budget-remaining branch must follow the state visit budget branch",
  );
  assert.ok(
    text.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):") >
      remainingAt,
    "batch execution branch must follow the budget-remaining branch",
  );
  assert.match(
    text,
    /remaining at construction: resubmits 1, disputes 1, CAPTURING visits 2 \(budgets: maxResubmits 1, maxDisputes 1, maxVisitsByState \{ CAPTURING: 2 \}\)/,
  );
  assert.match(
    text,
    /remaining in REJECTED: resubmits 1, disputes 1, CAPTURING visits 1 \(the first pass spent 1 of the 2 CAPTURING visits\)/,
  );
  assert.match(
    text,
    /remaining after one RESUBMIT round: resubmits 0, disputes 1, CAPTURING visits 0 \(CAPTURING visits used: 2 of 2 — the same numbers the visit-budget rejection above names\)/,
  );
  assert.match(
    text,
    /second RESUBMIT -> rejected: "resubmit budget exhausted: 1 of 1 RESUBMITs already used"; state after rejection: REJECTED, history entries: 10/,
  );
  assert.match(
    text,
    /remaining after one DISPUTE round: resubmits 0, disputes 0, CAPTURING visits 0 \(appeal rejected — back in REJECTED, the other two budgets untouched\)/,
  );
  assert.match(
    text,
    /second DISPUTE -> rejected: "dispute budget exhausted: 1 of 1 DISPUTEs already used"; state after rejection: REJECTED, history entries: 12/,
  );
  assert.match(
    text,
    /default task DEMO-101 \(no maxResubmits \/ maxDisputes \/ maxVisitsByState — the library defaults are unlimited\): remaining resubmits Infinity, disputes Infinity, CAPTURING visits Infinity/,
  );
});

test("demo budget-remaining segment is deterministic: two runs print byte-identical remaining lines", async () => {
  const remainingLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Budget-remaining read-only API branch (remainingResubmits / remainingDisputes / remainingVisits(state) — the read side of the three budgets):"),
      ls.indexOf("Budget-used read-only API branch (resubmitCount / disputeCount / visitCount(state) — the used side of the three budgets):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = remainingLines(a.lines);
  // Header + (task header + initial line + 6 steps + in-REJECTED
  // line + 4 RESUBMIT steps + after-RESUBMIT line + rejection
  // line + 2 DISPUTE steps + after-DISPUTE line + rejection
  // line) for DEMO-100 + (task header + 6 steps + default line)
  // for DEMO-101; every timestamp in the segment is a fixed
  // literal, so no normalization is needed.
  assert.equal(segA.length, 28);
  assert.deepEqual(segA, remainingLines(b.lines));
  assert.deepEqual(a.remainingBudgetInitial, b.remainingBudgetInitial);
  assert.deepEqual(a.remainingBudgetAfterResubmit, b.remainingBudgetAfterResubmit);
  assert.deepEqual(a.remainingBudgetAfterDispute, b.remainingBudgetAfterDispute);
  assert.equal(a.remainingBudgetResubmitError, b.remainingBudgetResubmitError);
  assert.equal(a.remainingBudgetDisputeError, b.remainingBudgetDisputeError);
});

test("demo shows the budget-used read-only API branch in-process: readings step 0/0/0 to 1/0/2 to 1/1/2, used + remaining equals the budget at every checkpoint, unbudgeted counts still step", async () => {
  const {
    budgetUsedTask,
    budgetUsedInitial,
    budgetUsedInRejected,
    budgetUsedAfterResubmit,
    budgetUsedAfterResubmitRemaining,
    budgetUsedAfterDispute,
    budgetUsedDefaultTask,
    budgetUsedDefaultInitial,
    budgetUsedDefaultReadings,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The budgeted task ends REJECTED with the pinned shape: 6
  // entries to REJECTED, 4 more for the one RESUBMIT round
  // inside the budget, 2 more for the one DISPUTE round.
  assert.equal(budgetUsedTask.id, "DEMO-102");
  assert.deepEqual(budgetUsedInitial, {
    resubmits: 0,
    disputes: 0,
    capturingVisits: 0,
  });
  assert.deepEqual(budgetUsedInRejected, {
    resubmits: 0,
    disputes: 0,
    capturingVisits: 1,
  });
  assert.deepEqual(budgetUsedAfterResubmit, {
    resubmits: 1,
    disputes: 0,
    capturingVisits: 2,
  });
  // The cross-check side: used + remaining = budget on all
  // three after the RESUBMIT round (1 + 0 = 1, 0 + 1 = 1,
  // 2 + 0 = 2).
  assert.deepEqual(budgetUsedAfterResubmitRemaining, {
    resubmits: 0,
    disputes: 1,
    capturingVisits: 0,
  });
  assert.deepEqual(budgetUsedAfterDispute, {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 2,
  });
  assert.equal(budgetUsedTask.state, "REJECTED");
  assert.equal(budgetUsedTask.history.length, 12);
  assert.equal(budgetUsedTask.visitCount("CAPTURING"), 2);
  // The unbudgeted control reads 0 / 0 / 0 at construction and
  // 0 / 0 / 1 after the same drive to REJECTED: unlimited is not
  // uncounted — the visit counter still steps, while the
  // remaining values stay Infinity (pinned by the branch above).
  assert.equal(budgetUsedDefaultTask.id, "DEMO-103");
  assert.deepEqual(budgetUsedDefaultInitial, {
    resubmits: 0,
    disputes: 0,
    capturingVisits: 0,
  });
  assert.equal(budgetUsedDefaultTask.state, "REJECTED");
  assert.equal(budgetUsedDefaultTask.history.length, 6);
  assert.deepEqual(budgetUsedDefaultReadings, {
    resubmits: 0,
    disputes: 0,
    capturingVisits: 1,
  });
  assert.equal(budgetUsedDefaultTask.remainingResubmits, Infinity);
  assert.equal(budgetUsedDefaultTask.remainingDisputes, Infinity);
  assert.equal(budgetUsedDefaultTask.remainingVisits("CAPTURING"), Infinity);
  // An independent re-drive of the same budgets steps the same
  // way outside the demo, and used + remaining equals the
  // budget at every checkpoint — the segment is not
  // self-certifying.
  const crossCheck = new TaskLifecycle("cross-check", {
    maxResubmits: 1,
    maxDisputes: 1,
    maxVisitsByState: { CAPTURING: 2 },
  });
  const crossUsed = () => ({
    resubmits: crossCheck.resubmitCount,
    disputes: crossCheck.disputeCount,
    capturingVisits: crossCheck.visitCount("CAPTURING"),
  });
  const crossRemaining = () => ({
    resubmits: crossCheck.remainingResubmits,
    disputes: crossCheck.remainingDisputes,
    capturingVisits: crossCheck.remainingVisits("CAPTURING"),
  });
  const crossSums = () => ({
    resubmits: crossUsed().resubmits + crossRemaining().resubmits,
    disputes: crossUsed().disputes + crossRemaining().disputes,
    capturingVisits:
      crossUsed().capturingVisits + crossRemaining().capturingVisits,
  });
  assert.deepEqual(crossUsed(), {
    resubmits: 0,
    disputes: 0,
    capturingVisits: 0,
  });
  assert.deepEqual(crossSums(), {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 2,
  });
  for (const event of [
    "PUBLISH",
    "ACCEPT",
    "START_CAPTURE",
    "SUBMIT",
    "BEGIN_REVIEW",
    "REJECT",
  ] as const) {
    crossCheck.dispatch(event);
  }
  assert.deepEqual(crossUsed(), {
    resubmits: 0,
    disputes: 0,
    capturingVisits: 1,
  });
  assert.deepEqual(crossSums(), {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 2,
  });
  for (const event of [
    "RESUBMIT",
    "SUBMIT",
    "BEGIN_REVIEW",
    "REJECT",
  ] as const) {
    crossCheck.dispatch(event);
  }
  assert.deepEqual(crossUsed(), {
    resubmits: 1,
    disputes: 0,
    capturingVisits: 2,
  });
  assert.deepEqual(crossSums(), {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 2,
  });
  crossCheck.dispatch("DISPUTE");
  crossCheck.dispatch("ARBITRATE_REJECT");
  assert.deepEqual(crossUsed(), {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 2,
  });
  assert.deepEqual(crossSums(), {
    resubmits: 1,
    disputes: 1,
    capturingVisits: 2,
  });
  // The branch is printed after the budget-remaining branch and
  // before the stale-task batch execution branch, with its lines
  // verbatim.
  const usedAt = text.indexOf(
    "Budget-used read-only API branch (resubmitCount / disputeCount / visitCount(state) — the used side of the three budgets):",
  );
  assert.ok(
    usedAt >
      text.indexOf("Budget-remaining read-only API branch (remainingResubmits / remainingDisputes / remainingVisits(state) — the read side of the three budgets):"),
    "budget-used branch must follow the budget-remaining branch",
  );
  assert.ok(
    text.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):") >
      usedAt,
    "batch execution branch must follow the budget-used branch",
  );
  assert.match(
    text,
    /used at construction: resubmits 0, disputes 0, CAPTURING visits 0 \(budgets: maxResubmits 1, maxDisputes 1, maxVisitsByState \{ CAPTURING: 2 \}\)/,
  );
  assert.match(
    text,
    /used in REJECTED: resubmits 0, disputes 0, CAPTURING visits 1 \(the first pass spent 1 of the 2 CAPTURING visits — remaining reads 1 \/ 1 \/ 1, so used \+ remaining = budget on all three\)/,
  );
  assert.match(
    text,
    /used after one RESUBMIT round: resubmits 1, disputes 0, CAPTURING visits 2 \(used 1 \+ remaining 0 = budget 1; disputes 0 \+ remaining 1 = budget 1; CAPTURING visits used 2 \+ remaining 0 = budget 2\)/,
  );
  assert.match(
    text,
    /used after one DISPUTE round: resubmits 1, disputes 1, CAPTURING visits 2 \(the dispute count stepped — the other two are untouched; remaining reads 0 \/ 0 \/ 0\)/,
  );
  assert.match(
    text,
    /default task DEMO-103 \(no budget configured\): used resubmits 0, disputes 0, CAPTURING visits 1 \(unlimited is not uncounted — the visit counter still steps; remaining reads Infinity for all three\)/,
  );
});

test("demo budget-used segment is deterministic: two runs print byte-identical used lines", async () => {
  const usedLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Budget-used read-only API branch (resubmitCount / disputeCount / visitCount(state) — the used side of the three budgets):"),
      ls.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = usedLines(a.lines);
  // Header + (task header + initial line + 6 steps + in-REJECTED
  // line + 4 RESUBMIT steps + after-RESUBMIT line + 2 DISPUTE
  // steps + after-DISPUTE line) for DEMO-102 + (task header +
  // initial line + 6 steps + default line) for DEMO-103 — 27
  // lines (the remaining branch has 28 because it also prints
  // the two rejection lines; this branch has none); every
  // timestamp in the segment is a fixed literal, so no
  // normalization is needed.
  assert.equal(segA.length, 27);
  assert.deepEqual(segA, usedLines(b.lines));
  assert.deepEqual(a.budgetUsedInitial, b.budgetUsedInitial);
  assert.deepEqual(a.budgetUsedAfterResubmit, b.budgetUsedAfterResubmit);
  assert.deepEqual(a.budgetUsedAfterDispute, b.budgetUsedAfterDispute);
  assert.deepEqual(a.budgetUsedDefaultReadings, b.budgetUsedDefaultReadings);
});

test("demo shows the event-sourcing replay segment in-process: NDJSON export parses back and fromHistory rebuilds the same PAID task", async () => {
  const { task, ndjsonText, replayedTask, lines } = await runDemo();
  const text = lines.join("\n");

  // The export is the main task's full history: 12 NDJSON lines,
  // one canonical JSON entry per line, trailing newline, seq 1..12
  // in order.
  assert.ok(ndjsonText.endsWith("\n"));
  const ndjsonLines = ndjsonText.trimEnd().split("\n");
  assert.equal(ndjsonLines.length, 12);
  ndjsonLines.forEach((line, i) => {
    const entry = JSON.parse(line) as { seq: number };
    assert.equal(entry.seq, i + 1);
  });
  // Parsing the export back yields the original history entry for
  // entry (deep equality) — the export is not a lossy summary.
  assert.deepEqual(historyFromNdjson(ndjsonText), [...task.history]);
  // The replayed task matches the hand-written expectations: same
  // id, PAID terminal state, the full 12-entry history deep-equal
  // to the original's, last entry included.
  assert.equal(replayedTask.id, "DEMO-001");
  assert.equal(replayedTask.state, "PAID");
  assert.equal(replayedTask.isTerminal, true);
  assert.deepEqual([...replayedTask.history], [...task.history]);
  const last = replayedTask.history.at(-1)!;
  assert.deepEqual(
    [last.seq, last.event, last.from, last.to],
    [12, "PAYOUT_COMPLETE", "PAYOUT_PENDING", "PAID"],
  );
  // An independent replay of the parsed entries lands identically —
  // the demo segment is not self-certifying — and re-exporting the
  // replayed task reproduces the NDJSON byte for byte.
  const independent = TaskLifecycle.fromHistory("DEMO-001", historyFromNdjson(ndjsonText));
  assert.equal(independent.state, "PAID");
  assert.deepEqual([...independent.history], [...task.history]);
  assert.equal(historyToNdjson(replayedTask), ndjsonText);
  // The segment is printed after the reconciliation branch and
  // closes the demo, with every NDJSON line printed in full and
  // the replay lines verbatim.
  const replayAt = text.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):");
  assert.ok(
    replayAt > text.indexOf("Reconciliation screening branch (three more PAID tasks, then the finance pass):"),
    "event-sourcing segment must follow the reconciliation branch",
  );
  assert.match(
    text,
    /historyToNdjson\(DEMO-001\): 12 lines \(one JSON entry per line, trailing newline\)/,
  );
  for (const line of ndjsonLines) {
    assert.ok(text.includes(`  ${line}`), "every NDJSON line is printed in full");
  }
  assert.match(text, /historyFromNdjson: 12 entries parsed back/);
  assert.match(
    text,
    /TaskLifecycle\.fromHistory\(DEMO-001, entries\): state PAID, 12 history entries/,
  );
  assert.match(
    text,
    /replay matches the original \(state \+ full history\): true — last entry seq 12 PAYOUT_COMPLETE PAYOUT_PENDING -> PAID/,
  );
});

test("demo shows the pure replay() terminal-state derivation: the NDJSON round-tripped history feeds replay() and the three derivations agree", async () => {
  const { task, replayedTask, replayDerivedState, lines } = await runDemo();
  const text = lines.join("\n");

  // The pure function derives the terminal state with no instance
  // and no snapshot envelope: the hand-written expectation is PAID.
  assert.equal(replayDerivedState, "PAID");
  // Three-way cross-check: the pure function's derivation, the live
  // task's state, and the fromHistory-rebuilt task's state agree —
  // mutating any one of them turns this test red.
  assert.equal(replayDerivedState, task.state);
  assert.equal(replayDerivedState, replayedTask.state);
  // The derivation lines are printed verbatim, pinning the
  // three-way agreement and the empty-history DRAFT sentinel.
  assert.match(
    text,
    /replay\(parsedEntries\): pure function derives final state PAID — matches task\.state \(PAID\) and fromHistory state \(PAID\): true/,
  );
  assert.match(text, /replay\(\[\]\): empty history replays to the DRAFT sentinel \(no events yet\)/);
});

test("demo shows the time-travel segment in-process: stateAt over DEMO-099 at five moments, stateAtFromHistory agrees, invalid time fails closed", async () => {
  const {
    stateAtTask,
    stateAtBeforeFirst,
    stateAtAtPublish,
    stateAtBetweenAcceptAndCapture,
    stateAtAtCapture,
    stateAtAfterCapture,
    stateAtFromHistoryAtCapture,
    stateAtInvalidError,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — the dedicated task walks
  // PUBLISH -> ACCEPT -> START_CAPTURE at fixed 10:00 / 11:00 /
  // 12:00, so each query moment has one pinned answer.
  assert.equal(stateAtTask.id, "DEMO-099");
  assert.equal(stateAtTask.state, "CAPTURING");
  assert.equal(stateAtTask.history.length, 3);
  assert.deepEqual(
    stateAtTask.history.map((h) => [h.seq, h.event, h.from, h.to, h.at]),
    [
      [1, "PUBLISH", "DRAFT", "OPEN", "2026-03-01T10:00:00.000Z"],
      [2, "ACCEPT", "OPEN", "ACCEPTED", "2026-03-01T11:00:00.000Z"],
      [3, "START_CAPTURE", "ACCEPTED", "CAPTURING", "2026-03-01T12:00:00.000Z"],
    ],
  );
  assert.equal(stateAtBeforeFirst, "DRAFT");
  assert.equal(stateAtAtPublish, "OPEN");
  assert.equal(stateAtBetweenAcceptAndCapture, "ACCEPTED");
  assert.equal(stateAtAtCapture, "CAPTURING");
  assert.equal(stateAtAfterCapture, "CAPTURING");
  assert.equal(stateAtFromHistoryAtCapture, "CAPTURING");
  assert.equal(
    stateAtInvalidError,
    "invalid stateAt time: expected a canonical ISO-8601 string or a valid Date, got not-a-date",
  );
  // The rejected query left the task untouched — still
  // CAPTURING with the same 3-entry history — and an
  // independent re-query over the raw log agrees.
  assert.equal(stateAtTask.state, "CAPTURING");
  assert.equal(stateAtTask.history.length, 3);
  assert.equal(
    stateAtFromHistory(stateAtTask.history, "2026-03-01T12:00:00.000Z"),
    "CAPTURING",
  );
  assert.equal(stateAtTask.stateAt("2026-03-01T09:00:00.000Z"), "DRAFT");
  // The segment is printed after the replay segment and before
  // the allowed-events listing, with every line verbatim.
  const stateAtAt = text.indexOf(
    "Time travel (stateAt over DEMO-099: PUBLISH -> ACCEPT -> START_CAPTURE at fixed 10:00 / 11:00 / 12:00):",
  );
  assert.ok(
    stateAtAt >
      text.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):"),
    "time-travel segment must follow the replay segment",
  );
  assert.ok(
    text.indexOf("Allowed events by state (allowedEvents over all 14 states):") > stateAtAt,
    "allowed-events segment must follow the time-travel segment",
  );
  assert.ok(
    lines.includes(
      "  DEMO-099: PUBLISH at 2026-03-01T10:00:00.000Z, ACCEPT at 2026-03-01T11:00:00.000Z, START_CAPTURE at 2026-03-01T12:00:00.000Z — final state CAPTURING, history 3",
    ),
  );
  assert.ok(
    lines.includes(
      "  stateAt(2026-03-01T09:00:00.000Z): DRAFT — before the first entry, the task had not moved yet",
    ),
  );
  assert.ok(
    lines.includes(
      "  stateAt(2026-03-01T10:00:00.000Z): OPEN — exactly on the PUBLISH timestamp (the boundary is inclusive)",
    ),
  );
  assert.ok(
    lines.includes(
      "  stateAt(2026-03-01T11:30:00.000Z): ACCEPTED — between ACCEPT (11:00) and START_CAPTURE (12:00)",
    ),
  );
  assert.ok(
    lines.includes(
      "  stateAt(2026-03-01T12:00:00.000Z): CAPTURING — exactly on the START_CAPTURE timestamp",
    ),
  );
  assert.ok(
    lines.includes(
      "  stateAt(2026-03-01T13:00:00.000Z): CAPTURING — after the last entry, the final state holds",
    ),
  );
  assert.ok(
    lines.includes(
      "  stateAtFromHistory(history, 2026-03-01T12:00:00.000Z): CAPTURING — the module-level query over the raw log agrees, no instance needed",
    ),
  );
  assert.ok(
    lines.includes(
      '  stateAt("not-a-date"): invalid stateAt time: expected a canonical ISO-8601 string or a valid Date, got not-a-date (an unparseable query time fails closed before any history is read)',
    ),
  );
});

test("demo time-travel segment is deterministic: two runs print byte-identical stateAt lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Time travel (stateAt over DEMO-099: PUBLISH -> ACCEPT -> START_CAPTURE at fixed 10:00 / 11:00 / 12:00):",
      ) - 1,
      ls.indexOf("Allowed events by state (allowedEvents over all 14 states):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Blank separator + header + the chain line + 7 query lines;
  // every timestamp is fixed, so no normalization is needed.
  assert.equal(segA.length, 10);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.stateAtBeforeFirst, b.stateAtBeforeFirst);
  assert.equal(a.stateAtAtPublish, b.stateAtAtPublish);
  assert.equal(a.stateAtBetweenAcceptAndCapture, b.stateAtBetweenAcceptAndCapture);
  assert.equal(a.stateAtAtCapture, b.stateAtAtCapture);
  assert.equal(a.stateAtAfterCapture, b.stateAtAfterCapture);
  assert.equal(a.stateAtFromHistoryAtCapture, b.stateAtFromHistoryAtCapture);
  assert.equal(a.stateAtInvalidError, b.stateAtInvalidError);
  assert.deepEqual(
    a.stateAtTask.history.map((h) => [h.event, h.at]),
    b.stateAtTask.history.map((h) => [h.event, h.at]),
  );
});

test("demo event-sourcing segment is byte-identical across two runs (backlog #1248)", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):") - 1,
      ls.indexOf("Allowed events by state (allowedEvents over all 14 states):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Blank separator + header + intro line + 12 NDJSON lines + the
  // parsed-count, fromHistory, match, replay-derivation, and
  // replay-sentinel lines (20), plus the time-travel segment that
  // now follows the replay lines before the allowed-events
  // listing: blank separator + header + 8 query lines (10).
  assert.equal(segA.length, 30);
  // The segment reads no wall clock, no randomness, and no network,
  // and the main task history it serializes now carries fixed
  // literals — so the two runs agree byte for byte with no
  // normalization at all.
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.replayedTask.state, "PAID");
  assert.equal(b.replayedTask.state, "PAID");
  assert.equal(a.ndjsonText.trimEnd().split("\n").length, 12);
  assert.equal(b.ndjsonText.trimEnd().split("\n").length, 12);
});

test("demo shows the fan-out delivery segment in-process: per-endpoint results in input order, one failure does not block the others, one shared eventId", async () => {
  const { fanoutResult, fanoutCalls, lines } = await runDemo();
  const text = lines.join("\n");

  // The aggregate outcome is exactly the hand-written expectation
  // from the demo source: billing and notifications succeed on
  // their first attempt; risk answers 500 on every attempt and
  // exhausts the default retry budget (3 attempts) — and its
  // failure neither blocks nor fails the other two.
  assert.deepEqual(fanoutResult.results, [
    { ok: true, attempts: 1, status: 200 },
    {
      ok: false,
      attempts: 3,
      status: 500,
      error: "server responded with status 500",
    },
    { ok: true, attempts: 1, status: 200 },
  ]);
  assert.equal(fanoutResult.delivered, 2);
  assert.equal(fanoutResult.failed, 1);
  // The wire record proves the delivery really happened through
  // the injected fake fetch: 5 calls in total (1 + 3 + 1), zero
  // real network. The first call per endpoint carries a
  // byte-identical body — one logical event: the shared fixed
  // eventId, the shared fixed `at`, the main task's settlement —
  // under three different signatures, each verifying only under
  // its own endpoint's demo secret.
  assert.equal(fanoutCalls.length, 5);
  const fanoutUrls = [
    "https://billing.example.com/hooks/payout",
    "https://risk.example.com/hooks/payout",
    "https://notifications.example.com/hooks/payout",
  ];
  const fanoutSecrets = [
    "demo-fanout-billing-secret-do-not-use-in-production",
    "demo-fanout-risk-secret-do-not-use-in-production",
    "demo-fanout-notifications-secret-do-not-use-in-production",
  ];
  const firsts = fanoutUrls.map((u) => fanoutCalls.find((c) => c.url === u)!);
  assert.ok(firsts.every((c) => c.body === firsts[0]!.body));
  const sharedPayload = JSON.parse(firsts[0]!.body) as {
    eventId: string;
    at: string;
    taskId: string;
  };
  assert.equal(sharedPayload.eventId, "evt_demo_fanout_001");
  assert.equal(sharedPayload.at, "2026-03-20T09:00:00.000Z");
  assert.equal(sharedPayload.taskId, "DEMO-001");
  assert.equal(new Set(firsts.map((c) => c.signature)).size, 3);
  firsts.forEach((c, i) => {
    assert.equal(verifyPayoutWebhook(c.body, c.signature, fanoutSecrets[i]), true);
    assert.equal(
      verifyPayoutWebhook(c.body, c.signature, fanoutSecrets[(i + 1) % 3]),
      false,
    );
  });
  // The failing endpoint's retries re-POST the identical signed
  // bytes (the same body and signature on all 3 attempts).
  const riskCalls = fanoutCalls.filter((c) => c.url === fanoutUrls[1]);
  assert.equal(riskCalls.length, 3);
  assert.ok(
    riskCalls.every(
      (c) => c.body === riskCalls[0]!.body && c.signature === riskCalls[0]!.signature,
    ),
  );
  // The segment is printed after the batch section and before the
  // reconciliation branch, with its lines verbatim (the shared
  // `at` is a fixed literal, printed as-is).
  const fanAt = text.indexOf(
    "Payout webhook fan-out delivery (deliverPayoutWebhookToMany to 3 endpoints, fake fetch — no real network):",
  );
  assert.ok(
    fanAt > text.indexOf("Batch payout webhooks (buildPayoutWebhooks over all three demo tasks):"),
    "fan-out segment must follow the batch section",
  );
  assert.ok(
    text.indexOf("Reconciliation screening branch (three more PAID tasks, then the finance pass):") > fanAt,
    "reconciliation branch must follow the fan-out segment",
  );
  assert.match(
    text,
    /shared eventId: evt_demo_fanout_001, shared at: 2026-03-20T09:00:00\.000Z \(one logical event for all endpoints\)/,
  );
  assert.match(
    text,
    /billing \(https:\/\/billing\.example\.com\/hooks\/payout\): ok attempts=1 status=200/,
  );
  assert.match(
    text,
    /risk \(https:\/\/risk\.example\.com\/hooks\/payout\): FAILED attempts=3 status=500 error=server responded with status 500/,
  );
  assert.match(
    text,
    /notifications \(https:\/\/notifications\.example\.com\/hooks\/payout\): ok attempts=1 status=200/,
  );
  assert.match(
    text,
    /fan-out: 2 delivered, 1 failed — the failing endpoint did not block the others/,
  );
  assert.match(
    text,
    /shared event check: all endpoints received the same eventId evt_demo_fanout_001: true \(identical payload bytes, signed per endpoint with its own secret\)/,
  );
});

test("demo fan-out segment is deterministic: two runs print byte-identical fan-out lines and record identical wire calls", async () => {
  const fanLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout webhook fan-out delivery (deliverPayoutWebhookToMany to 3 endpoints, fake fetch — no real network):"),
      ls.indexOf("Reconciliation screening branch (three more PAID tasks, then the finance pass):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = fanLines(a.lines);
  // Header + shared line + 3 per-endpoint lines + summary line +
  // shared-event check line, plus the Retry-After segment that
  // now follows it (blank + header + fixed-now line + 6 corpus
  // lines + retry-context line); every value in either segment
  // is a fixed literal or derived from one (shared now / eventId,
  // per-endpoint demo secrets), so no normalization is needed.
  assert.equal(segA.length, 17);
  assert.deepEqual(segA, fanLines(b.lines));
  assert.deepEqual(a.fanoutCalls, b.fanoutCalls);
  assert.deepEqual(a.fanoutResult, b.fanoutResult);
});

test("demo shows the Retry-After parsing segment in-process: delay-seconds and HTTP-date forms normalize, past dates clamp, garbage and absent values fall back", async () => {
  const { retryAfterParsed, lines } = await runDemo();
  const text = lines.join("\n");
  const NOW_MS = Date.parse("2026-03-20T09:00:00.000Z");

  // The structured results are exactly the hand-written
  // expectations from the demo source for the fixed 6-value
  // corpus under the fan-out segment's shared instant.
  assert.deepEqual(retryAfterParsed, [2000, 30000, 5000, 0, undefined, undefined]);
  // An independent re-parse of the same hand-written corpus
  // under the same fixed now reproduces the same results — the
  // demo segment is not self-certifying.
  const corpus: Array<string | null> = [
    "2",
    "  30 ",
    new Date(NOW_MS + 5_000).toUTCString(),
    new Date(NOW_MS - 1_000).toUTCString(),
    "banana",
    null,
  ];
  assert.deepEqual(
    corpus.map((v) => parsePayoutRetryAfter(v, NOW_MS)),
    retryAfterParsed,
  );
  // The segment is printed after the fan-out segment and before
  // the reconciliation branch, with its lines verbatim (the
  // HTTP-date strings are exact literals: the fixed instant sits
  // on a whole second and toUTCString() has one-second
  // precision).
  const retryAt = text.indexOf("Payout Retry-After parsing (parsePayoutRetryAfter under a fixed now):");
  assert.ok(
    retryAt >
      text.indexOf("Payout webhook fan-out delivery (deliverPayoutWebhookToMany to 3 endpoints, fake fetch — no real network):"),
    "Retry-After segment must follow the fan-out segment",
  );
  assert.ok(
    text.indexOf("Reconciliation screening branch (three more PAID tasks, then the finance pass):") > retryAt,
    "reconciliation branch must follow the Retry-After segment",
  );
  assert.match(
    text,
    /fixed now: 2026-03-20T09:00:00\.000Z \(the fan-out segment's shared instant, reused as nowMs; no wall clock\)/,
  );
  assert.match(text, /parsePayoutRetryAfter\("2"\) -> 2000 ms/);
  assert.match(text, /parsePayoutRetryAfter\(" {2}30 "\) -> 30000 ms/);
  assert.match(
    text,
    /parsePayoutRetryAfter\("Fri, 20 Mar 2026 09:00:05 GMT"\) -> 5000 ms/,
  );
  assert.match(
    text,
    /parsePayoutRetryAfter\("Fri, 20 Mar 2026 08:59:59 GMT"\) -> 0 ms/,
  );
  assert.match(text, /parsePayoutRetryAfter\("banana"\) -> undefined/);
  assert.match(text, /parsePayoutRetryAfter\(null\) -> undefined/);
  assert.match(
    text,
    /retry context: the fan-out risk endpoint answered 500, so its retries used exponential backoff; had it answered 429 with a Retry-After header, the parsed wait above \(clamped to maxRetryDelayMs\) would have set the next attempt's delay/,
  );
});

test("demo Retry-After segment is deterministic: two runs print byte-identical parsing lines", async () => {
  const retryLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout Retry-After parsing (parsePayoutRetryAfter under a fixed now):"),
      ls.indexOf("Reconciliation screening branch (three more PAID tasks, then the finance pass):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = retryLines(a.lines);
  // Header + fixed-now line + 6 corpus lines + retry-context
  // line; every value is a fixed literal or derived from the
  // fan-out segment's fixed instant, so no normalization is
  // needed.
  assert.equal(segA.length, 9);
  assert.deepEqual(segA, retryLines(b.lines));
  assert.deepEqual(a.retryAfterParsed, b.retryAfterParsed);
});

test("demo shows the allowed-events listing segment in-process: every state's events match the hand-written table, cross-checked against the transition table", async () => {
  const { allowedEventsByState, mainTaskAllowedEvents, task, lines } =
    await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // transition table, in declaration order, never derived by
  // calling allowedEvents itself. Terminal states (PAID /
  // SPLIT_SETTLED / ABANDONED / EXPIRED) expect the empty list.
  const EXPECTED: Array<{ state: string; events: string[] }> = [
    { state: "DRAFT", events: ["PUBLISH"] },
    { state: "OPEN", events: ["ACCEPT", "EXPIRE"] },
    { state: "ACCEPTED", events: ["START_CAPTURE", "ABANDON", "EXPIRE"] },
    { state: "CAPTURING", events: ["SUBMIT", "ABANDON", "EXPIRE"] },
    { state: "SUBMITTED", events: ["BEGIN_REVIEW", "EXPIRE"] },
    { state: "IN_REVIEW", events: ["APPROVE", "REJECT", "EXPIRE"] },
    { state: "APPROVED", events: ["REQUEST_PAYOUT", "EXPIRE"] },
    { state: "PAYOUT_PENDING", events: ["PAYOUT_COMPLETE", "PARTIAL_PAYOUT", "EXPIRE"] },
    { state: "PAID", events: [] },
    { state: "REJECTED", events: ["DISPUTE", "RESUBMIT"] },
    { state: "DISPUTED", events: ["ARBITRATE_APPROVE", "ARBITRATE_REJECT", "ARBITRATE_SPLIT"] },
    { state: "SPLIT_SETTLED", events: [] },
    { state: "ABANDONED", events: [] },
    { state: "EXPIRED", events: [] },
  ];
  assert.deepEqual(allowedEventsByState, EXPECTED);
  // Cross-check against the transition table itself (the source
  // of the committed snapshot in test/__snapshots__): grouping
  // its edges by `from` must reproduce the same per-state lists —
  // the demo segment is not self-certifying.
  const fromTable = new Map<string, string[]>();
  for (const { from, event } of transitionTable()) {
    const list = fromTable.get(from) ?? [];
    list.push(event);
    fromTable.set(from, list);
  }
  for (const { state, events } of EXPECTED) {
    assert.deepEqual(events, fromTable.get(state) ?? [], `state ${state}`);
    assert.deepEqual(allowedEvents(state as never), events, `state ${state}`);
  }
  // The main task is PAID, so its own allowed set is the empty
  // list — the boundary the segment calls out on its own line.
  assert.equal(task.state, "PAID");
  assert.deepEqual(mainTaskAllowedEvents, []);
  // The segment follows the replay segment and is itself
  // followed by the standalone history parsing segment; it
  // prints every state line verbatim.
  const allowedAt = text.indexOf(
    "Allowed events by state (allowedEvents over all 14 states):",
  );
  assert.ok(
    allowedAt >
      text.indexOf(
        "Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):",
      ),
    "allowed-events segment must follow the replay segment",
  );
  assert.ok(
    text.indexOf(
      "Standalone history parsing (parseHistory on a fixed external history):",
    ) > allowedAt,
    "standalone history parsing segment must follow the allowed-events segment",
  );
  for (const { state, events } of EXPECTED) {
    const line =
      events.length > 0
        ? `  ${state.padEnd(15)} -> ${events.join(", ")}`
        : `  ${state.padEnd(15)} -> (none — terminal)`;
    assert.ok(text.includes(line), `missing listing line for ${state}`);
  }
  assert.ok(
    lines.includes(
      "  main task DEMO-001 (PAID): allowedEvents -> (none) — a terminal task offers no further events, so a task-list UI renders no actions for it",
    ),
  );
});

test("demo allowed-events segment is deterministic: two runs print byte-identical listing lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Allowed events by state (allowedEvents over all 14 states):"),
      ls.indexOf("Standalone history parsing (parseHistory on a fixed external history):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + 14 state lines + the main-task line; every value is
  // derived from the transition table alone, so no normalization
  // is needed.
  assert.equal(segA.length, 16);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.allowedEventsByState, b.allowedEventsByState);
  assert.deepEqual(a.mainTaskAllowedEvents, b.mainTaskAllowedEvents);
});

test("demo shows the standalone history parsing segment in-process: a fixed external history parses entry by entry, matches the main prefix, and a broken copy is rejected", async () => {
  const {
    parsedHistoryEntries,
    parsedHistoryMatchesMainPrefix,
    parsedHistoryInvalidRejected,
    parsedHistoryInvalidError,
    task,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — the fixed JSON corpus written out
  // here entry by entry, never derived by calling the demo.
  const EXPECTED_RAW = [
    { seq: 1, event: "PUBLISH", from: "DRAFT", to: "OPEN", at: "2026-03-23T09:00:00.000Z", actor: "system", note: "Researcher publishes the data-collection task" },
    { seq: 2, event: "ACCEPT", from: "OPEN", to: "ACCEPTED", at: "2026-03-23T09:05:00.000Z", actor: "contributor", note: "Contributor picks up the task" },
    { seq: 3, event: "START_CAPTURE", from: "ACCEPTED", to: "CAPTURING", at: "2026-03-23T09:10:00.000Z", actor: "contributor", note: "Data capture begins" },
    { seq: 4, event: "SUBMIT", from: "CAPTURING", to: "SUBMITTED", at: "2026-03-23T09:15:00.000Z", actor: "contributor", note: "Batch uploaded for QA" },
    { seq: 5, event: "BEGIN_REVIEW", from: "SUBMITTED", to: "IN_REVIEW", at: "2026-03-23T09:20:00.000Z", actor: "reviewer", note: "QA specialist starts review" },
  ];
  assert.deepEqual(parsedHistoryEntries, EXPECTED_RAW);
  // Cross-check by an independent parse of the same raw corpus —
  // the demo segment is not self-certifying.
  assert.deepEqual(parseHistory(EXPECTED_RAW), parsedHistoryEntries);
  assert.deepEqual(parseHistory(JSON.parse(JSON.stringify(EXPECTED_RAW))), parsedHistoryEntries);
  // The parsed chain equals the main task history's first 5 entries
  // on seq/event/from/to (the main history's timestamps and hashes
  // are its own; the chain is the shared part).
  assert.equal(parsedHistoryMatchesMainPrefix, true);
  assert.deepEqual(
    parsedHistoryEntries.map((e) => [e.seq, e.event, e.from, e.to]),
    task.history.slice(0, 5).map((h) => [h.seq, h.event, h.from, h.to]),
  );
  assert.equal(parsedHistoryEntries.at(-1)?.to, "IN_REVIEW");
  // The invalid copy is rejected outside the printed parse, with
  // the exact chain-break message, and the original parse is
  // untouched (re-parsing the good corpus still succeeds).
  assert.equal(parsedHistoryInvalidRejected, true);
  assert.equal(
    parsedHistoryInvalidError,
    "invalid history: entry[2]: from OPEN does not continue previous to ACCEPTED",
  );
  assert.throws(
    () =>
      parseHistory(
        EXPECTED_RAW.map((e, i) => (i === 2 ? { ...e, from: "OPEN" } : e)),
      ),
    /does not continue previous to/,
  );
  assert.deepEqual(parseHistory(EXPECTED_RAW), parsedHistoryEntries);
  // The segment follows the allowed-events segment, prints every
  // entry line verbatim, and is itself followed by the
  // transition-table JSON export segment.
  const parseAt = text.indexOf(
    "Standalone history parsing (parseHistory on a fixed external history):",
  );
  assert.ok(
    parseAt >
      text.indexOf("Allowed events by state (allowedEvents over all 14 states):"),
    "standalone history parsing segment must follow the allowed-events segment",
  );
  assert.ok(
    text.indexOf(
      "Transition table JSON export (transitionTableJson for front-end / docs tooling):",
    ) > parseAt,
    "transition-table JSON export segment must follow the standalone history parsing segment",
  );
  for (const e of EXPECTED_RAW) {
    assert.ok(
      text.includes(
        `  entry seq ${e.seq}: ${e.event} ${e.from} -> ${e.to} (actor ${e.actor}, at ${e.at})`,
      ),
      `missing parsed entry line for seq ${e.seq}`,
    );
  }
  assert.ok(
    text.includes(
      "  parsed: 5 entries, final state IN_REVIEW (last entry seq 5 BEGIN_REVIEW SUBMITTED -> IN_REVIEW)",
    ),
  );
  assert.ok(
    text.includes(
      "  matches DEMO-001 prefix: true (the parsed seq/event/from/to chain equals the main task history's first 5 entries)",
    ),
  );
  assert.ok(
    lines.includes(
      "  invalid copy: parseHistory FAILED — invalid history: entry[2]: from OPEN does not continue previous to ACCEPTED (a broken chain is rejected and the original parse is untouched)",
    ),
  );
});

test("demo standalone history parsing segment is deterministic: two runs print byte-identical parsing lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Standalone history parsing (parseHistory on a fixed external history):"),
      ls.indexOf("Transition table JSON export (transitionTableJson for front-end / docs tooling):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + source line + 5 entry lines + parsed / matches /
  // invalid lines; every value is a fixed literal, so no
  // normalization is needed.
  assert.equal(segA.length, 10);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.parsedHistoryEntries, b.parsedHistoryEntries);
  assert.equal(a.parsedHistoryMatchesMainPrefix, b.parsedHistoryMatchesMainPrefix);
  assert.equal(a.parsedHistoryInvalidError, b.parsedHistoryInvalidError);
});

test("demo shows the transition-table JSON export segment in-process: the parsed-back edges match the hand-written table and the committed snapshot", async () => {
  const { transitionTableJsonText, transitionTableEdges, lines } =
    await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — the full 24-edge table written
  // out here in declaration order, never derived by calling
  // transitionTableJson itself.
  const EXPECTED = [
    { from: "DRAFT", event: "PUBLISH", to: "OPEN" },
    { from: "OPEN", event: "ACCEPT", to: "ACCEPTED" },
    { from: "OPEN", event: "EXPIRE", to: "EXPIRED" },
    { from: "ACCEPTED", event: "START_CAPTURE", to: "CAPTURING" },
    { from: "ACCEPTED", event: "ABANDON", to: "ABANDONED" },
    { from: "ACCEPTED", event: "EXPIRE", to: "EXPIRED" },
    { from: "CAPTURING", event: "SUBMIT", to: "SUBMITTED" },
    { from: "CAPTURING", event: "ABANDON", to: "ABANDONED" },
    { from: "CAPTURING", event: "EXPIRE", to: "EXPIRED" },
    { from: "SUBMITTED", event: "BEGIN_REVIEW", to: "IN_REVIEW" },
    { from: "SUBMITTED", event: "EXPIRE", to: "EXPIRED" },
    { from: "IN_REVIEW", event: "APPROVE", to: "APPROVED" },
    { from: "IN_REVIEW", event: "REJECT", to: "REJECTED" },
    { from: "IN_REVIEW", event: "EXPIRE", to: "EXPIRED" },
    { from: "APPROVED", event: "REQUEST_PAYOUT", to: "PAYOUT_PENDING" },
    { from: "APPROVED", event: "EXPIRE", to: "EXPIRED" },
    { from: "PAYOUT_PENDING", event: "PAYOUT_COMPLETE", to: "PAID" },
    { from: "PAYOUT_PENDING", event: "PARTIAL_PAYOUT", to: "PAYOUT_PENDING" },
    { from: "PAYOUT_PENDING", event: "EXPIRE", to: "EXPIRED" },
    { from: "REJECTED", event: "DISPUTE", to: "DISPUTED" },
    { from: "REJECTED", event: "RESUBMIT", to: "CAPTURING" },
    { from: "DISPUTED", event: "ARBITRATE_APPROVE", to: "APPROVED" },
    { from: "DISPUTED", event: "ARBITRATE_REJECT", to: "REJECTED" },
    { from: "DISPUTED", event: "ARBITRATE_SPLIT", to: "SPLIT_SETTLED" },
  ];
  assert.deepEqual(transitionTableEdges, EXPECTED);
  // Cross-check against the committed snapshot file and the
  // library export itself — the demo segment is not
  // self-certifying.
  const snapshotText = readFileSync(
    path.join(repoRoot, "test", "__snapshots__", "transitionTable.snapshot.json"),
    "utf8",
  );
  assert.equal(transitionTableJsonText, snapshotText);
  assert.deepEqual(JSON.parse(snapshotText), transitionTableEdges);
  assert.equal(transitionTableJsonText, transitionTableJson());
  assert.deepEqual(transitionTable(), transitionTableEdges);
  // Canonical shape: trailing newline, and every edge carries
  // its keys in from, event, to order.
  assert.ok(transitionTableJsonText.endsWith("]\n"));
  for (const edge of transitionTableEdges) {
    assert.deepEqual(Object.keys(edge), ["from", "event", "to"]);
  }
  // The segment follows the standalone history parsing segment
  // and prints its summary lines verbatim; the state diagram
  // generation segment follows it (the README diagram sync
  // check segment now closes the demo after that).
  const exportAt = text.indexOf(
    "Transition table JSON export (transitionTableJson for front-end / docs tooling):",
  );
  assert.ok(
    exportAt >
      text.indexOf(
        "Standalone history parsing (parseHistory on a fixed external history):",
      ),
    "transition-table JSON export segment must follow the standalone history parsing segment",
  );
  for (const line of [
    "  transitionTableJson(): 24 edges as canonical JSON (2-space indent, trailing newline; parsed back: 24 edges)",
    "  first edge (index 0): DRAFT --PUBLISH--> OPEN",
    "  payout edge (index 16): PAYOUT_PENDING --PAYOUT_COMPLETE--> PAID",
    "  last edge (index 23): DISPUTED --ARBITRATE_SPLIT--> SPLIT_SETTLED",
  ]) {
    assert.ok(text.includes(line), `missing export line: ${line}`);
  }
  assert.ok(
    lines.includes(
      "  key order per edge: from, event, to on every edge: true (the canonical field order a consumer can rely on)",
    ),
  );
  assert.ok(
    text.indexOf(
      "State diagram generation (stateDiagram from the transition table):",
    ) > exportAt,
    "state diagram generation segment must follow the transition-table JSON export segment",
  );
});

test("demo transition-table JSON export segment is deterministic: two runs print byte-identical export lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Transition table JSON export (transitionTableJson for front-end / docs tooling):"),
      ls.indexOf("State diagram generation (stateDiagram from the transition table):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + total / first / payout / last / key-order lines;
  // every value is derived from the transition table alone, so
  // no normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.transitionTableJsonText, b.transitionTableJsonText);
  assert.deepEqual(a.transitionTableEdges, b.transitionTableEdges);
});

test("demo shows the state diagram generation segment in-process: the generated block matches the hand-written diagram line by line", async () => {
  const { stateDiagramText, stateDiagramEdgeCount, lines } =
    await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — the full 28-line Mermaid block
  // written out here line by line, never derived by calling
  // stateDiagram itself.
  const EXPECTED_LINES = [
    "```mermaid",
    "stateDiagram-v2",
    "    direction LR",
    "    [*] --> DRAFT",
    "    DRAFT --> OPEN : PUBLISH",
    "    OPEN --> ACCEPTED : ACCEPT",
    "    OPEN --> EXPIRED : EXPIRE",
    "    ACCEPTED --> CAPTURING : START_CAPTURE",
    "    ACCEPTED --> ABANDONED : ABANDON",
    "    ACCEPTED --> EXPIRED : EXPIRE",
    "    CAPTURING --> SUBMITTED : SUBMIT",
    "    CAPTURING --> ABANDONED : ABANDON",
    "    CAPTURING --> EXPIRED : EXPIRE",
    "    SUBMITTED --> IN_REVIEW : BEGIN_REVIEW",
    "    SUBMITTED --> EXPIRED : EXPIRE",
    "    IN_REVIEW --> APPROVED : APPROVE",
    "    IN_REVIEW --> REJECTED : REJECT",
    "    IN_REVIEW --> EXPIRED : EXPIRE",
    "    APPROVED --> PAYOUT_PENDING : REQUEST_PAYOUT",
    "    APPROVED --> EXPIRED : EXPIRE",
    "    PAYOUT_PENDING --> PAID : PAYOUT_COMPLETE",
    "    PAYOUT_PENDING --> PAYOUT_PENDING : PARTIAL_PAYOUT",
    "    PAYOUT_PENDING --> EXPIRED : EXPIRE",
    "    REJECTED --> DISPUTED : DISPUTE",
    "    REJECTED --> CAPTURING : RESUBMIT",
    "    DISPUTED --> APPROVED : ARBITRATE_APPROVE",
    "    DISPUTED --> REJECTED : ARBITRATE_REJECT",
    "    DISPUTED --> SPLIT_SETTLED : ARBITRATE_SPLIT",
    "```",
  ];
  assert.deepEqual(stateDiagramText.split("\n"), EXPECTED_LINES);
  // The shape the backlog pins: first line is the mermaid fence,
  // the block carries the stateDiagram-v2 header, and the edge
  // count equals the transition-table snapshot's pinned 24.
  assert.equal(stateDiagramText.split("\n")[0], "```mermaid");
  assert.ok(stateDiagramText.includes("stateDiagram-v2"));
  assert.equal(stateDiagramEdgeCount, 24);
  assert.equal(stateDiagramEdgeCount, transitionTable().length);
  // Cross-check against the library generator itself and the
  // README-embedded copy — the demo segment is not
  // self-certifying.
  assert.equal(stateDiagramText, stateDiagram());
  const readme = readFileSync(path.join(repoRoot, "README.md"), "utf8");
  assert.ok(readme.includes(stateDiagramText));
  // The segment follows the transition-table JSON export
  // segment and prints its summary lines verbatim; the README
  // diagram sync check segment follows it (the JSON snapshot
  // round-trip segment now closes the demo).
  const diagramAt = text.indexOf(
    "State diagram generation (stateDiagram from the transition table):",
  );
  assert.ok(
    diagramAt >
      text.indexOf(
        "Transition table JSON export (transitionTableJson for front-end / docs tooling):",
      ),
    "state diagram generation segment must follow the transition-table JSON export segment",
  );
  for (const line of [
    "  stateDiagram(): 29 lines, 24 edges (generated from transitionTable() — the Mermaid block the README embeds verbatim)",
    "  first line: ```mermaid",
    "  second line: stateDiagram-v2",
    "  initial transition (line 4): [*] --> DRAFT",
    "  first edge (line 5): DRAFT --> OPEN : PUBLISH",
    "  last edge (line 28): DISPUTED --> SPLIT_SETTLED : ARBITRATE_SPLIT",
  ]) {
    assert.ok(text.includes(line), `missing diagram line: ${line}`);
  }
  assert.ok(lines.includes("  last line: ```"));
  assert.ok(
    text.indexOf(
      "README diagram sync check (readmeDiagramInSync on this repo's README):",
    ) > diagramAt,
    "README diagram sync check segment must follow the state diagram generation segment",
  );
});

test("demo state diagram generation segment is deterministic: two runs print byte-identical diagram lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("State diagram generation (stateDiagram from the transition table):"),
      ls.indexOf("README diagram sync check (readmeDiagramInSync on this repo's README):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + total / first / second / initial / first-edge /
  // last-edge / last lines; every value is derived from the
  // transition table alone, so no normalization is needed.
  assert.equal(segA.length, 8);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.stateDiagramText, b.stateDiagramText);
  assert.equal(a.stateDiagramEdgeCount, b.stateDiagramEdgeCount);
});

test("demo shows the README diagram sync check segment in-process: the verdict is the hand-pinned true", async () => {
  const { readmeDiagramInSync: demoSync, stateDiagramText, lines } =
    await runDemo();
  const text = lines.join("\n");

  // Hand-written expectation — written out here from the state
  // the test suite pins, never derived by calling
  // readmeDiagramInSync itself: exactly true.
  assert.equal(demoSync, true);
  // Cross-check against the library check itself and the
  // README-embedded copy — the demo segment is not
  // self-certifying.
  assert.equal(readmeDiagramInSync(), true);
  const readme = readFileSync(path.join(repoRoot, "README.md"), "utf8");
  assert.ok(readme.includes(stateDiagramText));
  // The segment follows the state diagram generation segment
  // and prints its lines verbatim; the JSON snapshot round-trip
  // segment now closes the demo after it.
  const syncAt = text.indexOf(
    "README diagram sync check (readmeDiagramInSync on this repo's README):",
  );
  assert.ok(
    syncAt >
      text.indexOf(
        "State diagram generation (stateDiagram from the transition table):",
      ),
    "README diagram sync check segment must follow the state diagram generation segment",
  );
  for (const line of [
    "  readmeDiagramInSync(): true (README.md embeds the exact stateDiagram() block generated above — no diagram drift)",
    "  checked file: README.md (this repo only — the sole file read by the check; no network, no wall clock)",
  ]) {
    assert.ok(text.includes(line), `missing sync line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "JSON snapshot round-trip (toJSON/fromJSON on the main task):",
    ) > syncAt,
    "JSON snapshot round-trip segment must follow the README diagram sync check segment",
  );
});

test("demo README diagram sync check segment is deterministic: two runs print byte-identical sync lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("README diagram sync check (readmeDiagramInSync on this repo's README):"),
      ls.indexOf("JSON snapshot round-trip (toJSON/fromJSON on the main task):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + verdict / checked-file / CLI-equivalent lines;
  // every value is the pinned in-sync verdict, so no
  // normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.readmeDiagramInSync, b.readmeDiagramInSync);
});

test("CLI entry point still runs as a subprocess and prints the same golden output", async () => {
  const out = execFileSync(
    "node",
    [path.join(repoRoot, "dist", "src", "demo.js")],
    { encoding: "utf8" },
  );

  assert.equal(out.trimEnd().split("\n").length, 1253);
  assert.equal(normalize(out.trimEnd()), GOLDEN_DEMO_OUTPUT);
  assert.match(out, /Task DEMO-001: DRAFT/);
  assert.match(out, /verifyPayoutWebhook: ok/);
  assert.match(out, /Settlement summary diff \+ rendering branch/);
  assert.match(out, /Gap: -9849\.00 \(overpaid\)/);
  assert.match(out, /Gap: 149\.50 \(underpaid\)/);
});

test("demo shows the stale-task batch execution branch in-process: the unactionable stale task fails in isolation and the rest of the batch is still acted on", async () => {
  const { staleActionTasks, staleActionResults, lines } = await runDemo();
  const text = lines.join("\n");
  const NOW = new Date("2026-03-22T09:00:00.000Z");
  const BUDGETS = {
    ACCEPTED: 7 * 24 * 3600_000,
    CAPTURING: 7 * 24 * 3600_000,
    SUBMITTED: 7 * 24 * 3600_000,
  };

  // Final states and history lengths are the hand-written
  // expectations: the failed task is untouched, the two actionable
  // stale tasks gained exactly one ABANDON entry each (dispatched
  // by the default action, actor "system", at the fixed execution
  // instant), and the fresh task was never attempted.
  assert.deepEqual(
    staleActionTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-010", "SUBMITTED", 4],
      ["DEMO-011", "ABANDONED", 3],
      ["DEMO-012", "ABANDONED", 4],
      ["DEMO-013", "ACCEPTED", 2],
    ],
  );
  for (const t of [staleActionTasks[1]!, staleActionTasks[2]!]) {
    const last = t.history.at(-1)!;
    assert.deepEqual([last.event, last.to, last.actor, last.at], [
      "ABANDON",
      "ABANDONED",
      "system",
      "2026-03-22T09:00:00.000Z",
    ]);
  }
  assert.equal(staleActionTasks[0]!.history.at(-1)!.event, "SUBMIT");
  // One result per attempted task, in batch order: the SUBMITTED
  // failure comes first and does not block the two successes.
  assert.deepEqual(
    staleActionResults.map((r) => [r.task.id, r.acted, r.error]),
    [
      ["DEMO-010", false, "invalid transition: ABANDON from SUBMITTED"],
      ["DEMO-011", true, undefined],
      ["DEMO-012", true, undefined],
    ],
  );
  // An independent batch rebuilt from hand-written histories and
  // run through actOnStaleTasks under the same fixed now, budgets
  // and default action + at reproduces the same outcomes — the demo
  // segment is not self-certifying.
  const rebuild = (
    id: string,
    steps: Array<[string, string, string, string]>,
  ): TaskLifecycle =>
    TaskLifecycle.fromHistory(
      id,
      steps.map(([event, from, to, at], i) => ({
        seq: i + 1,
        event: event as never,
        from: from as never,
        to: to as never,
        at,
        actor: "system",
      })),
    );
  const independent = [
    rebuild("DEMO-010", [
      ["PUBLISH", "DRAFT", "OPEN", "2026-03-02T09:00:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "2026-03-02T09:05:00.000Z"],
      ["START_CAPTURE", "ACCEPTED", "CAPTURING", "2026-03-02T09:10:00.000Z"],
      ["SUBMIT", "CAPTURING", "SUBMITTED", "2026-03-10T09:00:00.000Z"],
    ]),
    rebuild("DEMO-011", [
      ["PUBLISH", "DRAFT", "OPEN", "2026-03-01T09:00:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "2026-03-05T09:00:00.000Z"],
    ]),
    rebuild("DEMO-012", [
      ["PUBLISH", "DRAFT", "OPEN", "2026-03-01T09:00:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "2026-03-01T09:05:00.000Z"],
      ["START_CAPTURE", "ACCEPTED", "CAPTURING", "2026-03-08T09:00:00.000Z"],
    ]),
    rebuild("DEMO-013", [
      ["PUBLISH", "DRAFT", "OPEN", "2026-03-21T08:55:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "2026-03-21T09:00:00.000Z"],
    ]),
  ];
  const independentResults = actOnStaleTasks(
    independent,
    undefined,
    BUDGETS,
    NOW,
    NOW,
  );
  assert.deepEqual(
    independentResults.map((r) => [r.task.id, r.acted, r.error]),
    staleActionResults.map((r) => [r.task.id, r.acted, r.error]),
  );
  assert.deepEqual(
    independent.map((t) => t.state),
    staleActionTasks.map((t) => t.state),
  );
  // The branch is printed after the dwell screening branch and
  // before the closing event-sourcing replay segment, with its
  // lines verbatim.
  const execAt = text.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):");
  assert.ok(
    execAt > text.indexOf("Stale-task dwell screening branch (three more tasks, dwell vs deadline):"),
    "execution branch must follow the dwell screening branch",
  );
  assert.ok(
    text.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):") > execAt,
    "event-sourcing segment must follow the execution branch",
  );
  assert.match(text, /executed at: 2026-03-22T09:00:00\.000Z \(fixed now; no wall clock\)/);
  assert.match(
    text,
    /DEMO-010: acted=false error="invalid transition: ABANDON from SUBMITTED" -> state SUBMITTED \(left untouched — the failure is isolated\)/,
  );
  assert.match(text, /DEMO-013: not stale at the fixed now \(dwell 86400000 ms \(1 day\)/);
  assert.match(
    text,
    /execution: 3 attempted, 2 acted, 1 failed — one unactionable stale task never blocks the rest of the batch/,
  );
});

test("demo stale-task execution segment is deterministic: two runs print byte-identical execution lines", async () => {
  const execLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):"),
      ls.indexOf("SLA watchdog batch execution branch (expireOverdueTasks over a rebuilt SLA batch):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = execLines(a.lines);
  // Header + executed-at + budgets + (task header + 4 transitions)
  // + (task header + 2 transitions) + (task header + 3 transitions)
  // + (task header + 2 transitions) + 3 result lines + the
  // not-stale line + the execution summary; every timestamp in the
  // segment is a fixed literal, so no normalization is needed.
  assert.equal(segA.length, 23);
  assert.deepEqual(segA, execLines(b.lines));
  assert.deepEqual(
    a.staleActionResults.map((r) => [r.task.id, r.acted, r.error]),
    b.staleActionResults.map((r) => [r.task.id, r.acted, r.error]),
  );
});

test("demo shows the SLA watchdog batch execution branch in-process: screening subset equals the acted set, the not-yet-overdue task has no result entry", async () => {
  const {
    expireExecutionTasks,
    expireExecutionFound,
    expireExecutionResults,
    lines,
  } = await runDemo();
  const text = lines.join("\n");
  const NOW = new Date("2026-03-06T09:00:00.000Z");

  // Final states and history lengths are the hand-written
  // expectations: both overdue tasks gained exactly one EXPIRE
  // entry, and the fresh task was never attempted.
  assert.deepEqual(
    expireExecutionTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-014", "EXPIRED", 3],
      ["DEMO-015", "EXPIRED", 2],
      ["DEMO-016", "ACCEPTED", 2],
    ],
  );
  // The executor's EXPIRE entries are pinned to the fixed screening
  // now (the demo passes SLA_BRANCH_NOW as the `at` pin, like the
  // stale-action branch pins its execution instant) and are always
  // signed `actor: "system"` — watchdog-driven expiry must stay
  // distinguishable from a human one — so the test pins
  // event/from/to/actor/at, all as fixed literals.
  assert.deepEqual(
    expireExecutionTasks.slice(0, 2).map((t) => {
      const last = t.history.at(-1)!;
      return [last.event, last.from, last.to, last.actor, last.at];
    }),
    [
      ["EXPIRE", "ACCEPTED", "EXPIRED", "system", "2026-03-06T09:00:00.000Z"],
      ["EXPIRE", "OPEN", "EXPIRED", "system", "2026-03-06T09:00:00.000Z"],
    ],
  );
  assert.equal(
    expireExecutionTasks[2]!.history.at(-1)!.event,
    "ACCEPT",
  );
  // The deadlines are the fixed literals from the demo source:
  // DEMO-014 mirrors DEMO-002's ACCEPTED deadline exactly.
  assert.equal(
    expireExecutionTasks[0]!.getSlaDeadline("ACCEPTED"),
    "2026-03-03T09:00:00.000Z",
  );
  assert.equal(
    expireExecutionTasks[1]!.getSlaDeadline("OPEN"),
    "2026-03-04T09:00:00.000Z",
  );
  assert.equal(
    expireExecutionTasks[2]!.getSlaDeadline("ACCEPTED"),
    "2026-03-10T09:00:00.000Z",
  );
  // Screening subset (captured before execution) and the
  // executor's per-task results agree exactly: one entry per
  // screened task, in batch order, both expired — and no entry
  // at all for DEMO-016.
  assert.deepEqual(
    expireExecutionFound.map((t) => t.id),
    ["DEMO-014", "DEMO-015"],
  );
  assert.deepEqual(
    expireExecutionResults.map((r) => [r.task.id, r.expired, r.error]),
    [
      ["DEMO-014", true, undefined],
      ["DEMO-015", true, undefined],
    ],
  );
  // An independent batch driven from the same fixed literals and
  // run through expiredTasks + expireOverdueTasks under the same
  // fixed now reproduces the same subsets and outcomes — the
  // demo segment is not self-certifying.
  const drive = (
    id: string,
    steps: Array<[string, string]>,
    deadline: string,
    deadlineState?: "OPEN" | "ACCEPTED",
  ): TaskLifecycle => {
    const t = new TaskLifecycle(id);
    for (const [event, at] of steps) {
      t.dispatch(event as never, { actor: "system", at });
    }
    t.setSlaDeadline(deadline, deadlineState);
    return t;
  };
  const independent = [
    drive(
      "DEMO-014",
      [
        ["PUBLISH", "2026-03-01T09:00:00.000Z"],
        ["ACCEPT", "2026-03-01T09:05:00.000Z"],
      ],
      "2026-03-03T09:00:00.000Z",
    ),
    drive(
      "DEMO-015",
      [["PUBLISH", "2026-03-02T09:00:00.000Z"]],
      "2026-03-04T09:00:00.000Z",
      "OPEN",
    ),
    drive(
      "DEMO-016",
      [
        ["PUBLISH", "2026-03-01T09:00:00.000Z"],
        ["ACCEPT", "2026-03-01T09:05:00.000Z"],
      ],
      "2026-03-10T09:00:00.000Z",
    ),
  ];
  assert.deepEqual(
    expiredTasks(independent, NOW).map((t) => t.id),
    ["DEMO-014", "DEMO-015"],
  );
  const independentResults = expireOverdueTasks(independent, NOW);
  assert.deepEqual(
    independentResults.map((r) => [r.task.id, r.expired, r.error]),
    expireExecutionResults.map((r) => [r.task.id, r.expired, r.error]),
  );
  assert.deepEqual(
    independent.map((t) => t.state),
    expireExecutionTasks.map((t) => t.state),
  );
  // The branch is printed after the stale-task batch execution
  // branch and before the closing event-sourcing replay segment,
  // with its lines verbatim.
  const execAt = text.indexOf("SLA watchdog batch execution branch (expireOverdueTasks over a rebuilt SLA batch):");
  assert.ok(
    execAt > text.indexOf("Stale-task batch execution branch (actOnStaleTasks over four more tasks):"),
    "SLA execution branch must follow the stale execution branch",
  );
  assert.ok(
    text.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):") > execAt,
    "event-sourcing segment must follow the SLA execution branch",
  );
  assert.match(text, /executed at: 2026-03-06T09:00:00\.000Z \(the SLA branch's fixed screening now, reused; no new screening instant\)/);
  assert.match(
    text,
    /expiredTasks\(\[DEMO-014, DEMO-015, DEMO-016\], 2026-03-06T09:00:00\.000Z\): DEMO-014, DEMO-015 \(2 overdue\)/,
  );
  assert.match(text, /DEMO-014: expired=true -> state EXPIRED \(EXPIRE dispatched by the executor\)/);
  assert.match(text, /DEMO-015: expired=true -> state EXPIRED \(EXPIRE dispatched by the executor\)/);
  assert.match(
    text,
    /DEMO-016: not overdue at the fixed now \(deadline 2026-03-10T09:00:00\.000Z still ahead\) -> no result entry, untouched in ACCEPTED/,
  );
  assert.match(
    text,
    /screening vs execution: expiredTasks subset \[DEMO-014, DEMO-015\] == expireOverdueTasks acted set \[DEMO-014, DEMO-015\]: true \(same tasks, same batch order\)/,
  );
  assert.match(
    text,
    /execution: 2 attempted, 2 expired, 0 failed — the not-yet-overdue task was never attempted/,
  );
});

test("demo shows the stuck-task screening branch in-process: expiredTasks and stuckTasks partition the overdue set, the not-yet-overdue task is selected by neither", async () => {
  const {
    stuckBatchTasks,
    stuckBatchOverdue,
    stuckBatchStuck,
    stuckBatchExpirable,
    stuckBatchPartitionHolds,
    lines,
  } = await runDemo();
  const text = lines.join("\n");
  const NOW = new Date("2026-03-06T09:00:00.000Z");

  // Final states and history lengths are the hand-written
  // expectations: the stuck task walked the full review chain to
  // REJECTED (6 dispatches), the expirable task published once,
  // the fresh task published and accepted — and the segment is
  // pure screening, so no dispatch happened after the drive.
  assert.deepEqual(
    stuckBatchTasks.map((t) => [t.id, t.state, t.history.length]),
    [
      ["DEMO-108", "REJECTED", 6],
      ["DEMO-109", "OPEN", 1],
      ["DEMO-110", "ACCEPTED", 2],
    ],
  );
  // The deadlines are the fixed literals from the demo source:
  // DEMO-108's deadline predates every dispatch (long overdue),
  // DEMO-109 mirrors DEMO-015's OPEN deadline, DEMO-110 mirrors
  // DEMO-016's still-ahead ACCEPTED deadline.
  assert.equal(
    stuckBatchTasks[0]!.getSlaDeadline("REJECTED"),
    "2026-01-01T00:00:00.000Z",
  );
  assert.equal(
    stuckBatchTasks[1]!.getSlaDeadline("OPEN"),
    "2026-03-04T09:00:00.000Z",
  );
  assert.equal(
    stuckBatchTasks[2]!.getSlaDeadline("ACCEPTED"),
    "2026-03-10T09:00:00.000Z",
  );
  // The two selections partition the overdue set: every overdue
  // task is in exactly one side — the stuck REJECTED task on the
  // human-decision side, the expirable OPEN task on the watchdog
  // side — and the not-yet-overdue task is in neither.
  assert.deepEqual(
    stuckBatchOverdue.map((t) => t.id),
    ["DEMO-108", "DEMO-109"],
  );
  assert.deepEqual(
    stuckBatchStuck.map((t) => t.id),
    ["DEMO-108"],
  );
  assert.deepEqual(
    stuckBatchExpirable.map((t) => t.id),
    ["DEMO-109"],
  );
  assert.equal(stuckBatchPartitionHolds, true);
  // An independent batch driven from the same fixed literals and
  // screened under the same fixed now reproduces the same
  // selections and partition — the demo segment is not
  // self-certifying.
  const drive = (
    id: string,
    steps: Array<[string, string]>,
    deadline: string,
    deadlineState?: "OPEN" | "ACCEPTED" | "REJECTED",
  ): TaskLifecycle => {
    const t = new TaskLifecycle(id);
    for (const [event, at] of steps) {
      t.dispatch(event as never, { actor: "system", at });
    }
    t.setSlaDeadline(deadline, deadlineState);
    return t;
  };
  const independent = [
    drive(
      "DEMO-108",
      [
        ["PUBLISH", "2026-03-01T09:00:00.000Z"],
        ["ACCEPT", "2026-03-02T09:00:00.000Z"],
        ["START_CAPTURE", "2026-03-03T09:00:00.000Z"],
        ["SUBMIT", "2026-03-04T09:00:00.000Z"],
        ["BEGIN_REVIEW", "2026-03-05T09:00:00.000Z"],
        ["REJECT", "2026-03-05T10:00:00.000Z"],
      ],
      "2026-01-01T00:00:00.000Z",
      "REJECTED",
    ),
    drive(
      "DEMO-109",
      [["PUBLISH", "2026-03-02T09:00:00.000Z"]],
      "2026-03-04T09:00:00.000Z",
      "OPEN",
    ),
    drive(
      "DEMO-110",
      [
        ["PUBLISH", "2026-03-01T09:00:00.000Z"],
        ["ACCEPT", "2026-03-01T09:05:00.000Z"],
      ],
      "2026-03-10T09:00:00.000Z",
    ),
  ];
  assert.deepEqual(
    expiredTasks(independent, NOW).map((t) => t.id),
    stuckBatchOverdue.map((t) => t.id),
  );
  assert.deepEqual(
    stuckTasks(independent, NOW).map((t) => t.id),
    stuckBatchStuck.map((t) => t.id),
  );
  assert.deepEqual(
    independent.map((t) => t.state),
    stuckBatchTasks.map((t) => t.state),
  );
  // The branch is printed after the SLA watchdog batch execution
  // branch and before the closing event-sourcing replay segment,
  // with its lines verbatim.
  const stuckAt = text.indexOf("Stuck-task screening branch (stuckTasks partitions the overdue set):");
  assert.ok(
    stuckAt > text.indexOf("SLA watchdog batch execution branch (expireOverdueTasks over a rebuilt SLA batch):"),
    "stuck-task branch must follow the SLA execution branch",
  );
  assert.ok(
    text.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):") > stuckAt,
    "event-sourcing segment must follow the stuck-task branch",
  );
  assert.match(text, /screened at: 2026-03-06T09:00:00\.000Z \(the SLA branch's fixed screening now, reused; no new screening instant\)/);
  assert.match(
    text,
    /expiredTasks\(\[DEMO-108, DEMO-109, DEMO-110\], 2026-03-06T09:00:00\.000Z\): DEMO-108, DEMO-109 \(2 overdue\)/,
  );
  assert.match(
    text,
    /stuckTasks\(\[DEMO-108, DEMO-109, DEMO-110\], 2026-03-06T09:00:00\.000Z\): DEMO-108 \(1 stuck\)/,
  );
  assert.match(
    text,
    /expirable overdue: DEMO-109 \(1\) — overdue minus stuck, the tasks the watchdog can expire/,
  );
  assert.match(
    text,
    /partition: stuck \[DEMO-108\] \+ expirable \[DEMO-109\] == overdue \[DEMO-108, DEMO-109\]: true \(no overlap, no omission — every overdue task is in exactly one side\)/,
  );
  assert.match(
    text,
    /DEMO-110: not overdue at the fixed now \(deadline 2026-03-10T09:00:00\.000Z still ahead\) -> selected by neither, untouched in ACCEPTED/,
  );
  assert.match(
    text,
    /routing: stuck \[DEMO-108\] -> a human decision; expirable \[DEMO-109\] -> the watchdog's next expiry round/,
  );
});

test("demo stuck-task screening segment is deterministic in its printed lines: two runs agree byte for byte", async () => {
  const segLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Stuck-task screening branch (stuckTasks partitions the overdue set):"),
      ls.indexOf("Event-sourcing replay (NDJSON history export + fromHistory replay of DEMO-001):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segLines(a.lines);
  // Header + screened-at + (task header + 6 transitions +
  // deadline line) + (task header + 1 transition + deadline
  // line) + (task header + 2 transitions + deadline line) +
  // expiredTasks line + stuckTasks line + expirable line +
  // partition line + not-overdue line + routing line; every
  // timestamp is a fixed literal, so the two runs agree byte
  // for byte with no normalization.
  assert.equal(segA.length, 23);
  assert.deepEqual(segA, segLines(b.lines));
  assert.deepEqual(
    a.stuckBatchOverdue.map((t) => t.id),
    b.stuckBatchOverdue.map((t) => t.id),
  );
  assert.deepEqual(
    a.stuckBatchStuck.map((t) => t.id),
    b.stuckBatchStuck.map((t) => t.id),
  );
  assert.deepEqual(
    a.stuckBatchExpirable.map((t) => t.id),
    b.stuckBatchExpirable.map((t) => t.id),
  );
  assert.equal(a.stuckBatchPartitionHolds, b.stuckBatchPartitionHolds);
});

test("demo SLA watchdog execution entry citations: result.entry lines match the tasks' history last entries", async () => {
  const {
    expireExecutionTasks,
    expireExecutionResults,
    expireExecutionEntryRefs,
    lines,
  } = await runDemo();
  const text = normalize(lines.join("\n"));
  // The entry block header and both citation lines, in batch
  // order, between the result lines and the not-overdue line.
  assert.match(
    text,
    /expireOverdueTasks audit entries \(result\.entry — the EXPIRE audit record, cited without re-reading task\.history\):/,
  );
  assert.match(
    text,
    /DEMO-014: entry seq 3 EXPIRE ACCEPTED -> EXPIRED at <timestamp> — matches DEMO-014 history last entry/,
  );
  assert.match(
    text,
    /DEMO-015: entry seq 2 EXPIRE OPEN -> EXPIRED at <timestamp> — matches DEMO-015 history last entry/,
  );
  assert.ok(
    text.indexOf("DEMO-014: entry seq 3") > text.indexOf("DEMO-014: expired=true"),
    "entry citations must follow the result lines",
  );
  assert.ok(
    text.indexOf("DEMO-015: entry seq 2") < text.indexOf("DEMO-016: not overdue"),
    "entry citations must precede the not-overdue line",
  );
  // DemoResult refs: one per success, in batch order, each exactly
  // the task's last history entry (seq/event/from/to/actor/at
  // pinned; `at` is the pinned screening now
  // 2026-03-06T09:00:00.000Z, equal to the last entry's `at`).
  assert.deepEqual(
    expireExecutionEntryRefs.map((r) => r.taskId),
    ["DEMO-014", "DEMO-015"],
  );
  assert.deepEqual(
    expireExecutionEntryRefs.map((r) => [
      r.taskId,
      r.entry.seq,
      r.entry.event,
      r.entry.from,
      r.entry.to,
      r.entry.actor,
      r.entry.at,
    ]),
    [
      ["DEMO-014", 3, "EXPIRE", "ACCEPTED", "EXPIRED", "system", "2026-03-06T09:00:00.000Z"],
      ["DEMO-015", 2, "EXPIRE", "OPEN", "EXPIRED", "system", "2026-03-06T09:00:00.000Z"],
    ],
  );
  for (const [i, ref] of expireExecutionEntryRefs.entries()) {
    const last = expireExecutionTasks[i]!.history.at(-1)!;
    assert.deepEqual(ref.entry, last);
    assert.ok(Object.isFrozen(ref.entry), "entry citation must be frozen");
  }
  // Failed results carry no entry — vacuous for this batch (both
  // expired), so the invariant is also pinned on an independent
  // stuck batch: an overdue REJECTED task has no EXPIRE edge
  // (backlog #1428 gave IN_REVIEW one), so its outcome must omit
  // `entry` and classify it as `unexpirable: true` with no error
  // (backlog #1440). The demo's own stuck-task screening segment
  // now shows the same shape in-process (DEMO-108); this fixture
  // keeps the entry-citation assertion self-contained. Every
  // dispatch carries a fixed `at` before the 2026-03-06 screening
  // now: a bare dispatch would stamp the wall clock, and the EXPIRE
  // audit timestamp (the screening now) would trip the
  // backward-clock check before ever reaching the transition check.
  assert.ok(
    expireExecutionResults.every((r) => r.expired || !("entry" in r)),
  );
  const stuck = new TaskLifecycle("STUCK-ENTRY");
  stuck.dispatch("PUBLISH", { actor: "poster", at: "2026-03-01T09:00:00.000Z" });
  stuck.dispatch("ACCEPT", { actor: "contributor", at: "2026-03-02T09:00:00.000Z" });
  stuck.dispatch("START_CAPTURE", { actor: "contributor", at: "2026-03-03T09:00:00.000Z" });
  stuck.dispatch("SUBMIT", { actor: "contributor", at: "2026-03-04T09:00:00.000Z" });
  stuck.dispatch("BEGIN_REVIEW", { actor: "reviewer", at: "2026-03-05T09:00:00.000Z" });
  stuck.dispatch("REJECT", { actor: "reviewer", at: "2026-03-05T10:00:00.000Z" });
  stuck.setSlaDeadline("2026-01-01T00:00:00.000Z");
  const stuckResult = expireOverdueTasks(
    [stuck],
    new Date("2026-03-06T09:00:00.000Z"),
  )[0]!;
  assert.equal(stuckResult.expired, false);
  assert.equal(stuckResult.unexpirable, true);
  assert.ok(
    !("error" in stuckResult),
    "unexpirable outcome must not carry an error field",
  );
  assert.ok(
    !("entry" in stuckResult),
    "failed outcome must not carry an entry field",
  );
});

test("demo SLA watchdog execution entry refs are frozen detached copies, not live history objects", async () => {
  const { expireExecutionTasks, expireExecutionEntryRefs } = await runDemo();
  for (const [i, ref] of expireExecutionEntryRefs.entries()) {
    const live = expireExecutionTasks[i]!.history.at(-1)!;
    assert.deepEqual(ref.entry, live);
    // The history getter returns fresh frozen copies per call, so
    // the ref is its own object — never an alias into live history.
    assert.notEqual(ref.entry, live);
    assert.ok(Object.isFrozen(ref.entry));
  }
});

test("demo SLA watchdog execution segment is deterministic in its printed lines: two runs agree after timestamp normalization", async () => {
  const execLines = (ls: string[]) =>
    ls.slice(
      ls.indexOf("SLA watchdog batch execution branch (expireOverdueTasks over a rebuilt SLA batch):"),
      ls.indexOf("Stuck-task screening branch (stuckTasks partitions the overdue set):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = execLines(a.lines);
  // Header + executed-at + rebuilt note + (task header + 2
  // transitions + deadline line) + (task header + 1 transition +
  // deadline line) + (task header + 2 transitions + deadline
  // line) + screening line + 2 result lines + the entry block
  // header + 2 entry citation lines + the not-overdue
  // line + the consistency line + the execution summary; the
  // entry citations carry the pinned screening now as their `at`,
  // so the two runs agree byte for byte with no normalization.
  assert.equal(segA.length, 23);
  assert.deepEqual(segA, execLines(b.lines));
  assert.deepEqual(
    a.expireExecutionResults.map((r) => [r.task.id, r.expired, r.error]),
    b.expireExecutionResults.map((r) => [r.task.id, r.expired, r.error]),
  );
  assert.deepEqual(
    a.expireExecutionFound.map((t) => t.id),
    b.expireExecutionFound.map((t) => t.id),
  );
});

test("demo shows the JSON snapshot round-trip segment in-process: state, history and used RESUBMIT count survive toJSON/fromJSON", async () => {
  const {
    task,
    snapshotJsonText,
    snapshotBytes,
    restoredTask,
    snapshotResubmitUsed,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the main
  // task's construction (DEMO-001, maxResubmits 2, the 12-step
  // chain with exactly one RESUBMIT), never derived by calling
  // toJSON/fromJSON themselves: the serialized snapshot is
  // exactly 3838 bytes on every run, because the only varying
  // fields (wall-clock timestamps and the hashes over them)
  // are fixed-length.
  assert.equal(snapshotBytes, 3838);
  assert.equal(snapshotJsonText.length, 3838);
  assert.equal(new TextEncoder().encode(snapshotJsonText).length, 3838);
  const snapshot = JSON.parse(snapshotJsonText) as {
    v?: number;
    id: string;
    state: string;
    history: unknown[];
    slaDeadlines: Record<string, string>;
    maxResubmits?: number;
  };
  assert.equal(snapshot.v, 1);
  assert.equal(snapshot.id, "DEMO-001");
  assert.equal(snapshot.state, "PAID");
  assert.equal(snapshot.history.length, 12);
  assert.deepEqual(snapshot.slaDeadlines, {});
  assert.equal(snapshot.maxResubmits, 2);
  // The restored task matches the original on every surface the
  // backlog pins: id, state, the full history entry for entry,
  // and an identical re-export (the fixed point): deep-equal
  // content at the same serialized length. The JSON text is
  // not string-identical — fromJSON rebuilds history entries
  // in canonical field order — so the test pins content, not
  // key order.
  assert.equal(restoredTask.id, "DEMO-001");
  assert.equal(restoredTask.state, "PAID");
  assert.equal(restoredTask.isTerminal, true);
  assert.deepEqual(restoredTask.history, task.history);
  assert.deepEqual(restoredTask.toJSON(), task.toJSON());
  assert.equal(
    new TextEncoder().encode(JSON.stringify(restoredTask.toJSON())).length,
    3838,
  );
  // The used RESUBMIT count is the history-derived count on
  // both sides: exactly 1 of the demo's budget of 2.
  assert.equal(snapshotResubmitUsed, 1);
  assert.equal(
    task.history.filter((h) => h.event === "RESUBMIT").length,
    1,
  );
  assert.equal(
    restoredTask.history.filter((h) => h.event === "RESUBMIT").length,
    1,
  );
  // An independent round-trip built in the test from the
  // returned task reproduces the same snapshot — the demo
  // segment is not self-certifying.
  const independent = TaskLifecycle.fromJSON(
    JSON.parse(JSON.stringify(task.toJSON())) as unknown,
  );
  assert.deepEqual(independent.toJSON(), task.toJSON());
  assert.deepEqual(independent.history, task.history);
  // The segment follows the README diagram sync check segment
  // and prints its lines verbatim; the single-task payout
  // reconciliation detail segment follows it.
  const snapAt = text.indexOf(
    "JSON snapshot round-trip (toJSON/fromJSON on the main task):",
  );
  assert.ok(
    snapAt >
      text.indexOf(
        "README diagram sync check (readmeDiagramInSync on this repo's README):",
      ),
    "JSON snapshot round-trip segment must follow the README diagram sync check segment",
  );
  assert.ok(
    text.indexOf(
      "Single-task payout reconciliation detail (payoutMismatch on the screened tasks):",
    ) > snapAt,
    "single-task payout reconciliation detail segment must follow the JSON snapshot round-trip segment",
  );
  for (const line of [
    "  toJSON(): snapshot v1 for DEMO-001 — state PAID, 12 history entries, maxResubmits 2 stored (the finite budget travels in the envelope; the used count is derived from the history, never stored)",
    "  serialized: 3838 bytes (JSON.stringify of the snapshot — the detached plain-JSON form a document store persists)",
    "  TaskLifecycle.fromJSON(parsed snapshot): state PAID, 12 history entries — state and full history match the original: true (entry for entry, hashes included)",
    "  RESUBMIT budget: 1 of 2 used before and after the round-trip (derived from the history on both sides)",
    "  fixed point: re-exporting the restored task yields the identical snapshot content (3838 bytes; fromJSON normalizes history-entry key order — values and hashes unchanged) — a second round-trip changes nothing",
  ]) {
    assert.ok(text.includes(line), `missing snapshot line: ${line}`);
  }
});

test("demo JSON snapshot round-trip segment is deterministic: two runs print byte-identical snapshot lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("JSON snapshot round-trip (toJSON/fromJSON on the main task):"),
      ls.indexOf("Single-task payout reconciliation detail (payoutMismatch on the screened tasks):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + toJSON / serialized / fromJSON / budget /
  // fixed-point lines; the snapshot text itself differs
  // between runs (wall-clock timestamps), but every printed
  // value is a hand-pinned constant or a fixed-length-derived
  // byte count, so the printed segment is byte-identical.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.snapshotBytes, b.snapshotBytes);
  assert.equal(a.snapshotResubmitUsed, b.snapshotResubmitUsed);
  assert.equal(a.restoredTask.state, b.restoredTask.state);
});

test("demo shows the single-task payout reconciliation detail segment in-process: the mismatched task's detail and the settled task's undefined", async () => {
  const {
    mismatchedTask,
    unreconciledTask,
    payoutMismatchDetail,
    payoutMismatchSettled,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // reconciliation branch's fixed literals (DEMO-005 ACCEPT
  // quotedAmount 4000, PAYOUT_COMPLETE payoutAmount 3750.5;
  // DEMO-004 quoted 2500, paid 2500), never derived by calling
  // payoutMismatch itself: delta = 3750.5 - 4000 = -249.5.
  assert.deepEqual(payoutMismatchDetail, {
    quoted: 4000,
    paid: 3750.5,
    delta: -249.5,
  });
  assert.equal(payoutMismatchSettled, undefined);
  // An independent call on the returned tasks reproduces both
  // shapes — the demo segment is not self-certifying — and the
  // helper is pure: both tasks stay PAID with their histories
  // untouched.
  assert.deepEqual(payoutMismatch(mismatchedTask), {
    quoted: 4000,
    paid: 3750.5,
    delta: -249.5,
  });
  assert.equal(payoutMismatch(unreconciledTask), undefined);
  assert.equal(mismatchedTask.state, "PAID");
  assert.equal(mismatchedTask.history.length, 8);
  assert.equal(unreconciledTask.state, "PAID");
  assert.equal(unreconciledTask.history.length, 8);
  // The segment follows the JSON snapshot round-trip segment
  // and prints its lines verbatim; the snapshot version
  // envelope segment follows it.
  const detailAt = text.indexOf(
    "Single-task payout reconciliation detail (payoutMismatch on the screened tasks):",
  );
  assert.ok(
    detailAt >
      text.indexOf("JSON snapshot round-trip (toJSON/fromJSON on the main task):"),
    "single-task payout reconciliation detail segment must follow the JSON snapshot round-trip segment",
  );
  assert.ok(
    text.indexOf(
      "Snapshot version envelope (SNAPSHOT_VERSION on the main task snapshot):",
    ) > detailAt,
    "snapshot version envelope segment must follow the single-task payout reconciliation detail segment",
  );
  for (const line of [
    "  DEMO-005: payoutMismatch -> quoted 4000, paid 3750.5, delta -249.5 (underpaid by 249.5 — the batch screen's one mismatched hit, opened up per task)",
    "  DEMO-004: payoutMismatch -> undefined (quoted 2500, paid 2500 — settled exactly as quoted, so there is no mismatch to report)",
  ]) {
    assert.ok(text.includes(line), `missing payout detail line: ${line}`);
  }
});

test("demo single-task payout reconciliation detail segment is deterministic: two runs print byte-identical detail lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Single-task payout reconciliation detail (payoutMismatch on the screened tasks):"),
      ls.indexOf("Snapshot version envelope (SNAPSHOT_VERSION on the main task snapshot):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + DEMO-005 detail / DEMO-004 undefined / reading
  // lines; every value is a fixed literal from the
  // reconciliation branch, so no normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.payoutMismatchDetail, b.payoutMismatchDetail);
  assert.equal(a.payoutMismatchSettled, b.payoutMismatchSettled);
});

test("demo shows the snapshot version envelope segment in-process: current version, future-version rejection, original still restores", async () => {
  const {
    task,
    snapshotVersion,
    snapshotVersionFutureError,
    snapshotVersionRestoredState,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // snapshotVersion tests and the parser source, never derived
  // by calling fromJSON itself: SNAPSHOT_VERSION is 1, the main
  // snapshot carries v 1, and a v: 2 copy is rejected with
  // exactly the version error.
  assert.equal(SNAPSHOT_VERSION, 1);
  assert.equal(snapshotVersion, 1);
  assert.equal(task.toJSON().v, 1);
  assert.equal(
    snapshotVersionFutureError,
    "invalid snapshot: unsupported snapshot version 2",
  );
  assert.equal(snapshotVersionRestoredState, "PAID");
  // Independent checks built in the test — the demo segment is
  // not self-certifying: the v: 2 copy throws the same error,
  // and the original snapshot restores the task in full.
  assert.throws(
    () => TaskLifecycle.fromJSON({ ...task.toJSON(), v: 2 }),
    /invalid snapshot: unsupported snapshot version 2/,
  );
  const independent = TaskLifecycle.fromJSON(task.toJSON());
  assert.equal(independent.id, "DEMO-001");
  assert.equal(independent.state, "PAID");
  assert.deepEqual(independent.history, task.history);
  // The segment follows the single-task payout
  // reconciliation detail segment and prints its lines
  // verbatim; the note length limit segment follows it.
  const versionAt = text.indexOf(
    "Snapshot version envelope (SNAPSHOT_VERSION on the main task snapshot):",
  );
  assert.ok(
    versionAt >
      text.indexOf(
        "Single-task payout reconciliation detail (payoutMismatch on the screened tasks):",
      ),
    "snapshot version envelope segment must follow the single-task payout reconciliation detail segment",
  );
  assert.ok(
    text.indexOf("Note length limit (MAX_NOTE_LENGTH on dispatch notes):") >
      versionAt,
    "note length limit segment must follow the snapshot version envelope segment",
  );
  for (const line of [
    "  toJSON(): snapshot v is 1 — equals SNAPSHOT_VERSION 1 (the current snapshot schema version written on every export)",
    "  future version: TaskLifecycle.fromJSON(snapshot with v: 2) rejected — invalid snapshot: unsupported snapshot version 2 (a future format is refused, not silently misread)",
    "  original snapshot: TaskLifecycle.fromJSON(snapshot with v: 1) still restores DEMO-001 in state PAID (the rejection touched only the detached copy)",
  ]) {
    assert.ok(text.includes(line), `missing snapshot version line: ${line}`);
  }
});

test("demo snapshot version envelope segment is deterministic: two runs print byte-identical version lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Snapshot version envelope (SNAPSHOT_VERSION on the main task snapshot):"),
      ls.indexOf("Note length limit (MAX_NOTE_LENGTH on dispatch notes):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + current-version / future-rejection /
  // original-restores lines; every value is a hand-pinned
  // constant, so no normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.snapshotVersion, b.snapshotVersion);
  assert.equal(a.snapshotVersionFutureError, b.snapshotVersionFutureError);
  assert.equal(a.snapshotVersionRestoredState, b.snapshotVersionRestoredState);
});

test("demo shows the note length limit segment in-process: boundary note accepted, over-limit note rejected with no trace", async () => {
  const {
    noteLimitTask,
    noteLengthLimit,
    noteLimitBoundaryLength,
    noteLimitOverLength,
    noteLimitError,
    noteLimitStateAfter,
    noteLimitHistoryLengthAfter,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // taskLifecycle source and the actor/note hardening tests,
  // never derived by calling dispatch itself: MAX_NOTE_LENGTH
  // is 32768, the boundary note is accepted, and the
  // 32769-character note is rejected with exactly the length
  // error, leaving state and history untouched.
  assert.equal(MAX_NOTE_LENGTH, 32768);
  assert.equal(noteLengthLimit, 32768);
  assert.equal(noteLimitBoundaryLength, 32768);
  assert.equal(noteLimitOverLength, 32769);
  assert.equal(
    noteLimitError,
    "invalid dispatch options: note must be at most 32768 characters, got 32769",
  );
  assert.equal(noteLimitStateAfter, "OPEN");
  assert.equal(noteLimitHistoryLengthAfter, 1);
  assert.equal(noteLimitTask.id, "DEMO-017");
  assert.equal(noteLimitTask.state, "OPEN");
  assert.equal(noteLimitTask.history.length, 1);
  assert.equal(noteLimitTask.history[0]!.event, "PUBLISH");
  assert.equal(noteLimitTask.history[0]!.seq, 1);
  assert.equal(noteLimitTask.history[0]!.at, "2026-03-23T09:00:00.000Z");
  assert.equal(noteLimitTask.history[0]!.note?.length, 32768);
  // Independent checks built in the test — the demo segment is
  // not self-certifying: a fresh task accepts the boundary
  // note and rejects the over-limit note the same way.
  const independent = new TaskLifecycle("note-limit-check");
  independent.dispatch("PUBLISH", {
    actor: "researcher",
    note: "x".repeat(32768),
    at: "2026-03-23T09:00:00.000Z",
  });
  assert.equal(independent.history[0]!.note?.length, 32768);
  assert.throws(
    () =>
      independent.dispatch("ACCEPT", {
        actor: "contributor",
        note: "x".repeat(32769),
        at: "2026-03-23T09:05:00.000Z",
      }),
    /invalid dispatch options: note must be at most 32768 characters, got 32769/,
  );
  assert.equal(independent.state, "OPEN");
  assert.equal(independent.history.length, 1);
  // The segment follows the snapshot version envelope
  // segment and prints its lines verbatim; the standalone
  // overdue judgement segment follows it. The long notes
  // themselves are never printed — only lengths.
  const limitAt = text.indexOf(
    "Note length limit (MAX_NOTE_LENGTH on dispatch notes):",
  );
  assert.ok(
    limitAt >
      text.indexOf(
        "Snapshot version envelope (SNAPSHOT_VERSION on the main task snapshot):",
      ),
    "note length limit segment must follow the snapshot version envelope segment",
  );
  assert.ok(
    text.indexOf("Standalone overdue judgement (isOverdue on fixed tasks):") >
      limitAt,
    "standalone overdue judgement segment must follow the note length limit segment",
  );
  for (const line of [
    "  limit: MAX_NOTE_LENGTH is 32768 characters (a note is written verbatim into the append-only audit history, so an oversized note would permanently inflate every export)",
    "  at the limit: dispatch PUBLISH with a 32768-character note succeeded — DEMO-017 in state OPEN, history 1 entry, stored note length 32768 (the note itself is not printed, only its length)",
    "  over the limit: dispatch ACCEPT with a 32769-character note rejected — invalid dispatch options: note must be at most 32768 characters, got 32769 (rejected before anything mutates)",
    "  after the rejection: DEMO-017 still in state OPEN with 1 history entry (the oversized dispatch left no trace — no state change, no history entry, no seq gap)",
  ]) {
    assert.ok(text.includes(line), `missing note length limit line: ${line}`);
  }
  assert.ok(
    !text.includes("x".repeat(100)),
    "the demo must print only the note lengths, never the long notes themselves",
  );
});

test("demo note length limit segment is deterministic: two runs print byte-identical limit lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Note length limit (MAX_NOTE_LENGTH on dispatch notes):"),
      ls.indexOf("Standalone overdue judgement (isOverdue on fixed tasks):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + limit / at-the-limit / over-the-limit /
  // after-the-rejection lines; every value is a hand-pinned
  // constant under fixed timestamps, so no normalization is
  // needed.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.noteLengthLimit, b.noteLengthLimit);
  assert.equal(a.noteLimitBoundaryLength, b.noteLimitBoundaryLength);
  assert.equal(a.noteLimitOverLength, b.noteLimitOverLength);
  assert.equal(a.noteLimitError, b.noteLimitError);
  assert.equal(a.noteLimitStateAfter, b.noteLimitStateAfter);
  assert.equal(a.noteLimitHistoryLengthAfter, b.noteLimitHistoryLengthAfter);
});

test("demo shows the standalone overdue judgement segment in-process: five boundary verdicts on fixed tasks", async () => {
  const {
    overdueStandaloneTask,
    overdueStandaloneNoDeadlineTask,
    overdueStandaloneTerminalTask,
    overdueStandaloneDeadline,
    overdueStandaloneVerdicts,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // isOverdue source and the SLA tests, never derived by
  // calling isOverdue itself: before the deadline false,
  // exactly at it true (inclusive), after it true, and
  // no-deadline and terminal tasks false.
  assert.equal(overdueStandaloneDeadline, "2026-03-24T09:00:00.000Z");
  assert.deepEqual(overdueStandaloneVerdicts, [false, true, true, false, false]);
  assert.equal(overdueStandaloneTask.id, "DEMO-018");
  assert.equal(overdueStandaloneTask.state, "ACCEPTED");
  assert.equal(overdueStandaloneTask.history.length, 2);
  assert.equal(
    overdueStandaloneTask.getSlaDeadline("ACCEPTED"),
    "2026-03-24T09:00:00.000Z",
  );
  assert.equal(overdueStandaloneNoDeadlineTask.id, "DEMO-019");
  assert.equal(overdueStandaloneNoDeadlineTask.state, "ACCEPTED");
  assert.equal(overdueStandaloneNoDeadlineTask.getSlaDeadline(), undefined);
  assert.equal(overdueStandaloneTerminalTask.id, "DEMO-020");
  assert.equal(overdueStandaloneTerminalTask.state, "ABANDONED");
  assert.equal(overdueStandaloneTerminalTask.isTerminal, true);
  assert.equal(
    overdueStandaloneTerminalTask.getSlaDeadline("ABANDONED"),
    "2026-03-24T09:00:00.000Z",
  );
  // Independent checks built in the test — the demo segment
  // is not self-certifying: a fresh task reproduces the same
  // five verdicts at the same fixed instants.
  const independent = new TaskLifecycle("overdue-check");
  independent.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-24T07:00:00.000Z",
  });
  independent.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-24T07:05:00.000Z",
  });
  independent.setSlaDeadline("2026-03-24T09:00:00.000Z");
  assert.equal(isOverdue(independent, new Date("2026-03-24T08:00:00.000Z")), false);
  assert.equal(isOverdue(independent, new Date("2026-03-24T09:00:00.000Z")), true);
  assert.equal(isOverdue(independent, new Date("2026-03-24T10:00:00.000Z")), true);
  independent.clearSlaDeadline();
  assert.equal(isOverdue(independent, new Date("2026-03-24T10:00:00.000Z")), false);
  // The segment follows the note length limit segment and
  // prints its lines verbatim (the terminal-state judgement
  // segment now closes the demo after it).
  const overdueAt = text.indexOf(
    "Standalone overdue judgement (isOverdue on fixed tasks):",
  );
  assert.ok(
    overdueAt >
      text.indexOf("Note length limit (MAX_NOTE_LENGTH on dispatch notes):"),
    "standalone overdue judgement segment must follow the note length limit segment",
  );
  for (const line of [
    "  before the deadline: DEMO-018 (ACCEPTED, deadline 2026-03-24T09:00:00.000Z) at 2026-03-24T08:00:00.000Z -> isOverdue: false (the deadline has not yet been reached)",
    "  exactly at the deadline: DEMO-018 at 2026-03-24T09:00:00.000Z -> isOverdue: true (the boundary is inclusive — now >= deadline)",
    "  after the deadline: DEMO-018 at 2026-03-24T10:00:00.000Z -> isOverdue: true (past the deadline and still non-terminal)",
    "  no deadline set: DEMO-019 (ACCEPTED, no SLA deadline) at 2026-03-24T10:00:00.000Z -> isOverdue: false (a task with no deadline is never overdue)",
    "  terminal state: DEMO-020 (ABANDONED, deadline 2026-03-24T09:00:00.000Z) at 2026-03-24T10:00:00.000Z -> isOverdue: false (a finished task is no longer overdue, even past its deadline)",
  ]) {
    assert.ok(text.includes(line), `missing overdue judgement line: ${line}`);
  }
  // The terminal-state judgement segment closes the demo
  // after this one (its own test pins the demo's last line).
  assert.ok(
    text.indexOf("Terminal-state judgement (isTerminal over all 14 states):") >
      overdueAt,
    "terminal-state judgement segment must follow the standalone overdue judgement segment",
  );
});

test("demo standalone overdue judgement segment is deterministic: two runs print byte-identical judgement lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Standalone overdue judgement (isOverdue on fixed tasks):"),
      ls.indexOf("Terminal-state judgement (isTerminal over all 14 states):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + before / at / after / no-deadline / terminal
  // lines; every value is a hand-pinned constant under
  // fixed timestamps, so no normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.overdueStandaloneDeadline, b.overdueStandaloneDeadline);
  assert.deepEqual(a.overdueStandaloneVerdicts, b.overdueStandaloneVerdicts);
});

test("demo shows the terminal-state judgement segment in-process: all 14 states with the no-outgoing-edge cross-check", async () => {
  const { task, terminalByState, terminalStates, noOutEdgeStates, lines } =
    await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // TERMINAL set in src/taskLifecycle.ts and the isTerminal
  // tests, never derived by calling isTerminal itself: only
  // PAID / SPLIT_SETTLED / ABANDONED / EXPIRED are terminal.
  const EXPECTED: Array<{ state: TaskState; terminal: boolean }> = [
    { state: "DRAFT", terminal: false },
    { state: "OPEN", terminal: false },
    { state: "ACCEPTED", terminal: false },
    { state: "CAPTURING", terminal: false },
    { state: "SUBMITTED", terminal: false },
    { state: "IN_REVIEW", terminal: false },
    { state: "APPROVED", terminal: false },
    { state: "PAYOUT_PENDING", terminal: false },
    { state: "PAID", terminal: true },
    { state: "REJECTED", terminal: false },
    { state: "DISPUTED", terminal: false },
    { state: "SPLIT_SETTLED", terminal: true },
    { state: "ABANDONED", terminal: true },
    { state: "EXPIRED", terminal: true },
  ];
  assert.deepEqual(terminalByState, EXPECTED);
  assert.deepEqual(terminalStates, ["PAID", "SPLIT_SETTLED", "ABANDONED", "EXPIRED"]);
  assert.deepEqual(noOutEdgeStates, ["PAID", "SPLIT_SETTLED", "ABANDONED", "EXPIRED"]);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: the standalone function reproduces
  // the same verdicts, and the transition table's own shape
  // (states with no outgoing edge, 24 edges in total)
  // reproduces the same terminal set.
  for (const { state, terminal } of EXPECTED) {
    assert.equal(isTerminal(state), terminal, `state ${state}`);
  }
  const edges = transitionTable();
  assert.equal(edges.length, 24);
  const withOutgoing = new Set(edges.map((e) => e.from));
  assert.deepEqual(
    EXPECTED.map(({ state }) => state).filter((s) => !withOutgoing.has(s)),
    ["PAID", "SPLIT_SETTLED", "ABANDONED", "EXPIRED"],
  );
  assert.equal(task.state, "PAID");
  assert.equal(isTerminal(task.state), true);
  assert.equal(task.isTerminal, true);
  // The segment follows the standalone overdue judgement
  // segment and prints its lines verbatim (the SLA deadline
  // clearing segment now closes the demo after it).
  const terminalAt = text.indexOf(
    "Terminal-state judgement (isTerminal over all 14 states):",
  );
  assert.ok(
    terminalAt >
      text.indexOf("Standalone overdue judgement (isOverdue on fixed tasks):"),
    "terminal-state judgement segment must follow the standalone overdue judgement segment",
  );
  for (const line of [
    "  DRAFT           -> isTerminal: false (1 outgoing edge in transitionTable())",
    "  OPEN            -> isTerminal: false (2 outgoing edges in transitionTable())",
    "  ACCEPTED        -> isTerminal: false (3 outgoing edges in transitionTable())",
    "  CAPTURING       -> isTerminal: false (3 outgoing edges in transitionTable())",
    "  SUBMITTED       -> isTerminal: false (2 outgoing edges in transitionTable())",
    "  IN_REVIEW       -> isTerminal: false (3 outgoing edges in transitionTable())",
    "  APPROVED        -> isTerminal: false (2 outgoing edges in transitionTable())",
    "  PAYOUT_PENDING  -> isTerminal: false (3 outgoing edges in transitionTable())",
    "  PAID            -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())",
    "  REJECTED        -> isTerminal: false (2 outgoing edges in transitionTable())",
    "  DISPUTED        -> isTerminal: false (3 outgoing edges in transitionTable())",
    "  SPLIT_SETTLED   -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())",
    "  ABANDONED       -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())",
    "  EXPIRED         -> isTerminal: true (terminal — 0 outgoing edges in transitionTable())",
    "  terminal states: PAID, SPLIT_SETTLED, ABANDONED, EXPIRED (4 of 14 states)",
    "  cross-check: the isTerminal set equals the transition table's no-outgoing-edge set (PAID, SPLIT_SETTLED, ABANDONED, EXPIRED): true (every terminal state has no outgoing edges, and every state with no outgoing edges is terminal)",
    "  main task DEMO-001 (PAID): isTerminal: true (the standalone function and the instance getter agree — a finished task offers no further events)",
  ]) {
    assert.ok(text.includes(line), `missing terminal-state line: ${line}`);
  }
  assert.ok(
    lines.includes(
      "  main task DEMO-001 (PAID): isTerminal: true (the standalone function and the instance getter agree — a finished task offers no further events)",
    ),
  );
  // The SLA deadline clearing segment closes the demo after
  // this one (its own test pins the demo's last line).
  assert.ok(
    text.indexOf("SLA deadline clearing (clearSlaDeadline on a fixed task):") >
      terminalAt,
    "SLA deadline clearing segment must follow the terminal-state judgement segment",
  );
});

test("demo terminal-state judgement segment is deterministic: two runs print byte-identical judgement lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Terminal-state judgement (isTerminal over all 14 states):"),
      ls.indexOf("SLA deadline clearing (clearSlaDeadline on a fixed task):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + 14 state lines + terminal-set / cross-check /
  // main-task lines; every value is a hand-pinned constant
  // derived from the transition table alone, so no
  // normalization is needed.
  assert.equal(segA.length, 18);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.terminalByState, b.terminalByState);
  assert.deepEqual(a.terminalStates, b.terminalStates);
  assert.deepEqual(a.noOutEdgeStates, b.noOutEdgeStates);
});

test("demo shows the SLA deadline clearing segment in-process: per-state clear revokes overdue, no-arg clear revokes all", async () => {
  const {
    slaClearTask,
    slaClearDeadline,
    slaClearOtherDeadlines,
    slaClearOverdueBefore,
    slaClearOverdueAfterStateClear,
    slaClearAcceptedAfterStateClear,
    slaClearOthersAfterStateClear,
    slaClearAfterAllClear,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // clearSlaDeadline source and the SLA tests, never derived
  // by calling the clearing methods themselves.
  assert.equal(slaClearDeadline, "2026-03-25T09:00:00.000Z");
  assert.deepEqual(slaClearOtherDeadlines, [
    "2026-03-26T09:00:00.000Z",
    "2026-03-27T09:00:00.000Z",
  ]);
  assert.equal(slaClearOverdueBefore, true);
  assert.equal(slaClearAcceptedAfterStateClear, undefined);
  assert.equal(slaClearOverdueAfterStateClear, false);
  assert.deepEqual(slaClearOthersAfterStateClear, [
    "2026-03-26T09:00:00.000Z",
    "2026-03-27T09:00:00.000Z",
  ]);
  assert.deepEqual(slaClearAfterAllClear, [undefined, undefined, undefined]);
  assert.equal(slaClearTask.id, "DEMO-021");
  assert.equal(slaClearTask.state, "ACCEPTED");
  assert.equal(slaClearTask.history.length, 2);
  assert.equal(slaClearTask.getSlaDeadline("ACCEPTED"), undefined);
  assert.equal(slaClearTask.getSlaDeadline("CAPTURING"), undefined);
  assert.equal(slaClearTask.getSlaDeadline("SUBMITTED"), undefined);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: a fresh task reproduces the same
  // before / after verdicts at the same fixed instant.
  const independent = new TaskLifecycle("sla-clear-check");
  independent.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-25T07:00:00.000Z",
  });
  independent.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-25T07:05:00.000Z",
  });
  independent.setSlaDeadline("2026-03-25T09:00:00.000Z");
  independent.setSlaDeadline("2026-03-26T09:00:00.000Z", "CAPTURING");
  const NOW = new Date("2026-03-25T10:00:00.000Z");
  assert.equal(isOverdue(independent, NOW), true);
  independent.clearSlaDeadline("ACCEPTED");
  assert.equal(independent.getSlaDeadline("ACCEPTED"), undefined);
  assert.equal(isOverdue(independent, NOW), false);
  assert.equal(
    independent.getSlaDeadline("CAPTURING"),
    "2026-03-26T09:00:00.000Z",
  );
  independent.clearSlaDeadline();
  assert.equal(independent.getSlaDeadline("CAPTURING"), undefined);
  // The segment follows the terminal-state judgement segment
  // and prints its lines verbatim (the single-target delivery
  // segment now closes the demo after it).
  const clearAt = text.indexOf(
    "SLA deadline clearing (clearSlaDeadline on a fixed task):",
  );
  assert.ok(
    clearAt >
      text.indexOf("Terminal-state judgement (isTerminal over all 14 states):"),
    "SLA deadline clearing segment must follow the terminal-state judgement segment",
  );
  for (const line of [
    "  before clearing: DEMO-021 (ACCEPTED, ACCEPTED deadline 2026-03-25T09:00:00.000Z) at 2026-03-25T10:00:00.000Z -> isOverdue: true (past its ACCEPTED deadline; CAPTURING and SUBMITTED also carry deadlines)",
    '  clear one state: clearSlaDeadline("ACCEPTED") -> getSlaDeadline("ACCEPTED"): undefined, isOverdue at the same instant: false (a renegotiated or cancelled deadline no longer makes the task overdue)',
    '  other states untouched: getSlaDeadline("CAPTURING"): 2026-03-26T09:00:00.000Z, getSlaDeadline("SUBMITTED"): 2026-03-27T09:00:00.000Z (clearing one state leaves the other states\' deadlines in place)',
    '  clear all states: clearSlaDeadline() with no argument -> getSlaDeadline("ACCEPTED"): undefined, getSlaDeadline("CAPTURING"): undefined, getSlaDeadline("SUBMITTED"): undefined (every state\'s deadline is cleared)',
  ]) {
    assert.ok(text.includes(line), `missing SLA clearing line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Single-target payout webhook delivery (deliverPayoutWebhook to 1 endpoint, fake fetch — no real network):",
    ) > clearAt,
    "single-target delivery segment must follow the SLA deadline clearing segment",
  );
});

test("demo SLA deadline clearing segment is deterministic: two runs print byte-identical clearing lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("SLA deadline clearing (clearSlaDeadline on a fixed task):"),
      ls.indexOf("Single-target payout webhook delivery (deliverPayoutWebhook to 1 endpoint, fake fetch — no real network):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + before / clear-one / other-states / clear-all
  // lines; every value is a hand-pinned constant under fixed
  // timestamps, so no normalization is needed.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.slaClearDeadline, b.slaClearDeadline);
  assert.deepEqual(a.slaClearOtherDeadlines, b.slaClearOtherDeadlines);
  assert.equal(a.slaClearOverdueBefore, b.slaClearOverdueBefore);
  assert.equal(
    a.slaClearOverdueAfterStateClear,
    b.slaClearOverdueAfterStateClear,
  );
  assert.deepEqual(a.slaClearAfterAllClear, b.slaClearAfterAllClear);
});

test("demo shows the single-target payout webhook delivery segment in-process: scripted 500 then 200, byte-identical wire bodies, wire signature verifies", async () => {
  const {
    webhook,
    singleDeliveryEndpoint,
    singleDeliveryResult,
    singleDeliveryCalls,
    singleDeliveryBodyVerifies,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // delivery source and the delivery tests, never derived by
  // calling deliverPayoutWebhook itself.
  assert.equal(singleDeliveryEndpoint, "https://payouts.example.com/hooks/payout");
  assert.deepEqual(singleDeliveryResult, { ok: true, attempts: 2, status: 200 });
  assert.equal(singleDeliveryCalls.length, 2);
  assert.ok(singleDeliveryCalls.every((c) => c.url === singleDeliveryEndpoint));
  assert.equal(singleDeliveryCalls[0]!.body, singleDeliveryCalls[1]!.body);
  assert.equal(singleDeliveryCalls[0]!.body, JSON.stringify(webhook.payload));
  assert.equal(singleDeliveryCalls[0]!.signature, webhook.signature);
  assert.equal(singleDeliveryCalls[1]!.signature, webhook.signature);
  assert.equal(singleDeliveryBodyVerifies, true);
  assert.equal(
    verifyPayoutWebhook(singleDeliveryCalls[0]!.body, singleDeliveryCalls[0]!.signature, DEMO_WEBHOOK_SECRET),
    true,
  );
  // Independent checks built in the test — the demo segment is
  // not self-certifying: a fresh scripted fetch reproduces the
  // same outcome for the same webhook.
  const replayCalls: Array<{ url: string; body: string; signature: string }> = [];
  let replayAttempt = 0;
  const replayResult = await deliverPayoutWebhook(singleDeliveryEndpoint, webhook, {
    fetchImpl: async (url, init) => {
      replayCalls.push({
        url,
        body: String(init.body ?? ""),
        signature: String(new Headers(init.headers).get("x-hub-signature-256") ?? ""),
      });
      replayAttempt += 1;
      return new Response("{}", { status: replayAttempt === 1 ? 500 : 200 });
    },
    sleepImpl: async () => {},
    backoffMs: 0,
  });
  assert.deepEqual(replayResult, { ok: true, attempts: 2, status: 200 });
  assert.equal(replayCalls.length, 2);
  assert.equal(replayCalls[0]!.body, replayCalls[1]!.body);
  assert.equal(
    verifyPayoutWebhook(replayCalls[0]!.body, replayCalls[0]!.signature, DEMO_WEBHOOK_SECRET),
    true,
  );
  // The segment follows the SLA deadline clearing segment
  // and prints its lines verbatim (the subscribe onError
  // segment now closes the demo after it).
  const deliveryAt = text.indexOf(
    "Single-target payout webhook delivery (deliverPayoutWebhook to 1 endpoint, fake fetch — no real network):",
  );
  assert.ok(
    deliveryAt > text.indexOf("SLA deadline clearing (clearSlaDeadline on a fixed task):"),
    "single-target delivery segment must follow the SLA deadline clearing segment",
  );
  for (const line of [
    "  endpoint: https://payouts.example.com/hooks/payout (the main task's signed payout webhook, delivered on its own — no fan-out)",
    "  delivery: ok attempts=2 status=200 (the first attempt answered 500 and the retry succeeded; a 429 Retry-After hint would have set that retry's delay, clamped to maxRetryDelayMs — the 500 fell back to exponential backoff, here backoffMs 0 with a no-op sleep, so nothing really waited)",
    "  wire check: 2 POSTs captured with byte-identical bodies: true (a retry re-POSTs the same signed body under the same eventId, so a receiver deduplicates it)",
    "  signature check: verifyPayoutWebhook over the captured wire body: true (the X-Hub-Signature-256 header captured on the wire verifies under the demo secret)",
  ]) {
    assert.ok(text.includes(line), `missing single-target delivery line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Subscribe onError error routing (a throwing listener routed to onError):",
    ) > deliveryAt,
    "subscribe onError segment must follow the single-target delivery segment",
  );
});

test("demo single-target delivery segment is deterministic in outcome: two runs agree on the result and printed lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Single-target payout webhook delivery (deliverPayoutWebhook to 1 endpoint, fake fetch — no real network):"),
      ls.indexOf("Subscribe onError error routing (a throwing listener routed to onError):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + endpoint / delivery / wire-check / signature-check
  // lines; the printed lines carry no timestamps, eventIds or
  // signatures (only fixed verdicts), so no normalization is
  // needed — the wire bodies themselves differ between runs
  // (the main webhook's at / eventId do) and are therefore
  // compared only within each run.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.singleDeliveryResult, b.singleDeliveryResult);
  assert.equal(a.singleDeliveryEndpoint, b.singleDeliveryEndpoint);
  assert.equal(a.singleDeliveryCalls.length, 2);
  assert.equal(a.singleDeliveryCalls[0]!.body, a.singleDeliveryCalls[1]!.body);
  assert.equal(b.singleDeliveryCalls[0]!.body, b.singleDeliveryCalls[1]!.body);
  assert.equal(a.singleDeliveryBodyVerifies, true);
  assert.equal(b.singleDeliveryBodyVerifies, true);
});

test("demo shows the subscribe onError segment in-process: throwing listener routed to onError, dispatch and history intact, throwing onError probe swallowed", async () => {
  const { onErrorTask, onErrorReports, onErrorProbeTask, lines } =
    await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // subscribe source and the subscribeOnError tests, never
  // derived by calling the routing itself.
  assert.equal(onErrorTask.id, "DEMO-022");
  assert.equal(onErrorTask.state, "CAPTURING");
  assert.equal(onErrorTask.isTerminal, false);
  assert.equal(onErrorTask.listenerCount, 1);
  assert.deepEqual(
    onErrorTask.history.map((h) => [h.event, h.from, h.to, h.actor, h.at]),
    [
      ["PUBLISH", "DRAFT", "OPEN", "researcher", "2026-03-23T09:00:00.000Z"],
      ["ACCEPT", "OPEN", "ACCEPTED", "contributor", "2026-03-23T09:05:00.000Z"],
      ["START_CAPTURE", "ACCEPTED", "CAPTURING", "contributor", "2026-03-23T09:10:00.000Z"],
    ],
  );
  assert.deepEqual(onErrorReports, [
    { message: "demo listener failure", event: "PUBLISH", from: "DRAFT", to: "OPEN" },
    { message: "demo listener failure", event: "ACCEPT", from: "OPEN", to: "ACCEPTED" },
    { message: "demo listener failure", event: "START_CAPTURE", from: "ACCEPTED", to: "CAPTURING" },
  ]);
  // The probe task: its onError hook itself throws, and both
  // dispatches still landed with both audit entries intact.
  assert.equal(onErrorProbeTask.id, "DEMO-023");
  assert.equal(onErrorProbeTask.state, "ACCEPTED");
  assert.equal(onErrorProbeTask.history.length, 2);
  assert.deepEqual(
    onErrorProbeTask.history.map((h) => [h.event, h.from, h.to]),
    [
      ["PUBLISH", "DRAFT", "OPEN"],
      ["ACCEPT", "OPEN", "ACCEPTED"],
    ],
  );
  // Independent checks built in the test — the demo segment is
  // not self-certifying: fresh tasks reproduce the routing and
  // the throwing-hook swallow with their own listener and hook.
  const independent = new TaskLifecycle("t-demo-onerror-independent");
  const seen: Array<{ message: string; event: string; from: string; to: string }> = [];
  const boom = new Error("independent boom");
  independent.subscribe(
    () => {
      throw boom;
    },
    {
      onError: (err, ctx) => {
        seen.push({
          message: (err as Error).message,
          event: ctx.event,
          from: ctx.from,
          to: ctx.to,
        });
      },
    },
  );
  assert.equal(independent.dispatch("PUBLISH"), "OPEN");
  assert.deepEqual(seen, [
    { message: "independent boom", event: "PUBLISH", from: "DRAFT", to: "OPEN" },
  ]);
  const probe = new TaskLifecycle("t-demo-onerror-probe");
  probe.subscribe(
    () => {
      throw new Error("probe listener boom");
    },
    {
      onError: () => {
        throw new Error("probe onError boom");
      },
    },
  );
  assert.equal(probe.dispatch("PUBLISH"), "OPEN");
  assert.equal(probe.history.length, 1);
  // The segment follows the single-target delivery segment
  // and prints its lines verbatim (the payout dedupe snapshot
  // persistence segment follows it, and the payout dedupe
  // stats segment now closes the demo).
  const onErrorAt = text.indexOf(
    "Subscribe onError error routing (a throwing listener routed to onError):",
  );
  assert.ok(
    onErrorAt >
      text.indexOf(
        "Single-target payout webhook delivery (deliverPayoutWebhook to 1 endpoint, fake fetch — no real network):",
      ),
    "subscribe onError segment must follow the single-target delivery segment",
  );
  for (const line of [
    '  listener: DEMO-022 carries 1 listener that throws Error("demo listener failure") on every notification, subscribed with a collecting onError hook',
    '  routed errors: onError received 3 report(s); first report: event=PUBLISH from=DRAFT to=OPEN error="demo listener failure" (the dispatch context handed to the hook)',
    "  dispatch unaffected: all 3 dispatches returned normally (OPEN, ACCEPTED, CAPTURING) and the audit history holds all 3 entries — a failing listener is isolated, never breaking dispatch",
    "  final state: CAPTURING (terminal: false)",
  ]) {
    assert.ok(text.includes(line), `missing subscribe onError line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout dedupe snapshot persistence (PayoutEventDedupe exportSnapshot / restore across a restart):",
    ) > onErrorAt,
    "payout dedupe snapshot segment must follow the subscribe onError segment",
  );
});

test("demo subscribe onError segment is deterministic: two runs print byte-identical routing lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Subscribe onError error routing (a throwing listener routed to onError):"),
      ls.indexOf("Payout dedupe snapshot persistence (PayoutEventDedupe exportSnapshot / restore across a restart):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + listener / routed-errors / dispatch-unaffected /
  // final-state lines; every value in the segment is a fixed
  // literal (fixed timestamps inside the tasks, fixed error
  // message, fixed chain), so no normalization is needed.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.onErrorReports, b.onErrorReports);
  assert.equal(a.onErrorTask.state, "CAPTURING");
  assert.equal(b.onErrorTask.state, "CAPTURING");
  assert.equal(a.onErrorProbeTask.state, "ACCEPTED");
  assert.equal(b.onErrorProbeTask.state, "ACCEPTED");
  assert.equal(a.onErrorProbeTask.history.length, 2);
});

test("demo shows the payout dedupe snapshot persistence segment in-process: ids survive a JSON round-trip restore, counters restart at zero, v:2 copy rejected", async () => {
  const {
    dedupeSnapshotSource,
    dedupeSnapshotFirst,
    dedupeSnapshotDuplicate,
    dedupeSnapshot,
    dedupeSnapshotRestored,
    dedupeSnapshotStatsAfterRestore,
    dedupeSnapshotRestoredSeen,
    dedupeSnapshotRestoredUnseen,
    dedupeSnapshotTamperedError,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // snapshot docs in src/settlementWebhook.ts and the
  // payoutEventDedupeSnapshot tests, never derived by calling
  // the snapshot pair itself.
  const START_MS = Date.parse("2026-03-24T09:00:00.000Z");
  assert.deepEqual(dedupeSnapshotFirst, [false, false]);
  assert.deepEqual(dedupeSnapshotDuplicate, [true, true]);
  assert.deepEqual(dedupeSnapshotSource.stats(), {
    size: 2,
    hits: 2,
    misses: 2,
    evictions: 0,
  });
  assert.deepEqual(dedupeSnapshot, {
    v: 1,
    entries: [
      ["evt_demo_payout_001", START_MS],
      ["evt_demo_payout_002", START_MS],
    ],
  });
  // Counters do not travel with the snapshot: the restored
  // store's stats were read before any probe ran.
  assert.deepEqual(dedupeSnapshotStatsAfterRestore, {
    size: 2,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.deepEqual(dedupeSnapshotRestoredSeen, [true, true]);
  assert.equal(dedupeSnapshotRestoredUnseen, false);
  assert.equal(dedupeSnapshotRestored.size, 3);
  assert.deepEqual(dedupeSnapshotRestored.stats(), {
    size: 3,
    hits: 2,
    misses: 1,
    evictions: 0,
  });
  assert.equal(
    dedupeSnapshotTamperedError,
    "PayoutEventDedupe: invalid snapshot: unsupported snapshot version 2 (expected 1)",
  );
  // Independent checks built in the test — the demo segment is
  // not self-certifying: a fresh dedupe reproduces the
  // round-trip and the version rejection on its own.
  const independent = new PayoutEventDedupe({
    ttlMs: 60_000,
    now: () => START_MS,
  });
  assert.equal(independent.checkAndRecord("evt-independent-1"), false);
  const revived = PayoutEventDedupe.restore(
    JSON.parse(JSON.stringify(independent.exportSnapshot())) as unknown,
    { ttlMs: 60_000, now: () => START_MS },
  );
  assert.deepEqual(revived.stats(), {
    size: 1,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.equal(revived.checkAndRecord("evt-independent-1"), true);
  assert.equal(revived.checkAndRecord("evt-independent-2"), false);
  assert.throws(
    () =>
      PayoutEventDedupe.restore(
        { v: 2, entries: [] },
        { ttlMs: 60_000, now: () => START_MS },
      ),
    /^Error: PayoutEventDedupe: invalid snapshot: unsupported snapshot version 2 \(expected 1\)$/,
  );
  // The segment follows the subscribe onError segment and
  // prints its lines verbatim (the payout dedupe stats
  // segment now closes the demo after it).
  const snapshotAt = text.indexOf(
    "Payout dedupe snapshot persistence (PayoutEventDedupe exportSnapshot / restore across a restart):",
  );
  assert.ok(
    snapshotAt >
      text.indexOf(
        "Subscribe onError error routing (a throwing listener routed to onError):",
      ),
    "payout dedupe snapshot segment must follow the subscribe onError segment",
  );
  for (const line of [
    "  source dedupe (fixed clock 2026-03-24T09:00:00.000Z, TTL 60000 ms): eventId evt_demo_payout_001 — checkAndRecord: false (new event), again: true (duplicate); eventId evt_demo_payout_002 — checkAndRecord: false (new event), again: true (duplicate)",
    "  exportSnapshot(): v 1, 2 entries — only the version and entry count are printed, never the full entries (persist the JSON before shutdown)",
    "  after JSON round-trip + PayoutEventDedupe.restore(): stats size 2, hits 0, misses 0, evictions 0 — counters restart at zero, the recorded ids do not",
    "  restored dedupe: eventId evt_demo_payout_001 — checkAndRecord: true (duplicate — the restart did not reopen the dedupe window); eventId evt_demo_payout_002 — checkAndRecord: true (duplicate); eventId evt_demo_payout_003 — checkAndRecord: false (new event, recorded)",
    '  tampered snapshot rejected: a detached copy with v changed to 2 throws "PayoutEventDedupe: invalid snapshot: unsupported snapshot version 2 (expected 1)" — a corrupt snapshot fails loudly at startup instead of silently disabling deduplication',
  ]) {
    assert.ok(text.includes(line), `missing payout dedupe snapshot line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout dedupe stats observability (PayoutEventDedupe.stats() counters over a pinned script):",
    ) > snapshotAt,
    "payout dedupe stats segment must follow the payout dedupe snapshot segment",
  );
});

test("demo shows the payout dedupe signed snapshot segment in-process: HMAC envelope seals the ids, one-byte tamper refused, has probes record nothing", async () => {
  const {
    dedupeSignedSnapshotSource,
    dedupeSignedSnapshotFirst,
    dedupeSignedSnapshotDuplicate,
    dedupeSignedSnapshot,
    dedupeSignedSnapshotTamperedError,
    dedupeSignedSnapshotRestored,
    dedupeSignedSnapshotStatsAfterRestore,
    dedupeSignedSnapshotHasSeen,
    dedupeSignedSnapshotHasUnseen,
    dedupeSignedSnapshotStatsAfterHas,
    dedupeSignedSnapshotRestoredSeen,
    dedupeSignedSnapshotRestoredUnseen,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the signed
  // snapshot docs in src/settlementWebhook.ts and the
  // payoutEventDedupeSignedSnapshot tests, never derived by calling
  // the signed snapshot pair itself.
  const START_MS = Date.parse("2026-03-26T09:00:00.000Z");
  assert.deepEqual(dedupeSignedSnapshotFirst, [false, false]);
  assert.deepEqual(dedupeSignedSnapshotDuplicate, [true, true]);
  assert.deepEqual(dedupeSignedSnapshotSource.stats(), {
    size: 2,
    hits: 2,
    misses: 2,
    evictions: 0,
  });
  assert.equal(dedupeSignedSnapshot.v, 1);
  assert.match(dedupeSignedSnapshot.mac, /^[0-9a-f]{64}$/);
  assert.equal(dedupeSignedSnapshot.mac.slice(0, 16), "70fe5facb48f6505");
  assert.deepEqual(dedupeSignedSnapshot.snapshot, {
    v: 1,
    entries: [
      ["evt_demo_signed_001", START_MS],
      ["evt_demo_signed_002", START_MS],
    ],
  });
  assert.equal(
    dedupeSignedSnapshotTamperedError,
    "PayoutEventDedupe: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong",
  );
  // Counters do not travel with the envelope: the restored
  // store's stats were read before any probe ran.
  assert.deepEqual(dedupeSignedSnapshotStatsAfterRestore, {
    size: 2,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.deepEqual(dedupeSignedSnapshotHasSeen, [true, true]);
  assert.equal(dedupeSignedSnapshotHasUnseen, false);
  // The has probes recorded nothing: stats unmoved.
  assert.deepEqual(dedupeSignedSnapshotStatsAfterHas, {
    size: 2,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.deepEqual(dedupeSignedSnapshotRestoredSeen, [true, true]);
  assert.equal(dedupeSignedSnapshotRestoredUnseen, false);
  assert.equal(dedupeSignedSnapshotRestored.size, 3);
  assert.deepEqual(dedupeSignedSnapshotRestored.stats(), {
    size: 3,
    hits: 2,
    misses: 1,
    evictions: 0,
  });
  // Independent checks built in the test — the demo segment is
  // not self-certifying: a fresh dedupe reproduces the signed
  // round-trip and the tamper refusal on its own.
  const independent = new PayoutEventDedupe({
    ttlMs: 60_000,
    now: () => START_MS,
  });
  assert.equal(independent.checkAndRecord("evt-independent-signed-1"), false);
  const envelope = independent.exportSignedSnapshot("independent-secret");
  const revived = PayoutEventDedupe.restoreSignedSnapshot(
    JSON.parse(JSON.stringify(envelope)) as unknown,
    "independent-secret",
    { ttlMs: 60_000, now: () => START_MS },
  );
  assert.equal(revived.has("evt-independent-signed-1"), true);
  assert.equal(revived.checkAndRecord("evt-independent-signed-1"), true);
  const tampered = JSON.parse(JSON.stringify(envelope)) as {
    snapshot: { entries: Array<[string, number]> };
  };
  tampered.snapshot.entries[0]![1] = START_MS + 1;
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(tampered, "independent-secret", {
        ttlMs: 60_000,
        now: () => START_MS,
      }),
    /^Error: PayoutEventDedupe: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong$/,
  );
  assert.throws(
    () =>
      PayoutEventDedupe.restoreSignedSnapshot(
        JSON.parse(JSON.stringify(envelope)) as unknown,
        "wrong-secret",
        { ttlMs: 60_000, now: () => START_MS },
      ),
    /^Error: PayoutEventDedupe: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong$/,
  );
  // The segment follows the unsigned snapshot segment and
  // precedes the stats segment, and prints its lines verbatim.
  const signedAt = text.indexOf(
    "Payout dedupe signed snapshot (PayoutEventDedupe exportSignedSnapshot / restoreSignedSnapshot across a restart):",
  );
  assert.ok(
    signedAt >
      text.indexOf(
        "Payout dedupe snapshot persistence (PayoutEventDedupe exportSnapshot / restore across a restart):",
      ),
    "payout dedupe signed snapshot segment must follow the unsigned snapshot segment",
  );
  assert.ok(
    text.indexOf(
      "Payout dedupe stats observability (PayoutEventDedupe.stats() counters over a pinned script):",
    ) > signedAt,
    "payout dedupe stats segment must follow the payout dedupe signed snapshot segment",
  );
  for (const line of [
    "  source dedupe (fixed clock 2026-03-26T09:00:00.000Z, TTL 60000 ms): eventId evt_demo_signed_001 — checkAndRecord: false (new event), again: true (duplicate); eventId evt_demo_signed_002 — checkAndRecord: false (new event), again: true (duplicate)",
    "  exportSignedSnapshot(): v 1, mac 70fe5facb48f6505… (64 lowercase hex chars, HMAC-SHA256 over the canonical snapshot under the demo secret — the secret is never printed or persisted), 2 entries",
    '  tampered envelope rejected: one byte changed in the first entry\'s seenAtMs (1774515600000 -> 1774515600001) throws "PayoutEventDedupe: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong" — a rewritten entry fails before any snapshot parsing',
    "  after JSON round-trip + PayoutEventDedupe.restoreSignedSnapshot(): stats size 2, hits 0, misses 0, evictions 0 — counters restart at zero, the recorded ids do not",
    "  restored dedupe: has(evt_demo_signed_001): true, has(evt_demo_signed_002): true, has(evt_demo_signed_003): false — probes record nothing, stats still size 2, hits 0, misses 0, evictions 0",
    "  restored dedupe: eventId evt_demo_signed_001 — checkAndRecord: true (duplicate — the signed restore did not reopen the dedupe window); eventId evt_demo_signed_002 — checkAndRecord: true (duplicate); eventId evt_demo_signed_003 — checkAndRecord: false (new event, recorded)",
  ]) {
    assert.ok(
      text.includes(line),
      `missing payout dedupe signed snapshot line: ${line}`,
    );
  }
  // Determinism: two runs print byte-identical signed lines.
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout dedupe signed snapshot (PayoutEventDedupe exportSignedSnapshot / restoreSignedSnapshot across a restart):",
      ),
      ls.indexOf(
        "Payout dedupe stats observability (PayoutEventDedupe.stats() counters over a pinned script):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + source / export / tampered / restore-stats /
  // has-probe / restored lines; every value in the segment is a
  // fixed literal (fixed clock, fixed eventIds, fixed TTL, fixed
  // secret), so no normalization is needed.
  assert.equal(segA.length, 7);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.dedupeSignedSnapshot, b.dedupeSignedSnapshot);
  assert.deepEqual(
    a.dedupeSignedSnapshotStatsAfterRestore,
    b.dedupeSignedSnapshotStatsAfterRestore,
  );
  assert.equal(
    a.dedupeSignedSnapshotTamperedError,
    b.dedupeSignedSnapshotTamperedError,
  );
});

test("demo payout dedupe snapshot segment is deterministic: two runs print byte-identical persistence lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout dedupe snapshot persistence (PayoutEventDedupe exportSnapshot / restore across a restart):"),
      ls.indexOf("Payout dedupe signed snapshot (PayoutEventDedupe exportSignedSnapshot / restoreSignedSnapshot across a restart):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + source / export / restore-stats / restored /
  // tampered lines; every value in the segment is a fixed
  // literal (fixed clock, fixed eventIds, fixed TTL), so no
  // normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.dedupeSnapshot, b.dedupeSnapshot);
  assert.deepEqual(
    a.dedupeSnapshotStatsAfterRestore,
    b.dedupeSnapshotStatsAfterRestore,
  );
  assert.equal(
    a.dedupeSnapshotTamperedError,
    b.dedupeSnapshotTamperedError,
  );
});

test("demo shows the payout dedupe stats observability segment in-process: pinned script counters step by step, one LRU eviction, detached copy mutation leaves the store unchanged", async () => {
  const {
    dedupeStatsDedupe,
    dedupeStatsOutcomes,
    dedupeStatsSnapshots,
    dedupeStatsAfterMutation,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // stats docs in src/settlementWebhook.ts and the
  // payoutEventDedupe stats test, never derived by calling
  // stats() itself.
  assert.deepEqual(dedupeStatsOutcomes, [false, true, false, false, false]);
  assert.deepEqual(dedupeStatsSnapshots, [
    { size: 0, hits: 0, misses: 0, evictions: 0 },
    { size: 1, hits: 0, misses: 1, evictions: 0 },
    { size: 1, hits: 1, misses: 1, evictions: 0 },
    { size: 2, hits: 1, misses: 2, evictions: 0 },
    { size: 3, hits: 1, misses: 3, evictions: 0 },
    { size: 3, hits: 1, misses: 4, evictions: 1 },
  ]);
  assert.deepEqual(dedupeStatsAfterMutation, {
    size: 3,
    hits: 1,
    misses: 4,
    evictions: 1,
  });
  assert.equal(dedupeStatsDedupe.size, 3);
  assert.deepEqual(dedupeStatsDedupe.stats(), {
    size: 3,
    hits: 1,
    misses: 4,
    evictions: 1,
  });
  // Independent checks built in the test — the demo segment is
  // not self-certifying: a fresh dedupe reproduces the counter
  // steps and the detached-copy semantics on its own (the
  // maxEntries: 2 script from the dedupe stats test).
  const START_MS = Date.parse("2026-03-25T09:00:00.000Z");
  const independent = new PayoutEventDedupe({
    ttlMs: 60_000,
    maxEntries: 2,
    now: () => START_MS,
  });
  independent.checkAndRecord("a"); // miss
  independent.checkAndRecord("a"); // hit
  independent.checkAndRecord("b"); // miss
  independent.checkAndRecord("c"); // miss, evicts "a" (LRU)
  assert.deepEqual(independent.stats(), {
    size: 2,
    hits: 1,
    misses: 3,
    evictions: 1,
  });
  const detached = independent.stats();
  detached.hits = 999;
  assert.equal(independent.stats().hits, 1);
  // The segment follows the payout dedupe snapshot segment
  // and prints its lines verbatim (the payout dedupe clear
  // segment now closes the demo after it).
  const statsAt = text.indexOf(
    "Payout dedupe stats observability (PayoutEventDedupe.stats() counters over a pinned script):",
  );
  assert.ok(
    statsAt >
      text.indexOf(
        "Payout dedupe snapshot persistence (PayoutEventDedupe exportSnapshot / restore across a restart):",
      ),
    "payout dedupe stats segment must follow the payout dedupe snapshot segment",
  );
  for (const line of [
    "  dedupe (fixed clock 2026-03-25T09:00:00.000Z, TTL 60000 ms, maxEntries 3): initial stats size 0, hits 0, misses 0, evictions 0 — no delivery seen yet",
    "  eventId evt_demo_stats_001 — checkAndRecord: false (new event) -> stats size 1, hits 0, misses 1, evictions 0; again: true (duplicate) -> stats size 1, hits 1, misses 1, evictions 0",
    "  eventId evt_demo_stats_002 — checkAndRecord: false (new event) -> stats size 2, hits 1, misses 2, evictions 0; eventId evt_demo_stats_003 — checkAndRecord: false (new event) -> stats size 3, hits 1, misses 3, evictions 0 (store full)",
    "  eventId evt_demo_stats_004 — checkAndRecord: false (new event, evicts least recently seen evt_demo_stats_001) -> stats size 3, hits 1, misses 4, evictions 1",
    "  detached copy: mutating a returned stats() object (hits set to 999) leaves the store's stats unchanged at size 3, hits 1, misses 4, evictions 1 — the snapshot is a copy, not a live view",
  ]) {
    assert.ok(text.includes(line), `missing payout dedupe stats line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout dedupe clear reset (PayoutEventDedupe.clear() drops every id and zeroes the counters):",
    ) > statsAt,
    "payout dedupe clear segment must follow the payout dedupe stats segment",
  );
});

test("demo payout dedupe stats segment is deterministic: two runs print byte-identical observability lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout dedupe stats observability (PayoutEventDedupe.stats() counters over a pinned script):"),
      ls.indexOf("Payout dedupe clear reset (PayoutEventDedupe.clear() drops every id and zeroes the counters):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + dedupe / first-id / fill / eviction /
  // detached-copy lines; every value in the segment is a fixed
  // literal (fixed clock, fixed eventIds, fixed TTL and
  // capacity), so no normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.dedupeStatsOutcomes, b.dedupeStatsOutcomes);
  assert.deepEqual(a.dedupeStatsSnapshots, b.dedupeStatsSnapshots);
  assert.deepEqual(a.dedupeStatsAfterMutation, b.dedupeStatsAfterMutation);
});

test("demo shows the payout dedupe clear reset segment in-process: pinned id forgotten by clear(), counters zeroed, same id new again", async () => {
  const {
    dedupeClearDedupe,
    dedupeClearEventId,
    dedupeClearOutcomes,
    dedupeClearStatsBefore,
    dedupeClearStatsAfterClear,
    dedupeClearStatsAfterReRecord,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // clear() docs in src/settlementWebhook.ts and the
  // payoutEventDedupe clear test, never derived by calling
  // clear() itself.
  assert.equal(dedupeClearEventId, "evt_demo_clear_001");
  assert.deepEqual(dedupeClearOutcomes, [false, true, false]);
  assert.deepEqual(dedupeClearStatsBefore, {
    size: 1,
    hits: 1,
    misses: 1,
    evictions: 0,
  });
  assert.deepEqual(dedupeClearStatsAfterClear, {
    size: 0,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.deepEqual(dedupeClearStatsAfterReRecord, {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
  assert.equal(dedupeClearDedupe.size, 1);
  assert.deepEqual(dedupeClearDedupe.stats(), {
    size: 1,
    hits: 0,
    misses: 1,
    evictions: 0,
  });
  // Independent checks built in the test — the demo segment
  // is not self-certifying: a fresh dedupe reproduces the
  // clear semantics on its own (the script from the dedupe
  // clear test).
  const START_MS = Date.parse("2026-03-26T09:00:00.000Z");
  const independent = new PayoutEventDedupe({
    ttlMs: 60_000,
    now: () => START_MS,
  });
  assert.equal(independent.checkAndRecord("evt-1"), false);
  assert.equal(independent.checkAndRecord("evt-1"), true);
  independent.clear();
  assert.equal(independent.size, 0);
  assert.deepEqual(independent.stats(), {
    size: 0,
    hits: 0,
    misses: 0,
    evictions: 0,
  });
  assert.equal(independent.checkAndRecord("evt-1"), false); // forgotten
  // The segment follows the payout dedupe stats segment
  // and prints its lines verbatim (the payout webhook 429
  // Retry-After delivery segment follows it).
  const clearAt = text.indexOf(
    "Payout dedupe clear reset (PayoutEventDedupe.clear() drops every id and zeroes the counters):",
  );
  assert.ok(
    clearAt >
      text.indexOf(
        "Payout dedupe stats observability (PayoutEventDedupe.stats() counters over a pinned script):",
      ),
    "payout dedupe clear segment must follow the payout dedupe stats segment",
  );
  for (const line of [
    "  dedupe (fixed clock 2026-03-26T09:00:00.000Z, TTL 60000 ms): eventId evt_demo_clear_001 — checkAndRecord: false (new event); again: true (duplicate) -> stats size 1, hits 1, misses 1, evictions 0",
    "  clear(): size 0, stats size 0, hits 0, misses 0, evictions 0 — every recorded id dropped and every counter reset in one call (the explicit reset for key rotation, test isolation, or a deliberate window reset)",
    "  same eventId after clear — checkAndRecord: false (new event again — the clear forgot it, no TTL wait needed) -> stats size 1, hits 0, misses 1, evictions 0 (counters re-accumulate from zero)",
  ]) {
    assert.ok(text.includes(line), `missing payout dedupe clear line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout webhook 429 Retry-After delivery (deliverPayoutWebhook waits the clamped hint before retrying, fake fetch + recording fake sleep — no real network, no real wait):",
    ) > clearAt,
    "payout webhook 429 Retry-After segment must follow the payout dedupe clear segment",
  );
});

test("demo payout dedupe clear segment is deterministic: two runs print byte-identical reset lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout dedupe clear reset (PayoutEventDedupe.clear() drops every id and zeroes the counters):"),
      ls.indexOf("Payout webhook 429 Retry-After delivery (deliverPayoutWebhook waits the clamped hint before retrying, fake fetch + recording fake sleep — no real network, no real wait):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + dedupe / clear / re-record lines; every value
  // in the segment is a fixed literal (fixed clock, fixed
  // eventId, fixed TTL), so no normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.dedupeClearOutcomes, b.dedupeClearOutcomes);
  assert.deepEqual(a.dedupeClearStatsBefore, b.dedupeClearStatsBefore);
  assert.deepEqual(a.dedupeClearStatsAfterClear, b.dedupeClearStatsAfterClear);
  assert.deepEqual(
    a.dedupeClearStatsAfterReRecord,
    b.dedupeClearStatsAfterReRecord,
  );
});

test("demo shows the payout webhook 429 Retry-After delivery segment in-process: clamped hint is the recorded sleep, retry succeeds, wire body verifies", async () => {
  const {
    webhook,
    retryAfterDeliveryEndpoint,
    retryAfterDeliveryResult,
    retryAfterDeliveryCalls,
    retryAfterDeliverySleeps,
    retryAfterDeliveryBodyVerifies,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // retryDelayMs docs in src/settlementWebhook.ts and the
  // payoutWebhookDelivery tests, never derived by calling
  // deliverPayoutWebhook itself.
  assert.equal(
    retryAfterDeliveryEndpoint,
    "https://payouts.example.com/hooks/payout",
  );
  assert.deepEqual(retryAfterDeliveryResult, {
    ok: true,
    attempts: 2,
    status: 200,
  });
  // The pinned hint "30" parses to 30000 ms and the segment's
  // maxRetryDelayMs of 5000 clamps it: exactly one recorded
  // sleep of 5000, never the backoffMs 100 fallback.
  assert.equal(parsePayoutRetryAfter("30"), 30_000);
  assert.deepEqual(retryAfterDeliverySleeps, [5_000]);
  assert.equal(retryAfterDeliveryCalls.length, 2);
  for (const call of retryAfterDeliveryCalls) {
    assert.equal(call.url, retryAfterDeliveryEndpoint);
    assert.equal(call.body, JSON.stringify(webhook.payload));
    assert.equal(call.signature, webhook.signature);
  }
  assert.equal(
    retryAfterDeliveryCalls[0]!.body,
    retryAfterDeliveryCalls[1]!.body,
  );
  assert.equal(retryAfterDeliveryBodyVerifies, true);
  assert.ok(
    verifyPayoutWebhook(
      retryAfterDeliveryCalls[0]!.body,
      retryAfterDeliveryCalls[0]!.signature,
      DEMO_WEBHOOK_SECRET,
    ),
  );
  // Independent checks built in the test — the demo segment
  // is not self-certifying: a fresh delivery of the demo
  // webhook through the test's own scripted fetch/sleep
  // reproduces the clamped wait on its own (the script from
  // the delivery tests, with the segment's pinned values).
  const independentCalls: Array<{ body: string; signature: string }> = [];
  const independentSleeps: number[] = [];
  let independentAttempt = 0;
  const independentResult = await deliverPayoutWebhook(
    retryAfterDeliveryEndpoint,
    webhook,
    {
      fetchImpl: async (_url, init) => {
        independentCalls.push({
          body: String(init.body ?? ""),
          signature: String(
            new Headers(init.headers).get("x-hub-signature-256") ?? "",
          ),
        });
        independentAttempt += 1;
        return independentAttempt === 1
          ? new Response("{}", {
              status: 429,
              headers: { "retry-after": "30" },
            })
          : new Response("{}", { status: 200 });
      },
      sleepImpl: async (ms: number) => {
        independentSleeps.push(ms);
      },
      backoffMs: 100,
      maxRetryDelayMs: 5_000,
    },
  );
  assert.deepEqual(independentResult, { ok: true, attempts: 2, status: 200 });
  assert.deepEqual(independentSleeps, [5_000]);
  assert.equal(independentCalls.length, 2);
  assert.equal(independentCalls[0]!.body, independentCalls[1]!.body);
  // The segment follows the payout dedupe clear segment
  // and prints its lines verbatim (the payout webhook
  // secret rotation segment now closes the demo after it).
  const retryAt = text.indexOf(
    "Payout webhook 429 Retry-After delivery (deliverPayoutWebhook waits the clamped hint before retrying, fake fetch + recording fake sleep — no real network, no real wait):",
  );
  assert.ok(
    retryAt >
      text.indexOf(
        "Payout dedupe clear reset (PayoutEventDedupe.clear() drops every id and zeroes the counters):",
      ),
    "payout webhook 429 Retry-After segment must follow the payout dedupe clear segment",
  );
  for (const line of [
    "  endpoint: https://payouts.example.com/hooks/payout (the main task's signed payout webhook, delivered on its own — no fan-out)",
    "  first answer: 429 with Retry-After: 30 (parsed hint 30000 ms, clamped to maxRetryDelayMs 5000) -> recorded sleep: [5000] ms (the recording sleepImpl received exactly the clamped hint — exponential backoff, here backoffMs 100, never ran, and nothing really waited)",
    "  delivery: ok attempts=2 status=200 (the retry after the clamped wait succeeded)",
    "  wire check: 2 POSTs captured with byte-identical bodies: true (a retry re-POSTs the same signed body under the same eventId, so a receiver deduplicates it); signature check: verifyPayoutWebhook over the captured wire body: true (the X-Hub-Signature-256 header captured on the wire verifies under the demo secret)",
  ]) {
    assert.ok(text.includes(line), `missing 429 Retry-After line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout webhook secret rotation (verifyPayoutWebhook with { secrets: [new, old] } accepts either secret during the rotation window):",
    ) > retryAt,
    "payout webhook secret rotation segment must follow the payout webhook 429 Retry-After segment",
  );
});

test("demo payout webhook 429 Retry-After segment is deterministic: two runs print byte-identical wait lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout webhook 429 Retry-After delivery (deliverPayoutWebhook waits the clamped hint before retrying, fake fetch + recording fake sleep — no real network, no real wait):"),
      ls.indexOf("Payout webhook secret rotation (verifyPayoutWebhook with { secrets: [new, old] } accepts either secret during the rotation window):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + endpoint / first-answer / delivery / wire
  // lines; every value in the segment is a fixed literal
  // (pinned hint, pinned cap, scripted answers), so no
  // normalization is needed — the wire bodies themselves
  // carry the main task's wall-clock timestamps and are
  // asserted in-process above, not printed here.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.retryAfterDeliveryResult, b.retryAfterDeliveryResult);
  assert.deepEqual(a.retryAfterDeliverySleeps, b.retryAfterDeliverySleeps);
  assert.equal(
    a.retryAfterDeliveryBodyVerifies,
    b.retryAfterDeliveryBodyVerifies,
  );
});

test("demo shows the payout webhook secret rotation segment in-process: both secrets verify inside the window, edges fail closed, both-shapes call throws", async () => {
  const {
    task,
    rotationNewWebhook,
    rotationOldWebhook,
    rotationNewUnderRotation,
    rotationOldUnderRotation,
    rotationNewUnderOldOnly,
    rotationUnderUnrelatedList,
    rotationBothError,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // VerifyPayoutWebhookOptions docs in
  // src/settlementWebhook.ts and
  // test/payoutWebhookSecretRotation.test.ts, never derived
  // by calling verifyPayoutWebhook itself.
  assert.equal(DEMO_ROTATION_NEW_SECRET, "demo-payout-webhook-secret-new");
  assert.equal(DEMO_ROTATION_OLD_SECRET, "demo-payout-webhook-secret-old");
  assert.equal(rotationNewWebhook.payload.taskId, "DEMO-001");
  assert.equal(rotationNewWebhook.payload.event, "PAYOUT_COMPLETE");
  assert.equal(rotationNewWebhook.payload.eventId, "evt_demo_rotation_new");
  assert.equal(rotationNewWebhook.payload.at, "2026-03-27T09:00:00.000Z");
  assert.equal(rotationNewWebhook.payload.payoutRef, "xfer-88f2");
  assert.equal(rotationNewWebhook.payload.payoutAmount, 10098.5);
  assert.equal(rotationOldWebhook.payload.taskId, "DEMO-001");
  assert.equal(rotationOldWebhook.payload.eventId, "evt_demo_rotation_old");
  assert.equal(rotationOldWebhook.payload.at, "2026-03-27T09:00:00.000Z");
  assert.notEqual(
    rotationNewWebhook.signature,
    rotationOldWebhook.signature,
  );
  assert.equal(rotationNewUnderRotation, true);
  assert.equal(rotationOldUnderRotation, true);
  assert.equal(rotationNewUnderOldOnly, false);
  assert.deepEqual(rotationUnderUnrelatedList, [false, false]);
  assert.equal(
    rotationBothError,
    "cannot verify payout webhook: pass either 'secret' or 'secrets', not both",
  );
  // Independent checks built in the test — the demo segment
  // is not self-certifying: fresh notifications built here
  // from the demo's PAID task under the same pinned time and
  // fresh eventIds reproduce every verdict on their own (the
  // script from the secret-rotation tests).
  const independentNew = buildPayoutWebhook(task, DEMO_ROTATION_NEW_SECRET, {
    eventId: "evt-test-rotation-new",
    now: new Date("2026-03-27T09:00:00.000Z"),
  });
  const independentOld = buildPayoutWebhook(task, DEMO_ROTATION_OLD_SECRET, {
    eventId: "evt-test-rotation-old",
    now: new Date("2026-03-27T09:00:00.000Z"),
  });
  const rotationOpts = {
    secrets: [DEMO_ROTATION_NEW_SECRET, DEMO_ROTATION_OLD_SECRET],
  };
  assert.equal(
    verifyPayoutWebhook(
      JSON.stringify(independentNew.payload),
      independentNew.signature,
      undefined,
      rotationOpts,
    ),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(
      JSON.stringify(independentOld.payload),
      independentOld.signature,
      undefined,
      rotationOpts,
    ),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(
      JSON.stringify(independentOld.payload),
      independentOld.signature,
      undefined,
      {
        secrets: [DEMO_ROTATION_OLD_SECRET, DEMO_ROTATION_NEW_SECRET],
      },
    ),
    true,
    "candidate order is a performance preference only",
  );
  assert.equal(
    verifyPayoutWebhook(
      JSON.stringify(independentNew.payload),
      independentNew.signature,
      DEMO_ROTATION_OLD_SECRET,
    ),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(
      JSON.stringify(independentOld.payload),
      independentOld.signature,
      undefined,
      { secrets: ["demo-payout-webhook-secret-unrelated"] },
    ),
    false,
  );
  assert.throws(
    () =>
      verifyPayoutWebhook(
        JSON.stringify(independentNew.payload),
        independentNew.signature,
        DEMO_ROTATION_NEW_SECRET,
        rotationOpts,
      ),
    /cannot verify payout webhook: pass either 'secret' or 'secrets', not both/,
  );
  // The segment follows the payout webhook 429
  // Retry-After delivery segment and prints its lines
  // verbatim (the payout webhook AbortSignal segment
  // follows it).
  const rotationAt = text.indexOf(
    "Payout webhook secret rotation (verifyPayoutWebhook with { secrets: [new, old] } accepts either secret during the rotation window):",
  );
  assert.ok(
    rotationAt >
      text.indexOf(
        "Payout webhook 429 Retry-After delivery (deliverPayoutWebhook waits the clamped hint before retrying, fake fetch + recording fake sleep — no real network, no real wait):",
      ),
    "payout webhook secret rotation segment must follow the payout webhook 429 Retry-After segment",
  );
  for (const line of [
    "  notifications (main task DEMO-001, fixed signing time 2026-03-27T09:00:00.000Z): eventId evt_demo_rotation_new signed with the new secret; eventId evt_demo_rotation_old signed with the old secret — the secrets themselves are never printed",
    "  rotation window { secrets: [new, old] }: new-signed verifies: true; old-signed verifies: true (in-flight notifications signed before the rotation still pass, and new-signed ones pass as soon as the new secret is listed — any one matching secret authenticates)",
    "  window edges fail closed: new-signed under the old secret alone: false (a receiver that has not adopted the new secret yet rejects it); both under an unrelated secret list: false, false (no listed secret matches, so verification fails closed as false — never a throw, never a pass)",
    "  configuration guard: passing the positional secret together with { secrets: [...] } throws \"cannot verify payout webhook: pass either 'secret' or 'secrets', not both\" (the two shapes are mutually exclusive, so a misconfigured receiver fails loudly instead of silently picking one)",
  ]) {
    assert.ok(text.includes(line), `missing secret rotation line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout webhook AbortSignal abort (deliverPayoutWebhook honours an external AbortSignal, fake fetch + hanging fake sleep — no real network, no real wait):",
    ) > rotationAt,
    "payout webhook AbortSignal segment must follow the payout webhook secret rotation segment",
  );
});

test("demo payout webhook secret rotation segment is deterministic: two runs print byte-identical rotation lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout webhook secret rotation (verifyPayoutWebhook with { secrets: [new, old] } accepts either secret during the rotation window):"),
      ls.indexOf("Payout webhook AbortSignal abort (deliverPayoutWebhook honours an external AbortSignal, fake fetch + hanging fake sleep — no real network, no real wait):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + notifications / window / edges / guard lines;
  // every value in the segment is a fixed literal (fixed
  // secrets, fixed signing time, fixed eventIds), so no
  // normalization is needed — the signatures themselves are
  // asserted in-process above, not printed here.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.rotationNewWebhook, b.rotationNewWebhook);
  assert.deepEqual(a.rotationOldWebhook, b.rotationOldWebhook);
  assert.equal(a.rotationNewUnderRotation, b.rotationNewUnderRotation);
  assert.equal(a.rotationOldUnderRotation, b.rotationOldUnderRotation);
  assert.equal(a.rotationNewUnderOldOnly, b.rotationNewUnderOldOnly);
  assert.deepEqual(
    a.rotationUnderUnrelatedList,
    b.rotationUnderUnrelatedList,
  );
  assert.equal(a.rotationBothError, b.rotationBothError);
});

test("demo shows the payout webhook AbortSignal segment in-process: pre-abort makes zero fetches, backoff abort starts no second attempt", async () => {
  const {
    webhook,
    abortDeliveryEndpoint,
    abortPreResult,
    abortPreFetchCalls,
    abortWaitResult,
    abortWaitFetchCalls,
    abortWaitSleeps,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // DeliverPayoutWebhookOptions signal docs in
  // src/settlementWebhook.ts and
  // test/payoutWebhookAbortSignal.test.ts, never derived
  // by calling deliverPayoutWebhook itself.
  assert.equal(
    abortDeliveryEndpoint,
    "https://payouts.example.com/hooks/payout",
  );
  assert.deepEqual(abortPreResult, {
    ok: false,
    attempts: 0,
    error: "payout webhook delivery aborted",
  });
  assert.equal(abortPreFetchCalls, 0);
  assert.deepEqual(abortWaitResult, {
    ok: false,
    attempts: 1,
    status: 500,
    error: "payout webhook delivery aborted",
  });
  assert.equal(abortWaitFetchCalls, 1);
  assert.deepEqual(abortWaitSleeps, [30_000]);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: fresh deliveries of the demo
  // webhook through the test's own counting fetches
  // reproduce both abort forms on their own (the scripts
  // from the abort-signal tests, with the segment's pinned
  // values; the backoff case aborts from inside the
  // injected sleep, the deterministic trigger that proves
  // the wait was entered).
  let independentPreCalls = 0;
  const preController = new AbortController();
  preController.abort();
  const independentPreResult = await deliverPayoutWebhook(
    abortDeliveryEndpoint,
    webhook,
    {
      fetchImpl: async () => {
        independentPreCalls += 1;
        return new Response("{}", { status: 200 });
      },
      sleepImpl: async () => {},
      signal: preController.signal,
    },
  );
  assert.deepEqual(independentPreResult, {
    ok: false,
    attempts: 0,
    error: "payout webhook delivery aborted",
  });
  assert.equal(independentPreCalls, 0);
  let independentWaitCalls = 0;
  const independentWaitSleeps: number[] = [];
  const waitController = new AbortController();
  const independentWaitResult = await deliverPayoutWebhook(
    abortDeliveryEndpoint,
    webhook,
    {
      fetchImpl: async () => {
        independentWaitCalls += 1;
        return new Response("{}", { status: 500 });
      },
      sleepImpl: (ms: number) => {
        independentWaitSleeps.push(ms);
        waitController.abort();
        return new Promise<void>(() => {});
      },
      backoffMs: 30_000,
      maxAttempts: 3,
      signal: waitController.signal,
    },
  );
  assert.deepEqual(independentWaitResult, {
    ok: false,
    attempts: 1,
    status: 500,
    error: "payout webhook delivery aborted",
  });
  assert.equal(independentWaitCalls, 1);
  assert.deepEqual(independentWaitSleeps, [30_000]);
  // The segment follows the payout webhook secret
  // rotation segment and prints its lines verbatim (the
  // payout webhook freshness window segment follows it).
  const abortAt = text.indexOf(
    "Payout webhook AbortSignal abort (deliverPayoutWebhook honours an external AbortSignal, fake fetch + hanging fake sleep — no real network, no real wait):",
  );
  assert.ok(
    abortAt >
      text.indexOf(
        "Payout webhook secret rotation (verifyPayoutWebhook with { secrets: [new, old] } accepts either secret during the rotation window):",
      ),
    "payout webhook AbortSignal segment must follow the payout webhook secret rotation segment",
  );
  for (const line of [
    "  endpoint: https://payouts.example.com/hooks/payout (the main task's signed payout webhook, delivered on its own — no fan-out)",
    "  pre-aborted signal: delivery ok=false attempts=0 error=\"payout webhook delivery aborted\"; fetch calls: 0 (the caller asked to stop before the delivery started, so no request was made and the abort is reported, not thrown)",
    "  abort during the backoff wait: first answer 500 -> backoff sleep [30000] ms entered, signal aborted inside the sleep; delivery ok=false attempts=1 status=500 error=\"payout webhook delivery aborted\"; fetch calls: 1 (no second attempt was started — the pending wait was cut short, nothing really waited)",
  ]) {
    assert.ok(text.includes(line), `missing AbortSignal line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout webhook freshness window (verifyPayoutWebhook with { maxAgeMs } rejects a validly signed but stale notification):",
    ) > abortAt,
    "payout webhook freshness window segment must follow the payout webhook AbortSignal segment",
  );
});

test("demo payout webhook AbortSignal segment is deterministic: two runs print byte-identical abort lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout webhook AbortSignal abort (deliverPayoutWebhook honours an external AbortSignal, fake fetch + hanging fake sleep — no real network, no real wait):"),
      ls.indexOf("Payout webhook freshness window (verifyPayoutWebhook with { maxAgeMs } rejects a validly signed but stale notification):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + endpoint / pre-aborted / backoff-abort lines;
  // every value in the segment is a fixed literal (pinned
  // backoff, scripted answers, deterministic in-sleep
  // abort trigger), so no normalization is needed — the
  // wire bodies themselves carry the main task's
  // wall-clock timestamps and are not printed here.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.abortDeliveryEndpoint, b.abortDeliveryEndpoint);
  assert.deepEqual(a.abortPreResult, b.abortPreResult);
  assert.equal(a.abortPreFetchCalls, b.abortPreFetchCalls);
  assert.deepEqual(a.abortWaitResult, b.abortWaitResult);
  assert.equal(a.abortWaitFetchCalls, b.abortWaitFetchCalls);
  assert.deepEqual(a.abortWaitSleeps, b.abortWaitSleeps);
});

test("demo shows the payout webhook freshness window segment in-process: inside and at the boundary pass, stale and future-skewed fail closed", async () => {
  const {
    task,
    freshnessWebhook,
    freshnessMaxAgeMs,
    freshnessMaxFutureSkewMs,
    freshnessWithinWindow,
    freshnessAtBoundary,
    freshnessBeyondWindow,
    freshnessBeyondWindowSignatureOnly,
    freshnessFutureBeyondSkew,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // VerifyPayoutWebhookOptions docs in
  // src/settlementWebhook.ts and
  // test/payoutWebhookFreshness.test.ts /
  // test/payoutWebhookFutureSkew.test.ts, never derived by
  // calling verifyPayoutWebhook itself.
  assert.equal(freshnessWebhook.payload.taskId, "DEMO-001");
  assert.equal(freshnessWebhook.payload.event, "PAYOUT_COMPLETE");
  assert.equal(freshnessWebhook.payload.eventId, "evt_demo_freshness");
  assert.equal(freshnessWebhook.payload.at, "2026-03-28T09:00:00.000Z");
  assert.equal(freshnessWebhook.payload.payoutRef, "xfer-88f2");
  assert.equal(freshnessWebhook.payload.payoutAmount, 10098.5);
  assert.equal(freshnessMaxAgeMs, 3_600_000);
  assert.equal(freshnessMaxFutureSkewMs, 3_600_000);
  assert.equal(freshnessWithinWindow, true);
  assert.equal(freshnessAtBoundary, true);
  assert.equal(freshnessBeyondWindow, false);
  assert.equal(freshnessBeyondWindowSignatureOnly, true);
  assert.equal(freshnessFutureBeyondSkew, false);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: a fresh notification built here
  // from the demo's PAID task under the same pinned time and
  // a fresh eventId reproduces every verdict on its own (the
  // scripts from the freshness / future-skew tests).
  const independent = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    eventId: "evt-test-freshness",
    now: new Date("2026-03-28T09:00:00.000Z"),
  });
  const independentBody = JSON.stringify(independent.payload);
  assert.equal(
    verifyPayoutWebhook(independentBody, independent.signature, DEMO_WEBHOOK_SECRET, {
      maxAgeMs: 3_600_000,
      now: new Date("2026-03-28T09:30:00.000Z"),
    }),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(independentBody, independent.signature, DEMO_WEBHOOK_SECRET, {
      maxAgeMs: 3_600_000,
      now: new Date("2026-03-28T10:00:00.000Z"),
    }),
    true,
    "age exactly maxAgeMs is inclusive",
  );
  assert.equal(
    verifyPayoutWebhook(independentBody, independent.signature, DEMO_WEBHOOK_SECRET, {
      maxAgeMs: 3_600_000,
      now: new Date("2026-03-28T10:00:00.001Z"),
    }),
    false,
    "one millisecond past the boundary fails",
  );
  assert.equal(
    verifyPayoutWebhook(independentBody, independent.signature, DEMO_WEBHOOK_SECRET, {
      maxAgeMs: 3_600_000,
      now: new Date("2026-03-28T11:00:00.000Z"),
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(independentBody, independent.signature, DEMO_WEBHOOK_SECRET),
    true,
    "without a window the same stale signature still verifies",
  );
  assert.equal(
    verifyPayoutWebhook(independentBody, independent.signature, DEMO_WEBHOOK_SECRET, {
      maxFutureSkewMs: 3_600_000,
      now: new Date("2026-03-28T07:00:00.000Z"),
    }),
    false,
  );
  assert.equal(
    verifyPayoutWebhook(independentBody, independent.signature, DEMO_WEBHOOK_SECRET, {
      maxAgeMs: 3_600_000,
      now: new Date("2026-03-28T07:00:00.000Z"),
    }),
    true,
    "maxAgeMs alone never bounds the future direction",
  );
  // The segment follows the payout webhook AbortSignal
  // segment and prints its lines verbatim (the payout
  // webhook event-id gate segment follows it, and the
  // payout reference enforcement segment follows that,
  // with the dispatch idempotency key segment after it
  // and the keyed audit hash chain segment now closing
  // the demo after that).
  const freshnessAt = text.indexOf(
    "Payout webhook freshness window (verifyPayoutWebhook with { maxAgeMs } rejects a validly signed but stale notification):",
  );
  assert.ok(
    freshnessAt >
      text.indexOf(
        "Payout webhook AbortSignal abort (deliverPayoutWebhook honours an external AbortSignal, fake fetch + hanging fake sleep — no real network, no real wait):",
      ),
    "payout webhook freshness window segment must follow the payout webhook AbortSignal segment",
  );
  for (const line of [
    "  notification (main task DEMO-001, fixed signing time 2026-03-28T09:00:00.000Z): eventId evt_demo_freshness signed with the demo secret; freshness window maxAgeMs 3600000 ms (1 hour) — the secret itself is never printed",
    "  inside the window: receiver now 2026-03-28T09:30:00.000Z (30 minutes after signing) with maxAgeMs 3600000 -> verifies: true; boundary: receiver now 2026-03-28T10:00:00.000Z (exactly maxAgeMs after signing) -> verifies: true (the boundary is inclusive — only now - at > maxAgeMs fails)",
    "  stale replay fails closed: receiver now 2026-03-28T11:00:00.000Z (2 hours after signing, same body and signature) -> verifies: false (the signature alone still verifies: true — only the freshness gate rejects it, bounding replays of a legitimately signed old notification)",
    "  future skew fails closed: receiver now 2026-03-28T07:00:00.000Z (the payload at lies 2 hours ahead of the receiver) with maxFutureSkewMs 3600000 -> verifies: false (a sender clock set too far ahead gains no unbounded replay window — maxAgeMs alone never bounds the future direction)",
  ]) {
    assert.ok(text.includes(line), `missing freshness window line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):",
    ) > freshnessAt,
    "payout reference enforcement segment must follow the payout webhook freshness window segment",
  );
});

test("demo payout webhook freshness window segment is deterministic: two runs print byte-identical freshness lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout webhook freshness window (verifyPayoutWebhook with { maxAgeMs } rejects a validly signed but stale notification):"),
      ls.indexOf("Payout webhook event-id gate (verifyPayoutWebhook with { requireEventId: true } rejects a validly signed notification that carries no eventId):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + notification / inside-boundary / stale /
  // future-skew lines; every value in the segment is a
  // fixed literal (fixed signing time, injected receiver
  // clocks, pinned windows), so no normalization is
  // needed — the signature itself is asserted in-process
  // above, not printed here.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.freshnessWebhook, b.freshnessWebhook);
  assert.equal(a.freshnessMaxAgeMs, b.freshnessMaxAgeMs);
  assert.equal(a.freshnessMaxFutureSkewMs, b.freshnessMaxFutureSkewMs);
  assert.equal(a.freshnessWithinWindow, b.freshnessWithinWindow);
  assert.equal(a.freshnessAtBoundary, b.freshnessAtBoundary);
  assert.equal(a.freshnessBeyondWindow, b.freshnessBeyondWindow);
  assert.equal(
    a.freshnessBeyondWindowSignatureOnly,
    b.freshnessBeyondWindowSignatureOnly,
  );
  assert.equal(a.freshnessFutureBeyondSkew, b.freshnessFutureBeyondSkew);
});

test("demo shows the payout webhook event-id gate segment in-process: keyed verifies with and without the gate, keyless fails closed only under the gate", async () => {
  const {
    task,
    requireEventIdWebhook,
    requireEventIdKeyedWithGate,
    requireEventIdKeyedWithoutGate,
    requireEventIdKeylessWithGate,
    requireEventIdKeylessWithoutGate,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // VerifyPayoutWebhookOptions docs in
  // src/settlementWebhook.ts and
  // test/verifyPayoutWebhookRequireEventId.test.ts, never
  // derived by calling verifyPayoutWebhook itself.
  assert.equal(requireEventIdWebhook.payload.taskId, "DEMO-001");
  assert.equal(requireEventIdWebhook.payload.event, "PAYOUT_COMPLETE");
  assert.equal(
    requireEventIdWebhook.payload.eventId,
    "evt_demo_require_event_id",
  );
  assert.equal(requireEventIdWebhook.payload.at, "2026-03-28T10:00:00.000Z");
  assert.equal(requireEventIdWebhook.payload.payoutRef, "xfer-88f2");
  assert.equal(requireEventIdWebhook.payload.payoutAmount, 10098.5);
  assert.equal(requireEventIdKeyedWithGate, true);
  assert.equal(requireEventIdKeyedWithoutGate, true);
  assert.equal(requireEventIdKeylessWithGate, false);
  assert.equal(requireEventIdKeylessWithoutGate, true);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: a fresh keyed notification and
  // its keyless copy built here from the demo's PAID task
  // under the same pinned time reproduce every verdict on
  // their own (the scripts from the requireEventId tests).
  const independent = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    eventId: "evt-test-require-event-id",
    now: new Date("2026-03-28T10:00:00.000Z"),
  });
  const independentKeyedBody = JSON.stringify(independent.payload);
  const { eventId: _dropped, ...independentKeylessPayload } =
    independent.payload;
  const independentKeylessBody = JSON.stringify(independentKeylessPayload);
  const independentKeylessSignature =
    "sha256=" +
    createHmac("sha256", DEMO_WEBHOOK_SECRET)
      .update(independentKeylessBody, "utf8")
      .digest("hex");
  assert.equal(
    verifyPayoutWebhook(
      independentKeyedBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { requireEventId: true },
    ),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(
      independentKeyedBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    true,
  );
  assert.equal(
    verifyPayoutWebhook(
      independentKeylessBody,
      independentKeylessSignature,
      DEMO_WEBHOOK_SECRET,
      { requireEventId: true },
    ),
    false,
    "signed-but-keyless fails closed under the gate",
  );
  assert.equal(
    verifyPayoutWebhook(
      independentKeylessBody,
      independentKeylessSignature,
      DEMO_WEBHOOK_SECRET,
    ),
    true,
    "without the gate the same keyless signature still verifies",
  );
  // The segment follows the payout webhook freshness
  // window segment and prints its lines verbatim (the
  // payout reference enforcement segment follows it).
  const gateAt = text.indexOf(
    "Payout webhook event-id gate (verifyPayoutWebhook with { requireEventId: true } rejects a validly signed notification that carries no eventId):",
  );
  assert.ok(
    gateAt >
      text.indexOf(
        "Payout webhook freshness window (verifyPayoutWebhook with { maxAgeMs } rejects a validly signed but stale notification):",
      ),
    "payout webhook event-id gate segment must follow the payout webhook freshness window segment",
  );
  for (const line of [
    "  keyed notification (main task DEMO-001, fixed signing time 2026-03-28T10:00:00.000Z): eventId evt_demo_require_event_id signed with the demo secret; the keyless copy drops eventId and is signed over its own bytes — the secret itself is never printed",
    "  with the gate: keyed verifies: true; keyless verifies: false (fail-closed — a signed-but-keyless notification would leave a receiver that deduplicates on eventId with no key, silently defeating replay detection)",
    "  without the gate (legacy default): keyed verifies: true; keyless verifies: true (the gate is opt-in — a keyless payload still verifies on its signature alone)",
  ]) {
    assert.ok(text.includes(line), `missing event-id gate line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):",
    ) > gateAt,
    "payout reference enforcement segment must follow the payout webhook event-id gate segment",
  );
});

test("demo shows the payout webhook strict verification segment in-process: fresh verifies, stale and keyless fail closed under the three default gates", async () => {
  const {
    task,
    strictWebhook,
    strictFresh,
    strictStale,
    strictStaleSignatureOnly,
    strictKeyless,
    strictMaxAgeMs,
    strictAtMaxAgeBoundary,
    strictPastMaxAgeBoundary,
    strictMaxFutureSkewMs,
    strictWithinFutureSkew,
    strictAtFutureSkewBoundary,
    strictPastFutureSkewBoundary,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // verifyPayoutWebhookStrict docs in
  // src/settlementWebhook.ts and
  // test/verifyPayoutWebhookStrict.test.ts /
  // test/verifyPayoutWebhookStrictReplay.test.ts, never
  // derived by calling verifyPayoutWebhookStrict itself.
  assert.equal(strictWebhook.payload.taskId, "DEMO-001");
  assert.equal(strictWebhook.payload.event, "PAYOUT_COMPLETE");
  assert.equal(strictWebhook.payload.eventId, "evt_demo_strict_webhook");
  assert.equal(strictWebhook.payload.at, "2026-03-28T11:00:00.000Z");
  assert.equal(strictWebhook.payload.payoutRef, "xfer-88f2");
  assert.equal(strictWebhook.payload.payoutAmount, 10098.5);
  assert.equal(strictFresh, true);
  assert.equal(strictStale, false);
  assert.equal(strictStaleSignatureOnly, true);
  assert.equal(strictKeyless, false);
  assert.equal(strictMaxAgeMs, 300_000);
  assert.equal(strictAtMaxAgeBoundary, true);
  assert.equal(strictPastMaxAgeBoundary, false);
  assert.equal(strictMaxFutureSkewMs, 60_000);
  assert.equal(strictWithinFutureSkew, true);
  assert.equal(strictAtFutureSkewBoundary, true);
  assert.equal(strictPastFutureSkewBoundary, false);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: a fresh keyed notification and
  // its keyless copy built here from the demo's PAID task
  // under the same pinned time reproduce every verdict on
  // their own (the scripts from the strict tests).
  const independent = buildPayoutWebhook(task, DEMO_WEBHOOK_SECRET, {
    eventId: "evt-test-strict-webhook",
    now: new Date("2026-03-28T11:00:00.000Z"),
  });
  const independentBody = JSON.stringify(independent.payload);
  const { eventId: _dropped, ...independentKeylessPayload } =
    independent.payload;
  const independentKeylessBody = JSON.stringify(independentKeylessPayload);
  const independentKeylessSignature =
    "sha256=" +
    createHmac("sha256", DEMO_WEBHOOK_SECRET)
      .update(independentKeylessBody, "utf8")
      .digest("hex");
  assert.equal(
    verifyPayoutWebhookStrict(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T11:01:00.000Z") },
    ),
    true,
    "fresh inside the default 5-minute window verifies",
  );
  assert.equal(
    verifyPayoutWebhookStrict(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T11:05:00.000Z") },
    ),
    true,
    "age exactly the default maxAgeMs is inclusive",
  );
  assert.equal(
    verifyPayoutWebhookStrict(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T11:05:00.001Z") },
    ),
    false,
    "one millisecond past the default window fails",
  );
  assert.equal(
    verifyPayoutWebhookStrict(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T10:59:30.000Z") },
    ),
    true,
    "payload 30 seconds in the future verifies inside the default skew guard",
  );
  assert.equal(
    verifyPayoutWebhookStrict(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T10:59:00.000Z") },
    ),
    true,
    "payload exactly the default maxFutureSkewMs in the future is inclusive",
  );
  assert.equal(
    verifyPayoutWebhookStrict(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T10:58:59.999Z") },
    ),
    false,
    "one millisecond past the default future-skew guard fails",
  );
  assert.equal(
    verifyPayoutWebhookStrict(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T10:58:59.000Z") },
    ),
    false,
    "payload 61 seconds in the future fails closed under the default guard",
  );
  assert.equal(
    verifyPayoutWebhookStrict(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T11:10:00.000Z") },
    ),
    false,
    "10 minutes after signing fails closed under the default window",
  );
  assert.equal(
    verifyPayoutWebhook(
      independentBody,
      independent.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    true,
    "without any gate the same stale signature still verifies",
  );
  assert.equal(
    verifyPayoutWebhookStrict(
      independentKeylessBody,
      independentKeylessSignature,
      DEMO_WEBHOOK_SECRET,
      { now: new Date("2026-03-28T11:01:00.000Z") },
    ),
    false,
    "signed-but-keyless fails closed under the default requireEventId gate",
  );
  // The segment follows the payout webhook event-id gate
  // segment and prints its lines verbatim (the payout
  // reference enforcement segment follows it).
  const strictAt = text.indexOf(
    "Payout webhook strict verification (verifyPayoutWebhookStrict applies all three gates by default — 5-minute maxAgeMs, 60-second maxFutureSkewMs, requireEventId):",
  );
  assert.ok(
    strictAt >
      text.indexOf(
        "Payout webhook event-id gate (verifyPayoutWebhook with { requireEventId: true } rejects a validly signed notification that carries no eventId):",
      ),
    "payout webhook strict verification segment must follow the payout webhook event-id gate segment",
  );
  for (const line of [
    "  notification (main task DEMO-001, fixed signing time 2026-03-28T11:00:00.000Z): eventId evt_demo_strict_webhook signed with the demo secret; strict defaults: maxAgeMs STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS = 300000 ms (5 minutes), maxFutureSkewMs STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS = 60000 ms (60 seconds), requireEventId true — the secret itself is never printed",
    "  fresh: receiver now 2026-03-28T11:01:00.000Z (1 minute after signing) -> verifies: true; stale replay fails closed: receiver now 2026-03-28T11:10:00.000Z (10 minutes after signing, same body and signature) -> verifies: false (the signature alone still verifies: true — only the strict age gate rejects it, so a captured webhook cannot be replayed past the 5-minute window)",
    "  max-age boundary: receiver now 2026-03-28T11:05:00.000Z (exactly STRICT_PAYOUT_WEBHOOK_MAX_AGE_MS after signing) -> verifies: true (inclusive); receiver now 2026-03-28T11:05:00.001Z (1 ms past the boundary, same body and signature) -> verifies: false (only the strict max-age gate rejects it — the signature alone still verifies: true)",
    "  future-skew boundary: receiver now 2026-03-28T10:59:30.000Z (payload 30 seconds ahead, inside STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS) -> verifies: true; receiver now 2026-03-28T10:59:00.000Z (payload exactly STRICT_PAYOUT_WEBHOOK_MAX_FUTURE_SKEW_MS ahead) -> verifies: true (inclusive); receiver now 2026-03-28T10:58:59.999Z (1 ms past the boundary, same body and signature) -> verifies: false (only the strict future-skew gate rejects it — the signature alone still verifies: true)",
    "  keyless fails closed: the same payload with eventId dropped and re-signed over its own bytes, receiver now 2026-03-28T11:01:00.000Z -> verifies: false (the default requireEventId gate leaves a receiver that deduplicates on eventId with no key — strict is the recommended receiver path, not signature-only verification)",
  ]) {
    assert.ok(text.includes(line), `missing strict verification line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):",
    ) > strictAt,
    "payout reference enforcement segment must follow the payout webhook strict verification segment",
  );
});

test("demo payout webhook strict verification segment is deterministic: two runs print byte-identical strict lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout webhook strict verification (verifyPayoutWebhookStrict applies all three gates by default — 5-minute maxAgeMs, 60-second maxFutureSkewMs, requireEventId):"),
      ls.indexOf("Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + notification / fresh-stale / max-age
  // boundary / future-skew boundary / keyless lines;
  // every value in the segment is a fixed literal (fixed
  // signing time, injected receiver clocks, pinned
  // defaults), so no normalization is needed — the
  // signature itself is asserted in-process above, not
  // printed here.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.strictWebhook, b.strictWebhook);
  assert.equal(a.strictFresh, b.strictFresh);
  assert.equal(a.strictStale, b.strictStale);
  assert.equal(a.strictStaleSignatureOnly, b.strictStaleSignatureOnly);
  assert.equal(a.strictKeyless, b.strictKeyless);
  assert.equal(a.strictMaxAgeMs, b.strictMaxAgeMs);
  assert.equal(a.strictAtMaxAgeBoundary, b.strictAtMaxAgeBoundary);
  assert.equal(a.strictPastMaxAgeBoundary, b.strictPastMaxAgeBoundary);
  assert.equal(a.strictMaxFutureSkewMs, b.strictMaxFutureSkewMs);
  assert.equal(a.strictWithinFutureSkew, b.strictWithinFutureSkew);
  assert.equal(a.strictAtFutureSkewBoundary, b.strictAtFutureSkewBoundary);
  assert.equal(a.strictPastFutureSkewBoundary, b.strictPastFutureSkewBoundary);
});

test("demo shows the payout reference enforcement segment in-process: ref-less completion rejected, referenced completion settles, default stays advisory", async () => {
  const {
    requirePayoutRefTask,
    requirePayoutRefError,
    requirePayoutRefStateAfterReject,
    requirePayoutRefHistoryLengthAfterReject,
    requirePayoutRefPayoutRef,
    requirePayoutRefDefaultTask,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs in src/taskLifecycle.ts and
  // test/requirePayoutRef.test.ts, never derived from the
  // gate itself.
  assert.equal(requirePayoutRefTask.id, "DEMO-024");
  assert.equal(requirePayoutRefTask.state, "PAID");
  assert.equal(requirePayoutRefTask.history.length, 8);
  assert.equal(
    requirePayoutRefError,
    "payout reference required: PAYOUT_COMPLETE must carry a non-empty payoutRef when requirePayoutRef is enabled",
  );
  assert.equal(requirePayoutRefStateAfterReject, "PAYOUT_PENDING");
  assert.equal(requirePayoutRefHistoryLengthAfterReject, 7);
  assert.equal(requirePayoutRefPayoutRef, "xfer-demo-require-ref");
  const enforcedLast =
    requirePayoutRefTask.history[requirePayoutRefTask.history.length - 1]!;
  assert.equal(enforcedLast.event, "PAYOUT_COMPLETE");
  assert.equal(enforcedLast.seq, 8);
  assert.equal(enforcedLast.payoutRef, "xfer-demo-require-ref");
  assert.equal(enforcedLast.at, "2026-03-29T09:40:00.000Z");
  assert.equal(requirePayoutRefDefaultTask.id, "DEMO-025");
  assert.equal(requirePayoutRefDefaultTask.state, "PAID");
  assert.equal(requirePayoutRefDefaultTask.history.length, 8);
  const defaultLast =
    requirePayoutRefDefaultTask.history[
      requirePayoutRefDefaultTask.history.length - 1
    ]!;
  assert.equal(defaultLast.event, "PAYOUT_COMPLETE");
  assert.equal(defaultLast.payoutRef, undefined);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: fresh tasks driven here under
  // the same fixed timestamps reproduce every verdict on
  // their own (the script from the requirePayoutRef tests).
  const driveToPayoutPending = (
    id: string,
    opts?: { requirePayoutRef: boolean },
  ): TaskLifecycle => {
    const t = new TaskLifecycle(id, opts);
    for (const [event, actor, at] of [
      ["PUBLISH", "researcher", "2026-04-01T09:00:00.000Z"],
      ["ACCEPT", "contributor", "2026-04-01T09:05:00.000Z"],
      ["START_CAPTURE", "contributor", "2026-04-01T09:10:00.000Z"],
      ["SUBMIT", "contributor", "2026-04-01T09:15:00.000Z"],
      ["BEGIN_REVIEW", "reviewer", "2026-04-01T09:20:00.000Z"],
      ["APPROVE", "reviewer", "2026-04-01T09:25:00.000Z"],
      ["REQUEST_PAYOUT", "contributor", "2026-04-01T09:30:00.000Z"],
    ] as const) {
      t.dispatch(event, { actor, at });
    }
    return t;
  };
  const independentEnforced = driveToPayoutPending("test-rpr-enforced", {
    requirePayoutRef: true,
  });
  assert.throws(
    () =>
      independentEnforced.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        at: "2026-04-01T09:35:00.000Z",
      }),
    /payout reference required: PAYOUT_COMPLETE must carry a non-empty payoutRef when requirePayoutRef is enabled/,
  );
  assert.equal(independentEnforced.state, "PAYOUT_PENDING");
  assert.equal(independentEnforced.history.length, 7);
  independentEnforced.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-01T09:40:00.000Z",
    payoutRef: "xfer-test-rpr",
  });
  assert.equal(independentEnforced.state, "PAID");
  assert.equal(
    independentEnforced.history[independentEnforced.history.length - 1]!
      .payoutRef,
    "xfer-test-rpr",
  );
  const independentDefault = driveToPayoutPending("test-rpr-default");
  independentDefault.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-01T09:35:00.000Z",
  });
  assert.equal(independentDefault.state, "PAID");
  assert.equal(
    independentDefault.history[independentDefault.history.length - 1]!
      .payoutRef,
    undefined,
  );
  // The segment follows the payout webhook freshness
  // window segment and prints its lines verbatim (the
  // dispatch idempotency key segment follows it, and the
  // keyed audit hash chain segment now closes the demo
  // after that).
  const enforcementAt = text.indexOf(
    "Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):",
  );
  assert.ok(
    enforcementAt >
      text.indexOf(
        "Payout webhook freshness window (verifyPayoutWebhook with { maxAgeMs } rejects a validly signed but stale notification):",
      ),
    "payout reference enforcement segment must follow the payout webhook freshness window segment",
  );
  for (const line of [
    "  enforced task DEMO-024 (constructed with requirePayoutRef: true, driven to PAYOUT_PENDING under fixed timestamps): PAYOUT_COMPLETE without a payoutRef -> rejected: \"payout reference required: PAYOUT_COMPLETE must carry a non-empty payoutRef when requirePayoutRef is enabled\"; state after rejection: PAYOUT_PENDING, history entries: 7 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)",
    "  enforced task with the reference: PAYOUT_COMPLETE with payoutRef \"xfer-demo-require-ref\" at 2026-03-29T09:40:00.000Z -> PAID; history last entry: seq 8 PAYOUT_COMPLETE payoutRef=xfer-demo-require-ref (the audit trail now names the transfer the settlement claims)",
    "  default task DEMO-025 (requirePayoutRef unset — the advisory default): PAYOUT_COMPLETE without a payoutRef -> PAID; history last entry carries no payoutRef (backward compatible: enforcement is opt-in, so an unenforced task still settles on the advisory path)",
  ]) {
    assert.ok(text.includes(line), `missing enforcement line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Dispatch idempotency keys (dispatch with { idempotencyKey } makes a retried dispatch a no-op):",
    ) > enforcementAt,
    "dispatch idempotency key segment must follow the payout reference enforcement segment",
  );
});

test("demo payout reference enforcement segment is deterministic: two runs print byte-identical enforcement lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):"),
      ls.indexOf("Payout amount enforcement (requirePayoutAmount: true rejects a PAYOUT_COMPLETE that carries no payoutAmount):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + enforced-rejection / enforced-acceptance /
  // default lines; every value in the segment is a fixed
  // literal (fixed timestamps, a pinned error, a pinned
  // payoutRef), so no normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.requirePayoutRefTask.state, b.requirePayoutRefTask.state);
  assert.deepEqual(a.requirePayoutRefTask.history, b.requirePayoutRefTask.history);
  assert.equal(a.requirePayoutRefError, b.requirePayoutRefError);
  assert.equal(
    a.requirePayoutRefStateAfterReject,
    b.requirePayoutRefStateAfterReject,
  );
  assert.equal(
    a.requirePayoutRefHistoryLengthAfterReject,
    b.requirePayoutRefHistoryLengthAfterReject,
  );
  assert.equal(a.requirePayoutRefPayoutRef, b.requirePayoutRefPayoutRef);
  assert.equal(
    a.requirePayoutRefDefaultTask.state,
    b.requirePayoutRefDefaultTask.state,
  );
  assert.deepEqual(
    a.requirePayoutRefDefaultTask.history,
    b.requirePayoutRefDefaultTask.history,
  );
});

test("demo shows the payout amount enforcement segment in-process: amount-less completion rejected, snapshot keeps the gate, restored task settles with the amount, default stays advisory", async () => {
  const {
    requirePayoutAmountDefaultTask,
    requirePayoutAmountTask,
    requirePayoutAmountError,
    requirePayoutAmountStateAfterReject,
    requirePayoutAmountHistoryLengthAfterReject,
    requirePayoutAmountPayoutAmount,
    requirePayoutAmountRestoredTask,
    requirePayoutAmountRestoredError,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs in src/taskLifecycle.ts and
  // test/requirePayoutAmount.test.ts, never derived from the
  // gate itself.
  assert.equal(requirePayoutAmountDefaultTask.id, "DEMO-104");
  assert.equal(requirePayoutAmountDefaultTask.state, "PAID");
  assert.equal(requirePayoutAmountDefaultTask.history.length, 8);
  const defaultLast =
    requirePayoutAmountDefaultTask.history[
      requirePayoutAmountDefaultTask.history.length - 1
    ]!;
  assert.equal(defaultLast.event, "PAYOUT_COMPLETE");
  assert.equal(defaultLast.seq, 8);
  assert.equal(defaultLast.payoutAmount, undefined);
  assert.equal(defaultLast.at, "2026-04-05T09:35:00.000Z");
  assert.equal(requirePayoutAmountTask.id, "DEMO-105");
  assert.equal(requirePayoutAmountTask.state, "PAYOUT_PENDING");
  assert.equal(requirePayoutAmountTask.history.length, 7);
  assert.equal(
    requirePayoutAmountError,
    "payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled",
  );
  assert.equal(requirePayoutAmountStateAfterReject, "PAYOUT_PENDING");
  assert.equal(requirePayoutAmountHistoryLengthAfterReject, 7);
  assert.equal(requirePayoutAmountPayoutAmount, 250);
  assert.equal(requirePayoutAmountRestoredTask.id, "DEMO-105");
  assert.equal(requirePayoutAmountRestoredTask.state, "PAID");
  assert.equal(requirePayoutAmountRestoredTask.history.length, 8);
  assert.equal(
    requirePayoutAmountRestoredError,
    "payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled",
  );
  const restoredLast =
    requirePayoutAmountRestoredTask.history[
      requirePayoutAmountRestoredTask.history.length - 1
    ]!;
  assert.equal(restoredLast.event, "PAYOUT_COMPLETE");
  assert.equal(restoredLast.seq, 8);
  assert.equal(restoredLast.payoutAmount, 250);
  assert.equal(restoredLast.at, "2026-04-06T09:40:00.000Z");
  // Independent checks built in the test — the demo segment
  // is not self-certifying: fresh tasks driven here under
  // the same fixed timestamps reproduce every verdict on
  // their own (the script from the requirePayoutAmount tests).
  const driveToPayoutPending = (
    id: string,
    opts?: { requirePayoutAmount: boolean },
  ): TaskLifecycle => {
    const t = new TaskLifecycle(id, opts);
    for (const [event, actor, at] of [
      ["PUBLISH", "researcher", "2026-04-07T09:00:00.000Z"],
      ["ACCEPT", "contributor", "2026-04-07T09:05:00.000Z"],
      ["START_CAPTURE", "contributor", "2026-04-07T09:10:00.000Z"],
      ["SUBMIT", "contributor", "2026-04-07T09:15:00.000Z"],
      ["BEGIN_REVIEW", "reviewer", "2026-04-07T09:20:00.000Z"],
      ["APPROVE", "reviewer", "2026-04-07T09:25:00.000Z"],
      ["REQUEST_PAYOUT", "contributor", "2026-04-07T09:30:00.000Z"],
    ] as const) {
      t.dispatch(event, { actor, at });
    }
    return t;
  };
  const independentDefault = driveToPayoutPending("test-rpa-default");
  independentDefault.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-07T09:35:00.000Z",
  });
  assert.equal(independentDefault.state, "PAID");
  assert.equal(
    independentDefault.history[independentDefault.history.length - 1]!
      .payoutAmount,
    undefined,
  );
  const independentEnforced = driveToPayoutPending("test-rpa-enforced", {
    requirePayoutAmount: true,
  });
  assert.throws(
    () =>
      independentEnforced.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        at: "2026-04-07T09:35:00.000Z",
      }),
    /payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled/,
  );
  assert.equal(independentEnforced.state, "PAYOUT_PENDING");
  assert.equal(independentEnforced.history.length, 7);
  const independentRestored = TaskLifecycle.fromJSON(
    JSON.parse(JSON.stringify(independentEnforced.toJSON())) as unknown,
  );
  assert.equal(independentRestored.state, "PAYOUT_PENDING");
  assert.equal(independentRestored.history.length, 7);
  assert.throws(
    () =>
      independentRestored.dispatch("PAYOUT_COMPLETE", {
        actor: "system",
        at: "2026-04-07T09:36:00.000Z",
      }),
    /payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled/,
  );
  assert.equal(independentRestored.history.length, 7);
  independentRestored.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-07T09:40:00.000Z",
    payoutAmount: 250,
  });
  assert.equal(independentRestored.state, "PAID");
  assert.equal(
    independentRestored.history[independentRestored.history.length - 1]!
      .payoutAmount,
    250,
  );
  // The segment follows the payout reference enforcement
  // segment and prints its lines verbatim (the dispatch
  // idempotency key segment follows it).
  const amountAt = text.indexOf(
    "Payout amount enforcement (requirePayoutAmount: true rejects a PAYOUT_COMPLETE that carries no payoutAmount):",
  );
  assert.ok(
    amountAt >
      text.indexOf(
        "Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):",
      ),
    "payout amount enforcement segment must follow the payout reference enforcement segment",
  );
  for (const line of [
    "  default task DEMO-104 (requirePayoutAmount unset — the advisory default): PAYOUT_COMPLETE without a payoutAmount -> PAID; history last entry carries no payoutAmount (backward compatible: enforcement is opt-in, so an unenforced task still settles on the advisory path)",
    "  enforced task DEMO-105 (constructed with requirePayoutAmount: true, driven to PAYOUT_PENDING under fixed timestamps): PAYOUT_COMPLETE without a payoutAmount -> rejected: \"payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled\"; state after rejection: PAYOUT_PENDING, history entries: 7 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)",
    "  snapshot round-trip keeps the gate: toJSON() writes requirePayoutAmount: true, and the restored task's PAYOUT_COMPLETE without a payoutAmount -> rejected: \"payout amount required: PAYOUT_COMPLETE must carry a payoutAmount when requirePayoutAmount is enabled\" (the gate is task configuration persisted in the snapshot, not audit data — a rehydrated task enforces the same rule)",
    "  restored task with the amount: PAYOUT_COMPLETE with payoutAmount 250 at 2026-04-06T09:40:00.000Z -> PAID; history last entry: seq 8 PAYOUT_COMPLETE payoutAmount=250 (the audit trail now records how much the settlement claims)",
  ]) {
    assert.ok(text.includes(line), `missing enforcement line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Dispatch idempotency keys (dispatch with { idempotencyKey } makes a retried dispatch a no-op):",
    ) > amountAt,
    "dispatch idempotency key segment must follow the payout amount enforcement segment",
  );
});

test("demo shows the actor attribution enforcement segment in-process: actor-less dispatch rejected, snapshot keeps the gate, restored task accepts with an actor, default stays advisory", async () => {
  const {
    requireActorDefaultTask,
    requireActorTask,
    requireActorError,
    requireActorStateAfterReject,
    requireActorHistoryLengthAfterReject,
    requireActorRestoredTask,
    requireActorRestoredError,
    requireActorRestoredStateAfterReject,
    requireActorRestoredHistoryLengthAfterReject,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs in src/taskLifecycle.ts and
  // test/requireActor.test.ts, never derived from the
  // gate itself.
  assert.equal(requireActorDefaultTask.id, "DEMO-106");
  assert.equal(requireActorDefaultTask.state, "OPEN");
  assert.equal(requireActorDefaultTask.history.length, 1);
  const defaultLast =
    requireActorDefaultTask.history[
      requireActorDefaultTask.history.length - 1
    ]!;
  assert.equal(defaultLast.event, "PUBLISH");
  assert.equal(defaultLast.seq, 1);
  assert.equal(defaultLast.actor, undefined);
  assert.equal(defaultLast.at, "2026-04-08T09:00:00.000Z");
  assert.equal(requireActorTask.id, "DEMO-107");
  assert.equal(requireActorTask.state, "OPEN");
  assert.equal(requireActorTask.history.length, 1);
  assert.equal(
    requireActorError,
    "actor required: dispatch must carry a non-empty actor when requireActor is enabled",
  );
  assert.equal(requireActorStateAfterReject, "DRAFT");
  assert.equal(requireActorHistoryLengthAfterReject, 0);
  const enforcedLast =
    requireActorTask.history[requireActorTask.history.length - 1]!;
  assert.equal(enforcedLast.event, "PUBLISH");
  assert.equal(enforcedLast.seq, 1);
  assert.equal(enforcedLast.actor, "researcher");
  assert.equal(enforcedLast.at, "2026-04-09T09:01:00.000Z");
  assert.equal(requireActorRestoredTask.id, "DEMO-107");
  assert.equal(requireActorRestoredTask.state, "ACCEPTED");
  assert.equal(requireActorRestoredTask.history.length, 2);
  assert.equal(
    requireActorRestoredError,
    "actor required: dispatch must carry a non-empty actor when requireActor is enabled",
  );
  assert.equal(requireActorRestoredStateAfterReject, "OPEN");
  assert.equal(requireActorRestoredHistoryLengthAfterReject, 1);
  const restoredLast =
    requireActorRestoredTask.history[
      requireActorRestoredTask.history.length - 1
    ]!;
  assert.equal(restoredLast.event, "ACCEPT");
  assert.equal(restoredLast.seq, 2);
  assert.equal(restoredLast.actor, "contributor");
  assert.equal(restoredLast.at, "2026-04-09T09:10:00.000Z");
  // Independent checks built in the test — the demo segment
  // is not self-certifying: fresh tasks driven here under
  // the same fixed timestamps reproduce every verdict on
  // their own (the script from the requireActor tests).
  const independentDefault = new TaskLifecycle("test-ra-default");
  independentDefault.dispatch("PUBLISH", {
    at: "2026-04-10T09:00:00.000Z",
  });
  assert.equal(independentDefault.state, "OPEN");
  assert.equal(
    independentDefault.history[independentDefault.history.length - 1]!.actor,
    undefined,
  );
  const independentEnforced = new TaskLifecycle("test-ra-enforced", {
    requireActor: true,
  });
  assert.throws(
    () =>
      independentEnforced.dispatch("PUBLISH", {
        at: "2026-04-10T09:00:00.000Z",
      }),
    /actor required: dispatch must carry a non-empty actor when requireActor is enabled/,
  );
  assert.equal(independentEnforced.state, "DRAFT");
  assert.equal(independentEnforced.history.length, 0);
  independentEnforced.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-10T09:01:00.000Z",
  });
  assert.equal(independentEnforced.state, "OPEN");
  assert.equal(
    independentEnforced.history[independentEnforced.history.length - 1]!
      .actor,
    "researcher",
  );
  const independentRestored = TaskLifecycle.fromJSON(
    JSON.parse(JSON.stringify(independentEnforced.toJSON())) as unknown,
  );
  assert.equal(independentRestored.state, "OPEN");
  assert.equal(independentRestored.history.length, 1);
  assert.throws(
    () =>
      independentRestored.dispatch("ACCEPT", {
        at: "2026-04-10T09:05:00.000Z",
      }),
    /actor required: dispatch must carry a non-empty actor when requireActor is enabled/,
  );
  assert.equal(independentRestored.state, "OPEN");
  assert.equal(independentRestored.history.length, 1);
  independentRestored.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-04-10T09:10:00.000Z",
  });
  assert.equal(independentRestored.state, "ACCEPTED");
  assert.equal(
    independentRestored.history[independentRestored.history.length - 1]!
      .actor,
    "contributor",
  );
  // The segment follows the payout amount enforcement
  // segment and prints its lines verbatim (the dispatch
  // idempotency key segment follows it).
  const actorAt = text.indexOf(
    "Actor attribution enforcement (requireActor: true rejects a dispatch that carries no actor):",
  );
  assert.ok(
    actorAt >
      text.indexOf(
        "Payout amount enforcement (requirePayoutAmount: true rejects a PAYOUT_COMPLETE that carries no payoutAmount):",
      ),
    "actor attribution enforcement segment must follow the payout amount enforcement segment",
  );
  for (const line of [
    "  default task DEMO-106 (requireActor unset — the advisory default): PUBLISH without an actor -> OPEN; history last entry carries no actor (backward compatible: enforcement is opt-in, so an unenforced task still attributes nothing and dispatches on the advisory path)",
    "  enforced task DEMO-107 (constructed with requireActor: true): PUBLISH without an actor -> rejected: \"actor required: dispatch must carry a non-empty actor when requireActor is enabled\"; state after rejection: DRAFT, history entries: 0 (nothing was appended — the gate is fail-fast, checked before the audit entry is written)",
    "  enforced task with an actor: PUBLISH with actor \"researcher\" at 2026-04-09T09:01:00.000Z -> OPEN; history last entry: seq 1 PUBLISH actor=researcher (the audit trail now names who made the change)",
    "  snapshot round-trip keeps the gate: toJSON() writes requireActor: true, and the restored task's ACCEPT without an actor -> rejected: \"actor required: dispatch must carry a non-empty actor when requireActor is enabled\" (the gate is task configuration persisted in the snapshot, not audit data — a rehydrated task enforces the same rule); ACCEPT with actor \"contributor\" at 2026-04-09T09:10:00.000Z -> ACCEPTED; history last entry: seq 2 ACCEPT actor=contributor",
  ]) {
    assert.ok(text.includes(line), `missing enforcement line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Dispatch idempotency keys (dispatch with { idempotencyKey } makes a retried dispatch a no-op):",
    ) > actorAt,
    "dispatch idempotency key segment must follow the actor attribution enforcement segment",
  );
});

test("demo shows the dispatch idempotency key segment in-process: same-key duplicate no-ops, old key rejects a different event but still dedupes the stale original, failed dispatch consumes no key", async () => {
  const {
    idempotencyTask,
    idempotencyPublishKey,
    idempotencyDuplicateReturn,
    idempotencyHistoryLengthAfterDuplicate,
    idempotencyNotificationEvents,
    idempotencyCrossEventError,
    idempotencyStaleReturn,
    idempotencyHistoryLengthAfterRetries,
    idempotencyRetryTask,
    idempotencyFailedError,
    idempotencyRetryKey,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // DispatchOptions docs in src/taskLifecycle.ts and
  // test/idempotencyKey.test.ts, never derived from the
  // dedupe itself.
  assert.equal(idempotencyTask.id, "DEMO-026");
  assert.equal(idempotencyTask.state, "ACCEPTED");
  assert.equal(idempotencyTask.history.length, 2);
  assert.equal(idempotencyPublishKey, "demo-idem-publish");
  assert.equal(idempotencyDuplicateReturn, "OPEN");
  assert.equal(idempotencyHistoryLengthAfterDuplicate, 1);
  assert.deepEqual(idempotencyNotificationEvents, ["PUBLISH", "ACCEPT"]);
  assert.equal(
    idempotencyCrossEventError,
    'dispatch conflict: idempotency key "demo-idem-publish" was already used for PUBLISH, got START_CAPTURE',
  );
  assert.equal(idempotencyStaleReturn, "ACCEPTED");
  assert.equal(idempotencyHistoryLengthAfterRetries, 2);
  assert.equal(idempotencyTask.history[0]!.event, "PUBLISH");
  assert.equal(idempotencyTask.history[0]!.at, "2026-04-02T09:00:00.000Z");
  assert.equal(idempotencyTask.history[1]!.event, "ACCEPT");
  assert.equal(idempotencyTask.history[1]!.at, "2026-04-02T09:05:00.000Z");
  assert.deepEqual(idempotencyTask.toJSON().idempotencyKeys, [
    "demo-idem-publish",
    "demo-idem-accept",
  ]);
  assert.equal(idempotencyRetryTask.id, "DEMO-027");
  assert.equal(idempotencyRetryTask.state, "ACCEPTED");
  assert.equal(idempotencyRetryTask.history.length, 2);
  assert.equal(idempotencyFailedError, "invalid transition: ACCEPT from DRAFT");
  assert.equal(idempotencyRetryKey, "demo-idem-retry");
  assert.equal(idempotencyRetryTask.history[0]!.event, "PUBLISH");
  assert.equal(idempotencyRetryTask.history[0]!.at, "2026-04-03T09:05:00.000Z");
  assert.equal(idempotencyRetryTask.history[1]!.event, "ACCEPT");
  // Independent checks built in the test — the demo segment
  // is not self-certifying: fresh tasks driven here under
  // fixed timestamps reproduce every verdict on their own
  // (the script from the idempotency key tests).
  const independent = new TaskLifecycle("test-idem-main");
  const seen: string[] = [];
  independent.subscribe((event) => {
    seen.push(event);
  });
  independent.dispatch("PUBLISH", {
    at: "2026-04-05T09:00:00.000Z",
    idempotencyKey: "test-key-1",
  });
  assert.equal(
    independent.dispatch("PUBLISH", {
      at: "2026-04-05T09:01:00.000Z",
      idempotencyKey: "test-key-1",
    }),
    "OPEN",
  );
  assert.equal(independent.history.length, 1);
  independent.dispatch("ACCEPT", {
    at: "2026-04-05T09:05:00.000Z",
    idempotencyKey: "test-key-2",
  });
  // Backlog #1424: the same key under a different event is a
  // conflict now, not a no-op — the key is bound to the PUBLISH it
  // first executed.
  assert.throws(
    () =>
      independent.dispatch("START_CAPTURE", {
        at: "2026-04-05T09:06:00.000Z",
        idempotencyKey: "test-key-1",
      }),
    /dispatch conflict: idempotency key "test-key-1" was already used for PUBLISH, got START_CAPTURE/,
  );
  assert.equal(independent.history.length, 2);
  assert.equal(
    independent.dispatch("PUBLISH", {
      at: "2026-04-05T09:07:00.000Z",
      idempotencyKey: "test-key-1",
    }),
    "ACCEPTED",
    "a known key returns the current state without validating the transition",
  );
  assert.equal(independent.history.length, 2);
  assert.deepEqual(seen, ["PUBLISH", "ACCEPT"]);
  const independentRetry = new TaskLifecycle("test-idem-retry");
  assert.throws(
    () =>
      independentRetry.dispatch("ACCEPT", {
        at: "2026-04-05T09:00:00.000Z",
        idempotencyKey: "test-retry",
      }),
    /invalid transition: ACCEPT from DRAFT/,
  );
  assert.equal(independentRetry.history.length, 0);
  independentRetry.dispatch("PUBLISH", {
    at: "2026-04-05T09:05:00.000Z",
    idempotencyKey: "test-retry",
  });
  assert.equal(independentRetry.state, "OPEN");
  independentRetry.dispatch("ACCEPT", { at: "2026-04-05T09:10:00.000Z" });
  assert.equal(independentRetry.state, "ACCEPTED");
  assert.equal(independentRetry.history.length, 2);
  // The segment follows the payout reference
  // enforcement segment and prints its lines verbatim
  // (the keyed audit hash chain segment now closes the
  // demo after it).
  const idempotencyAt = text.indexOf(
    "Dispatch idempotency keys (dispatch with { idempotencyKey } makes a retried dispatch a no-op):",
  );
  assert.ok(
    idempotencyAt >
      text.indexOf(
        "Payout reference enforcement (requirePayoutRef: true rejects a PAYOUT_COMPLETE that carries no payoutRef):",
      ),
    "dispatch idempotency key segment must follow the payout reference enforcement segment",
  );
  for (const line of [
    "  same key, same event (DEMO-026): PUBLISH with idempotencyKey \"demo-idem-publish\" at 2026-04-02T09:00:00.000Z -> OPEN, history entries: 1; the same PUBLISH under the same key again -> returns OPEN, history entries: 1 (nothing was appended and the listener was not notified again — a redelivered request is answered from the consumed-key set, not re-executed)",
    "  keys are bound to their dispatch (DEMO-026): ACCEPT under a second key -> ACCEPTED, history entries: 2; START_CAPTURE under the old key \"demo-idem-publish\" (a different, would-be legal event) -> rejected: \"dispatch conflict: idempotency key \"demo-idem-publish\" was already used for PUBLISH, got START_CAPTURE\", history entries: 2; the stale PUBLISH under that same old key (now an illegal transition) -> returns ACCEPTED without throwing (the transition is not even validated for a known key replaying the same dispatch — a late retry is safe to replay); listener notifications: [PUBLISH, ACCEPT] (only the two real dispatches ever notified)",
    "  a failed dispatch consumes no key (DEMO-027): ACCEPT from DRAFT with idempotencyKey \"demo-idem-retry\" -> rejected: \"invalid transition: ACCEPT from DRAFT\"; history entries after the failure: 0; the corrected PUBLISH under the same key -> OPEN (the key was still free, so the retry executed instead of deduping)",
    "  no key, no change (DEMO-027): ACCEPT with no idempotencyKey -> ACCEPTED; history entries: 2 (omitting the key preserves the exact pre-idempotency behavior — every keyless dispatch still validates and appends normally)",
  ]) {
    assert.ok(text.includes(line), `missing idempotency line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Keyed audit hash chain (verifyHistoryChain with { auditSecret } verifies an HMAC-chained history only under its secret):",
    ) > idempotencyAt,
    "keyed audit hash chain segment must follow the dispatch idempotency key segment",
  );
});

test("demo dispatch idempotency key segment is deterministic: two runs print byte-identical idempotency lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Dispatch idempotency keys (dispatch with { idempotencyKey } makes a retried dispatch a no-op):"),
      ls.indexOf("Keyed audit hash chain (verifyHistoryChain with { auditSecret } verifies an HMAC-chained history only under its secret):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + same-key / bound-keys / failed-dispatch /
  // no-key lines; every value in the segment is a fixed
  // literal (fixed timestamps, pinned keys, a pinned
  // error), so no normalization is needed.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.idempotencyTask.state, b.idempotencyTask.state);
  assert.deepEqual(a.idempotencyTask.history, b.idempotencyTask.history);
  assert.equal(a.idempotencyPublishKey, b.idempotencyPublishKey);
  assert.equal(a.idempotencyDuplicateReturn, b.idempotencyDuplicateReturn);
  assert.equal(
    a.idempotencyHistoryLengthAfterDuplicate,
    b.idempotencyHistoryLengthAfterDuplicate,
  );
  assert.deepEqual(
    a.idempotencyNotificationEvents,
    b.idempotencyNotificationEvents,
  );
  assert.equal(a.idempotencyCrossEventError, b.idempotencyCrossEventError);
  assert.equal(a.idempotencyStaleReturn, b.idempotencyStaleReturn);
  assert.equal(
    a.idempotencyHistoryLengthAfterRetries,
    b.idempotencyHistoryLengthAfterRetries,
  );
  assert.equal(a.idempotencyRetryTask.state, b.idempotencyRetryTask.state);
  assert.deepEqual(a.idempotencyRetryTask.history, b.idempotencyRetryTask.history);
  assert.equal(a.idempotencyFailedError, b.idempotencyFailedError);
  assert.equal(a.idempotencyRetryKey, b.idempotencyRetryKey);
});

test("demo shows the keyed audit hash chain segment in-process: correct secret verifies, wrong secret and tampered copy and no secret all fail closed", async () => {
  const {
    auditSecretTask,
    auditSecretVerified,
    auditSecretWrongVerified,
    auditSecretTamperedVerified,
    auditSecretUnkeyedVerified,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs in src/taskLifecycle.ts and
  // test/keyedHashChain.test.ts, never derived from the
  // verification itself.
  assert.equal(DEMO_AUDIT_SECRET, "demo-audit-secret");
  assert.equal(DEMO_AUDIT_WRONG_SECRET, "demo-audit-secret-wrong");
  assert.equal(auditSecretTask.id, "DEMO-028");
  assert.equal(auditSecretTask.state, "SUBMITTED");
  assert.equal(auditSecretTask.history.length, 4);
  assert.equal(auditSecretVerified, true);
  assert.equal(auditSecretWrongVerified, false);
  assert.equal(auditSecretTamperedVerified, false);
  assert.equal(auditSecretUnkeyedVerified, false);
  assert.equal(auditSecretTask.history[0]!.prevHash, "GENESIS");
  assert.equal(auditSecretTask.history[0]!.event, "PUBLISH");
  assert.equal(auditSecretTask.history[0]!.at, "2026-04-04T09:00:00.000Z");
  assert.equal(auditSecretTask.history[3]!.event, "SUBMIT");
  assert.equal(auditSecretTask.history[3]!.at, "2026-04-04T09:15:00.000Z");
  for (let i = 1; i < auditSecretTask.history.length; i++) {
    assert.equal(
      auditSecretTask.history[i]!.prevHash,
      auditSecretTask.history[i - 1]!.hash,
    );
  }
  // Independent checks built in the test — the demo segment
  // is not self-certifying: a fresh keyed task driven here
  // under the same fixed timestamps reproduces every
  // verdict on its own (the script from the keyed
  // hash-chain tests).
  const independent = new TaskLifecycle("test-keyed-demo", {
    auditSecret: DEMO_AUDIT_SECRET,
  });
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-04T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-04T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-04T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-04T09:15:00.000Z"],
  ] as const) {
    independent.dispatch(event, { actor, at });
  }
  assert.deepEqual(
    JSON.parse(JSON.stringify(independent.history)),
    JSON.parse(JSON.stringify(auditSecretTask.history)),
  );
  assert.equal(
    verifyHistoryChain(independent.history, {
      auditSecret: DEMO_AUDIT_SECRET,
    }),
    true,
  );
  assert.equal(
    verifyHistoryChain(independent.history, {
      auditSecret: DEMO_AUDIT_WRONG_SECRET,
    }),
    false,
  );
  assert.equal(verifyHistoryChain(independent.history), false);
  const independentTampered = independent.history.map((e) => ({ ...e }));
  independentTampered[2] = { ...independentTampered[2]!, payoutAmount: 999 };
  assert.equal(
    verifyHistoryChain(independentTampered, {
      auditSecret: DEMO_AUDIT_SECRET,
    }),
    false,
  );
  assert.equal(
    verifyHistoryChain(independent.history, {
      auditSecret: DEMO_AUDIT_SECRET,
    }),
    true,
  );
  // The segment follows the dispatch idempotency key
  // segment and prints its lines verbatim (the event-level
  // RBAC segment follows it, and the preseeded idempotency
  // keys segment now closes the demo).
  const auditAt = text.indexOf(
    "Keyed audit hash chain (verifyHistoryChain with { auditSecret } verifies an HMAC-chained history only under its secret):",
  );
  assert.ok(
    auditAt >
      text.indexOf(
        "Dispatch idempotency keys (dispatch with { idempotencyKey } makes a retried dispatch a no-op):",
      ),
    "keyed audit hash chain segment must follow the dispatch idempotency key segment",
  );
  for (const line of [
    "  keyed task DEMO-028 (constructed with auditSecret, driven PUBLISH -> SUBMIT under fixed timestamps): history entries: 4; verifyHistoryChain with the correct secret: true (every link is HMAC-SHA256 keyed by the pinned secret — the secret itself is never printed)",
    "  wrong secret: verifyHistoryChain: false (the same history under a different secret recomputes no link — verification fails closed as false, never a throw)",
    "  tampered copy: middle entry START_CAPTURE gains payoutAmount 999 — verifyHistoryChain with the correct secret: false (tamper detected: the stored HMAC no longer recomputes); original history after the tamper check: verifyHistoryChain: true (detached copy — the keyed task's own history is untouched)",
    "  no secret: verifyHistoryChain without a secret: false (a keyed chain never verifies unkeyed — fail-closed both ways, exactly as an unkeyed chain never verifies under a secret)",
  ]) {
    assert.ok(text.includes(line), `missing keyed audit line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Event-level RBAC (rolePolicy gates covered events to the listed actors):",
    ) > auditAt,
    "event-level RBAC segment must follow the keyed audit hash chain segment",
  );
});

test("demo keyed audit hash chain segment is deterministic: two runs print byte-identical keyed lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Keyed audit hash chain (verifyHistoryChain with { auditSecret } verifies an HMAC-chained history only under its secret):"),
      ls.indexOf("Event-level RBAC (rolePolicy gates covered events to the listed actors):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + correct-secret / wrong-secret / tampered /
  // no-secret lines; every value in the segment is a
  // fixed literal (a pinned secret, fixed timestamps),
  // so no normalization is needed — the hashes themselves
  // are asserted in-process above, not printed here.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.auditSecretTask.state, b.auditSecretTask.state);
  assert.deepEqual(a.auditSecretTask.history, b.auditSecretTask.history);
  assert.equal(a.auditSecretVerified, b.auditSecretVerified);
  assert.equal(a.auditSecretWrongVerified, b.auditSecretWrongVerified);
  assert.equal(a.auditSecretTamperedVerified, b.auditSecretTamperedVerified);
  assert.equal(a.auditSecretUnkeyedVerified, b.auditSecretUnkeyedVerified);
});

test("demo shows the event-level RBAC segment in-process: allowlisted actors advance, wrong or missing actors are rejected without a trace, uncovered events and policy-free tasks are unrestricted", async () => {
  const {
    rolePolicyTask,
    rolePolicy,
    rolePolicyPublishUnauthorizedError,
    rolePolicyPublishMissingActorError,
    rolePolicyStateAfterPublishRejects,
    rolePolicyHistoryLengthAfterPublishRejects,
    rolePolicyArbitrateUnauthorizedError,
    rolePolicyArbitrateMissingActorError,
    rolePolicyStateAfterArbitrateRejects,
    rolePolicyHistoryLengthAfterArbitrateRejects,
    rolePolicyDefaultTask,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs in src/taskLifecycle.ts and
  // test/rbac.test.ts, never derived from the gate itself.
  assert.deepEqual(DEMO_ROLE_POLICY, {
    PUBLISH: ["researcher"],
    ACCEPT: ["contributor"],
    ARBITRATE_APPROVE: ["senior-moderator"],
    ARBITRATE_REJECT: ["senior-moderator"],
  });
  assert.deepEqual(rolePolicy, DEMO_ROLE_POLICY);
  assert.equal(rolePolicyTask.id, "DEMO-029");
  assert.equal(rolePolicyTask.state, "APPROVED");
  assert.equal(rolePolicyTask.history.length, 8);
  assert.equal(
    rolePolicyPublishUnauthorizedError,
    'actor not authorized for PUBLISH: "contributor" is not in [researcher]',
  );
  assert.equal(
    rolePolicyPublishMissingActorError,
    "actor not authorized for PUBLISH: policy requires an actor in [researcher]",
  );
  assert.equal(rolePolicyStateAfterPublishRejects, "DRAFT");
  assert.equal(rolePolicyHistoryLengthAfterPublishRejects, 0);
  assert.equal(
    rolePolicyArbitrateUnauthorizedError,
    'actor not authorized for ARBITRATE_APPROVE: "contributor" is not in [senior-moderator]',
  );
  assert.equal(
    rolePolicyArbitrateMissingActorError,
    "actor not authorized for ARBITRATE_APPROVE: policy requires an actor in [senior-moderator]",
  );
  assert.equal(rolePolicyStateAfterArbitrateRejects, "DISPUTED");
  assert.equal(rolePolicyHistoryLengthAfterArbitrateRejects, 7);
  assert.equal(rolePolicyTask.history[0]!.event, "PUBLISH");
  assert.equal(rolePolicyTask.history[0]!.actor, "researcher");
  assert.equal(rolePolicyTask.history[0]!.at, "2026-04-06T09:00:00.000Z");
  assert.equal(rolePolicyTask.history[2]!.actor, undefined);
  assert.equal(rolePolicyTask.history[7]!.event, "ARBITRATE_APPROVE");
  assert.equal(rolePolicyTask.history[7]!.actor, "senior-moderator");
  assert.equal(rolePolicyTask.history[7]!.at, "2026-04-06T09:40:00.000Z");
  assert.equal(rolePolicyDefaultTask.id, "DEMO-030");
  assert.equal(rolePolicyDefaultTask.state, "APPROVED");
  assert.equal(rolePolicyDefaultTask.history.length, 8);
  assert.equal(rolePolicyDefaultTask.history[7]!.event, "ARBITRATE_APPROVE");
  assert.equal(rolePolicyDefaultTask.history[7]!.actor, undefined);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: fresh tasks driven here under
  // the same policy and fixed timestamps reproduce every
  // verdict on their own (the script from the RBAC tests).
  const independent = new TaskLifecycle("test-rbac-demo", {
    rolePolicy: DEMO_ROLE_POLICY,
  });
  assert.throws(
    () =>
      independent.dispatch("PUBLISH", {
        actor: "contributor",
        at: "2026-04-06T09:00:00.000Z",
      }),
    /actor not authorized for PUBLISH: "contributor" is not in \[researcher\]/,
  );
  assert.throws(
    () => independent.dispatch("PUBLISH", { at: "2026-04-06T09:00:00.000Z" }),
    /actor not authorized for PUBLISH: policy requires an actor in \[researcher\]/,
  );
  assert.equal(independent.state, "DRAFT");
  assert.equal(independent.history.length, 0);
  independent.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-06T09:00:00.000Z",
  });
  independent.dispatch("ACCEPT", {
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
    independent.dispatch(event, { at });
  }
  assert.equal(independent.state, "DISPUTED");
  assert.throws(
    () =>
      independent.dispatch("ARBITRATE_APPROVE", {
        actor: "contributor",
        at: "2026-04-06T09:35:00.000Z",
      }),
    /actor not authorized for ARBITRATE_APPROVE: "contributor" is not in \[senior-moderator\]/,
  );
  assert.equal(independent.history.length, 7);
  independent.dispatch("ARBITRATE_APPROVE", {
    actor: "senior-moderator",
    at: "2026-04-06T09:40:00.000Z",
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(independent.history)),
    JSON.parse(JSON.stringify(rolePolicyTask.history)),
  );
  const independentDefault = new TaskLifecycle("test-rbac-demo-default");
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
    independentDefault.dispatch(event, { at });
  }
  assert.equal(independentDefault.state, "APPROVED");
  // The segment follows the keyed audit hash chain
  // segment and prints its lines verbatim (the preseeded
  // idempotency keys segment now closes the demo after it).
  const rbacAt = text.indexOf(
    "Event-level RBAC (rolePolicy gates covered events to the listed actors):",
  );
  assert.ok(
    rbacAt >
      text.indexOf(
        "Keyed audit hash chain (verifyHistoryChain with { auditSecret } verifies an HMAC-chained history only under its secret):",
      ),
    "event-level RBAC segment must follow the keyed audit hash chain segment",
  );
  for (const line of [
    "  policy task DEMO-029 (constructed with rolePolicy { PUBLISH: [researcher], ACCEPT: [contributor], ARBITRATE_APPROVE: [senior-moderator], ARBITRATE_REJECT: [senior-moderator] }): PUBLISH by researcher at 2026-04-06T09:00:00.000Z -> OPEN; ACCEPT by contributor -> ACCEPTED (the allowlist is an authorization check on the actor name, not identity authentication — a real deployment authenticates its actors itself)",
    "  covered event, wrong or missing actor (DEMO-029): PUBLISH by contributor -> rejected: \"actor not authorized for PUBLISH: \"contributor\" is not in [researcher]\"; PUBLISH with no actor -> rejected: \"actor not authorized for PUBLISH: policy requires an actor in [researcher]\"; state after both rejections: DRAFT, history entries: 0 (a rejected dispatch appends nothing — the check runs before the audit entry is written)",
    "  uncovered events are unrestricted (DEMO-029): START_CAPTURE, SUBMIT, BEGIN_REVIEW, REJECT and DISPUTE with no actor at all -> DISPUTED, history entries: 7 (the policy lists only PUBLISH, ACCEPT and the two arbitration events — every other event skips the check entirely)",
    "  arbitration is moderator-only (DEMO-029): ARBITRATE_APPROVE by contributor -> rejected: \"actor not authorized for ARBITRATE_APPROVE: \"contributor\" is not in [senior-moderator]\"; ARBITRATE_APPROVE with no actor -> rejected: \"actor not authorized for ARBITRATE_APPROVE: policy requires an actor in [senior-moderator]\"; state after both rejections: DISPUTED, history entries: 7; ARBITRATE_APPROVE by senior-moderator -> APPROVED, history entries: 8",
    "  no policy, no check (DEMO-030): a task constructed without rolePolicy is driven to DISPUTED and arbitrated with no actor at all -> APPROVED, history entries: 8 (omitting the policy preserves the exact pre-policy behavior — no event requires an actor anywhere)",
  ]) {
    assert.ok(text.includes(line), `missing RBAC line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Preseeded idempotency keys (idempotencyKeys seeds a task with already-consumed dispatch keys):",
    ) > rbacAt,
    "preseeded idempotency keys segment must follow the event-level RBAC segment",
  );
});

test("demo event-level RBAC segment is deterministic: two runs print byte-identical RBAC lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Event-level RBAC (rolePolicy gates covered events to the listed actors):"),
      ls.indexOf("Preseeded idempotency keys (idempotencyKeys seeds a task with already-consumed dispatch keys):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + policy / covered-rejection / uncovered /
  // arbitration / no-policy lines; every value in the
  // segment is a fixed literal (a pinned policy, fixed
  // timestamps, pinned errors), so no normalization is
  // needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.rolePolicy, b.rolePolicy);
  assert.equal(a.rolePolicyTask.state, b.rolePolicyTask.state);
  assert.deepEqual(a.rolePolicyTask.history, b.rolePolicyTask.history);
  assert.equal(
    a.rolePolicyPublishUnauthorizedError,
    b.rolePolicyPublishUnauthorizedError,
  );
  assert.equal(
    a.rolePolicyPublishMissingActorError,
    b.rolePolicyPublishMissingActorError,
  );
  assert.equal(
    a.rolePolicyStateAfterPublishRejects,
    b.rolePolicyStateAfterPublishRejects,
  );
  assert.equal(
    a.rolePolicyHistoryLengthAfterPublishRejects,
    b.rolePolicyHistoryLengthAfterPublishRejects,
  );
  assert.equal(
    a.rolePolicyArbitrateUnauthorizedError,
    b.rolePolicyArbitrateUnauthorizedError,
  );
  assert.equal(
    a.rolePolicyArbitrateMissingActorError,
    b.rolePolicyArbitrateMissingActorError,
  );
  assert.equal(
    a.rolePolicyStateAfterArbitrateRejects,
    b.rolePolicyStateAfterArbitrateRejects,
  );
  assert.equal(
    a.rolePolicyHistoryLengthAfterArbitrateRejects,
    b.rolePolicyHistoryLengthAfterArbitrateRejects,
  );
  assert.equal(a.rolePolicyDefaultTask.state, b.rolePolicyDefaultTask.state);
  assert.deepEqual(
    a.rolePolicyDefaultTask.history,
    b.rolePolicyDefaultTask.history,
  );
});

test("demo shows the preseeded idempotency keys segment in-process: seeded keys dedupe and no-op, fresh keys advance and are consumed, an empty seed is rejected, and a seed-free task is unchanged", async () => {
  const {
    seededIdempotencyTask,
    seededIdempotencyKeys,
    seededIdempotencySnapshotKeysAfterSeed,
    seededIdempotencyNoopReturn,
    seededIdempotencyStateAfterNoop,
    seededIdempotencyHistoryLengthAfterNoop,
    seededIdempotencyNotificationCountAfterNoop,
    seededIdempotencyNotificationEvents,
    seededIdempotencySnapshotKeysAfterFreshKeys,
    seededIdempotencyEmptySeedError,
    seededIdempotencyDefaultTask,
    seededIdempotencyDefaultSnapshotKeys,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // TaskLifecycleOptions docs in src/taskLifecycle.ts and
  // test/idempotencyKeySnapshot.test.ts, never derived from
  // the seeding itself.
  assert.deepEqual(DEMO_SEEDED_IDEMPOTENCY_KEYS, [
    "demo-seed-publish",
    "demo-seed-accept",
  ]);
  assert.deepEqual(seededIdempotencyKeys, DEMO_SEEDED_IDEMPOTENCY_KEYS);
  assert.equal(seededIdempotencyTask.id, "DEMO-031");
  assert.deepEqual(seededIdempotencySnapshotKeysAfterSeed, [
    "demo-seed-publish",
    "demo-seed-accept",
  ]);
  assert.equal(seededIdempotencyNoopReturn, "DRAFT");
  assert.equal(seededIdempotencyStateAfterNoop, "DRAFT");
  assert.equal(seededIdempotencyHistoryLengthAfterNoop, 0);
  assert.equal(seededIdempotencyNotificationCountAfterNoop, 0);
  assert.equal(seededIdempotencyTask.state, "ACCEPTED");
  assert.equal(seededIdempotencyTask.history.length, 2);
  assert.equal(seededIdempotencyTask.history[0]!.event, "PUBLISH");
  assert.equal(seededIdempotencyTask.history[0]!.at, "2026-04-07T09:05:00.000Z");
  assert.equal(seededIdempotencyTask.history[1]!.event, "ACCEPT");
  assert.equal(seededIdempotencyTask.history[1]!.at, "2026-04-07T09:10:00.000Z");
  assert.deepEqual(seededIdempotencyNotificationEvents, ["PUBLISH", "ACCEPT"]);
  assert.deepEqual(seededIdempotencySnapshotKeysAfterFreshKeys, [
    "demo-seed-publish",
    "demo-seed-accept",
    "demo-fresh-publish",
    "demo-fresh-accept",
  ]);
  assert.deepEqual(seededIdempotencyTask.toJSON().idempotencyKeys, [
    "demo-seed-publish",
    "demo-seed-accept",
    "demo-fresh-publish",
    "demo-fresh-accept",
  ]);
  assert.equal(
    seededIdempotencyEmptySeedError,
    'invalid option: idempotencyKeys entries must be non-empty strings, got ""',
  );
  assert.equal(seededIdempotencyDefaultTask.id, "DEMO-032");
  assert.equal(seededIdempotencyDefaultTask.state, "OPEN");
  assert.equal(seededIdempotencyDefaultTask.history.length, 1);
  assert.equal(seededIdempotencyDefaultSnapshotKeys, undefined);
  assert.equal(seededIdempotencyDefaultTask.toJSON().idempotencyKeys, undefined);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: fresh tasks driven here with the
  // same seed and fixed timestamps reproduce every verdict
  // on their own (the script from the snapshot tests).
  const independent = new TaskLifecycle("test-seeded-demo", {
    idempotencyKeys: [
      "demo-seed-publish",
      "demo-seed-publish",
      "demo-seed-accept",
    ],
  });
  assert.deepEqual(independent.toJSON().idempotencyKeys, [
    "demo-seed-publish",
    "demo-seed-accept",
  ]);
  assert.equal(
    independent.dispatch("ACCEPT", {
      actor: "contributor",
      at: "2026-04-07T09:00:00.000Z",
      idempotencyKey: "demo-seed-accept",
    }),
    "DRAFT",
  );
  assert.equal(independent.state, "DRAFT");
  assert.equal(independent.history.length, 0);
  independent.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-07T09:05:00.000Z",
    idempotencyKey: "demo-fresh-publish",
  });
  independent.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-04-07T09:10:00.000Z",
    idempotencyKey: "demo-fresh-accept",
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(independent.history)),
    JSON.parse(JSON.stringify(seededIdempotencyTask.history)),
  );
  assert.throws(
    () =>
      new TaskLifecycle("test-seeded-demo-empty", { idempotencyKeys: [""] }),
    /invalid option: idempotencyKeys entries must be non-empty strings, got ""/,
  );
  const independentDefault = new TaskLifecycle("test-seeded-demo-default");
  independentDefault.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-04-07T09:00:00.000Z",
  });
  assert.equal(independentDefault.state, "OPEN");
  assert.equal(independentDefault.toJSON().idempotencyKeys, undefined);
  // The segment follows the event-level RBAC segment
  // and prints its lines verbatim (the payout webhook
  // timeout segment now closes the demo after it).
  const seededAt = text.indexOf(
    "Preseeded idempotency keys (idempotencyKeys seeds a task with already-consumed dispatch keys):",
  );
  assert.ok(
    seededAt >
      text.indexOf(
        "Event-level RBAC (rolePolicy gates covered events to the listed actors):",
      ),
    "preseeded idempotency keys segment must follow the event-level RBAC segment",
  );
  for (const line of [
    `  seeded task DEMO-031 (constructed with idempotencyKeys ["demo-seed-publish", "demo-seed-publish", "demo-seed-accept"]): duplicate seed entries are deduped, first occurrence wins — snapshot idempotencyKeys: ["demo-seed-publish","demo-seed-accept"] (the re-attachment path for fromHistory(), whose audit log cannot carry the key set — keys are dispatch configuration, not audit data)`,
    `  seeded key, illegal event (DEMO-031): ACCEPT with idempotencyKey "demo-seed-accept" from DRAFT (no ACCEPT edge leaves DRAFT) -> returns DRAFT; state after: DRAFT, history entries: 0, listener notifications: 0 (a consumed key is a complete no-op — the transition is not even validated, nothing is appended, no listener is notified)`,
    `  same event, fresh keys (DEMO-031): PUBLISH with idempotencyKey "demo-fresh-publish" -> OPEN; ACCEPT with idempotencyKey "demo-fresh-accept" -> ACCEPTED, history entries: 2; snapshot idempotencyKeys after both: ["demo-seed-publish","demo-seed-accept","demo-fresh-publish","demo-fresh-accept"] (each fresh key is consumed by its successful dispatch — a later retry under either is a no-op)`,
    `  invalid seed (construction): idempotencyKeys [""] -> rejected: "invalid option: idempotencyKeys entries must be non-empty strings, got """ (every seed must be a non-empty string — the same bar dispatch applies to a single key, checked at construction before any task exists)`,
    `  no seed, no change (DEMO-032): a task constructed without idempotencyKeys dispatches PUBLISH with no key at all -> OPEN, history entries: 1; snapshot idempotencyKeys: undefined (omitting the seed preserves the exact pre-seeding behavior — the snapshot omits the field while the key set is empty)`,
  ]) {
    assert.ok(text.includes(line), `missing seeded idempotency line: ${line}`);
  }
  assert.equal(
    lines[
      lines.indexOf(
        "Payout webhook timeout (deliverPayoutWebhook enforces a per-attempt timeoutMs, injected hanging fetch — no real network):",
      ) - 2
    ],
    `  no seed, no change (DEMO-032): a task constructed without idempotencyKeys dispatches PUBLISH with no key at all -> OPEN, history entries: 1; snapshot idempotencyKeys: undefined (omitting the seed preserves the exact pre-seeding behavior — the snapshot omits the field while the key set is empty)`,
  );
});

test("demo preseeded idempotency keys segment is deterministic: two runs print byte-identical seeded lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Preseeded idempotency keys (idempotencyKeys seeds a task with already-consumed dispatch keys):"),
      ls.indexOf("Payout webhook timeout (deliverPayoutWebhook enforces a per-attempt timeoutMs, injected hanging fetch — no real network):") - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + seeded / no-op / fresh-key / invalid-seed /
  // no-seed lines; every value in the segment is a fixed
  // literal (pinned keys, fixed timestamps, a pinned
  // error), so no normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.seededIdempotencyKeys, b.seededIdempotencyKeys);
  assert.equal(a.seededIdempotencyTask.state, b.seededIdempotencyTask.state);
  assert.deepEqual(a.seededIdempotencyTask.history, b.seededIdempotencyTask.history);
  assert.deepEqual(
    a.seededIdempotencySnapshotKeysAfterSeed,
    b.seededIdempotencySnapshotKeysAfterSeed,
  );
  assert.equal(a.seededIdempotencyNoopReturn, b.seededIdempotencyNoopReturn);
  assert.equal(a.seededIdempotencyStateAfterNoop, b.seededIdempotencyStateAfterNoop);
  assert.equal(
    a.seededIdempotencyHistoryLengthAfterNoop,
    b.seededIdempotencyHistoryLengthAfterNoop,
  );
  assert.equal(
    a.seededIdempotencyNotificationCountAfterNoop,
    b.seededIdempotencyNotificationCountAfterNoop,
  );
  assert.deepEqual(
    a.seededIdempotencyNotificationEvents,
    b.seededIdempotencyNotificationEvents,
  );
  assert.deepEqual(
    a.seededIdempotencySnapshotKeysAfterFreshKeys,
    b.seededIdempotencySnapshotKeysAfterFreshKeys,
  );
  assert.equal(a.seededIdempotencyEmptySeedError, b.seededIdempotencyEmptySeedError);
  assert.equal(a.seededIdempotencyDefaultTask.state, b.seededIdempotencyDefaultTask.state);
  assert.deepEqual(
    a.seededIdempotencyDefaultTask.history,
    b.seededIdempotencyDefaultTask.history,
  );
  assert.equal(
    a.seededIdempotencyDefaultSnapshotKeys,
    b.seededIdempotencyDefaultSnapshotKeys,
  );
});

test("demo shows the payout webhook timeout segment in-process: a hanging fetch is reported as timed out, an invalid timeout throws with zero fetches, and a loose timeout succeeds unchanged", async () => {
  const {
    webhook,
    timeoutDeliveryEndpoint,
    timeoutDeliveryTimeoutMs,
    timeoutDeliveryResult,
    timeoutDeliveryFetchCalls,
    timeoutDeliveryInvalidError,
    timeoutDeliveryInvalidFetchCalls,
    timeoutDeliveryLooseResult,
    timeoutDeliveryLooseFetchCalls,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // DeliverPayoutWebhookOptions docs in
  // src/settlementWebhook.ts and
  // test/payoutWebhookDelivery.test.ts, never derived from
  // the demo's own delivery calls.
  assert.equal(
    timeoutDeliveryEndpoint,
    "https://payouts.example.com/hooks/payout",
  );
  assert.equal(timeoutDeliveryTimeoutMs, 50);
  assert.deepEqual(timeoutDeliveryResult, {
    ok: false,
    attempts: 1,
    error: "webhook delivery timed out after 50ms",
  });
  assert.equal(timeoutDeliveryFetchCalls, 1);
  assert.equal(
    timeoutDeliveryInvalidError,
    "cannot deliver payout webhook: timeoutMs must be a positive number, got 0",
  );
  assert.equal(timeoutDeliveryInvalidFetchCalls, 0);
  assert.deepEqual(timeoutDeliveryLooseResult, {
    ok: true,
    attempts: 1,
    status: 200,
  });
  assert.equal(timeoutDeliveryLooseFetchCalls, 1);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: the same three deliveries are
  // driven here with fresh counting fetches (the script
  // from the delivery tests). The hanging fetch only
  // settles when its abort signal fires, exactly like the
  // real fetch; no elapsed duration is asserted anywhere —
  // the pinned 50 ms timeout is the behaviour under test
  // itself.
  let independentHangCalls = 0;
  const independentHangResult = await deliverPayoutWebhook(
    timeoutDeliveryEndpoint,
    webhook,
    {
      fetchImpl: (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          independentHangCalls += 1;
          init.signal?.addEventListener(
            "abort",
            () => reject(new Error("The operation was aborted")),
            { once: true },
          );
        }),
      timeoutMs: 50,
      maxAttempts: 1,
    },
  );
  assert.deepEqual(independentHangResult, {
    ok: false,
    attempts: 1,
    error: "webhook delivery timed out after 50ms",
  });
  assert.equal(independentHangCalls, 1);
  let independentInvalidCalls = 0;
  await assert.rejects(
    () =>
      deliverPayoutWebhook(timeoutDeliveryEndpoint, webhook, {
        fetchImpl: async () => {
          independentInvalidCalls += 1;
          return new Response("{}", { status: 200 });
        },
        timeoutMs: 0,
      }),
    /cannot deliver payout webhook: timeoutMs must be a positive number, got 0/,
  );
  assert.equal(independentInvalidCalls, 0);
  let independentLooseCalls = 0;
  const independentLooseResult = await deliverPayoutWebhook(
    timeoutDeliveryEndpoint,
    webhook,
    {
      fetchImpl: async () => {
        independentLooseCalls += 1;
        return new Response("{}", { status: 200 });
      },
      timeoutMs: 5000,
    },
  );
  assert.deepEqual(independentLooseResult, {
    ok: true,
    attempts: 1,
    status: 200,
  });
  assert.equal(independentLooseCalls, 1);
  // The segment follows the preseeded idempotency keys
  // segment and prints its lines verbatim; its
  // loose-timeout line closes the segment (the fan-out
  // timeout override segment now closes the demo).
  const timeoutAt = text.indexOf(
    "Payout webhook timeout (deliverPayoutWebhook enforces a per-attempt timeoutMs, injected hanging fetch — no real network):",
  );
  assert.ok(
    timeoutAt >
      text.indexOf(
        "Preseeded idempotency keys (idempotencyKeys seeds a task with already-consumed dispatch keys):",
      ),
    "payout webhook timeout segment must follow the preseeded idempotency keys segment",
  );
  for (const line of [
    `  endpoint: https://payouts.example.com/hooks/payout (the main task's signed payout webhook, delivered on its own — no fan-out)`,
    `  hanging receiver, pinned timeout: timeoutMs 50 with maxAttempts 1; the injected fetch never answers on its own and only settles when the per-attempt abort fires -> delivery ok=false attempts=1 error="webhook delivery timed out after 50ms"; fetch calls: 1 (the timeout is reported in the result, never thrown — the 50 ms wait is the behaviour under test itself, at its pinned short length, and no elapsed duration is asserted)`,
    `  invalid timeout (configuration): timeoutMs 0 -> rejected: "cannot deliver payout webhook: timeoutMs must be a positive number, got 0"; fetch calls: 0 (an invalid timeout is a caller bug, so it throws before any request is made — a delivery outcome, by contrast, is only ever reported)`,
    `  loose timeout, immediate answer: timeoutMs 5000 and the endpoint answers 200 at once -> delivery ok=true attempts=1 status=200; fetch calls: 1 (a generous deadline changes nothing when the receiver is fast — the success shape is exactly the untimed one)`,
  ]) {
    assert.ok(text.includes(line), `missing timeout line: ${line}`);
  }
  assert.equal(
    lines[
      lines.indexOf(
        "Payout webhook timeout (deliverPayoutWebhook enforces a per-attempt timeoutMs, injected hanging fetch — no real network):",
      ) + 4
    ],
    `  loose timeout, immediate answer: timeoutMs 5000 and the endpoint answers 200 at once -> delivery ok=true attempts=1 status=200; fetch calls: 1 (a generous deadline changes nothing when the receiver is fast — the success shape is exactly the untimed one)`,
  );
});

test("demo payout webhook timeout segment is deterministic: two runs print byte-identical timeout lines", async () => {
  const segment = (ls: string[]) => {
    const at = ls.indexOf("Payout webhook timeout (deliverPayoutWebhook enforces a per-attempt timeoutMs, injected hanging fetch — no real network):");
    return ls.slice(at, at + 5);
  };
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + endpoint / hanging / invalid / loose lines;
  // every value in the segment is a pinned literal (the
  // pinned 50 ms timeout, the pinned error texts, the
  // fetch counts), so no normalization is needed — the
  // only real wait is the pinned 50 ms timeout itself,
  // whose duration is never printed.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.timeoutDeliveryEndpoint, b.timeoutDeliveryEndpoint);
  assert.equal(a.timeoutDeliveryTimeoutMs, b.timeoutDeliveryTimeoutMs);
  assert.deepEqual(a.timeoutDeliveryResult, b.timeoutDeliveryResult);
  assert.equal(a.timeoutDeliveryFetchCalls, b.timeoutDeliveryFetchCalls);
  assert.equal(a.timeoutDeliveryInvalidError, b.timeoutDeliveryInvalidError);
  assert.equal(
    a.timeoutDeliveryInvalidFetchCalls,
    b.timeoutDeliveryInvalidFetchCalls,
  );
  assert.deepEqual(a.timeoutDeliveryLooseResult, b.timeoutDeliveryLooseResult);
  assert.equal(
    a.timeoutDeliveryLooseFetchCalls,
    b.timeoutDeliveryLooseFetchCalls,
  );
});

test("demo shows the payout webhook fan-out timeout override segment in-process: a per-endpoint override times out alone, an invalid override fails only its endpoint, and no override is unchanged", async () => {
  const {
    task,
    fanoutTimeoutCallTimeoutMs,
    fanoutTimeoutOverrideMs,
    fanoutTimeoutResult,
    fanoutTimeoutHangFetchCalls,
    fanoutTimeoutFastFetchCalls,
    fanoutTimeoutInvalidResult,
    fanoutTimeoutInvalidFetchCalls,
    fanoutTimeoutPlainResult,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // PayoutWebhookEndpoint docs in src/settlementWebhook.ts
  // and test/payoutWebhookFanout.test.ts, never derived
  // from the demo's own fan-out calls.
  assert.equal(fanoutTimeoutCallTimeoutMs, 5000);
  assert.equal(fanoutTimeoutOverrideMs, 50);
  assert.deepEqual(fanoutTimeoutResult, {
    results: [
      { ok: true, attempts: 1, status: 200 },
      { ok: false, attempts: 3, error: "webhook delivery timed out after 50ms" },
      { ok: true, attempts: 1, status: 200 },
    ],
    delivered: 2,
    failed: 1,
    deadlineExceeded: false,
  });
  assert.equal(fanoutTimeoutHangFetchCalls, 3);
  assert.equal(fanoutTimeoutFastFetchCalls, 2);
  assert.deepEqual(fanoutTimeoutInvalidResult, {
    results: [
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
      {
        ok: false,
        attempts: 0,
        error:
          "cannot deliver payout webhook: timeoutMs must be a positive number, got 0",
      },
    ],
    delivered: 2,
    failed: 1,
    deadlineExceeded: false,
  });
  assert.equal(fanoutTimeoutInvalidFetchCalls, 0);
  assert.deepEqual(fanoutTimeoutPlainResult, {
    results: [
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
    ],
    delivered: 3,
    failed: 0,
    deadlineExceeded: false,
  });
  // Independent checks built in the test — the demo segment
  // is not self-certifying: the same three fan-outs are
  // driven here with fresh counting fetches. The hanging
  // fetch only settles when its abort signal fires, exactly
  // like the real fetch; no elapsed duration is asserted
  // anywhere — the pinned 50 ms timeout is the behaviour
  // under test itself.
  const NOW = new Date("2026-03-21T09:00:00.000Z");
  const EVENT_ID = "evt_demo_fanout_timeout_001";
  const endpoints = [
    { url: "https://billing.example.com/hooks/payout", secret: "test-secret-billing" },
    { url: "https://slow.example.com/hooks/payout", secret: "test-secret-slow" },
    { url: "https://notifications.example.com/hooks/payout", secret: "test-secret-notifications" },
  ];
  let independentHangCalls = 0;
  const independentOverride = await deliverPayoutWebhookToMany(
    task,
    endpoints.map((ep) =>
      ep.url === endpoints[1]!.url
        ? {
            ...ep,
            timeoutMs: 50,
            fetchImpl: ((_url: string, init: RequestInit) =>
              new Promise<Response>((_resolve, reject) => {
                independentHangCalls += 1;
                init.signal?.addEventListener(
                  "abort",
                  () => reject(new Error("The operation was aborted")),
                  { once: true },
                );
              })) as (
              url: string,
              init: RequestInit,
            ) => Promise<Response>,
          }
        : ep,
    ),
    {
      fetchImpl: async () => new Response("{}", { status: 200 }),
      sleepImpl: async () => {},
      backoffMs: 0,
      timeoutMs: 5000,
      now: NOW,
      eventId: EVENT_ID,
    },
  );
  assert.deepEqual(independentOverride, fanoutTimeoutResult);
  assert.equal(independentHangCalls, 3);
  const independentInvalidCalls = new Map<string, number>();
  const independentInvalid = await deliverPayoutWebhookToMany(
    task,
    endpoints.map((ep) =>
      ep.url === endpoints[2]!.url ? { ...ep, timeoutMs: 0 } : ep,
    ),
    {
      fetchImpl: async (url: string) => {
        independentInvalidCalls.set(
          url,
          (independentInvalidCalls.get(url) ?? 0) + 1,
        );
        return new Response("{}", { status: 200 });
      },
      sleepImpl: async () => {},
      backoffMs: 0,
      timeoutMs: 5000,
      now: NOW,
      eventId: EVENT_ID,
    },
  );
  assert.deepEqual(independentInvalid, fanoutTimeoutInvalidResult);
  assert.equal(independentInvalidCalls.get(endpoints[2]!.url) ?? 0, 0);
  assert.equal(independentInvalidCalls.get(endpoints[0]!.url), 1);
  assert.equal(independentInvalidCalls.get(endpoints[1]!.url), 1);
  const independentPlain = await deliverPayoutWebhookToMany(task, endpoints, {
    fetchImpl: async () => new Response("{}", { status: 200 }),
    sleepImpl: async () => {},
    backoffMs: 0,
    now: NOW,
    eventId: EVENT_ID,
  });
  assert.deepEqual(independentPlain, fanoutTimeoutPlainResult);
  // The segment follows the payout webhook timeout
  // segment and prints its lines verbatim, and the
  // dispatch expectedSeq segment follows it.
  const fanoutTimeoutAt = text.indexOf(
    "Payout webhook fan-out timeout overrides (deliverPayoutWebhookToMany resolves timeoutMs per endpoint — endpoint.timeoutMs ?? call-level timeoutMs, injected fetches — no real network):",
  );
  assert.ok(
    fanoutTimeoutAt >
      text.indexOf(
        "Payout webhook timeout (deliverPayoutWebhook enforces a per-attempt timeoutMs, injected hanging fetch — no real network):",
      ),
    "fan-out timeout override segment must follow the payout webhook timeout segment",
  );
  for (const line of [
    `  shared eventId: evt_demo_fanout_timeout_001, shared at: 2026-03-21T09:00:00.000Z (one logical event for all three endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)`,
    `  pinned override, hanging receiver (slow, https://slow.example.com/hooks/payout): per-endpoint timeoutMs 50 overrides the call-level 5000; the endpoint's own injected fetch never answers on its own and only settles when the per-attempt abort fires -> ok=false attempts=3 error="webhook delivery timed out after 50ms"; fetch calls: 3 (a timeout is a retryable failure, so the endpoint burns all 3 attempts at 50 ms each — the waits are the behaviour under test itself, at their pinned short length, and no elapsed duration is asserted)`,
    `  no override, same call (billing + notifications): neither endpoint pins timeoutMs, so the call-level 5000 applies and both answer 200 at once -> billing ok=true attempts=1 status=200, notifications ok=true attempts=1 status=200; fan-out: 2 delivered, 1 failed — results stay in input order (billing, slow, notifications) and the timed-out endpoint did not block the others`,
    `  invalid override, isolated failure (notifications): per-endpoint timeoutMs 0 -> its result is exactly { ok: false, attempts: 0, error: "cannot deliver payout webhook: timeoutMs must be a positive number, got 0" }; fetch calls to that endpoint: 0; billing and slow (answering 200 at once in this call) are unchanged at ok=true attempts=1 status=200 — a bad per-endpoint override is reported for its own endpoint only, where the same value at call level would throw for the whole call before any request`,
    `  no overrides anywhere: no endpoint pins timeoutMs and the call sets none either (the 5000 ms default applies) -> all three endpoints ok=true attempts=1 status=200; fan-out: 3 delivered, 0 failed (omitting the override preserves the exact pre-override fan-out behaviour)`,
  ]) {
    assert.ok(text.includes(line), `missing fan-out timeout line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):",
    ) > fanoutTimeoutAt,
    "expectedSeq segment must follow the fan-out timeout override segment",
  );
});

test("demo payout webhook fan-out timeout override segment is deterministic: two runs print byte-identical fan-out timeout lines", async () => {
  const segment = (ls: string[]) => {
    const start = ls.indexOf("Payout webhook fan-out timeout overrides (deliverPayoutWebhookToMany resolves timeoutMs per endpoint — endpoint.timeoutMs ?? call-level timeoutMs, injected fetches — no real network):");
    return ls.slice(start, start + 6);
  };
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + shared / override / no-override / invalid /
  // plain lines; every value in the segment is a pinned
  // literal (the pinned 50 ms override, the pinned error
  // texts, the fetch counts), so no normalization is
  // needed — the only real waits are the pinned 50 ms
  // timeouts themselves, whose durations are never
  // printed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.fanoutTimeoutCallTimeoutMs, b.fanoutTimeoutCallTimeoutMs);
  assert.equal(a.fanoutTimeoutOverrideMs, b.fanoutTimeoutOverrideMs);
  assert.deepEqual(a.fanoutTimeoutResult, b.fanoutTimeoutResult);
  assert.equal(a.fanoutTimeoutHangFetchCalls, b.fanoutTimeoutHangFetchCalls);
  assert.equal(a.fanoutTimeoutFastFetchCalls, b.fanoutTimeoutFastFetchCalls);
  assert.deepEqual(a.fanoutTimeoutInvalidResult, b.fanoutTimeoutInvalidResult);
  assert.equal(
    a.fanoutTimeoutInvalidFetchCalls,
    b.fanoutTimeoutInvalidFetchCalls,
  );
  assert.deepEqual(a.fanoutTimeoutPlainResult, b.fanoutTimeoutPlainResult);
});

test("demo shows the payout webhook fan-out limits segment in-process: an over-cap fan-out throws before any request, and a deadline stops only the hanging endpoint", async () => {
  const {
    task,
    fanoutLimitsMaxEndpoints,
    fanoutLimitsOverallDeadlineMs,
    fanoutLimitsOverCapError,
    fanoutLimitsOverCapFetchCalls,
    fanoutLimitsDeadlineResult,
    fanoutLimitsDeadlineFetchCalls,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from
  // the DeliverPayoutWebhookToManyOptions docs in
  // src/settlementWebhook.ts and
  // test/payoutWebhookFanoutLimits.test.ts, never
  // derived from the demo's own fan-out calls.
  assert.equal(fanoutLimitsMaxEndpoints, 2);
  assert.equal(fanoutLimitsOverallDeadlineMs, 50);
  assert.equal(
    fanoutLimitsOverCapError,
    "cannot deliver payout webhook to many endpoints: 3 endpoints exceed maxEndpoints 2",
  );
  assert.equal(fanoutLimitsOverCapFetchCalls, 0);
  assert.deepEqual(fanoutLimitsDeadlineResult, {
    results: [
      { ok: true, attempts: 1, status: 200 },
      {
        ok: false,
        attempts: 1,
        error:
          "payout webhook delivery timed out: overall deadline of 50ms exceeded",
        // Per-endpoint deadline flag (backlog #1515): the stopped
        // endpoint carries `deadlineExceeded: true` on its own result.
        deadlineExceeded: true,
      },
      { ok: true, attempts: 1, status: 200 },
    ],
    delivered: 2,
    failed: 1,
    deadlineExceeded: true,
  });
  assert.equal(fanoutLimitsDeadlineFetchCalls, 3);
  // Independent checks built in the test — the demo
  // segment is not self-certifying: the same two
  // fan-outs are driven here with fresh counting
  // fetches. The hanging fetch only settles when its
  // abort signal fires, exactly like the real fetch;
  // no elapsed duration is asserted anywhere — the
  // pinned 50 ms deadline is the behaviour under test
  // itself.
  const NOW = new Date("2026-03-22T09:00:00.000Z");
  const EVENT_ID = "evt_demo_fanout_limits_001";
  const endpoints = [
    { url: "https://billing.example.com/hooks/payout", secret: "test-secret-billing" },
    { url: "https://risk.example.com/hooks/payout", secret: "test-secret-risk" },
    { url: "https://notifications.example.com/hooks/payout", secret: "test-secret-notifications" },
  ];
  let independentOverCapCalls = 0;
  await assert.rejects(
    () =>
      deliverPayoutWebhookToMany(
        task,
        endpoints,
        {
          fetchImpl: (async () => {
            independentOverCapCalls += 1;
            return new Response("{}", { status: 200 });
          }) as never,
          sleepImpl: async () => {},
          backoffMs: 0,
          maxEndpoints: 2,
          now: NOW,
          eventId: EVENT_ID,
        },
      ),
    /3 endpoints exceed maxEndpoints 2/,
  );
  assert.equal(independentOverCapCalls, 0);
  let independentDeadlineCalls = 0;
  const independentDeadline = await deliverPayoutWebhookToMany(
    task,
    endpoints.map((ep) =>
      ep.url === endpoints[1]!.url
        ? {
            url: ep.url,
            secret: ep.secret,
            fetchImpl: ((_url: string, init: RequestInit) =>
              new Promise<Response>((_resolve, reject) => {
                independentDeadlineCalls += 1;
                init.signal?.addEventListener(
                  "abort",
                  () => reject(new Error("The operation was aborted")),
                  { once: true },
                );
              })) as never,
          }
        : { url: ep.url, secret: ep.secret },
    ),
    {
      fetchImpl: (async () => {
        independentDeadlineCalls += 1;
        return new Response("{}", { status: 200 });
      }) as never,
      sleepImpl: async () => {},
      backoffMs: 0,
      overallDeadlineMs: 50,
      now: NOW,
      eventId: EVENT_ID,
    },
  );
  assert.deepEqual(independentDeadline, fanoutLimitsDeadlineResult);
  assert.equal(independentDeadlineCalls, 3);
  // The segment follows the fan-out timeout override
  // segment and prints its lines verbatim, and the
  // dispatch expectedSeq segment follows it.
  const fanoutLimitsAt = text.indexOf(
    "Payout webhook fan-out limits (deliverPayoutWebhookToMany maxEndpoints / overallDeadlineMs guards — injected fetches, no real network):",
  );
  assert.ok(
    fanoutLimitsAt >
      text.indexOf(
        "Payout webhook fan-out timeout overrides (deliverPayoutWebhookToMany resolves timeoutMs per endpoint — endpoint.timeoutMs ?? call-level timeoutMs, injected fetches — no real network):",
      ),
    "fan-out limits segment must follow the fan-out timeout override segment",
  );
  for (const line of [
    `  shared eventId: evt_demo_fanout_limits_001, shared at: 2026-03-22T09:00:00.000Z (one logical event for all three endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)`,
    `  over-cap, fail-fast (maxEndpoints 2 for 3 endpoints): the call throws before any request -> error="cannot deliver payout webhook to many endpoints: 3 endpoints exceed maxEndpoints 2"; fetch calls: 0 (the cap is call-level configuration, not a per-endpoint outcome — a caller that miscounts its receivers learns it before a single endpoint is contacted)`,
    `  deadline, stopped endpoint kept honest (overallDeadlineMs 50): billing ok=true attempts=1 status=200, notifications ok=true attempts=1 status=200 — both completed before the budget expired and keep their results; risk ok=false attempts=1 error="payout webhook delivery timed out: overall deadline of 50ms exceeded" (the deadline timeout text, not the plain abort text); fan-out: 2 delivered, 1 failed, deadlineExceeded=true; fetch calls: 3 (one per endpoint — the deadline aborts the in-flight attempt, it does not retry it)`,
  ]) {
    assert.ok(text.includes(line), `missing fan-out limits line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):",
    ) > fanoutLimitsAt,
    "expectedSeq segment must follow the fan-out limits segment",
  );
});

test("demo payout webhook fan-out limits segment is deterministic: two runs print byte-identical fan-out limits lines", async () => {
  const segment = (ls: string[]) => {
    const start = ls.indexOf("Payout webhook fan-out limits (deliverPayoutWebhookToMany maxEndpoints / overallDeadlineMs guards — injected fetches, no real network):");
    return ls.slice(start, start + 4);
  };
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + shared / over-cap / deadline lines;
  // every value in the segment is a pinned literal
  // (the pinned cap 2, the pinned 50 ms deadline,
  // the pinned error texts, the fetch counts), so no
  // normalization is needed — the only real wait is
  // the pinned 50 ms deadline itself, whose duration
  // is never printed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.fanoutLimitsMaxEndpoints, b.fanoutLimitsMaxEndpoints);
  assert.equal(a.fanoutLimitsOverallDeadlineMs, b.fanoutLimitsOverallDeadlineMs);
  assert.equal(a.fanoutLimitsOverCapError, b.fanoutLimitsOverCapError);
  assert.equal(a.fanoutLimitsOverCapFetchCalls, b.fanoutLimitsOverCapFetchCalls);
  assert.deepEqual(a.fanoutLimitsDeadlineResult, b.fanoutLimitsDeadlineResult);
  assert.equal(a.fanoutLimitsDeadlineFetchCalls, b.fanoutLimitsDeadlineFetchCalls);
});

test("demo shows the payout webhook fan-out concurrency segment in-process: a cap of 2 over 5 endpoints peaks at 2, and a cap of 1 runs strictly serially", async () => {
  const {
    task,
    fanoutConcurrencyMaxConcurrency,
    fanoutConcurrencyPeak,
    fanoutConcurrencyResult,
    fanoutConcurrencyFetchCalls,
    fanoutConcurrencyCallOrder,
    fanoutSerialPeak,
    fanoutSerialResult,
    fanoutSerialFetchCalls,
    fanoutSerialCallOrder,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from
  // the DeliverPayoutWebhookToManyOptions docs in
  // src/settlementWebhook.ts and
  // test/payoutWebhookFanoutConcurrency.test.ts, never
  // derived from the demo's own fan-out calls.
  assert.equal(fanoutConcurrencyMaxConcurrency, 2);
  assert.equal(fanoutConcurrencyPeak, 2);
  assert.deepEqual(fanoutConcurrencyResult, {
    results: [
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
    ],
    delivered: 5,
    failed: 0,
    deadlineExceeded: false,
  });
  assert.equal(fanoutConcurrencyFetchCalls, 5);
  assert.deepEqual(fanoutConcurrencyCallOrder, [
    "billing",
    "risk",
    "notifications",
    "audit",
    "archive",
  ]);
  assert.equal(fanoutSerialPeak, 1);
  assert.deepEqual(fanoutSerialResult, {
    results: [
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
      { ok: true, attempts: 1, status: 200 },
    ],
    delivered: 5,
    failed: 0,
    deadlineExceeded: false,
  });
  assert.equal(fanoutSerialFetchCalls, 5);
  assert.deepEqual(fanoutSerialCallOrder, [
    "billing",
    "risk",
    "notifications",
    "audit",
    "archive",
  ]);
  // Independent checks built in the test — the demo
  // segment is not self-certifying: the same two
  // fan-outs are driven here with fresh counting
  // fetches. The slow endpoint answers after a
  // pinned 250 ms; no elapsed duration is asserted
  // anywhere — the pinned delay is the behaviour
  // under test itself.
  const NOW = new Date("2026-03-22T09:00:00.000Z");
  const EVENT_ID = "evt_demo_fanout_concurrency_001";
  const endpoints = [
    { url: "https://billing.example.com/hooks/payout", secret: "test-secret-billing" },
    { url: "https://risk.example.com/hooks/payout", secret: "test-secret-risk" },
    { url: "https://notifications.example.com/hooks/payout", secret: "test-secret-notifications" },
    { url: "https://audit.example.com/hooks/payout", secret: "test-secret-audit" },
    { url: "https://archive.example.com/hooks/payout", secret: "test-secret-archive" },
  ];
  const makeCountingFetch = (slowUrl: string | null) => {
    let inFlight = 0;
    let peak = 0;
    const calls: string[] = [];
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push(url);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      const delayMs = url === slowUrl ? 250 : 0;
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
    }) as never;
    return { fetchImpl, calls, peak: () => peak };
  };
  const independentCapped = makeCountingFetch(endpoints[0]!.url);
  const independentCappedResult = await deliverPayoutWebhookToMany(
    task,
    endpoints,
    {
      fetchImpl: independentCapped.fetchImpl,
      sleepImpl: async () => {},
      backoffMs: 0,
      maxConcurrency: 2,
      now: NOW,
      eventId: EVENT_ID,
    },
  );
  assert.equal(independentCapped.peak(), 2);
  assert.deepEqual(independentCappedResult, fanoutConcurrencyResult);
  assert.deepEqual(
    independentCapped.calls,
    endpoints.map((ep) => ep.url),
  );
  const independentSerial = makeCountingFetch(null);
  const independentSerialResult = await deliverPayoutWebhookToMany(
    task,
    endpoints,
    {
      fetchImpl: independentSerial.fetchImpl,
      sleepImpl: async () => {},
      backoffMs: 0,
      maxConcurrency: 1,
      now: NOW,
      eventId: EVENT_ID,
    },
  );
  assert.equal(independentSerial.peak(), 1);
  assert.deepEqual(independentSerialResult, fanoutSerialResult);
  assert.deepEqual(
    independentSerial.calls,
    endpoints.map((ep) => ep.url),
  );
  // The segment follows the fan-out limits segment
  // and prints its lines verbatim, and the dispatch
  // expectedSeq segment follows it.
  const fanoutConcurrencyAt = text.indexOf(
    "Payout webhook fan-out concurrency (deliverPayoutWebhookToMany maxConcurrency bounded pool — injected fetches, no real network):",
  );
  assert.ok(
    fanoutConcurrencyAt >
      text.indexOf(
        "Payout webhook fan-out limits (deliverPayoutWebhookToMany maxEndpoints / overallDeadlineMs guards — injected fetches, no real network):",
      ),
    "fan-out concurrency segment must follow the fan-out limits segment",
  );
  for (const line of [
    `  shared eventId: evt_demo_fanout_concurrency_001, shared at: 2026-03-22T09:00:00.000Z (one logical event for all five endpoints in each call, as in the fan-out segment above; every endpoint signed with its own secret)`,
    `  capped pool (maxConcurrency 2 over 5 endpoints): in-flight peak 2 (never 5) — billing is slow (250 ms) while risk, notifications, audit and archive answer at once, so the pool keeps exactly two deliveries in flight; fan-out: 5 delivered, 0 failed; fetch calls: 5, in call order billing, risk, notifications, audit, archive — results stay in input order`,
    `  strictly serial (maxConcurrency 1): in-flight peak 1; fetch calls: 5, in call order billing, risk, notifications, audit, archive; fan-out: 5 delivered, 0 failed — a cap of 1 is the serial fallback for receivers that must never be contacted in parallel`,
  ]) {
    assert.ok(text.includes(line), `missing fan-out concurrency line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):",
    ) > fanoutConcurrencyAt,
    "expectedSeq segment must follow the fan-out concurrency segment",
  );
});

test("demo payout webhook fan-out concurrency segment is deterministic: two runs print byte-identical fan-out concurrency lines", async () => {
  const segment = (ls: string[]) => {
    const start = ls.indexOf("Payout webhook fan-out concurrency (deliverPayoutWebhookToMany maxConcurrency bounded pool — injected fetches, no real network):");
    return ls.slice(start, start + 4);
  };
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + shared / capped / serial lines;
  // every value in the segment is a pinned literal
  // (the pinned cap 2, the pinned 250 ms slow delay,
  // the fetch counts and call order), so no
  // normalization is needed — the only real wait is
  // the pinned 250 ms slow endpoint itself, whose
  // duration is never printed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.fanoutConcurrencyMaxConcurrency, b.fanoutConcurrencyMaxConcurrency);
  assert.equal(a.fanoutConcurrencyPeak, b.fanoutConcurrencyPeak);
  assert.deepEqual(a.fanoutConcurrencyResult, b.fanoutConcurrencyResult);
  assert.equal(a.fanoutConcurrencyFetchCalls, b.fanoutConcurrencyFetchCalls);
  assert.deepEqual(a.fanoutConcurrencyCallOrder, b.fanoutConcurrencyCallOrder);
  assert.equal(a.fanoutSerialPeak, b.fanoutSerialPeak);
  assert.deepEqual(a.fanoutSerialResult, b.fanoutSerialResult);
  assert.equal(a.fanoutSerialFetchCalls, b.fanoutSerialFetchCalls);
  assert.deepEqual(a.fanoutSerialCallOrder, b.fanoutSerialCallOrder);
});

test("demo shows the dispatch expectedSeq segment in-process: a correct guard advances one step, a stale guard conflicts untouched, 0 guards an empty history, illegal values throw, and no guard is unchanged", async () => {
  const {
    expectedSeqTask,
    expectedSeqGuardedReturn,
    expectedSeqConflictTask,
    expectedSeqConflictError,
    expectedSeqConflictStateAfter,
    expectedSeqConflictHistoryLengthAfter,
    expectedSeqEmptyTask,
    expectedSeqEmptyReturn,
    expectedSeqIllegalTask,
    expectedSeqNegativeError,
    expectedSeqFractionError,
    expectedSeqUnguardedTask,
    expectedSeqUnguardedReturn,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // DispatchOptions docs in src/taskLifecycle.ts and
  // test/expectedSeq.test.ts, never derived from the
  // demo's own dispatches.
  const AT = (s: number) =>
    new Date(Date.parse("2026-03-22T09:00:00.000Z") + s * 1000).toISOString();
  assert.equal(expectedSeqGuardedReturn, "CAPTURING");
  assert.equal(expectedSeqTask.id, "DEMO-033");
  assert.equal(expectedSeqTask.state, "CAPTURING");
  assert.equal(expectedSeqTask.history.length, 3);
  assert.deepEqual(
    expectedSeqTask.history.map((h) => [h.seq, h.event, h.from, h.to, h.at, h.actor]),
    [
      [1, "PUBLISH", "DRAFT", "OPEN", AT(0), "researcher"],
      [2, "ACCEPT", "OPEN", "ACCEPTED", AT(1), "contributor"],
      [3, "START_CAPTURE", "ACCEPTED", "CAPTURING", AT(2), "contributor"],
    ],
  );
  assert.equal(
    expectedSeqConflictError,
    "dispatch conflict: expected seq 1 but task is at seq 2",
  );
  assert.equal(expectedSeqConflictStateAfter, "ACCEPTED");
  assert.equal(expectedSeqConflictHistoryLengthAfter, 2);
  assert.equal(expectedSeqConflictTask.state, "ACCEPTED");
  assert.equal(expectedSeqConflictTask.history.length, 2);
  assert.equal(expectedSeqEmptyReturn, "OPEN");
  assert.equal(expectedSeqEmptyTask.state, "OPEN");
  assert.equal(expectedSeqEmptyTask.history.length, 1);
  assert.equal(expectedSeqEmptyTask.history[0]!.seq, 1);
  assert.equal(
    expectedSeqNegativeError,
    "invalid dispatch options: expectedSeq must be a non-negative integer, got -1",
  );
  assert.equal(
    expectedSeqFractionError,
    "invalid dispatch options: expectedSeq must be a non-negative integer, got 1.5",
  );
  assert.equal(expectedSeqIllegalTask.state, "DRAFT");
  assert.equal(expectedSeqIllegalTask.history.length, 0);
  assert.equal(expectedSeqUnguardedReturn, "CAPTURING");
  assert.equal(expectedSeqUnguardedTask.state, "CAPTURING");
  assert.equal(expectedSeqUnguardedTask.history.length, 3);
  // Independent checks built in the test — the demo segment
  // is not self-certifying: the same five forms are driven
  // here on fresh tasks.
  const build = (id: string) => {
    const t = new TaskLifecycle(id);
    t.dispatch("PUBLISH", { actor: "researcher", at: AT(0) });
    t.dispatch("ACCEPT", { actor: "contributor", at: AT(1) });
    return t;
  };
  const independentGuarded = build("TEST-SEQ-001");
  assert.equal(
    independentGuarded.dispatch("START_CAPTURE", {
      actor: "contributor",
      at: AT(2),
      expectedSeq: 2,
    }),
    expectedSeqGuardedReturn,
  );
  assert.deepEqual(
    independentGuarded.history.map((h) => [h.seq, h.event, h.from, h.to, h.at, h.actor]),
    expectedSeqTask.history.map((h) => [h.seq, h.event, h.from, h.to, h.at, h.actor]),
  );
  const independentConflict = build("TEST-SEQ-002");
  const independentHistoryBefore = historyToNdjson(independentConflict.history);
  assert.throws(
    () =>
      independentConflict.dispatch("START_CAPTURE", {
        actor: "contributor",
        at: AT(2),
        expectedSeq: 1,
      }),
    (err: unknown) =>
      err instanceof Error && err.message === expectedSeqConflictError,
  );
  assert.equal(independentConflict.state, expectedSeqConflictStateAfter);
  assert.equal(
    historyToNdjson(independentConflict.history),
    independentHistoryBefore,
  );
  const independentEmpty = new TaskLifecycle("TEST-SEQ-003");
  assert.equal(
    independentEmpty.dispatch("PUBLISH", {
      actor: "researcher",
      at: AT(0),
      expectedSeq: 0,
    }),
    expectedSeqEmptyReturn,
  );
  const independentIllegal = new TaskLifecycle("TEST-SEQ-004");
  for (const [bad, pinned] of [
    [-1, expectedSeqNegativeError],
    [1.5, expectedSeqFractionError],
  ] as Array<[number, string]>) {
    assert.throws(
      () =>
        independentIllegal.dispatch("PUBLISH", {
          actor: "researcher",
          at: AT(0),
          expectedSeq: bad,
        }),
      (err: unknown) => err instanceof Error && err.message === pinned,
    );
  }
  assert.equal(independentIllegal.state, "DRAFT");
  assert.equal(independentIllegal.history.length, 0);
  const independentUnguarded = build("TEST-SEQ-005");
  assert.equal(
    independentUnguarded.dispatch("START_CAPTURE", {
      actor: "contributor",
      at: AT(2),
    }),
    expectedSeqUnguardedReturn,
  );
  // The segment closes the demo: it follows the fan-out
  // timeout override segment, prints its lines verbatim,
  // and its no-guard line is the demo's last line.
  const expectedSeqAt = text.indexOf(
    "Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):",
  );
  assert.ok(
    expectedSeqAt >
      text.indexOf(
        "Payout webhook fan-out timeout overrides (deliverPayoutWebhookToMany resolves timeoutMs per endpoint — endpoint.timeoutMs ?? call-level timeoutMs, injected fetches — no real network):",
      ),
    "expectedSeq segment must follow the fan-out timeout override segment",
  );
  for (const line of [
    `  correct guard (DEMO-033): driven PUBLISH -> ACCEPT under fixed timestamps to seq 2 (state ACCEPTED, history entries: 2); START_CAPTURE with expectedSeq 2 at ${AT(2)} -> CAPTURING, history entries: 3; last entry: seq 3 START_CAPTURE ACCEPTED -> CAPTURING by contributor (the caller pinned the seq it based its decision on and the task was still there, so exactly one step advances)`,
    `  stale guard (DEMO-034): the same pinned 2-entry history; START_CAPTURE with expectedSeq 1 -> rejected: "dispatch conflict: expected seq 1 but task is at seq 2"; state after: ACCEPTED, history entries: 2 (the guard runs before every other dispatch check and changes nothing — no state move, no history entry — so a writer holding a stale snapshot fails loudly instead of advancing a state it never saw, and re-reading the task and retrying with the fresh seq works)`,
    `  empty history (DEMO-035): a fresh task (history entries: 0); PUBLISH with expectedSeq 0 -> OPEN, history entries: 1 (0 is the guard for an empty history — the seq is the history length, which is the last entry's seq once entries exist)`,
    `  illegal guards (DEMO-036): PUBLISH with expectedSeq -1 -> rejected: "invalid dispatch options: expectedSeq must be a non-negative integer, got -1"; PUBLISH with expectedSeq 1.5 -> rejected: "invalid dispatch options: expectedSeq must be a non-negative integer, got 1.5"; state after both: DRAFT, history entries: 0 (a non-integer or negative expectedSeq is a caller configuration error, thrown up front before anything mutates)`,
    `  no guard (DEMO-037): the same pinned 2-entry history; START_CAPTURE with no expectedSeq -> CAPTURING, history entries: 3 (omitting expectedSeq preserves the exact pre-guard behavior)`,
  ]) {
    assert.ok(text.includes(line), `missing expectedSeq line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Stale patrol (staleTasks / maxAgeByState screening, notify-only action):",
    ) > expectedSeqAt,
    "stale patrol segment must follow the expectedSeq segment",
  );
});

test("demo dispatch expectedSeq segment is deterministic: two runs print byte-identical expectedSeq lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):"),
      // The slice ends before the blank line that opens the
      // settlement-guard segment (which now follows the
      // expectedSeq segment); without the end bound the
      // segment would swallow the new section's lines.
      ls.indexOf(
        "Dispatch expectedSeq guard through settlement (a stale settlement attempt builds no webhook — fixed timestamps, no network):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + correct / stale / empty / illegal / no-guard
  // lines; every value in the segment is a pinned literal
  // (fixed timestamps, the pinned conflict and
  // configuration error texts), so no normalization is
  // needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.expectedSeqGuardedReturn, b.expectedSeqGuardedReturn);
  assert.equal(a.expectedSeqConflictError, b.expectedSeqConflictError);
  assert.equal(
    a.expectedSeqConflictStateAfter,
    b.expectedSeqConflictStateAfter,
  );
  assert.equal(
    a.expectedSeqConflictHistoryLengthAfter,
    b.expectedSeqConflictHistoryLengthAfter,
  );
  assert.equal(a.expectedSeqEmptyReturn, b.expectedSeqEmptyReturn);
  assert.equal(a.expectedSeqNegativeError, b.expectedSeqNegativeError);
  assert.equal(a.expectedSeqFractionError, b.expectedSeqFractionError);
  assert.equal(a.expectedSeqUnguardedReturn, b.expectedSeqUnguardedReturn);
  assert.deepEqual(
    a.expectedSeqTask.history.map((h) => [h.seq, h.event, h.at]),
    b.expectedSeqTask.history.map((h) => [h.seq, h.event, h.at]),
  );
});

test("demo shows the expectedSeq-guarded settlement segment in-process: a stale settlement conflicts untouched and builds no webhook, a fresh retry settles and verifies, and a same-key repeat is a no-op", async () => {
  const {
    settlementGuardTask,
    settlementGuardConflictError,
    settlementGuardStateAfterConflict,
    settlementGuardHistoryLengthAfterConflict,
    settlementGuardWebhookRefusalError,
    settlementGuardPaidReturn,
    settlementGuardKey,
    settlementGuardWebhook,
    settlementGuardWebhookVerified,
    settlementGuardRepeatReturn,
    settlementGuardHistoryLengthAfterRepeat,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // DispatchOptions docs in src/taskLifecycle.ts and
  // test/settlementWebhook.test.ts, never derived from the
  // demo's own dispatches.
  const AT = (s: number) =>
    new Date(Date.parse("2026-03-27T09:00:00.000Z") + s * 1000).toISOString();
  assert.equal(settlementGuardTask.id, "DEMO-060");
  assert.equal(settlementGuardTask.state, "PAID");
  assert.equal(settlementGuardTask.history.length, 8);
  assert.deepEqual(
    settlementGuardTask.history.map((h) => [h.seq, h.event, h.from, h.to, h.at, h.actor]),
    [
      [1, "PUBLISH", "DRAFT", "OPEN", AT(0), "researcher"],
      [2, "ACCEPT", "OPEN", "ACCEPTED", AT(1), "contributor"],
      [3, "START_CAPTURE", "ACCEPTED", "CAPTURING", AT(2), "contributor"],
      [4, "SUBMIT", "CAPTURING", "SUBMITTED", AT(3), "contributor"],
      [5, "BEGIN_REVIEW", "SUBMITTED", "IN_REVIEW", AT(4), "reviewer"],
      [6, "APPROVE", "IN_REVIEW", "APPROVED", AT(5), "reviewer"],
      [7, "REQUEST_PAYOUT", "APPROVED", "PAYOUT_PENDING", AT(6), "contributor"],
      [8, "PAYOUT_COMPLETE", "PAYOUT_PENDING", "PAID", AT(7), "contributor"],
    ],
  );
  assert.equal(
    settlementGuardTask.history[7]!.payoutRef,
    "xfer-demo-seq-settle",
  );
  assert.equal(settlementGuardTask.history[7]!.payoutAmount, 106.3);
  assert.equal(
    settlementGuardConflictError,
    "dispatch conflict: expected seq 6 but task is at seq 7",
  );
  assert.equal(settlementGuardStateAfterConflict, "PAYOUT_PENDING");
  assert.equal(settlementGuardHistoryLengthAfterConflict, 7);
  assert.equal(
    settlementGuardWebhookRefusalError,
    "cannot build payout webhook: task DEMO-060 is in state PAYOUT_PENDING, only PAID tasks have a completed settlement to announce",
  );
  assert.equal(settlementGuardPaidReturn, "PAID");
  assert.equal(settlementGuardKey, "demo-seq-settle");
  assert.equal(settlementGuardWebhook.payload.event, "PAYOUT_COMPLETE");
  assert.equal(settlementGuardWebhook.payload.taskId, "DEMO-060");
  assert.equal(
    settlementGuardWebhook.payload.payoutRef,
    "xfer-demo-seq-settle",
  );
  assert.equal(settlementGuardWebhook.payload.payoutAmount, 106.3);
  assert.equal(
    settlementGuardWebhook.payload.eventId,
    "evt_demo_seq_settle_001",
  );
  assert.equal(settlementGuardWebhookVerified, true);
  assert.equal(settlementGuardRepeatReturn, "PAID");
  assert.equal(settlementGuardHistoryLengthAfterRepeat, 8);
  // The segment follows the expectedSeq segment and prints
  // its lines verbatim.
  const header =
    "Dispatch expectedSeq guard through settlement (a stale settlement attempt builds no webhook — fixed timestamps, no network):";
  assert.ok(
    text.indexOf(header) >
      text.indexOf(
        "Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):",
      ),
    "settlement-guard segment must follow the expectedSeq segment",
  );
  for (const line of [
    `  driven to payout (DEMO-060): PUBLISH -> ACCEPT -> START_CAPTURE -> SUBMIT -> BEGIN_REVIEW -> APPROVE -> REQUEST_PAYOUT under fixed timestamps to seq 7 (state PAYOUT_PENDING, history entries: 7)`,
    `  stale settlement (DEMO-060): PAYOUT_COMPLETE with expectedSeq 6 and idempotencyKey "demo-seq-settle" -> rejected: "dispatch conflict: expected seq 6 but task is at seq 7"; state after: PAYOUT_PENDING, history entries: 7 (the guard runs before the idempotency dedupe, so the conflict consumes nothing — not even the key — and the same key stays free for the retry)`,
    `  webhook refused before settlement (DEMO-060): buildPayoutWebhook on the PAYOUT_PENDING task -> rejected: "cannot build payout webhook: task DEMO-060 is in state PAYOUT_PENDING, only PAID tasks have a completed settlement to announce" (only a PAID task has a completed settlement to announce)`,
    `  fresh retry settles (DEMO-060): PAYOUT_COMPLETE with expectedSeq 7 and the same idempotencyKey "demo-seq-settle" -> PAID, history entries: 8; last entry: seq 8 PAYOUT_COMPLETE PAYOUT_PENDING -> PAID carrying payoutRef xfer-demo-seq-settle and payoutAmount 106.3 (the conflict above consumed nothing, which is why this retry could run at all)`,
    `  webhook after settlement (DEMO-060): buildPayoutWebhook -> event PAYOUT_COMPLETE, taskId DEMO-060, payoutRef xfer-demo-seq-settle, payoutAmount 106.3, eventId evt_demo_seq_settle_001; verifyPayoutWebhook over the payload: true (the receiver checks the signed bytes, not the story around them)`,
    `  same-key repeat (DEMO-060): PAYOUT_COMPLETE with expectedSeq 8 and idempotencyKey "demo-seq-settle" -> PAID, history entries: 8 (the successful retry consumed the key, so the repeat is a no-op — no second entry, no second settlement)`,
  ]) {
    assert.ok(text.includes(line), `missing settlement-guard line: ${line}`);
  }
  // Independent checks built in the test — the demo segment
  // is not self-certifying: the same four forms are driven
  // here on a fresh task.
  const independent = new TaskLifecycle("TEST-SEQ-SET-001");
  independent.dispatch("PUBLISH", { actor: "researcher", at: AT(0) });
  independent.dispatch("ACCEPT", { actor: "contributor", at: AT(1) });
  independent.dispatch("START_CAPTURE", { actor: "contributor", at: AT(2) });
  independent.dispatch("SUBMIT", { actor: "contributor", at: AT(3) });
  independent.dispatch("BEGIN_REVIEW", { actor: "reviewer", at: AT(4) });
  independent.dispatch("APPROVE", { actor: "reviewer", at: AT(5) });
  independent.dispatch("REQUEST_PAYOUT", { actor: "contributor", at: AT(6) });
  const independentHistoryBefore = historyToNdjson(independent.history);
  assert.throws(
    () =>
      independent.dispatch("PAYOUT_COMPLETE", {
        actor: "contributor",
        at: AT(7),
        expectedSeq: 6,
        idempotencyKey: "test-seq-settle",
      }),
    (err: unknown) =>
      err instanceof Error && err.message === settlementGuardConflictError,
  );
  assert.equal(independent.state, "PAYOUT_PENDING");
  assert.equal(historyToNdjson(independent.history), independentHistoryBefore);
  assert.throws(
    () =>
      buildPayoutWebhook(independent, DEMO_WEBHOOK_SECRET, {
        now: AT(7),
        eventId: "evt_test_seq_settle_001",
      }),
    (err: unknown) =>
      err instanceof Error &&
      err.message ===
        "cannot build payout webhook: task TEST-SEQ-SET-001 is in state PAYOUT_PENDING, only PAID tasks have a completed settlement to announce",
  );
  assert.equal(
    independent.dispatch("PAYOUT_COMPLETE", {
      actor: "contributor",
      at: AT(7),
      expectedSeq: 7,
      idempotencyKey: "test-seq-settle",
      payoutRef: "xfer-test-seq-settle",
      payoutAmount: 106.3,
    }),
    settlementGuardPaidReturn,
  );
  const independentWebhook = buildPayoutWebhook(
    independent,
    DEMO_WEBHOOK_SECRET,
    {
      now: AT(8),
      eventId: "evt_test_seq_settle_001",
    },
  );
  assert.equal(
    verifyPayoutWebhook(
      independentWebhook.payload,
      independentWebhook.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    settlementGuardWebhookVerified,
  );
  assert.equal(
    independent.dispatch("PAYOUT_COMPLETE", {
      actor: "contributor",
      at: AT(9),
      expectedSeq: 8,
      idempotencyKey: "test-seq-settle",
      payoutRef: "xfer-test-seq-settle",
      payoutAmount: 106.3,
    }),
    settlementGuardRepeatReturn,
  );
  assert.equal(independent.history.length, 8);
});

test("demo expectedSeq-guarded settlement segment is deterministic: two runs print byte-identical settlement-guard lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Dispatch expectedSeq guard through settlement (a stale settlement attempt builds no webhook — fixed timestamps, no network):",
      ),
      ls.indexOf(
        "Constructor id fail-fast (the first door of the audit chain):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + driven / stale / refused / fresh / webhook /
  // repeat lines; every value is a pinned literal (fixed
  // timestamps, the pinned conflict and not-PAID error
  // texts, the fixed eventId), so no normalization is
  // needed.
  assert.equal(segA.length, 7);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(
    a.settlementGuardConflictError,
    b.settlementGuardConflictError,
  );
  assert.equal(
    a.settlementGuardWebhookRefusalError,
    b.settlementGuardWebhookRefusalError,
  );
  assert.equal(a.settlementGuardPaidReturn, b.settlementGuardPaidReturn);
  assert.equal(
    a.settlementGuardWebhookVerified,
    b.settlementGuardWebhookVerified,
  );
  assert.equal(
    a.settlementGuardRepeatReturn,
    b.settlementGuardRepeatReturn,
  );
  assert.deepEqual(
    a.settlementGuardTask.history.map((h) => [h.seq, h.event, h.at]),
    b.settlementGuardTask.history.map((h) => [h.seq, h.event, h.at]),
  );
});

test("demo stale patrol selects only the long-stuck OPEN task and notifies it without dispatching", async () => {
  const {
    patrolTasks,
    patrolStaleSelected,
    patrolStaleActionResults,
    patrolStaleNotifiedIds,
    patrolStaleConfigError,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // staleTasks docs in src/taskLifecycle.ts and
  // test/staleTasks.test.ts, never derived from the demo's
  // own screening.
  assert.deepEqual(
    patrolTasks.map((t) => t.id),
    [
      DEMO_PATROL_STALE_TASK_ID,
      DEMO_PATROL_EXACT_TASK_ID,
      DEMO_PATROL_TERMINAL_TASK_ID,
      DEMO_PATROL_NO_HISTORY_TASK_ID,
      DEMO_PATROL_UNMAPPED_TASK_ID,
    ],
  );
  assert.deepEqual(
    patrolTasks.map((t) => t.state),
    ["OPEN", "OPEN", "PAID", "DRAFT", "IN_REVIEW"],
  );
  assert.deepEqual(
    patrolTasks.map((t) => t.history.length),
    [1, 1, 8, 0, 5],
  );
  assert.equal(patrolTasks[0]!.history[0]!.at, DEMO_PATROL_STALE_PUBLISH_AT);
  assert.equal(patrolTasks[1]!.history[0]!.at, DEMO_PATROL_EXACT_PUBLISH_AT);
  assert.equal(
    patrolTasks[2]!.history[patrolTasks[2]!.history.length - 1]!.at,
    DEMO_PATROL_TERMINAL_COMPLETE_AT,
  );
  assert.equal(
    patrolTasks[4]!.history[patrolTasks[4]!.history.length - 1]!.at,
    DEMO_PATROL_UNMAPPED_REVIEW_AT,
  );
  // Only the stale OPEN task is selected — exactly-at-budget,
  // terminal, no-history and unmapped-state tasks are not.
  assert.deepEqual(
    patrolStaleSelected.map((t) => t.id),
    [DEMO_PATROL_STALE_TASK_ID],
  );
  assert.equal(patrolStaleSelected[0], patrolTasks[0]);
  // The notify-only disposition attempted exactly that one
  // task, acted, and changed nothing.
  assert.equal(patrolStaleActionResults.length, 1);
  assert.equal(patrolStaleActionResults[0]!.task, patrolTasks[0]);
  assert.equal(patrolStaleActionResults[0]!.acted, true);
  assert.equal(patrolStaleActionResults[0]!.error, undefined);
  assert.deepEqual(patrolStaleNotifiedIds, [DEMO_PATROL_STALE_TASK_ID]);
  // The unknown-state configuration error is pinned verbatim.
  assert.equal(patrolStaleConfigError, DEMO_PATROL_STALE_CONFIG_ERROR);
  assert.equal(
    patrolStaleConfigError,
    'invalid maxAgeByState: unknown state "BOGUS"',
  );
  // Independent checks built in the test — the demo segment
  // is not self-certifying: the same five forms are rebuilt
  // here on fresh tasks and screened with the library entry
  // points directly.
  const now = new Date(DEMO_PATROL_NOW);
  const budgets = {
    DRAFT: DEMO_PATROL_MAX_AGE_MS,
    OPEN: DEMO_PATROL_MAX_AGE_MS,
    PAID: DEMO_PATROL_MAX_AGE_MS,
  };
  const independentStale = new TaskLifecycle("TEST-PATROL-001");
  independentStale.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_PATROL_STALE_PUBLISH_AT,
  });
  const independentExact = new TaskLifecycle("TEST-PATROL-002");
  independentExact.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_PATROL_EXACT_PUBLISH_AT,
  });
  const independentFresh = new TaskLifecycle("TEST-PATROL-003");
  const independent = [independentStale, independentExact, independentFresh];
  assert.deepEqual(
    staleTasks(independent, budgets, now).map((t) => t.id),
    ["TEST-PATROL-001"],
  );
  const independentNotified: string[] = [];
  const independentResults = actOnStaleTasks(
    independent,
    (t) => {
      independentNotified.push(t.id);
    },
    budgets,
    now,
  );
  assert.equal(independentResults.length, 1);
  assert.equal(independentResults[0]!.acted, true);
  assert.deepEqual(independentNotified, ["TEST-PATROL-001"]);
  assert.equal(independentStale.state, "OPEN");
  assert.throws(
    () => staleTasks(independent, { BOGUS: 1000 } as never, now),
    (err: unknown) =>
      err instanceof Error && err.message === patrolStaleConfigError,
  );
  // The segment is followed by the Idempotency-Key header
  // segment: it follows the expectedSeq segment and prints
  // its lines verbatim (the header segment's own test pins
  // the demo's last line).
  const patrolAt = text.indexOf(
    "Stale patrol (staleTasks / maxAgeByState screening, notify-only action):",
  );
  assert.ok(
    patrolAt >
      text.indexOf(
        "Dispatch expectedSeq optimistic concurrency (dispatch pins the history length the caller read — fixed timestamps, no network):",
      ),
    "stale patrol segment must follow the expectedSeq segment",
  );
  for (const line of [
    `  fixed now: ${DEMO_PATROL_NOW} — patrol budgets: DRAFT 7 days, OPEN 7 days, PAID 7 days (IN_REVIEW has no budget; dwell from the last history entry, strictly past the budget)`,
    `  ${DEMO_PATROL_STALE_TASK_ID}: state OPEN, entered ${DEMO_PATROL_STALE_PUBLISH_AT}, dwell 21 days — stale: true`,
    `  ${DEMO_PATROL_EXACT_TASK_ID}: state OPEN, entered ${DEMO_PATROL_EXACT_PUBLISH_AT}, dwell 7 days — stale: false`,
    `  ${DEMO_PATROL_TERMINAL_TASK_ID}: state PAID, entered ${DEMO_PATROL_TERMINAL_COMPLETE_AT}, dwell 22 days — stale: false`,
    `  ${DEMO_PATROL_NO_HISTORY_TASK_ID}: state DRAFT, no history (no measurable dwell) — stale: false`,
    `  ${DEMO_PATROL_UNMAPPED_TASK_ID}: state IN_REVIEW, entered ${DEMO_PATROL_UNMAPPED_REVIEW_AT}, dwell 35 days — stale: false`,
    `  staleTasks selection: [${DEMO_PATROL_STALE_TASK_ID}] — exactly-at-budget (${DEMO_PATROL_EXACT_TASK_ID}), terminal (${DEMO_PATROL_TERMINAL_TASK_ID}), no-history (${DEMO_PATROL_NO_HISTORY_TASK_ID}) and unmapped-state (${DEMO_PATROL_UNMAPPED_TASK_ID}) tasks are not selected`,
    `  actOnStaleTasks (action: notify the assignee, dispatch nothing): 1 attempted`,
    `  ${DEMO_PATROL_STALE_TASK_ID}: acted true — notified, task unchanged at OPEN`,
    `  invalid patrol configuration fails fast: staleTasks with an unknown state name throws ${DEMO_PATROL_STALE_CONFIG_ERROR} before any task is read`,
  ]) {
    assert.ok(text.includes(line), `missing stale patrol line: ${line}`);
  }
  const idempotencyHeaderAt = text.indexOf(
    "Payout webhook Idempotency-Key header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
  );
  assert.ok(
    idempotencyHeaderAt > patrolAt,
    "Idempotency-Key header segment must follow the stale patrol segment",
  );
});

test("demo stale patrol segment is deterministic: two runs print byte-identical patrol lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf("Stale patrol (staleTasks / maxAgeByState screening, notify-only action):"),
      // The slice ends before the blank line that opens the
      // Idempotency-Key header segment (which now closes the
      // demo after the patrol); without the end bound the
      // segment would swallow the new section's lines.
      ls.indexOf(
        "Payout webhook Idempotency-Key header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + fixed-now + five per-task lines + selection +
  // attempted + acted + fail-fast lines; every value in the
  // segment is a pinned literal (fixed timestamps, the pinned
  // configuration error text), so no normalization is needed.
  assert.equal(segA.length, 11);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(
    a.patrolStaleSelected.map((t) => t.id),
    b.patrolStaleSelected.map((t) => t.id),
  );
  assert.deepEqual(a.patrolStaleNotifiedIds, b.patrolStaleNotifiedIds);
  assert.equal(a.patrolStaleConfigError, b.patrolStaleConfigError);
  assert.deepEqual(
    a.patrolTasks.map((t) => [t.state, t.history.length]),
    b.patrolTasks.map((t) => [t.state, t.history.length]),
  );
});

test("demo shows the constructor id fail-fast segment: three bad ids are rejected with the pinned wording and a legal id dispatches normally", async () => {
  const { constructorGuardChecks, constructorGuardTask, lines } =
    await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the rules in
  // test/constructorId.test.ts, cross-checked against the demo's own
  // rendering rather than derived from it.
  assert.equal(constructorGuardChecks.length, 3);
  assert.deepEqual(
    constructorGuardChecks.map((check) => check.input),
    ['""', "undefined", "123"],
  );
  for (const check of constructorGuardChecks) {
    assert.equal(check.error, DEMO_CONSTRUCTOR_ID_ERROR);
    assert.equal(check.error, "invalid task: id must be a non-empty string");
  }
  assert.equal(constructorGuardTask.id, DEMO_GUARD_TASK_ID);
  assert.equal(constructorGuardTask.state, "OPEN");
  assert.equal(constructorGuardTask.history.length, 1);
  assert.equal(constructorGuardTask.history[0]!.event, "PUBLISH");

  // The printed lines are pinned literals — every word derives from fixed
  // inputs, so they are asserted verbatim.
  assert.ok(
    text.includes(
      "Constructor id fail-fast (the first door of the audit chain):",
    ),
  );
  for (const check of constructorGuardChecks) {
    assert.ok(
      text.includes(
        `  new TaskLifecycle(${check.input}) throws: ${check.error}`,
      ),
    );
  }
  assert.ok(
    text.includes(
      `  new TaskLifecycle("${DEMO_GUARD_TASK_ID}") constructs and dispatches PUBLISH → OPEN`,
    ),
  );

  // Independent cross-check: the same three bad ids are rejected on fresh
  // construction calls made directly through the library, not through the
  // demo — the demo segment must agree with the library, not with itself.
  for (const bad of ["", undefined, 123] as const) {
    assert.throws(
      // @ts-expect-error intentional misuse under test
      () => new TaskLifecycle(bad),
      /invalid task: id must be a non-empty string/,
      `expected rejection for ${String(bad)}`,
    );
  }
});

test("demo constructor guard segment is deterministic: two runs print byte-identical guard lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Constructor id fail-fast (the first door of the audit chain):",
      ),
      ls.indexOf(
        "History getter immutability (the audit trail cannot be rewritten at runtime \u2014 fixed timestamps, no network):",
      ),
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Blank line + header + three rejection lines + legal-construction line;
  // every value is a pinned literal (fixed inputs, the pinned error
  // wording, a fixed task id), so no normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.constructorGuardChecks, b.constructorGuardChecks);
  assert.equal(a.constructorGuardTask.id, b.constructorGuardTask.id);
});

test("demo shows the history getter immutability segment: push/splice/entry-write probes throw TypeError and the task is unchanged, then detachment is shown", async () => {
  const { historyImmutabilityChecks, lines } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the rules in
  // test/historyFreeze.test.ts, cross-checked against the demo's own
  // rendering rather than derived from it.
  assert.equal(historyImmutabilityChecks.pushError, "TypeError");
  assert.equal(historyImmutabilityChecks.spliceError, "TypeError");
  assert.equal(historyImmutabilityChecks.entryWriteError, "TypeError");
  assert.equal(historyImmutabilityChecks.internalLengthAfterProbes, 2);
  assert.equal(historyImmutabilityChecks.snapshotsDeepEqualButIndependent, true);
  assert.equal(
    historyImmutabilityChecks.detachedSnapshotLengthAfterDispatch,
    2,
  );
  assert.equal(historyImmutabilityChecks.liveLengthAfterDispatch, 3);

  // The printed lines are pinned literals — every word derives from fixed
  // inputs, so they are asserted verbatim.
  assert.ok(
    text.includes(
      "History getter immutability (the audit trail cannot be rewritten at runtime \u2014 fixed timestamps, no network):",
    ),
  );
  assert.ok(
    text.includes(
      `  push a forged entry onto the history snapshot (${DEMO_HISTORY_TASK_ID}): throws TypeError; internal history still 2 entries`,
    ),
  );
  assert.ok(
    text.includes(
      "  splice the history snapshot: throws TypeError; internal history still 2 entries",
    ),
  );
  assert.ok(
    text.includes(
      "  rewrite entry.note on the history snapshot: throws TypeError; internal entry unchanged",
    ),
  );
  assert.ok(
    text.includes(
      "  two history getter calls return deep-equal but reference-independent snapshots (the array is never handed out twice)",
    ),
  );
  assert.ok(
    text.includes(
      "  dispatch START_CAPTURE after the snapshot: the old snapshot stays at 2 entries, the live history grows to 3 \u2014 a frozen detached copy; dispatch() is the only append path",
    ),
  );

  // Independent cross-check: the same three probes throw on fresh library
  // calls made directly through the library, not through the demo — the
  // demo segment must agree with the library, not with itself.
  const probe = new TaskLifecycle("freeze-probe-1");
  probe.dispatch("PUBLISH");
  probe.dispatch("ACCEPT");
  const h = probe.history as unknown as TaskHistoryEntry[];
  const forged: TaskHistoryEntry = {
    seq: 99,
    event: "PUBLISH",
    from: "DRAFT",
    to: "OPEN",
    at: DEMO_HISTORY_BASE_AT,
  };
  assert.throws(() => h.push(forged), TypeError);
  assert.throws(() => h.splice(0, 1), TypeError);
  assert.throws(() => {
    h[0]!.note = "forged";
  }, TypeError);
  assert.equal(probe.history.length, 2);
  assert.equal(probe.history[0]!.to, "OPEN");
  assert.equal(probe.history[0]!.note, undefined);
});

test("demo history immutability segment is deterministic: two runs print byte-identical segment lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "History getter immutability (the audit trail cannot be rewritten at runtime \u2014 fixed timestamps, no network):",
      ) - 1,
      ls.indexOf(
        "Stale patrol (staleTasks / maxAgeByState screening, notify-only action):",
      ),
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Blank line + header + five probe lines + the blank line before the
  // stale patrol; every value is a pinned literal (fixed inputs, the
  // pinned TypeError name, pinned counts), so no normalization is needed.
  assert.equal(segA.length, 8);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.historyImmutabilityChecks, b.historyImmutabilityChecks);
});

test("demo shows the payout webhook Idempotency-Key header segment: both deliveries carry the payload eventId on the wire and the verified body agrees", async () => {
  const {
    idempotencyHeaderTask,
    idempotencyHeaderWebhook,
    idempotencyHeaderEventId,
    idempotencyHeaderFirst,
    idempotencyHeaderRetry,
    idempotencyHeaderCalls,
    idempotencyHeaderFirstResult,
    idempotencyHeaderRetryResult,
    idempotencyHeaderBodyVerifies,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // delivery source in src/settlementWebhook.ts and
  // test/payoutWebhookIdempotencyHeader.test.ts, never
  // derived from the demo's own segment.
  assert.equal(idempotencyHeaderTask.id, DEMO_IDEMPOTENCY_HEADER_TASK_ID);
  assert.equal(idempotencyHeaderTask.state, "PAID");
  assert.equal(idempotencyHeaderTask.history.length, 8);
  assert.equal(
    idempotencyHeaderTask.history[
      idempotencyHeaderTask.history.length - 1
    ]!.event,
    "PAYOUT_COMPLETE",
  );
  assert.equal(
    idempotencyHeaderWebhook.payload.eventId,
    DEMO_IDEMPOTENCY_HEADER_EVENT_ID,
  );
  assert.equal(
    idempotencyHeaderWebhook.payload.at,
    DEMO_IDEMPOTENCY_HEADER_NOW,
  );
  assert.equal(idempotencyHeaderEventId, DEMO_IDEMPOTENCY_HEADER_EVENT_ID);
  // The header value on both wire captures is the payload
  // eventId — deliverPayoutWebhook has no separate key
  // option, so the first delivery and the redelivery of
  // the same webhook object necessarily agree.
  assert.equal(idempotencyHeaderFirst, DEMO_IDEMPOTENCY_HEADER_EVENT_ID);
  assert.equal(idempotencyHeaderRetry, DEMO_IDEMPOTENCY_HEADER_EVENT_ID);
  assert.equal(idempotencyHeaderCalls, 2);
  assert.deepEqual(
    [
      idempotencyHeaderFirstResult.ok,
      idempotencyHeaderFirstResult.attempts,
      idempotencyHeaderFirstResult.status,
    ],
    [true, 1, 200],
  );
  assert.deepEqual(
    [
      idempotencyHeaderRetryResult.ok,
      idempotencyHeaderRetryResult.attempts,
      idempotencyHeaderRetryResult.status,
    ],
    [true, 1, 200],
  );
  assert.equal(idempotencyHeaderBodyVerifies, true);

  // Independent cross-check: the same two-delivery shape
  // rebuilt here on a fresh task and a fresh loopback
  // receiver, through the library entry points directly —
  // the demo segment must agree with the library, not
  // with itself.
  const independentTask = new TaskLifecycle("TEST-IDEM-001");
  independentTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-24T09:00:00.000Z",
  });
  independentTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-24T09:05:00.000Z",
  });
  independentTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: "2026-03-24T09:10:00.000Z",
  });
  independentTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: "2026-03-24T09:15:00.000Z",
  });
  independentTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: "2026-03-24T09:20:00.000Z",
  });
  independentTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: "2026-03-24T09:25:00.000Z",
  });
  independentTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: "2026-03-24T09:30:00.000Z",
  });
  independentTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-03-24T09:35:00.000Z",
    payoutAmount: 4200,
  });
  const independentWebhook = buildPayoutWebhook(
    independentTask,
    DEMO_WEBHOOK_SECRET,
    {
      now: new Date("2026-03-24T10:00:00.000Z"),
      eventId: "evt_test_idempotency_header_001",
    },
  );
  const independentCaptured: string[] = [];
  const independentBodies: string[] = [];
  const independentServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      independentCaptured.push(String(req.headers["idempotency-key"] ?? ""));
      independentBodies.push(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, {
        "content-type": "application/json",
        connection: "close",
      });
      res.end("{}");
    });
  });
  await new Promise<void>((resolve) =>
    independentServer.listen(0, "127.0.0.1", resolve),
  );
  const independentAddress = independentServer.address();
  assert.ok(
    independentAddress !== null && typeof independentAddress !== "string",
  );
  try {
    const first = await deliverPayoutWebhook(
      `http://127.0.0.1:${independentAddress.port}/hooks/payout`,
      independentWebhook,
      { allowInsecureHttp: true },
    );
    const retry = await deliverPayoutWebhook(
      `http://127.0.0.1:${independentAddress.port}/hooks/payout`,
      independentWebhook,
      { allowInsecureHttp: true },
    );
    assert.deepEqual(
      [first.ok, first.attempts, first.status],
      [true, 1, 200],
    );
    assert.deepEqual(
      [retry.ok, retry.attempts, retry.status],
      [true, 1, 200],
    );
  } finally {
    await new Promise<void>((resolve) =>
      independentServer.close(() => resolve()),
    );
  }
  assert.deepEqual(independentCaptured, [
    "evt_test_idempotency_header_001",
    "evt_test_idempotency_header_001",
  ]);
  assert.equal(independentBodies.length, 2);
  assert.equal(
    independentBodies[0],
    JSON.stringify(independentWebhook.payload),
  );
  assert.equal(
    independentBodies[1],
    JSON.stringify(independentWebhook.payload),
  );
  assert.equal(
    verifyPayoutWebhook(
      independentBodies[0],
      independentWebhook.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    true,
  );

  // The segment follows the stale patrol segment and is
  // itself followed by the X-Event-Id header segment,
  // which now closes the demo; it prints its lines
  // verbatim (the X-Event-Id segment's own test pins
  // the demo's last line).
  const headerAt = text.indexOf(
    "Payout webhook Idempotency-Key header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
  );
  assert.ok(
    headerAt >
      text.indexOf(
        "Stale patrol (staleTasks / maxAgeByState screening, notify-only action):",
      ),
    "Idempotency-Key header segment must follow the stale patrol segment",
  );
  for (const line of [
    `  event: PAYOUT_COMPLETE for ${DEMO_IDEMPOTENCY_HEADER_TASK_ID}, pinned eventId ${DEMO_IDEMPOTENCY_HEADER_EVENT_ID} (deliverPayoutWebhook carries no separate idempotency-key option — the payload eventId IS the idempotency key)`,
    `  first delivery: ok attempts=1 status=200; captured Idempotency-Key: ${DEMO_IDEMPOTENCY_HEADER_EVENT_ID}`,
    `  redelivery (the same webhook object delivered a second time): ok attempts=1 status=200; captured Idempotency-Key: ${DEMO_IDEMPOTENCY_HEADER_EVENT_ID} (unchanged — a receiver deduplicating on the header drops the redelivery without parsing the body)`,
    `  body check: verifyPayoutWebhook over the captured wire body: true; the verified body's eventId ${DEMO_IDEMPOTENCY_HEADER_EVENT_ID} equals both captured headers (the header is an unsigned transport hint — the verified body's eventId is the authoritative dedup key)`,
  ]) {
    assert.ok(text.includes(line), `missing Idempotency-Key line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Payout webhook X-Event-Id header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
    ) > headerAt,
    "X-Event-Id header segment must follow the Idempotency-Key header segment",
  );
});

test("demo Idempotency-Key header segment is deterministic: two runs print byte-identical header lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout webhook Idempotency-Key header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
      ),
      // The slice ends before the blank line that opens the
      // X-Event-Id header segment (which now closes the
      // demo after the Idempotency-Key segment); without
      // the end bound the segment would swallow the new
      // section's lines.
      ls.indexOf(
        "Payout webhook X-Event-Id header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + event + first-delivery + redelivery + body-check
  // lines; every value is a pinned literal (fixed task id,
  // pinned eventId, fixed delivery outcomes, no printed port),
  // so no normalization is needed.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.idempotencyHeaderEventId, b.idempotencyHeaderEventId);
  assert.equal(a.idempotencyHeaderFirst, b.idempotencyHeaderFirst);
  assert.equal(a.idempotencyHeaderRetry, b.idempotencyHeaderRetry);
  assert.equal(a.idempotencyHeaderCalls, b.idempotencyHeaderCalls);
  assert.equal(
    a.idempotencyHeaderBodyVerifies,
    b.idempotencyHeaderBodyVerifies,
  );
  assert.deepEqual(
    a.idempotencyHeaderTask.history.map((h) => [h.event, h.at]),
    b.idempotencyHeaderTask.history.map((h) => [h.event, h.at]),
  );
});

test("demo shows the payout webhook X-Event-Id header segment: both deliveries carry the payload eventId on the wire, Idempotency-Key coexists, and the verified body agrees", async () => {
  const {
    eventIdHeaderTask,
    eventIdHeaderWebhook,
    eventIdHeaderEventId,
    eventIdHeaderFirst,
    eventIdHeaderRetry,
    eventIdHeaderIdempotencyFirst,
    eventIdHeaderIdempotencyRetry,
    eventIdHeaderCalls,
    eventIdHeaderFirstResult,
    eventIdHeaderRetryResult,
    eventIdHeaderBodyVerifies,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // delivery source in src/settlementWebhook.ts and
  // test/payoutWebhookEventIdHeader.test.ts, never
  // derived from the demo's own segment.
  assert.equal(eventIdHeaderTask.id, DEMO_EVENT_ID_HEADER_TASK_ID);
  assert.equal(eventIdHeaderTask.state, "PAID");
  assert.equal(eventIdHeaderTask.history.length, 8);
  assert.equal(
    eventIdHeaderTask.history[eventIdHeaderTask.history.length - 1]!.event,
    "PAYOUT_COMPLETE",
  );
  assert.equal(
    eventIdHeaderWebhook.payload.eventId,
    DEMO_EVENT_ID_HEADER_EVENT_ID,
  );
  assert.equal(eventIdHeaderWebhook.payload.at, DEMO_EVENT_ID_HEADER_NOW);
  assert.equal(eventIdHeaderEventId, DEMO_EVENT_ID_HEADER_EVENT_ID);
  // The header value on both wire captures is the payload
  // eventId — deliverPayoutWebhook has no separate
  // event-id option, so the first delivery and the
  // redelivery of the same webhook object necessarily
  // agree, and the same requests carry the same value
  // under the Idempotency-Key name.
  assert.equal(eventIdHeaderFirst, DEMO_EVENT_ID_HEADER_EVENT_ID);
  assert.equal(eventIdHeaderRetry, DEMO_EVENT_ID_HEADER_EVENT_ID);
  assert.equal(
    eventIdHeaderIdempotencyFirst,
    DEMO_EVENT_ID_HEADER_EVENT_ID,
  );
  assert.equal(
    eventIdHeaderIdempotencyRetry,
    DEMO_EVENT_ID_HEADER_EVENT_ID,
  );
  assert.equal(eventIdHeaderCalls, 2);
  assert.deepEqual(
    [
      eventIdHeaderFirstResult.ok,
      eventIdHeaderFirstResult.attempts,
      eventIdHeaderFirstResult.status,
    ],
    [true, 1, 200],
  );
  assert.deepEqual(
    [
      eventIdHeaderRetryResult.ok,
      eventIdHeaderRetryResult.attempts,
      eventIdHeaderRetryResult.status,
    ],
    [true, 1, 200],
  );
  assert.equal(eventIdHeaderBodyVerifies, true);

  // Independent cross-check: the same two-delivery shape
  // rebuilt here on a fresh task and a fresh loopback
  // receiver, through the library entry points directly —
  // the demo segment must agree with the library, not
  // with itself.
  const independentTask = new TaskLifecycle("TEST-EVENT-ID-001");
  independentTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-25T09:00:00.000Z",
  });
  independentTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-25T09:05:00.000Z",
  });
  independentTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: "2026-03-25T09:10:00.000Z",
  });
  independentTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: "2026-03-25T09:15:00.000Z",
  });
  independentTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: "2026-03-25T09:20:00.000Z",
  });
  independentTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: "2026-03-25T09:25:00.000Z",
  });
  independentTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: "2026-03-25T09:30:00.000Z",
  });
  independentTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-03-25T09:35:00.000Z",
    payoutAmount: 4200,
  });
  const independentWebhook = buildPayoutWebhook(
    independentTask,
    DEMO_WEBHOOK_SECRET,
    {
      now: new Date("2026-03-25T10:00:00.000Z"),
      eventId: "evt_test_x_event_id_001",
    },
  );
  const independentEventIds: string[] = [];
  const independentIdempotencyKeys: string[] = [];
  const independentBodies: string[] = [];
  const independentServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      independentEventIds.push(String(req.headers["x-event-id"] ?? ""));
      independentIdempotencyKeys.push(
        String(req.headers["idempotency-key"] ?? ""),
      );
      independentBodies.push(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, {
        "content-type": "application/json",
        connection: "close",
      });
      res.end("{}");
    });
  });
  await new Promise<void>((resolve) =>
    independentServer.listen(0, "127.0.0.1", resolve),
  );
  const independentAddress = independentServer.address();
  assert.ok(
    independentAddress !== null && typeof independentAddress !== "string",
  );
  try {
    const first = await deliverPayoutWebhook(
      `http://127.0.0.1:${independentAddress.port}/hooks/payout`,
      independentWebhook,
      { allowInsecureHttp: true },
    );
    const retry = await deliverPayoutWebhook(
      `http://127.0.0.1:${independentAddress.port}/hooks/payout`,
      independentWebhook,
      { allowInsecureHttp: true },
    );
    assert.deepEqual([first.ok, first.attempts, first.status], [true, 1, 200]);
    assert.deepEqual([retry.ok, retry.attempts, retry.status], [true, 1, 200]);
  } finally {
    await new Promise<void>((resolve) =>
      independentServer.close(() => resolve()),
    );
  }
  assert.deepEqual(independentEventIds, [
    "evt_test_x_event_id_001",
    "evt_test_x_event_id_001",
  ]);
  assert.deepEqual(independentIdempotencyKeys, [
    "evt_test_x_event_id_001",
    "evt_test_x_event_id_001",
  ]);
  assert.equal(independentBodies.length, 2);
  assert.equal(
    independentBodies[0],
    JSON.stringify(independentWebhook.payload),
  );
  assert.equal(
    independentBodies[1],
    JSON.stringify(independentWebhook.payload),
  );
  assert.equal(
    verifyPayoutWebhook(
      independentBodies[0],
      independentWebhook.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    true,
  );

  // The segment closes the demo: it follows the
  // Idempotency-Key header segment, prints its lines
  // verbatim, and its body-check line is the demo's
  // last line.
  const headerAt = text.indexOf(
    "Payout webhook X-Event-Id header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
  );
  assert.ok(
    headerAt >
      text.indexOf(
        "Payout webhook Idempotency-Key header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
      ),
    "X-Event-Id header segment must follow the Idempotency-Key header segment",
  );
  for (const line of [
    `  event: PAYOUT_COMPLETE for ${DEMO_EVENT_ID_HEADER_TASK_ID}, pinned eventId ${DEMO_EVENT_ID_HEADER_EVENT_ID} (deliverPayoutWebhook carries no separate event-id option — the payload eventId IS the X-Event-Id header value)`,
    `  first delivery: ok attempts=1 status=200; captured X-Event-Id: ${DEMO_EVENT_ID_HEADER_EVENT_ID}`,
    `  redelivery (the same webhook object delivered a second time): ok attempts=1 status=200; captured X-Event-Id: ${DEMO_EVENT_ID_HEADER_EVENT_ID} (unchanged — a receiver deduplicating on the header drops the redelivery without parsing the body)`,
    `  coexistence: both captured requests also carry Idempotency-Key: ${DEMO_EVENT_ID_HEADER_EVENT_ID} (first) / ${DEMO_EVENT_ID_HEADER_EVENT_ID} (redelivery) — the same pinned eventId under the standard idempotency header name`,
    `  body check: verifyPayoutWebhook over the captured wire body: true; the verified body's eventId ${DEMO_EVENT_ID_HEADER_EVENT_ID} equals both captured headers (the headers are unsigned transport hints — the verified body's eventId is the authoritative dedup key)`,
  ]) {
    assert.ok(text.includes(line), `missing X-Event-Id line: ${line}`);
  }
  // The jitter backoff segment follows this one, and the
  // watchdog reminder loop follows after it (the caller
  // string length-limit segment now closes the demo), so the
  // X-Event-Id body-check line is no longer the last line —
  // it must be followed by the jitter segment.
  assert.ok(
    text.indexOf(
      "Payout webhook jitter backoff (deliverPayoutWebhook spreads retries with jitterMs — loopback receiver + recording sleep, no real wait):",
    ) >
      text.indexOf(
        `  body check: verifyPayoutWebhook over the captured wire body: true; the verified body's eventId ${DEMO_EVENT_ID_HEADER_EVENT_ID} equals both captured headers (the headers are unsigned transport hints — the verified body's eventId is the authoritative dedup key)`,
      ),
    "jitter backoff segment must follow the X-Event-Id header segment",
  );
});

test("demo X-Event-Id header segment is deterministic: two runs print byte-identical header lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout webhook X-Event-Id header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
      ),
      // The slice ends before the blank line that opens the
      // jitter backoff segment (which the watchdog reminder
      // loop now follows); without the end bound the segment
      // would swallow the jitter and reminder lines.
      ls.indexOf(
        "Payout webhook jitter backoff (deliverPayoutWebhook spreads retries with jitterMs — loopback receiver + recording sleep, no real wait):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + event + first-delivery + redelivery +
  // coexistence + body-check lines; every value is a
  // pinned literal (fixed task id, pinned eventId,
  // fixed delivery outcomes, no printed port), so no
  // normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.eventIdHeaderEventId, b.eventIdHeaderEventId);
  assert.equal(a.eventIdHeaderFirst, b.eventIdHeaderFirst);
  assert.equal(a.eventIdHeaderRetry, b.eventIdHeaderRetry);
  assert.equal(
    a.eventIdHeaderIdempotencyFirst,
    b.eventIdHeaderIdempotencyFirst,
  );
  assert.equal(
    a.eventIdHeaderIdempotencyRetry,
    b.eventIdHeaderIdempotencyRetry,
  );
  assert.equal(a.eventIdHeaderCalls, b.eventIdHeaderCalls);
  assert.equal(a.eventIdHeaderBodyVerifies, b.eventIdHeaderBodyVerifies);
  assert.deepEqual(
    a.eventIdHeaderTask.history.map((h) => [h.event, h.at]),
    b.eventIdHeaderTask.history.map((h) => [h.event, h.at]),
  );
});

test("demo shows the payout webhook jitter backoff segment: jittered waits stay inside their windows, the zero-jitter control is exact, and the 429 hint is waited verbatim", async () => {
  const {
    jitterTask,
    jitterWebhook,
    jitterEventId,
    jitterResult,
    jitterSleeps,
    jitterCalls,
    exactResult,
    exactSleeps,
    exactCalls,
    hintResult,
    hintSleeps,
    hintCalls,
    jitterBodyVerifies,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-written expectations — written out here from the
  // delivery source in src/settlementWebhook.ts and
  // test/payoutWebhookJitter.test.ts, never derived from
  // the demo's own segment.
  assert.equal(jitterTask.id, DEMO_JITTER_TASK_ID);
  assert.equal(jitterTask.state, "PAID");
  assert.equal(jitterTask.history.length, 8);
  assert.equal(
    jitterTask.history[jitterTask.history.length - 1]!.event,
    "PAYOUT_COMPLETE",
  );
  assert.equal(jitterWebhook.payload.eventId, DEMO_JITTER_EVENT_ID);
  assert.equal(jitterWebhook.payload.at, DEMO_JITTER_NOW);
  assert.equal(jitterEventId, DEMO_JITTER_EVENT_ID);
  // Jittered script: backoffMs 100, jitterMs 1000, so wait 1
  // is 100 + [0, 1000) and wait 2 is 200 + [0, 1000) —
  // intervals only, the random draw itself is unpinned.
  assert.deepEqual(
    [jitterResult.ok, jitterResult.attempts, jitterResult.status],
    [true, 3, 200],
  );
  assert.equal(jitterSleeps.length, 2);
  assert.ok(
    jitterSleeps[0]! >= 100 && jitterSleeps[0]! <= 1100,
    `first jittered wait ${jitterSleeps[0]} must fall in [100, 1100]`,
  );
  assert.ok(
    jitterSleeps[1]! >= 200 && jitterSleeps[1]! <= 1200,
    `second jittered wait ${jitterSleeps[1]} must fall in [200, 1200]`,
  );
  assert.equal(jitterCalls, 3);
  // Zero-jitter control over the identical script: the
  // pure exponential schedule, exactly [100, 200].
  assert.deepEqual(
    [exactResult.ok, exactResult.attempts, exactResult.status],
    [true, 3, 200],
  );
  assert.deepEqual(exactSleeps, [100, 200]);
  assert.equal(exactCalls, 3);
  // 429 hint under jitterMs 1000: the receiver's own
  // prescribed 30 s is waited verbatim, no jitter added.
  assert.deepEqual(
    [hintResult.ok, hintResult.attempts, hintResult.status],
    [true, 2, 200],
  );
  assert.deepEqual(hintSleeps, [30000]);
  assert.equal(hintCalls, 2);
  assert.equal(jitterBodyVerifies, true);

  // Independent cross-check: the same three shapes rebuilt
  // here on a fresh task and a fresh loopback receiver,
  // through the library entry points directly — the demo
  // segment must agree with the library, not with itself.
  // The jittered script uses a stubbed Math.random draw of
  // 0.5 so its waits are pinned exactly, not just inside
  // their windows; the stub is restored afterwards.
  const independentTask = new TaskLifecycle("TEST-JITTER-001");
  independentTask.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-03-26T09:00:00.000Z",
  });
  independentTask.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-03-26T09:05:00.000Z",
  });
  independentTask.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: "2026-03-26T09:10:00.000Z",
  });
  independentTask.dispatch("SUBMIT", {
    actor: "contributor",
    at: "2026-03-26T09:15:00.000Z",
  });
  independentTask.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: "2026-03-26T09:20:00.000Z",
  });
  independentTask.dispatch("APPROVE", {
    actor: "reviewer",
    at: "2026-03-26T09:25:00.000Z",
  });
  independentTask.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: "2026-03-26T09:30:00.000Z",
  });
  independentTask.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-03-26T09:35:00.000Z",
    payoutAmount: 4200,
  });
  const independentWebhook = buildPayoutWebhook(
    independentTask,
    DEMO_WEBHOOK_SECRET,
    {
      now: new Date("2026-03-26T10:00:00.000Z"),
      eventId: "evt_test_jitter_backoff_001",
    },
  );
  const independentScripts: Record<string, number[]> = {
    "/hooks/jitter": [500, 500, 200],
    "/hooks/hint": [429, 200],
  };
  const independentCounts: Record<string, number> = {};
  const independentServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = req.url ?? "";
      const count = (independentCounts[path] ?? 0) + 1;
      independentCounts[path] = count;
      const status = (independentScripts[path] ?? [200])[count - 1] ?? 200;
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
    independentServer.listen(0, "127.0.0.1", resolve),
  );
  const independentAddress = independentServer.address();
  assert.ok(
    independentAddress !== null && typeof independentAddress !== "string",
  );
  const independentBase = `http://127.0.0.1:${independentAddress.port}`;
  const realRandom = Math.random;
  try {
    Math.random = () => 0.5;
    const independentSleeps: number[] = [];
    const independentResult = await deliverPayoutWebhook(
      `${independentBase}/hooks/jitter`,
      independentWebhook,
      {
        backoffMs: 100,
        jitterMs: 1000,
        maxAttempts: 3,
        allowInsecureHttp: true,
        sleepImpl: async (ms: number) => {
          independentSleeps.push(ms);
        },
      },
    );
    assert.deepEqual(
      [independentResult.ok, independentResult.attempts, independentResult.status],
      [true, 3, 200],
    );
    // 100 + 0.5 * 1000 = 600, 200 + 0.5 * 1000 = 700.
    assert.deepEqual(independentSleeps, [600, 700]);
    assert.equal(independentCounts["/hooks/jitter"], 3);
    const independentHintSleeps: number[] = [];
    const independentHint = await deliverPayoutWebhook(
      `${independentBase}/hooks/hint`,
      independentWebhook,
      {
        backoffMs: 100,
        jitterMs: 1000,
        allowInsecureHttp: true,
        sleepImpl: async (ms: number) => {
          independentHintSleeps.push(ms);
        },
      },
    );
    assert.deepEqual(
      [independentHint.ok, independentHint.attempts, independentHint.status],
      [true, 2, 200],
    );
    assert.deepEqual(independentHintSleeps, [30000]);
  } finally {
    Math.random = realRandom;
    await new Promise<void>((resolve) =>
      independentServer.close(() => resolve()),
    );
  }

  // The segment follows the X-Event-Id header segment and
  // is followed by the watchdog reminder loop, which closes
  // the demo; its printed lines are pinned literals
  // except the jittered waits, which are never printed —
  // only their intervals — so every line below is exact.
  const headerAt = text.indexOf(
    "Payout webhook jitter backoff (deliverPayoutWebhook spreads retries with jitterMs — loopback receiver + recording sleep, no real wait):",
  );
  assert.ok(
    headerAt >
      text.indexOf(
        "Payout webhook X-Event-Id header (deliverPayoutWebhook to a loopback receiver — the header on the actual wire):",
      ),
    "jitter backoff segment must follow the X-Event-Id header segment",
  );
  for (const line of [
    `  event: PAYOUT_COMPLETE for ${DEMO_JITTER_TASK_ID}, pinned eventId ${DEMO_JITTER_EVENT_ID} (backoffMs 100, maxAttempts 3 — the same signed webhook delivered three times, once per script)`,
    `  jittered (jitterMs 1000, 500/500/200): ok attempts=3 status=200; recorded waits: 2, inside [100, 1100] then [200, 1200] (exact waits vary run to run — only the intervals are pinned, never the random draw)`,
    `  control (jitterMs 0, same 500/500/200 script): ok attempts=3 status=200; recorded waits: [100, 200] ms exactly — jitterMs 0 falls back to the pure exponential schedule`,
    `  429 hint (jitterMs 1000, 429 with Retry-After: 30 then 200): ok attempts=2 status=200; recorded wait: [30000] ms exactly — the receiver's prescribed time is waited verbatim, no jitter added on top`,
    `  body check: verifyPayoutWebhook over the captured wire body: true; all three scripts re-POSTed the byte-identical signed payload under the same eventId ${DEMO_JITTER_EVENT_ID}`,
  ]) {
    assert.ok(text.includes(line), `missing jitter backoff line: ${line}`);
  }
  // The watchdog reminder loop follows the jitter segment
  // (and the payout webhook outbox segment is followed by
  // the caller string length-limit segment, which closes
  // the demo, after it), so the jitter body-check line is
  // no longer the last line — it must be followed by the
  // reminder segment.
  assert.ok(
    text.indexOf(
      "Stale-task watchdog reminder loop (staleTasks screening + notify-only action — a stale task is nudged, never expired):",
    ) >
      text.indexOf(
        `  body check: verifyPayoutWebhook over the captured wire body: true; all three scripts re-POSTed the byte-identical signed payload under the same eventId ${DEMO_JITTER_EVENT_ID}`,
      ),
    "watchdog reminder loop must follow the jitter backoff segment",
  );
});

test("demo jitter backoff segment is deterministic: two runs print byte-identical jitter lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout webhook jitter backoff (deliverPayoutWebhook spreads retries with jitterMs — loopback receiver + recording sleep, no real wait):",
      ),
      // The slice ends before the blank line that opens the
      // snapshot-diff segment (which now sits between the
      // jitter segment and the external-ledger reconciliation
      // segment); without the end bound the segment would
      // swallow the snapshot-diff lines.
      ls.indexOf(
        "Snapshot diff (diffTaskSnapshots compares two snapshots of the same task and reports only what changed):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + event + jittered + control + hint +
  // body-check lines; the jittered waits are never
  // printed (only their intervals), so no normalization
  // is needed despite the random draw.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.jitterEventId, b.jitterEventId);
  assert.deepEqual(a.exactSleeps, b.exactSleeps);
  assert.deepEqual(a.hintSleeps, b.hintSleeps);
  assert.equal(a.jitterBodyVerifies, b.jitterBodyVerifies);
  assert.deepEqual(
    a.jitterTask.history.map((h) => [h.event, h.at]),
    b.jitterTask.history.map((h) => [h.event, h.at]),
  );
});

test("demo shows the stale-task watchdog reminder loop in-process: only the idle task is selected and notified, nothing expires", async () => {
  const {
    watchdogReminderTasks,
    watchdogReminderSelected,
    watchdogReminderResults,
    watchdogReminderNotifiedIds,
    lines,
  } = await runDemo();
  const text = lines.join("\n");
  const NOW = new Date(DEMO_REMINDER_NOW);
  const BUDGETS = {
    OPEN: DEMO_REMINDER_MAX_AGE_MS,
    PAID: DEMO_REMINDER_MAX_AGE_MS,
  };

  // Batch order and states: stale OPEN, fresh OPEN, terminal PAID.
  assert.deepEqual(
    watchdogReminderTasks.map((t) => t.id),
    [
      DEMO_REMINDER_STALE_TASK_ID,
      DEMO_REMINDER_FRESH_TASK_ID,
      DEMO_REMINDER_TERMINAL_TASK_ID,
    ],
  );
  assert.deepEqual(
    watchdogReminderTasks.map((t) => t.state),
    ["OPEN", "OPEN", "PAID"],
  );
  // The notify-only action appends nothing: history lengths are
  // exactly the fixture drives (1, 1, 8).
  assert.deepEqual(
    watchdogReminderTasks.map((t) => t.history.length),
    [1, 1, 8],
  );
  // Selection: only the idle task; the fresh task is within
  // budget and the terminal task is excluded despite its dwell.
  assert.deepEqual(
    watchdogReminderSelected.map((t) => t.id),
    [DEMO_REMINDER_STALE_TASK_ID],
  );
  assert.equal(watchdogReminderResults.length, 1);
  assert.equal(watchdogReminderResults[0]!.task, watchdogReminderTasks[0]);
  assert.equal(watchdogReminderResults[0]!.acted, true);
  assert.equal(watchdogReminderResults[0]!.error, undefined);
  // A notify-only action appends no audit entry.
  assert.equal(watchdogReminderResults[0]!.entry, undefined);
  assert.deepEqual(watchdogReminderNotifiedIds, [DEMO_REMINDER_STALE_TASK_ID]);
  // Stale is not overdue: the stale task's SLA deadline is ahead.
  assert.equal(isOverdue(watchdogReminderTasks[0]!, NOW), false);
  assert.equal(
    watchdogReminderTasks[0]!.getSlaDeadline("OPEN"),
    DEMO_REMINDER_STALE_DEADLINE,
  );

  // Independent cross-check: the same batch rebuilt here through
  // the library entry points directly must agree with the demo.
  const independentStale = new TaskLifecycle("TEST-REMINDER-001");
  independentStale.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_REMINDER_STALE_PUBLISH_AT,
  });
  independentStale.setSlaDeadline(DEMO_REMINDER_STALE_DEADLINE, "OPEN");
  const independentFresh = new TaskLifecycle("TEST-REMINDER-002");
  independentFresh.dispatch("PUBLISH", {
    actor: "researcher",
    at: DEMO_REMINDER_FRESH_PUBLISH_AT,
  });
  const independentTerminal = new TaskLifecycle("TEST-REMINDER-003");
  independentTerminal.dispatch("PUBLISH", {
    actor: "researcher",
    at: "2026-02-20T09:00:00.000Z",
  });
  independentTerminal.dispatch("ACCEPT", {
    actor: "contributor",
    at: "2026-02-21T09:00:00.000Z",
  });
  independentTerminal.dispatch("START_CAPTURE", {
    actor: "contributor",
    at: "2026-02-22T09:00:00.000Z",
  });
  independentTerminal.dispatch("SUBMIT", {
    actor: "contributor",
    at: "2026-02-24T09:00:00.000Z",
  });
  independentTerminal.dispatch("BEGIN_REVIEW", {
    actor: "reviewer",
    at: "2026-02-25T09:00:00.000Z",
  });
  independentTerminal.dispatch("APPROVE", {
    actor: "reviewer",
    at: "2026-02-26T09:00:00.000Z",
  });
  independentTerminal.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: "2026-02-27T09:00:00.000Z",
  });
  independentTerminal.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: DEMO_REMINDER_TERMINAL_COMPLETE_AT,
  });
  const independentBatch = [
    independentStale,
    independentFresh,
    independentTerminal,
  ];
  assert.deepEqual(
    staleTasks(independentBatch, BUDGETS, NOW).map((t) => t.id),
    ["TEST-REMINDER-001"],
  );
  const independentNotified: string[] = [];
  const independentResults = actOnStaleTasks(
    independentBatch,
    (t) => {
      independentNotified.push(t.id);
    },
    BUDGETS,
    NOW,
  );
  assert.equal(independentResults.length, 1);
  assert.equal(independentResults[0]!.acted, true);
  assert.equal(independentResults[0]!.entry, undefined);
  assert.deepEqual(independentNotified, ["TEST-REMINDER-001"]);
  assert.deepEqual(
    independentBatch.map((t) => t.state),
    ["OPEN", "OPEN", "PAID"],
  );

  // The segment follows the jitter backoff segment and is
  // followed by the payout webhook outbox segment and then
  // the caller string length-limit segment, which now closes
  // the demo; its printed lines are pinned literals (every
  // timestamp is a fixed literal, so no normalization
  // needed).
  const header =
    "Stale-task watchdog reminder loop (staleTasks screening + notify-only action — a stale task is nudged, never expired):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        `  body check: verifyPayoutWebhook over the captured wire body: true; all three scripts re-POSTed the byte-identical signed payload under the same eventId ${DEMO_JITTER_EVENT_ID}`,
      ),
    "watchdog reminder loop must follow the jitter backoff segment",
  );
  for (const line of [
    `  fixed now: ${DEMO_REMINDER_NOW} — budgets: OPEN 7 days, PAID 7 days (dwell from the last history entry, strictly past the budget; terminal tasks are never stale even with a budget)`,
    `  ${DEMO_REMINDER_STALE_TASK_ID}: state OPEN, entered ${DEMO_REMINDER_STALE_PUBLISH_AT}, dwell 21 days, SLA deadline ${DEMO_REMINDER_STALE_DEADLINE} — stale: true, overdue: false`,
    `  ${DEMO_REMINDER_FRESH_TASK_ID}: state OPEN, entered ${DEMO_REMINDER_FRESH_PUBLISH_AT}, dwell 1 day — stale: false`,
    `  ${DEMO_REMINDER_TERMINAL_TASK_ID}: state PAID, entered ${DEMO_REMINDER_TERMINAL_COMPLETE_AT}, dwell 22 days — stale: false (terminal beats the budget)`,
    `  staleTasks selection: [${DEMO_REMINDER_STALE_TASK_ID}] — the fresh task is within budget, the terminal task is excluded despite its dwell`,
    `  actOnStaleTasks (action: notify the assignee, dispatch nothing): 1 attempted`,
    `  ${DEMO_REMINDER_STALE_TASK_ID}: acted true — notified, task unchanged at OPEN (no EXPIRE dispatched: stale is not overdue, and the state machine has no REMIND event — the reminder is an out-of-band notification, and the disposition is the caller's choice)`,
  ]) {
    assert.ok(text.includes(line), `missing reminder loop line: ${line}`);
  }
  // The reminder result line is no longer the demo's last
  // line — the payout webhook outbox segment follows it,
  // and the caller string length-limit segment closes the
  // demo after the outbox.
  assert.ok(
    text.indexOf(
      "Payout webhook outbox (PayoutWebhookOutbox: failed deliveries stay pending, then dead-letter):",
    ) >
      text.indexOf(
        `  ${DEMO_REMINDER_STALE_TASK_ID}: acted true — notified, task unchanged at OPEN (no EXPIRE dispatched: stale is not overdue, and the state machine has no REMIND event — the reminder is an out-of-band notification, and the disposition is the caller's choice)`,
      ),
    "payout webhook outbox segment must follow the watchdog reminder loop",
  );
});

test("demo watchdog reminder loop segment is deterministic: two runs print byte-identical reminder lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Stale-task watchdog reminder loop (staleTasks screening + notify-only action — a stale task is nudged, never expired):",
      ),
      // The slice ends before the blank line that opens the
      // payout webhook outbox segment (which the caller
      // string length-limit segment now follows); without the
      // end bound the segment would swallow the outbox lines.
      ls.indexOf(
        "Payout webhook outbox (PayoutWebhookOutbox: failed deliveries stay pending, then dead-letter):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + fixed-now + 3 task lines + selection + action +
  // result lines; every value is a pinned literal, so no
  // normalization is needed.
  assert.equal(segA.length, 8);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(
    a.watchdogReminderSelected.map((t) => t.id),
    b.watchdogReminderSelected.map((t) => t.id),
  );
  assert.deepEqual(
    a.watchdogReminderNotifiedIds,
    b.watchdogReminderNotifiedIds,
  );
  assert.deepEqual(
    a.watchdogReminderTasks.map((t) => t.state),
    b.watchdogReminderTasks.map((t) => t.state),
  );
  assert.deepEqual(
    a.watchdogReminderTasks.map((t) => t.history.length),
    b.watchdogReminderTasks.map((t) => t.history.length),
  );
});

test("demo shows the payout webhook outbox segment in-process: three 500s dead-letter, one failure then 200 clears its own pair", async () => {
  const {
    outbox,
    outboxPendingAfterTwo,
    outboxDeadAfterTwo,
    outboxPendingAfterThree,
    outboxDeadAfterThree,
    outboxDeadWebhook,
    outboxRecoveredWebhook,
    outboxRecoveredDelivery,
    outboxDeadFetchCalls,
    outboxRecoveredFetchCalls,
    outboxPendingFinal,
    outboxDeadFinal,
    lines,
  } = await runDemo();
  const text = lines.join("\n");
  const outboxNowMs = Date.parse(DEMO_OUTBOX_NOW);

  // The dead-letter pair: pending at attempts 2 after two
  // failures, dead-lettered at attempts 3 after the third —
  // the boundary is the outbox's own `maxAttempts`.
  assert.equal(outboxPendingAfterTwo.length, 1);
  assert.deepEqual(outboxPendingAfterTwo[0], {
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_DEAD_EVENT_ID,
    attempts: 2,
    lastError: DEMO_OUTBOX_DEAD_LAST_ERROR,
    lastAt: outboxNowMs,
  });
  assert.deepEqual(outboxDeadAfterTwo, []);
  assert.deepEqual(outboxPendingAfterThree, []);
  assert.equal(outboxDeadAfterThree.length, 1);
  assert.deepEqual(outboxDeadAfterThree[0], {
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_DEAD_EVENT_ID,
    attempts: DEMO_OUTBOX_MAX_ATTEMPTS,
    lastError: DEMO_OUTBOX_DEAD_LAST_ERROR,
    lastAt: outboxNowMs,
  });
  // Both webhooks are built from the main task with pinned
  // eventIds and `at` instants, so the dead one is a fixed
  // signed payload — and its signature verifies under the
  // demo secret, exactly as a receiver would check it.
  assert.equal(outboxDeadWebhook.payload.eventId, DEMO_OUTBOX_DEAD_EVENT_ID);
  assert.equal(outboxDeadWebhook.payload.at, DEMO_OUTBOX_NOW);
  assert.equal(
    verifyPayoutWebhook(
      JSON.stringify(outboxDeadWebhook.payload),
      outboxDeadWebhook.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    true,
  );
  assert.equal(
    outboxRecoveredWebhook.payload.eventId,
    DEMO_OUTBOX_RECOVERED_EVENT_ID,
  );
  assert.equal(outboxRecoveredWebhook.payload.at, DEMO_OUTBOX_RECOVERED_AT);
  // The recovered pair: one failure, then a 200 whose success
  // record clears it — the ledger ends pending 0, dead letter 1.
  assert.deepEqual(outboxRecoveredDelivery, {
    ok: true,
    attempts: 1,
    status: 200,
  });
  assert.equal(outboxDeadFetchCalls, DEMO_OUTBOX_MAX_ATTEMPTS);
  assert.equal(outboxRecoveredFetchCalls, 2);
  assert.deepEqual(outboxPendingFinal, []);
  assert.equal(outboxDeadFinal.length, 1);
  assert.equal(outboxDeadFinal[0]?.eventId, DEMO_OUTBOX_DEAD_EVENT_ID);
  assert.equal(outboxDeadFinal[0]?.attempts, DEMO_OUTBOX_MAX_ATTEMPTS);

  // Independent cross-check: a fresh outbox fed the same three
  // failures through the library entry points directly must
  // dead-letter the identical entry — the segment is not
  // self-certifying.
  const independent = new PayoutWebhookOutbox({
    maxAttempts: DEMO_OUTBOX_MAX_ATTEMPTS,
    now: () => outboxNowMs,
  });
  for (let i = 0; i < DEMO_OUTBOX_MAX_ATTEMPTS; i += 1) {
    independent.recordAttempt({
      endpoint: DEMO_OUTBOX_ENDPOINT,
      eventId: DEMO_OUTBOX_DEAD_EVENT_ID,
      ok: false,
      status: 500,
      error: DEMO_OUTBOX_DEAD_LAST_ERROR,
      at: outboxNowMs,
    });
  }
  assert.deepEqual(independent.deadLetter(), outboxDeadAfterThree);
  assert.deepEqual(independent.pending(), []);

  // The segment follows the watchdog reminder loop and is
  // followed by the caller string length-limit segment, which
  // closes the demo; its printed lines are pinned literals
  // (every value is a fixed endpoint, eventId, or count, so
  // no normalization is needed).
  const header =
    "Payout webhook outbox (PayoutWebhookOutbox: failed deliveries stay pending, then dead-letter):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        `  ${DEMO_REMINDER_STALE_TASK_ID}: acted true — notified, task unchanged at OPEN (no EXPIRE dispatched: stale is not overdue, and the state machine has no REMIND event — the reminder is an out-of-band notification, and the disposition is the caller's choice)`,
      ),
    "payout webhook outbox segment must follow the watchdog reminder loop",
  );
  for (const line of [
    `  ${DEMO_OUTBOX_ENDPOINT} — event ${DEMO_OUTBOX_DEAD_EVENT_ID}: 3 scripted 500s, no retries (maxAttempts 1, backoffMs 0), each recorded in the outbox`,
    `  after 2 failures: pending 1 (attempts 2), dead letter 0 — still retryable`,
    `  after 3 failures: pending 0, dead letter 1 (attempts 3, capped at maxAttempts 3) — needs a human`,
    `  recovered event ${DEMO_OUTBOX_RECOVERED_EVENT_ID}: 1 failure (pending, attempts 1), then 200 — the success cleared the pair; ledger ends pending 0, dead letter 1`,
  ]) {
    assert.ok(text.includes(line), `missing outbox line: ${line}`);
  }
  // The outbox recovered line is no longer the demo's last
  // line — the caller string length-limit segment follows it
  // and closes the demo.
  assert.ok(
    text.indexOf(
      "Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):",
    ) >
      text.indexOf(
        `  recovered event ${DEMO_OUTBOX_RECOVERED_EVENT_ID}: 1 failure (pending, attempts 1), then 200 — the success cleared the pair; ledger ends pending 0, dead letter 1`,
      ),
    "caller string length-limit segment must follow the payout webhook outbox segment",
  );
});

test("demo shows the payout webhook outbox error cap in-process: 1500-character error truncated to 1024 with the marker, short error verbatim, ledger stores the capped form", async () => {
  const { outboxErrorTruncation, lines } = await runDemo();
  const text = lines.join("\n");

  // Hand-pinned fixtures: the long error is exactly 1500 "E"s,
  // the marker is the library's truncation marker, the cap is
  // the library's `MAX_OUTBOX_ERROR_LENGTH`.
  assert.equal(DEMO_OUTBOX_LONG_ERROR, "E".repeat(1500));
  assert.equal(DEMO_OUTBOX_ERROR_MARKER, "…[truncated]");
  assert.equal(MAX_OUTBOX_ERROR_LENGTH, 1024);

  const { longErrorLength, truncatedError, shortError, ledgerLastError } =
    outboxErrorTruncation;
  assert.equal(longErrorLength, 1500);
  assert.equal(truncatedError.length, MAX_OUTBOX_ERROR_LENGTH);
  assert.ok(truncatedError.endsWith(DEMO_OUTBOX_ERROR_MARKER));
  assert.equal(
    truncatedError,
    "E".repeat(
      MAX_OUTBOX_ERROR_LENGTH - DEMO_OUTBOX_ERROR_MARKER.length,
    ) + DEMO_OUTBOX_ERROR_MARKER,
  );
  assert.equal(shortError, DEMO_OUTBOX_DEAD_LAST_ERROR);
  assert.equal(ledgerLastError, truncatedError);

  // Independent cross-check: a fresh outbox fed the same long
  // error through the library entry points directly must store
  // the same capped form — the segment is not self-certifying.
  const independent = new PayoutWebhookOutbox({
    maxAttempts: DEMO_OUTBOX_MAX_ATTEMPTS,
    now: () => Date.parse(DEMO_OUTBOX_NOW),
  });
  independent.recordAttempt({
    endpoint: DEMO_OUTBOX_ENDPOINT,
    eventId: DEMO_OUTBOX_ERROR_CAP_EVENT_ID,
    ok: false,
    status: 500,
    error: DEMO_OUTBOX_LONG_ERROR,
    at: Date.parse(DEMO_OUTBOX_NOW),
  });
  assert.equal(independent.pending().length, 1);
  assert.equal(independent.pending()[0]?.lastError, truncatedError);
  // And the library function itself, on a differently-built
  // 1500-character error, caps to the same length and marker.
  const otherLong = "y".repeat(1500);
  const otherTruncated = truncateOutboxError(otherLong);
  assert.equal(otherTruncated.length, MAX_OUTBOX_ERROR_LENGTH);
  assert.ok(otherTruncated.endsWith(DEMO_OUTBOX_ERROR_MARKER));
  assert.equal(
    otherTruncated.slice(
      0,
      MAX_OUTBOX_ERROR_LENGTH - DEMO_OUTBOX_ERROR_MARKER.length,
    ),
    "y".repeat(MAX_OUTBOX_ERROR_LENGTH - DEMO_OUTBOX_ERROR_MARKER.length),
  );

  // The printed lines are pinned literals, in order: the
  // error-cap section follows the outbox segment and precedes
  // the redrive.
  const header =
    "Payout webhook outbox error cap (truncateOutboxError: a stored lastError never exceeds 1024 characters):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        `  recovered event ${DEMO_OUTBOX_RECOVERED_EVENT_ID}: 1 failure (pending, attempts 1), then 200 — the success cleared the pair; ledger ends pending 0, dead letter 1`,
      ),
    "payout webhook outbox error cap must follow the payout webhook outbox segment",
  );
  assert.ok(
    text.indexOf(
      "Payout webhook outbox redrive (PayoutWebhookOutbox.redrive: the dead letter comes back to pending):",
    ) > headerAt,
    "payout webhook outbox redrive must follow the error cap",
  );
  for (const line of [
    `  1500-character error truncated to 1024 characters, ending in "…[truncated]"`,
    `  short error passes through verbatim: ${DEMO_OUTBOX_DEAD_LAST_ERROR}`,
    `  recorded in a fresh outbox, the stored lastError is the 1024-character capped form — never the 1500-character original`,
  ]) {
    assert.ok(text.includes(line), `missing outbox error cap line: ${line}`);
  }
});

test("demo shows the payout webhook outbox redrive segment in-process: dead-lettered pair returns to pending, then a 200 clears it", async () => {
  const {
    outbox,
    outboxRedriveDeadBefore,
    outboxRedrivePendingAfter,
    outboxRedriveDeadAfter,
    outboxRedrivePendingError,
    outboxRedriveDelivery,
    outboxRedriveFetchCalls,
    outboxPendingAfterRedrive,
    outboxDeadAfterRedrive,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-pinned fixtures: the redrive happens at a fixed later
  // clock than the outbox's 10:00 clock, and redriving a pending
  // pair throws the exact error from `PayoutWebhookOutbox`.
  assert.equal(DEMO_OUTBOX_REDRIVE_NOW, "2026-03-27T13:30:00.000Z");
  assert.equal(
    DEMO_OUTBOX_REDRIVE_PENDING_ERROR,
    "PayoutWebhookOutbox: cannot redrive a pending pair (only dead-lettered pairs can be redriven)",
  );

  // Before the redrive the pair is still dead-lettered at the cap.
  assert.deepEqual(outboxRedriveDeadBefore, [
    {
      endpoint: DEMO_OUTBOX_ENDPOINT,
      eventId: DEMO_OUTBOX_DEAD_EVENT_ID,
      attempts: DEMO_OUTBOX_MAX_ATTEMPTS,
      lastError: DEMO_OUTBOX_DEAD_LAST_ERROR,
      lastAt: Date.parse(DEMO_OUTBOX_NOW),
    },
  ]);

  // After the redrive the same pair is pending again: attempts
  // reset to 0, `lastAt` stamped with the redrive time, and the
  // old error dropped — the dead letter is empty.
  assert.deepEqual(outboxRedrivePendingAfter, [
    {
      endpoint: DEMO_OUTBOX_ENDPOINT,
      eventId: DEMO_OUTBOX_DEAD_EVENT_ID,
      attempts: 0,
      lastAt: Date.parse(DEMO_OUTBOX_REDRIVE_NOW),
    },
  ]);
  assert.deepEqual(outboxRedriveDeadAfter, []);

  // Redriving the just-redriven (now pending) pair is rejected.
  assert.equal(
    outboxRedrivePendingError,
    DEMO_OUTBOX_REDRIVE_PENDING_ERROR,
  );

  // One scripted 200 after the fix clears the pair: the ledger
  // ends pending 0, dead letter 0.
  assert.deepEqual(outboxRedriveDelivery, {
    ok: true,
    attempts: 1,
    status: 200,
  });
  assert.equal(outboxRedriveFetchCalls, 1);
  assert.deepEqual(outboxPendingAfterRedrive, []);
  assert.deepEqual(outboxDeadAfterRedrive, []);
  // The exposed ledger is the live one the segment used — the
  // redrive segment drains the dead letter, so the live ledger
  // matches the post-redrive finals, not the pre-redrive ones.
  assert.deepEqual(outbox.pending(), outboxPendingAfterRedrive);
  assert.deepEqual(outbox.deadLetter(), outboxDeadAfterRedrive);

  // Independent cross-check: a fresh outbox fed the same three
  // failures, redriven at the same fixed clock, must show the
  // identical pending entry — the segment is not self-certifying.
  const independent = new PayoutWebhookOutbox({
    maxAttempts: DEMO_OUTBOX_MAX_ATTEMPTS,
    now: () => Date.parse(DEMO_OUTBOX_NOW),
  });
  for (let i = 0; i < DEMO_OUTBOX_MAX_ATTEMPTS; i += 1) {
    independent.recordAttempt({
      endpoint: DEMO_OUTBOX_ENDPOINT,
      eventId: DEMO_OUTBOX_DEAD_EVENT_ID,
      ok: false,
      status: 500,
      error: DEMO_OUTBOX_DEAD_LAST_ERROR,
      at: Date.parse(DEMO_OUTBOX_NOW),
    });
  }
  independent.redrive(DEMO_OUTBOX_ENDPOINT, DEMO_OUTBOX_DEAD_EVENT_ID, {
    now: Date.parse(DEMO_OUTBOX_REDRIVE_NOW),
  });
  assert.deepEqual(independent.pending(), outboxRedrivePendingAfter);
  assert.deepEqual(independent.deadLetter(), []);

  // The printed section follows the outbox segment and precedes
  // the caller-string-length-limits segment that now closes the
  // demo.
  const header =
    "Payout webhook outbox redrive (PayoutWebhookOutbox.redrive: the dead letter comes back to pending):";
  assert.ok(
    text.indexOf(header) >
      text.indexOf(
        "Payout webhook outbox (PayoutWebhookOutbox: failed deliveries stay pending, then dead-letter):",
      ),
    "payout-webhook-outbox-redrive segment must follow the payout-webhook-outbox segment",
  );
  for (const line of [
    `  ${DEMO_OUTBOX_ENDPOINT} — event ${DEMO_OUTBOX_DEAD_EVENT_ID}: dead-lettered at attempts 3, redriven at ${DEMO_OUTBOX_REDRIVE_NOW} — back to pending, attempts reset to 0, lastAt stamped with the redrive time`,
    `  redriving the pending pair again rejected: ${DEMO_OUTBOX_REDRIVE_PENDING_ERROR}`,
    `  redelivery after the fix: 200 on the first attempt — the success cleared the pair; ledger ends pending 0, dead letter 0`,
  ]) {
    assert.ok(text.includes(line), `missing outbox redrive line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):",
    ) > text.indexOf(header),
    "caller string length-limit segment must follow the payout webhook outbox redrive segment",
  );
});

test("demo shows the payout webhook outbox retry segment in-process: runner re-delivers the pending pair (500 then 200) and a dry run rehearses without touching the ledger", async () => {
  const a = await runDemo();
  const b = await runDemo();
  const {
    outboxRetryOutbox,
    outboxRetrySummary,
    outboxRetryDeliverCalls,
    outboxRetryPendingAfterLive,
    outboxRetryDeadAfterLive,
    outboxRetryDryRunSummary,
    outboxRetryDryRunPendingAfter,
    lines,
  } = a;
  const text = lines.join("\n");

  // Hand-pinned fixtures: the retry pair is its own fixed eventId
  // on the billing endpoint, on a fixed later clock than the
  // redrive's 13:30; the dry-run pair is a second fixed eventId.
  assert.equal(DEMO_OUTBOX_RETRY_EVENT_ID, "evt_demo_outbox_003");
  assert.equal(DEMO_OUTBOX_RETRY_NOW, "2026-03-27T14:00:00.000Z");
  assert.equal(DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID, "evt_demo_outbox_004");

  // The live run re-delivered the one pending pair twice: the
  // first re-delivery failed (500, recorded, attempts 2) and the
  // second succeeded (200, acknowledged) — attempted 2,
  // acknowledged 1, still pending 0, dead letter 0, never
  // aborted, and no wouldRetry on a live summary.
  assert.deepEqual(outboxRetrySummary, {
    attempted: 2,
    acknowledged: 1,
    stillPending: 0,
    deadLettered: 0,
    aborted: false,
  });
  assert.deepEqual(outboxRetryDeliverCalls, [
    {
      endpoint: DEMO_OUTBOX_ENDPOINT,
      eventId: DEMO_OUTBOX_RETRY_EVENT_ID,
      ok: false,
    },
    {
      endpoint: DEMO_OUTBOX_ENDPOINT,
      eventId: DEMO_OUTBOX_RETRY_EVENT_ID,
      ok: true,
    },
  ]);
  assert.deepEqual(outboxRetryPendingAfterLive, []);
  assert.deepEqual(outboxRetryDeadAfterLive, []);

  // The dry run rehearsed a second pending pair and changed
  // nothing: attempted 0, acknowledged 0, still pending 1, dead
  // letter 0, wouldRetry listing exactly that pair — and the
  // ledger still holds it at attempts 1 with the pinned error.
  assert.deepEqual(outboxRetryDryRunSummary, {
    attempted: 0,
    acknowledged: 0,
    stillPending: 1,
    deadLettered: 0,
    aborted: false,
    wouldRetry: [
      {
        endpoint: DEMO_OUTBOX_ENDPOINT,
        eventId: DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID,
        wouldRetry: true,
      },
    ],
  });
  assert.deepEqual(outboxRetryDryRunPendingAfter, [
    {
      endpoint: DEMO_OUTBOX_ENDPOINT,
      eventId: DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID,
      attempts: 1,
      lastError: DEMO_OUTBOX_DEAD_LAST_ERROR,
      lastAt: Date.parse(DEMO_OUTBOX_RETRY_NOW),
    },
  ]);
  // The dry run never called the stub again, and the exposed
  // ledger is the live one the segment used.
  assert.equal(outboxRetryDeliverCalls.length, 2);
  assert.deepEqual(
    outboxRetryOutbox.pending(),
    outboxRetryDryRunPendingAfter,
  );
  assert.deepEqual(outboxRetryOutbox.deadLetter(), []);

  // The printed section follows the redrive segment and precedes
  // the caller-string-length-limits segment.
  const header =
    "Payout webhook outbox retry (retryPayoutWebhookOutbox: the opt-in retry loop over the pending ledger):";
  assert.ok(
    text.indexOf(header) >
      text.indexOf(
        "Payout webhook outbox redrive (PayoutWebhookOutbox.redrive: the dead letter comes back to pending):",
      ),
    "payout-webhook-outbox-retry segment must follow the payout-webhook-outbox-redrive segment",
  );
  assert.ok(
    text.indexOf(header) <
      text.indexOf(
        "Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):",
      ),
    "payout-webhook-outbox-retry segment must precede the caller-string-length-limits segment",
  );
  assert.ok(
    text.includes(
      `  ${DEMO_OUTBOX_ENDPOINT} — event ${DEMO_OUTBOX_RETRY_EVENT_ID}: 1 recorded failure (pending, attempts 1), then the retry runner with maxRounds 2, backoffMs 0, jitterMs 0`,
    ),
  );
  assert.ok(
    text.includes(
      "  round 1: re-delivery 500 — recorded, attempts 2; round 2: re-delivery 200 — acknowledged; summary attempted 2, acknowledged 1, still pending 0, dead letter 0",
    ),
  );
  assert.ok(
    text.includes(
      `  dry run rehearsal on event ${DEMO_OUTBOX_RETRY_DRYRUN_EVENT_ID}: 1 pending pair, wouldRetry 1 — attempted 0, acknowledged 0, ledger unchanged (pending 1, attempts 1)`,
    ),
  );

  // Determinism: two runs print byte-identical retry lines and
  // report identical DemoResult fields — every value derives from
  // the fixed fixtures alone, so no normalization is needed.
  const retryHeader =
    "Payout webhook outbox retry (retryPayoutWebhookOutbox: the opt-in retry loop over the pending ledger):";
  const limitsHeader =
    "Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):";
  const segment = (ls: string[]) =>
    ls.slice(ls.indexOf(retryHeader) - 1, ls.indexOf(limitsHeader) - 1);
  const segA = segment(a.lines);
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(b.outboxRetrySummary, a.outboxRetrySummary);
  assert.deepEqual(b.outboxRetryDeliverCalls, a.outboxRetryDeliverCalls);
  assert.deepEqual(b.outboxRetryDryRunSummary, a.outboxRetryDryRunSummary);
  assert.deepEqual(
    b.outboxRetryDryRunPendingAfter,
    a.outboxRetryDryRunPendingAfter,
  );
});

test("demo payout webhook outbox redrive segment is deterministic: two runs print byte-identical redrive lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout webhook outbox redrive (PayoutWebhookOutbox.redrive: the dead letter comes back to pending):",
      ),
      // The slice ends before the blank line that opens the
      // retry segment that now follows the redrive; without
      // the end bound the segment would swallow the retry lines.
      ls.indexOf(
        "Payout webhook outbox retry (retryPayoutWebhookOutbox: the opt-in retry loop over the pending ledger):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + 3 redrive lines; every value is a pinned literal,
  // so no normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.outboxRedriveDeadBefore, b.outboxRedriveDeadBefore);
  assert.deepEqual(
    a.outboxRedrivePendingAfter,
    b.outboxRedrivePendingAfter,
  );
  assert.deepEqual(a.outboxRedriveDeadAfter, b.outboxRedriveDeadAfter);
  assert.equal(a.outboxRedrivePendingError, b.outboxRedrivePendingError);
  assert.deepEqual(a.outboxRedriveDelivery, b.outboxRedriveDelivery);
  assert.equal(a.outboxRedriveFetchCalls, b.outboxRedriveFetchCalls);
  assert.deepEqual(
    a.outboxPendingAfterRedrive,
    b.outboxPendingAfterRedrive,
  );
  assert.deepEqual(a.outboxDeadAfterRedrive, b.outboxDeadAfterRedrive);
});

test("demo payout webhook outbox segment is deterministic: two runs print byte-identical outbox lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout webhook outbox (PayoutWebhookOutbox: failed deliveries stay pending, then dead-letter):",
      ),
      // The slice ends before the blank line that opens the
      // retry segment that now follows the redrive; without
      // the end bound the segment would swallow the retry lines.
      ls.indexOf(
        "Payout webhook outbox retry (retryPayoutWebhookOutbox: the opt-in retry loop over the pending ledger):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + endpoint + after-2 + after-3 + recovered lines,
  // then the blank line and the error-cap header + 3 error-cap
  // lines, then the blank line and the redrive header + 3
  // redrive lines; every value is a pinned literal, so no
  // normalization is needed.
  assert.equal(segA.length, 15);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.outboxErrorTruncation, b.outboxErrorTruncation);
  assert.deepEqual(a.outboxPendingAfterTwo, b.outboxPendingAfterTwo);
  assert.deepEqual(a.outboxDeadAfterThree, b.outboxDeadAfterThree);
  assert.deepEqual(a.outboxPendingFinal, b.outboxPendingFinal);
  assert.deepEqual(a.outboxDeadFinal, b.outboxDeadFinal);
  assert.deepEqual(a.outboxRecoveredDelivery, b.outboxRecoveredDelivery);
  assert.equal(a.outboxDeadFetchCalls, b.outboxDeadFetchCalls);
  assert.equal(a.outboxRecoveredFetchCalls, b.outboxRecoveredFetchCalls);
  assert.deepEqual(a.outboxRedriveDeadBefore, b.outboxRedriveDeadBefore);
  assert.deepEqual(
    a.outboxRedrivePendingAfter,
    b.outboxRedrivePendingAfter,
  );
  assert.deepEqual(a.outboxRedriveDeadAfter, b.outboxRedriveDeadAfter);
  assert.equal(a.outboxRedrivePendingError, b.outboxRedrivePendingError);
  assert.deepEqual(a.outboxRedriveDelivery, b.outboxRedriveDelivery);
  assert.equal(a.outboxRedriveFetchCalls, b.outboxRedriveFetchCalls);
  assert.deepEqual(
    a.outboxPendingAfterRedrive,
    b.outboxPendingAfterRedrive,
  );
  assert.deepEqual(a.outboxDeadAfterRedrive, b.outboxDeadAfterRedrive);
  assert.equal(
    a.outboxDeadWebhook.signature,
    b.outboxDeadWebhook.signature,
  );
  assert.equal(
    a.outboxRecoveredWebhook.signature,
    b.outboxRecoveredWebhook.signature,
  );
});

test("demo shows the caller string length-limit segment in-process: six over-cap callers rejected verbatim, each at-cap boundary accepted", async () => {
  const {
    task,
    limitActorTask,
    limitActorError,
    limitActorStateAfterReject,
    limitActorHistoryLengthAfterReject,
    limitActorBoundaryState,
    limitActorBoundaryHistoryLength,
    limitEventIdError,
    limitEventIdWebhook,
    limitEventIdVerified,
    limitTaskIdError,
    limitTaskIdBoundaryTask,
    limitIdempotencyTask,
    limitIdempotencyError,
    limitIdempotencyStateAfterReject,
    limitIdempotencyHistoryLengthAfterReject,
    limitIdempotencyDuplicateReturn,
    limitIdempotencyHistoryLengthAfterDuplicate,
    limitEvidenceTask,
    limitEvidenceError,
    limitEvidenceStateAfterReject,
    limitEvidenceHistoryLengthAfterReject,
    limitPayoutRefTask,
    limitPayoutRefError,
    limitPayoutRefStateAfterReject,
    limitPayoutRefHistoryLengthAfterReject,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The caps are the library's own exported constants (256);
  // the demo asserts the verbatim errors against them, so a
  // drifted cap or message fails the demo itself, not just
  // this test.
  assert.equal(MAX_ACTOR_LENGTH, 256);
  assert.equal(MAX_EVENT_ID_LENGTH, 256);
  assert.equal(MAX_TASK_ID_LENGTH, 256);
  assert.equal(MAX_IDEMPOTENCY_KEY_LENGTH, 256);
  assert.equal(MAX_EVIDENCE_LENGTH, 32768);
  assert.equal(MAX_PAYOUT_REF_LENGTH, 256);

  // Actor: the 257-character PUBLISH is refused before any
  // history is written; the 256-character one lands verbatim.
  assert.equal(limitActorTask.id, DEMO_LIMIT_ACTOR_TASK_ID);
  assert.equal(
    limitActorError,
    `invalid dispatch options: actor must be at most ${MAX_ACTOR_LENGTH} characters, got ${MAX_ACTOR_LENGTH + 1}`,
  );
  assert.equal(limitActorStateAfterReject, "DRAFT");
  assert.equal(limitActorHistoryLengthAfterReject, 0);
  assert.equal(limitActorBoundaryState, "OPEN");
  assert.equal(limitActorBoundaryHistoryLength, 1);
  assert.equal(limitActorTask.state, "OPEN");
  assert.equal(limitActorTask.history.length, 1);
  assert.equal(limitActorTask.history[0]?.actor, "a".repeat(256));

  // Webhook eventId: the 257-character build is refused and
  // the main task is untouched; the 256-character one builds
  // over the main task and verifies under the demo secret.
  assert.equal(
    limitEventIdError,
    `cannot build payout webhook: 'eventId' must be at most ${MAX_EVENT_ID_LENGTH} characters, got ${MAX_EVENT_ID_LENGTH + 1} for task ${task.id}`,
  );
  assert.equal(limitEventIdWebhook.payload.eventId, "e".repeat(256));
  assert.equal(limitEventIdWebhook.payload.at, DEMO_LIMIT_EVENT_ID_NOW);
  assert.equal(limitEventIdVerified, true);
  assert.equal(
    verifyPayoutWebhook(
      JSON.stringify(limitEventIdWebhook.payload),
      limitEventIdWebhook.signature,
      DEMO_WEBHOOK_SECRET,
    ),
    true,
  );
  assert.equal(task.state, "PAID");

  // Task id: the 257-character construction is refused; the
  // 256-character one constructs as a fresh DRAFT task.
  assert.equal(
    limitTaskIdError,
    `invalid task: id must be at most ${MAX_TASK_ID_LENGTH} characters, got ${MAX_TASK_ID_LENGTH + 1}`,
  );
  assert.equal(limitTaskIdBoundaryTask.id, "t".repeat(256));
  assert.equal(limitTaskIdBoundaryTask.state, "DRAFT");
  assert.equal(limitTaskIdBoundaryTask.history.length, 0);

  // IdempotencyKey: the 257-character PUBLISH is refused
  // before the dedupe lookup, so the key is not consumed —
  // the demo re-presents it and still gets the length error
  // — and the 256-character key lands, its same-key retry a
  // no-op: the boundary key still dedupes.
  assert.equal(limitIdempotencyTask.id, DEMO_LIMIT_IDEMPOTENCY_TASK_ID);
  assert.equal(
    limitIdempotencyError,
    `invalid dispatch options: idempotencyKey must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters, got ${MAX_IDEMPOTENCY_KEY_LENGTH + 1}`,
  );
  assert.equal(limitIdempotencyStateAfterReject, "DRAFT");
  assert.equal(limitIdempotencyHistoryLengthAfterReject, 0);
  assert.equal(limitIdempotencyDuplicateReturn, "OPEN");
  assert.equal(limitIdempotencyHistoryLengthAfterDuplicate, 1);
  assert.equal(limitIdempotencyTask.state, "OPEN");
  assert.equal(limitIdempotencyTask.history.length, 1);

  // Evidence: DEMO-128's 32769-character ruling evidence is
  // refused with no residue; exactly 32768 lands verbatim.
  assert.equal(limitEvidenceTask.id, DEMO_LIMIT_EVIDENCE_TASK_ID);
  assert.equal(
    limitEvidenceError,
    `invalid dispatch options: evidence must be at most ${MAX_EVIDENCE_LENGTH} characters, got ${MAX_EVIDENCE_LENGTH + 1}`,
  );
  assert.equal(limitEvidenceStateAfterReject, "DISPUTED");
  assert.equal(limitEvidenceHistoryLengthAfterReject, 7);
  assert.equal(limitEvidenceTask.state, "APPROVED");
  assert.equal(limitEvidenceTask.history.length, 8);
  assert.equal(limitEvidenceTask.history[7]?.evidence, "v".repeat(32768));

  // PayoutRef: DEMO-129's 257-character settlement ref is
  // refused with no residue; exactly 256 settles verbatim.
  assert.equal(limitPayoutRefTask.id, DEMO_LIMIT_PAYOUT_REF_TASK_ID);
  assert.equal(
    limitPayoutRefError,
    `invalid dispatch options: payoutRef must be at most ${MAX_PAYOUT_REF_LENGTH} characters, got ${MAX_PAYOUT_REF_LENGTH + 1}`,
  );
  assert.equal(limitPayoutRefStateAfterReject, "PAYOUT_PENDING");
  assert.equal(limitPayoutRefHistoryLengthAfterReject, 7);
  assert.equal(limitPayoutRefTask.state, "PAID");
  assert.equal(limitPayoutRefTask.history.length, 8);
  assert.equal(limitPayoutRefTask.history[7]?.payoutRef, "r".repeat(256));

  // The segment follows the outbox segment (the exact-payout
  // gate segment now closes the demo after it); its printed
  // lines are pinned literals (every value is a
  // fixed task id, cap, or verbatim error, so no
  // normalization is needed).
  const header =
    "Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Payout webhook outbox (PayoutWebhookOutbox: failed deliveries stay pending, then dead-letter):",
      ),
    "caller string length-limit segment must follow the payout webhook outbox segment",
  );
  for (const line of [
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
  ]) {
    assert.ok(text.includes(line), `missing length-limit line: ${line}`);
  }
  assert.equal(
    lines[lines.indexOf(header) + 12],
    `  ${DEMO_LIMIT_PAYOUT_REF_TASK_ID}: payoutRef of exactly 256 characters accepted verbatim — PAYOUT_COMPLETE lands, state PAID, history 8`,
  );
});

test("demo caller string length-limit segment is deterministic: two runs print byte-identical length-limit lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):",
      ),
      // The slice ends before the blank line that opens the
      // exact-payout gate segment that now closes the demo.
      ls.indexOf(
        "Exact-payout gate (requireExactPayout: an underpayment is refused at dispatch, and remainingOwed reads the outstanding balance):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + actor reject + actor boundary + eventId reject
  // + eventId boundary + task-id reject + task-id boundary
  // + key reject + key boundary + evidence reject + evidence
  // boundary + payoutRef reject + payoutRef boundary lines;
  // every value is a pinned literal, so no normalization is
  // needed.
  assert.equal(segA.length, 13);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.limitActorError, b.limitActorError);
  assert.equal(a.limitEventIdError, b.limitEventIdError);
  assert.equal(a.limitTaskIdError, b.limitTaskIdError);
  assert.equal(a.limitIdempotencyError, b.limitIdempotencyError);
  assert.equal(a.limitEvidenceError, b.limitEvidenceError);
  assert.equal(a.limitPayoutRefError, b.limitPayoutRefError);
  assert.equal(
    a.limitEventIdWebhook.signature,
    b.limitEventIdWebhook.signature,
  );
  assert.equal(a.limitIdempotencyDuplicateReturn, b.limitIdempotencyDuplicateReturn);
});

test("demo shows the external-ledger reconciliation segment in-process: all five reconcilePayouts groups land on the pinned fixtures", async () => {
  const {
    reconcileTasks,
    reconcileLedger,
    reconcileMatched,
    reconcileTaskOnly,
    reconcileLedgerOnly,
    reconcileAmountMismatch,
    reconcileUnreconciled,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // Hand-computed expectations, independent of the demo's own
  // guard: the four driven tasks and three ledger rows split
  // exactly one way across the five groups.
  assert.deepEqual(
    reconcileTasks.map((t) => t.id),
    ["DEMO-068", "DEMO-069", "DEMO-070", "DEMO-071"],
  );
  assert.deepEqual(
    reconcileLedger.map((r) => [r.payoutRef, r.payoutAmount]),
    [
      ["xfer-rec-01", 1200],
      ["xfer-rec-03", 1400],
      ["xfer-rec-04", 950],
    ],
  );
  assert.deepEqual(
    reconcileMatched.map((t) => t.id),
    ["DEMO-068"],
  );
  assert.deepEqual(
    reconcileTaskOnly.map((t) => t.id),
    ["DEMO-069"],
  );
  assert.deepEqual(
    reconcileLedgerOnly.map((r) => r.payoutRef),
    ["xfer-rec-04"],
  );
  assert.equal(reconcileAmountMismatch.length, 1);
  assert.equal(reconcileAmountMismatch[0]!.task.id, "DEMO-070");
  assert.equal(reconcileAmountMismatch[0]!.ledger.payoutRef, "xfer-rec-03");
  assert.equal(reconcileAmountMismatch[0]!.taskAmount, 1500);
  assert.equal(reconcileAmountMismatch[0]!.ledgerAmount, 1400);
  assert.deepEqual(
    reconcileUnreconciled.map((t) => t.id),
    ["DEMO-071"],
  );
  // Purity: reconciliation dispatches nothing.
  for (const t of reconcileTasks) {
    assert.equal(t.state, "PAID");
    assert.equal(t.history.length, 8);
  }
  // The segment sits between the jitter backoff segment and the
  // closing watchdog reminder loop, and prints all five groups.
  const header =
    "External-ledger reconciliation (reconcilePayouts pairs PAID tasks against an external payout ledger):";
  assert.ok(text.indexOf(header) > text.indexOf("Payout webhook jitter backoff"));
  assert.ok(
    text.indexOf(
      "Stale-task watchdog reminder loop (staleTasks screening + notify-only action — a stale task is nudged, never expired):",
    ) > text.indexOf(header),
  );
  for (const line of [
    "  reconcilePayouts over 4 PAID tasks and 3 ledger rows: matched 1, taskOnly 1, ledgerOnly 1, amountMismatch 1, unreconciled 1",
    "  matched: DEMO-068 (ref xfer-rec-01, task 1200 = ledger 1200)",
    "  taskOnly: DEMO-069 (ref xfer-rec-02, paid 800, no ledger row carries this ref)",
    "  ledgerOnly: xfer-rec-04 (ledger 950, no PAID task carries this ref)",
    "  amountMismatch: DEMO-070 (ref xfer-rec-03, task 1500 vs ledger 1400)",
    "  unreconciled: DEMO-071 (PAID but no payoutRef on the PAYOUT_COMPLETE entry — the same population unreconciledPayouts returns)",
  ]) {
    assert.ok(text.includes(line), `missing reconciliation line: ${line}`);
  }
});

test("demo external-ledger reconciliation segment is deterministic: two runs print byte-identical reconciliation lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "External-ledger reconciliation (reconcilePayouts pairs PAID tasks against an external payout ledger):",
      ),
      // The slice ends before the blank line that opens the
      // payout-aging segment (which now follows reconciliation).
      ls.indexOf(
        "Payout aging (payoutAging buckets unreconciled PAID tasks by days since PAYOUT_COMPLETE, so finance chases the oldest first):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + (task header + 8 transitions) x4 + 6 group lines;
  // every timestamp in the segment is a fixed literal that never
  // reaches the printed lines, so no normalization is needed.
  assert.equal(segA.length, 43);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(
    a.reconcileMatched.map((t) => t.id),
    b.reconcileMatched.map((t) => t.id),
  );
  assert.deepEqual(
    a.reconcileLedgerOnly.map((r) => r.payoutRef),
    b.reconcileLedgerOnly.map((r) => r.payoutRef),
  );
});

test("demo shows the payout-aging segment in-process: three driven PAID tasks land one per age bucket, plus the unknown stand-in", async () => {
  const { payoutAgingTasks, payoutAging, lines } = await runDemo();
  const text = lines.join("\n");

  // Hand-computed expectations, independent of the demo's own
  // guard: at the fixed now 2026-04-10, the three completion
  // dates give whole-day ages 1, 15, and 41.
  assert.deepEqual(
    payoutAgingTasks.map((t) => t.id),
    ["DEMO-073", "DEMO-074", "DEMO-075", "DEMO-076"],
  );
  assert.deepEqual(payoutAging, {
    under7Days: [{ id: "DEMO-073", ageDays: 1 }],
    days7To30: [{ id: "DEMO-074", ageDays: 15 }],
    over30Days: [{ id: "DEMO-075", ageDays: 41 }],
    unknown: [{ id: "DEMO-076" }],
  });
  // Purity: payoutAging dispatches nothing; the driven tasks
  // stay PAID with 8 history entries, the stand-in keeps its
  // empty history.
  assert.deepEqual(
    payoutAgingTasks.map((t) => t.state),
    ["PAID", "PAID", "PAID", "PAID"],
  );
  assert.deepEqual(
    payoutAgingTasks.map((t) => t.history.length),
    [8, 8, 8, 0],
  );
  // The segment sits between the external-ledger
  // reconciliation segment and the closing watchdog reminder
  // loop, and prints all four buckets.
  const header =
    "Payout aging (payoutAging buckets unreconciled PAID tasks by days since PAYOUT_COMPLETE, so finance chases the oldest first):";
  assert.ok(
    text.indexOf(header) >
      text.indexOf(
        "External-ledger reconciliation (reconcilePayouts pairs PAID tasks against an external payout ledger):",
      ),
  );
  assert.ok(
    text.indexOf(
      "Stale-task watchdog reminder loop (staleTasks screening + notify-only action — a stale task is nudged, never expired):",
    ) > text.indexOf(header),
  );
  for (const line of [
    "  fixed now: 2026-04-10T00:00:00.000Z — buckets: under 7 days, 7–30 days, over 30 days, unknown (whole days from the PAYOUT_COMPLETE entry, floor; exactly 7 days lands in 7–30, exactly 30 in over 30)",
    "  DEMO-076: PAID with no PAYOUT_COMPLETE entry (defensive stand-in: validated construction always writes one, so this shape is unreachable via dispatch — payoutAging reports it as unknown instead of dropping it)",
    "  payoutAging over 4 tasks: under7Days 1, days7To30 1, over30Days 1, unknown 1",
    "  under7Days: DEMO-073 (1 day)",
    "  days7To30: DEMO-074 (15 days)",
    "  over30Days: DEMO-075 (41 days)",
    "  unknown: DEMO-076 (no usable completion timestamp)",
  ]) {
    assert.ok(text.includes(line), `missing payout-aging line: ${line}`);
  }
});

test("demo payout-aging segment is deterministic: two runs print byte-identical aging lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout aging (payoutAging buckets unreconciled PAID tasks by days since PAYOUT_COMPLETE, so finance chases the oldest first):",
      ),
      // The slice ends before the blank line that opens the
      // watchdog reminder loop (which the payout webhook
      // outbox segment now follows).
      ls.indexOf(
        "Stale-task watchdog reminder loop (staleTasks screening + notify-only action — a stale task is nudged, never expired):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + (task header + 8 transitions) x3 + fixed-now +
  // stand-in + summary + 4 bucket lines; every timestamp in
  // the segment is a fixed literal, so no normalization is
  // needed.
  assert.equal(segA.length, 35);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.payoutAging, b.payoutAging);
  assert.deepEqual(
    a.payoutAgingTasks.map((t) => t.id),
    b.payoutAgingTasks.map((t) => t.id),
  );
});

test("demo shows the snapshot-diff segment in-process: one task, two snapshots, only what changed", async () => {
  const {
    snapshotDiffTask,
    snapshotDiff,
    snapshotDiffIdentical,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  assert.equal(snapshotDiffTask.id, "DEMO-072");
  assert.equal(snapshotDiffTask.state, "PAID");
  assert.equal(snapshotDiffTask.history.length, 8);
  assert.deepEqual(Object.keys(snapshotDiff), [
    "stateChanged",
    "payoutChanged",
    "historyAppended",
    "slaChanged",
  ]);
  assert.deepEqual(snapshotDiff.stateChanged, {
    from: "APPROVED",
    to: "PAID",
  });
  assert.deepEqual(snapshotDiff.payoutChanged, {
    from: undefined,
    to: 900,
  });
  assert.equal(snapshotDiff.historyAppended?.fromSeq, 7);
  assert.equal(snapshotDiff.historyAppended?.toSeq, 8);
  assert.deepEqual(
    snapshotDiff.historyAppended?.entries.map((e) => e.event),
    ["REQUEST_PAYOUT", "PAYOUT_COMPLETE"],
  );
  assert.deepEqual(snapshotDiff.slaChanged, {
    from: {},
    to: { PAYOUT_PENDING: "2026-04-20T09:00:00.000Z" },
  });
  assert.deepEqual(snapshotDiffIdentical, {});

  // The segment sits between the jitter backoff segment and the
  // external-ledger reconciliation segment, and prints all four
  // changed dimensions plus the empty identical diff.
  const header =
    "Snapshot diff (diffTaskSnapshots compares two snapshots of the same task and reports only what changed):";
  assert.ok(text.indexOf(header) > text.indexOf("Payout webhook jitter backoff"));
  assert.ok(
    text.indexOf(
      "External-ledger reconciliation (reconcilePayouts pairs PAID tasks against an external payout ledger):",
    ) > text.indexOf(header),
  );
  for (const line of [
    "Task DEMO-072: DRAFT",
    "  snapshot before: state APPROVED, 6 history entries, no settled payout, no SLA deadlines",
    "  setSlaDeadline(PAYOUT_PENDING, 2026-04-20T09:00:00.000Z), advisory only, appends no history entry",
    "  diffTaskSnapshots(before, after): changed keys: stateChanged, payoutChanged, historyAppended, slaChanged",
    "  stateChanged: APPROVED -> PAID",
    "  payoutChanged: no settled payout -> 900",
    "  historyAppended: seq 7..8 (REQUEST_PAYOUT, PAYOUT_COMPLETE)",
    "  slaChanged: PAYOUT_PENDING deadline set to 2026-04-20T09:00:00.000Z",
    "  identical snapshots diff to {} (no keys changed)",
  ]) {
    assert.ok(text.includes(line), `missing snapshot-diff line: ${line}`);
  }

  // Independent cross-check: the same drive rebuilt here through
  // the library entry points directly must agree with the demo.
  const independent = new TaskLifecycle("TEST-DIFF-001");
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-01T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-01T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-01T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-01T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-01T09:20:00.000Z"],
    ["APPROVE", "reviewer", "2026-04-01T09:25:00.000Z"],
  ] as Array<[TaskEvent, string, string]>) {
    independent.dispatch(event, { actor, at });
  }
  const independentBefore = independent.toJSON();
  independent.setSlaDeadline("2026-04-20T09:00:00.000Z", "PAYOUT_PENDING");
  independent.dispatch("REQUEST_PAYOUT", {
    actor: "contributor",
    at: "2026-04-01T09:30:00.000Z",
  });
  independent.dispatch("PAYOUT_COMPLETE", {
    actor: "system",
    at: "2026-04-01T09:35:00.000Z",
    payoutRef: "xfer-diff-01",
    payoutAmount: 900,
  });
  const independentDiff = diffTaskSnapshots(
    independentBefore,
    independent.toJSON(),
  );
  assert.deepEqual(Object.keys(independentDiff), [
    "stateChanged",
    "payoutChanged",
    "historyAppended",
    "slaChanged",
  ]);
  assert.deepEqual(independentDiff.stateChanged, {
    from: "APPROVED",
    to: "PAID",
  });
  assert.deepEqual(independentDiff.payoutChanged, {
    from: undefined,
    to: 900,
  });
  assert.equal(independentDiff.historyAppended?.fromSeq, 7);
  assert.equal(independentDiff.historyAppended?.toSeq, 8);
  assert.deepEqual(diffTaskSnapshots(independent.toJSON(), independent.toJSON()), {});
});

test("demo snapshot-diff segment is deterministic: two runs print byte-identical snapshot-diff lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Snapshot diff (diffTaskSnapshots compares two snapshots of the same task and reports only what changed):",
      ),
      // The slice ends before the blank line that opens the
      // external-ledger reconciliation segment.
      ls.indexOf(
        "External-ledger reconciliation (reconcilePayouts pairs PAID tasks against an external payout ledger):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + task header + 6 transitions + before line + SLA
  // line + 2 transitions + keys + 4 detail lines + identical
  // line; every timestamp is a fixed literal, so no
  // normalization is needed.
  assert.equal(segA.length, 18);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.snapshotDiff, b.snapshotDiff);
  assert.deepEqual(a.snapshotDiffIdentical, b.snapshotDiffIdentical);
});

test("demo shows the exact-payout gate segment in-process: an underpayment is refused at dispatch, the exact settlement reads a zero balance, and the gate-off control settles short", async () => {
  const {
    exactPayoutTask,
    exactPayoutMismatchError,
    exactPayoutStateAfterReject,
    exactPayoutHistoryLengthAfterReject,
    exactPayoutOwedBefore,
    exactPayoutOwedAfterReject,
    exactPayoutOwedAfterExact,
    exactPayoutComplete,
    exactPayoutCompleteExact,
    exactPayoutDefaultTask,
    exactPayoutDefaultOwed,
    exactPayoutDefaultComplete,
    exactPayoutDefaultCompleteExact,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The gate-on task: quoted 6000, underpaid 5900 refused with
  // the verbatim mismatch error (built here from the pinned
  // constants and the gate's documented wording, never read off
  // the demo's own field), state and history untouched, no
  // balance before any payment, exact settlement to PAID with a
  // zero balance and both settlement-complete readings true.
  assert.equal(exactPayoutTask.id, DEMO_EXACT_PAYOUT_TASK_ID);
  assert.equal(
    exactPayoutMismatchError,
    `payout amount mismatch: PAYOUT_COMPLETE payoutAmount ${DEMO_EXACT_PAYOUT_UNDERPAY} does not match quotedAmount ${DEMO_EXACT_PAYOUT_QUOTED} from the last ACCEPT entry when requireExactPayout is enabled`,
  );
  assert.equal(exactPayoutStateAfterReject, "PAYOUT_PENDING");
  assert.equal(exactPayoutHistoryLengthAfterReject, 7);
  assert.equal(exactPayoutOwedBefore, undefined);
  assert.equal(exactPayoutOwedAfterReject, undefined);
  assert.equal(exactPayoutTask.state, "PAID");
  assert.equal(exactPayoutTask.history.length, 8);
  // Independent re-read through the library (not the demo's own
  // fields): the balance after the exact settlement is zero in
  // minor units, and the only PAYOUT_COMPLETE entry carries the
  // exact amount — the refused underpayment left no entry behind.
  assert.deepEqual(remainingOwed(exactPayoutTask), {
    quoted: 600000,
    paid: 600000,
    remaining: 0,
  });
  assert.deepEqual(exactPayoutOwedAfterExact, {
    quoted: 600000,
    paid: 600000,
    remaining: 0,
  });
  assert.equal(exactPayoutComplete, true);
  assert.equal(exactPayoutCompleteExact, true);
  assert.equal(isSettlementComplete(exactPayoutTask), true);
  assert.equal(isSettlementComplete(exactPayoutTask, { exact: true }), true);
  const exactCompletions = exactPayoutTask.history.filter(
    (entry) => entry.event === "PAYOUT_COMPLETE",
  );
  assert.equal(exactCompletions.length, 1);
  assert.equal(exactCompletions[0]?.payoutAmount, DEMO_EXACT_PAYOUT_QUOTED);
  assert.equal(exactCompletions[0]?.payoutRef, DEMO_EXACT_PAYOUT_REF);

  // The gate-off control task: the same underpayment lands in
  // PAID with 10000 minor units still owed; the default
  // settlement-complete reading is true, the strict one false.
  assert.equal(exactPayoutDefaultTask.id, DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID);
  assert.equal(exactPayoutDefaultTask.state, "PAID");
  assert.equal(exactPayoutDefaultTask.history.length, 8);
  assert.deepEqual(remainingOwed(exactPayoutDefaultTask), {
    quoted: 600000,
    paid: 590000,
    remaining: 10000,
  });
  assert.deepEqual(exactPayoutDefaultOwed, {
    quoted: 600000,
    paid: 590000,
    remaining: 10000,
  });
  assert.equal(exactPayoutDefaultComplete, true);
  assert.equal(exactPayoutDefaultCompleteExact, false);
  assert.equal(isSettlementComplete(exactPayoutDefaultTask), true);
  assert.equal(
    isSettlementComplete(exactPayoutDefaultTask, { exact: true }),
    false,
  );

  // The segment follows the caller string length-limit segment
  // (the arbitration evidence gate segment now closes the demo
  // after it); its printed lines are pinned literals (every
  // value is a fixed task id, amount, or verbatim error, so no
  // normalization is needed).
  const header =
    "Exact-payout gate (requireExactPayout: an underpayment is refused at dispatch, and remainingOwed reads the outstanding balance):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Caller string length limits (dispatch actor, webhook eventId, task id, dispatch idempotencyKey, dispatch payoutRef — each capped at 256 characters — and arbitration evidence capped at 32768 characters, never truncated):",
      ),
    "exact-payout gate segment must follow the caller string length-limit segment",
  );
  for (const line of [
    `  ${DEMO_EXACT_PAYOUT_TASK_ID} (constructed with requireExactPayout: true, quoted ${DEMO_EXACT_PAYOUT_QUOTED}): PAYOUT_COMPLETE payoutAmount ${DEMO_EXACT_PAYOUT_UNDERPAY} -> rejected: "${exactPayoutMismatchError}"; state after rejection: ${exactPayoutStateAfterReject}, history entries: ${exactPayoutHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  ${DEMO_EXACT_PAYOUT_TASK_ID}: remainingOwed before any payment -> undefined (no PAYOUT_COMPLETE entry yet, so there is no balance to report), and still undefined after the refused attempt (the rejection left no trace)`,
    `  ${DEMO_EXACT_PAYOUT_TASK_ID}: PAYOUT_COMPLETE payoutAmount ${DEMO_EXACT_PAYOUT_QUOTED} -> ${exactPayoutTask.state}; remainingOwed -> quoted ${exactPayoutOwedAfterExact?.quoted}, paid ${exactPayoutOwedAfterExact?.paid}, remaining ${exactPayoutOwedAfterExact?.remaining} (minor units — settled exactly as quoted)`,
    `  ${DEMO_EXACT_PAYOUT_TASK_ID}: isSettlementComplete -> ${exactPayoutComplete}, and with { exact: true } -> ${exactPayoutCompleteExact} (the strict reading agrees once the amounts match)`,
    `  ${DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID} (requireExactPayout unset — the advisory default): the same underpayment (quoted ${DEMO_EXACT_PAYOUT_QUOTED}, paid ${DEMO_EXACT_PAYOUT_UNDERPAY}) lands in ${exactPayoutDefaultTask.state}; remainingOwed -> quoted ${exactPayoutDefaultOwed?.quoted}, paid ${exactPayoutDefaultOwed?.paid}, remaining ${exactPayoutDefaultOwed?.remaining} minor units (100.00 still owed)`,
    `  ${DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID}: isSettlementComplete -> ${exactPayoutDefaultComplete}, but with { exact: true } -> ${exactPayoutDefaultCompleteExact} (the default reading only needs a recorded amount; the strict reading compares it to the quote)`,
  ]) {
    assert.ok(text.includes(line), `missing exact-payout line: ${line}`);
  }
  assert.equal(
    lines[lines.indexOf(header) + 6],
    `  ${DEMO_EXACT_PAYOUT_DEFAULT_TASK_ID}: isSettlementComplete -> ${exactPayoutDefaultComplete}, but with { exact: true } -> ${exactPayoutDefaultCompleteExact} (the default reading only needs a recorded amount; the strict reading compares it to the quote)`,
  );
});

test("demo exact-payout gate segment is deterministic: two runs print byte-identical exact-payout lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Exact-payout gate (requireExactPayout: an underpayment is refused at dispatch, and remainingOwed reads the outstanding balance):",
      ),
      // The slice ends before the blank line that opens the
      // installment payout segment that now follows it.
      ls.indexOf(
        "Installment payout (PARTIAL_PAYOUT: a quote settles in tranches, and remainingOwed shrinks with each one):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + underpayment rejection + no-balance line + exact
  // settlement + settlement-complete readings + gate-off
  // landing + verdict split; every value is a pinned literal,
  // so no normalization is needed.
  assert.equal(segA.length, 7);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.exactPayoutMismatchError, b.exactPayoutMismatchError);
  assert.deepEqual(a.exactPayoutOwedAfterExact, b.exactPayoutOwedAfterExact);
  assert.deepEqual(a.exactPayoutDefaultOwed, b.exactPayoutDefaultOwed);
  assert.equal(a.exactPayoutComplete, b.exactPayoutComplete);
  assert.equal(a.exactPayoutCompleteExact, b.exactPayoutCompleteExact);
  assert.equal(a.exactPayoutDefaultComplete, b.exactPayoutDefaultComplete);
  assert.equal(
    a.exactPayoutDefaultCompleteExact,
    b.exactPayoutDefaultCompleteExact,
  );
});

test("demo shows the installment payout segment in-process: two tranches shrink the balance and the closing payment settles exactly as quoted", async () => {
  const {
    partialPayoutTask,
    partialPayoutOwedBefore,
    partialPayoutOwedAfterFirst,
    partialPayoutOwedAfterSecond,
    partialPayoutCompleteAfterSecond,
    partialPayoutOwedAfterClose,
    partialPayoutReport,
    partialPayoutComplete,
    partialPayoutCompleteExact,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The installment task: quoted 100 (10000 minor units), no
  // balance before any payment, still PAYOUT_PENDING after
  // each tranche with the balance falling 10000 -> 7000 ->
  // 4000, still incomplete after the second tranche, and PAID
  // after the closing payment with a zero balance and both
  // settlement-complete readings true.
  assert.equal(partialPayoutTask.id, DEMO_PARTIAL_PAYOUT_TASK_ID);
  assert.equal(partialPayoutOwedBefore, undefined);
  assert.equal(partialPayoutTask.state, "PAID");
  assert.equal(partialPayoutTask.history.length, 10);
  assert.deepEqual(partialPayoutOwedAfterFirst, {
    quoted: 10000,
    paid: 3000,
    remaining: 7000,
  });
  assert.deepEqual(partialPayoutOwedAfterSecond, {
    quoted: 10000,
    paid: 6000,
    remaining: 4000,
  });
  assert.equal(partialPayoutCompleteAfterSecond, false);
  assert.deepEqual(partialPayoutOwedAfterClose, {
    quoted: 10000,
    paid: 10000,
    remaining: 0,
  });
  assert.equal(partialPayoutComplete, true);
  assert.equal(partialPayoutCompleteExact, true);
  // Independent re-read through the library (not the demo's own
  // fields): the two PARTIAL_PAYOUT entries carry the pinned
  // amounts and refs in order and stay in PAYOUT_PENDING, the
  // closing entry carries the final amount and ref, and the
  // rebuilt report matches the demo's field for field.
  const installments = partialPayoutTask.history.filter(
    (entry) => entry.event === "PARTIAL_PAYOUT",
  );
  assert.equal(installments.length, 2);
  assert.equal(installments[0]?.payoutAmount, DEMO_PARTIAL_PAYOUT_FIRST);
  assert.equal(installments[0]?.payoutRef, DEMO_PARTIAL_PAYOUT_FIRST_REF);
  assert.equal(installments[0]?.from, "PAYOUT_PENDING");
  assert.equal(installments[0]?.to, "PAYOUT_PENDING");
  assert.equal(installments[1]?.payoutAmount, DEMO_PARTIAL_PAYOUT_SECOND);
  assert.equal(installments[1]?.payoutRef, DEMO_PARTIAL_PAYOUT_SECOND_REF);
  assert.equal(installments[1]?.from, "PAYOUT_PENDING");
  assert.equal(installments[1]?.to, "PAYOUT_PENDING");
  const completions = partialPayoutTask.history.filter(
    (entry) => entry.event === "PAYOUT_COMPLETE",
  );
  assert.equal(completions.length, 1);
  assert.equal(completions[0]?.payoutAmount, DEMO_PARTIAL_PAYOUT_FINAL);
  assert.equal(completions[0]?.payoutRef, DEMO_PARTIAL_PAYOUT_FINAL_REF);
  assert.deepEqual(remainingOwed(partialPayoutTask), {
    quoted: 10000,
    paid: 10000,
    remaining: 0,
  });
  assert.equal(isSettlementComplete(partialPayoutTask), true);
  assert.equal(
    isSettlementComplete(partialPayoutTask, { exact: true }),
    true,
  );
  assert.deepEqual(partialPayoutReport, {
    taskId: DEMO_PARTIAL_PAYOUT_TASK_ID,
    state: "PAID",
    quoted: 10000,
    paid: 10000,
    remaining: 0,
    payoutRef: DEMO_PARTIAL_PAYOUT_FINAL_REF,
    complete: true,
  });
  assert.deepEqual(
    buildTaskSettlementReport(partialPayoutTask),
    partialPayoutReport,
  );
  // An independent re-drive of the same tranches reproduces the
  // same report — the demo segment is not self-certifying.
  const crossCheck = new TaskLifecycle("cross-check");
  crossCheck.dispatch("PUBLISH");
  crossCheck.dispatch("ACCEPT", {
    quotedAmount: DEMO_PARTIAL_PAYOUT_QUOTED,
  });
  crossCheck.dispatch("START_CAPTURE");
  crossCheck.dispatch("SUBMIT");
  crossCheck.dispatch("BEGIN_REVIEW");
  crossCheck.dispatch("APPROVE");
  crossCheck.dispatch("REQUEST_PAYOUT");
  assert.equal(remainingOwed(crossCheck), undefined);
  crossCheck.dispatch("PARTIAL_PAYOUT", {
    payoutAmount: DEMO_PARTIAL_PAYOUT_FIRST,
    payoutRef: DEMO_PARTIAL_PAYOUT_FIRST_REF,
  });
  assert.deepEqual(remainingOwed(crossCheck), {
    quoted: 10000,
    paid: 3000,
    remaining: 7000,
  });
  crossCheck.dispatch("PARTIAL_PAYOUT", {
    payoutAmount: DEMO_PARTIAL_PAYOUT_SECOND,
    payoutRef: DEMO_PARTIAL_PAYOUT_SECOND_REF,
  });
  assert.deepEqual(remainingOwed(crossCheck), {
    quoted: 10000,
    paid: 6000,
    remaining: 4000,
  });
  assert.equal(isSettlementComplete(crossCheck), false);
  crossCheck.dispatch("PAYOUT_COMPLETE", {
    payoutAmount: DEMO_PARTIAL_PAYOUT_FINAL,
    payoutRef: DEMO_PARTIAL_PAYOUT_FINAL_REF,
  });
  assert.equal(crossCheck.state, "PAID");
  assert.deepEqual(buildTaskSettlementReport(crossCheck), {
    ...partialPayoutReport,
    taskId: "cross-check",
  });

  // The segment follows the exact-payout gate segment (the
  // payout-amount cap segment now follows it); its printed
  // lines are pinned literals (every value is a fixed task id,
  // amount, or reference, so no normalization is needed).
  const header =
    "Installment payout (PARTIAL_PAYOUT: a quote settles in tranches, and remainingOwed shrinks with each one):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Exact-payout gate (requireExactPayout: an underpayment is refused at dispatch, and remainingOwed reads the outstanding balance):",
      ),
    "installment payout segment must follow the exact-payout gate segment",
  );
  assert.ok(
    text.indexOf(
      "Payout-amount cap (maxPayoutAmount: a settlement above the cap is refused at dispatch, exactly at the cap settles):",
    ) > headerAt,
    "payout-amount cap segment must follow the installment payout segment",
  );
  for (const line of [
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID} (quoted ${DEMO_PARTIAL_PAYOUT_QUOTED} — 10000 minor units): remainingOwed before any payment -> undefined (no installment recorded yet, so there is no balance to report)`,
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: PARTIAL_PAYOUT payoutAmount ${DEMO_PARTIAL_PAYOUT_FIRST} payoutRef ${DEMO_PARTIAL_PAYOUT_FIRST_REF} -> PAYOUT_PENDING; remainingOwed -> quoted ${partialPayoutOwedAfterFirst?.quoted}, paid ${partialPayoutOwedAfterFirst?.paid}, remaining ${partialPayoutOwedAfterFirst?.remaining} (minor units)`,
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: PARTIAL_PAYOUT payoutAmount ${DEMO_PARTIAL_PAYOUT_SECOND} payoutRef ${DEMO_PARTIAL_PAYOUT_SECOND_REF} -> PAYOUT_PENDING; remainingOwed -> quoted ${partialPayoutOwedAfterSecond?.quoted}, paid ${partialPayoutOwedAfterSecond?.paid}, remaining ${partialPayoutOwedAfterSecond?.remaining} (minor units); isSettlementComplete -> ${partialPayoutCompleteAfterSecond} (installments alone never close a settlement)`,
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: PAYOUT_COMPLETE payoutAmount ${DEMO_PARTIAL_PAYOUT_FINAL} payoutRef ${DEMO_PARTIAL_PAYOUT_FINAL_REF} -> ${partialPayoutTask.state}; remainingOwed -> quoted ${partialPayoutOwedAfterClose?.quoted}, paid ${partialPayoutOwedAfterClose?.paid}, remaining ${partialPayoutOwedAfterClose?.remaining} (minor units — settled exactly as quoted)`,
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: buildTaskSettlementReport -> ${JSON.stringify(partialPayoutReport)}; isSettlementComplete -> ${partialPayoutComplete}, and with { exact: true } -> ${partialPayoutCompleteExact} (the strict reading agrees once the cumulative amount matches the quote)`,
  ]) {
    assert.ok(text.includes(line), `missing installment payout line: ${line}`);
  }
  assert.equal(
    lines[lines.indexOf(header) + 5],
    `  ${DEMO_PARTIAL_PAYOUT_TASK_ID}: buildTaskSettlementReport -> ${JSON.stringify(partialPayoutReport)}; isSettlementComplete -> ${partialPayoutComplete}, and with { exact: true } -> ${partialPayoutCompleteExact} (the strict reading agrees once the cumulative amount matches the quote)`,
  );
});

test("demo installment payout segment is deterministic: two runs print byte-identical installment lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Installment payout (PARTIAL_PAYOUT: a quote settles in tranches, and remainingOwed shrinks with each one):",
      ),
      // The slice ends before the blank line that opens the
      // payout-amount cap segment that now follows it.
      ls.indexOf(
        "Payout-amount cap (maxPayoutAmount: a settlement above the cap is refused at dispatch, exactly at the cap settles):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + no-balance line + first tranche + second tranche
  // + closing payment + settlement report; every value is a
  // pinned literal, so no normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(
    a.partialPayoutOwedAfterFirst,
    b.partialPayoutOwedAfterFirst,
  );
  assert.deepEqual(
    a.partialPayoutOwedAfterSecond,
    b.partialPayoutOwedAfterSecond,
  );
  assert.deepEqual(
    a.partialPayoutOwedAfterClose,
    b.partialPayoutOwedAfterClose,
  );
  assert.deepEqual(a.partialPayoutReport, b.partialPayoutReport);
  assert.equal(a.partialPayoutComplete, b.partialPayoutComplete);
  assert.equal(a.partialPayoutCompleteExact, b.partialPayoutCompleteExact);
});

test("demo shows the payout-amount cap segment in-process: a below-cap settlement lands, an over-cap settlement is refused with no trace, and exactly at the cap settles", async () => {
  const {
    payoutCapTask,
    payoutCap,
    payoutCapBelowAmount,
    payoutCapRejectTask,
    payoutCapRejectError,
    payoutCapStateAfterReject,
    payoutCapHistoryLengthAfterReject,
    payoutCapBoundaryAmount,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The below-cap task: constructed with the 5000 cap, settles
  // 4000 into PAID (8 history entries — 7 to PAYOUT_PENDING
  // plus the PAYOUT_COMPLETE).
  assert.equal(payoutCap, DEMO_PAYOUT_CAP);
  assert.equal(payoutCapBelowAmount, DEMO_PAYOUT_CAP_BELOW);
  assert.equal(payoutCapTask.id, DEMO_PAYOUT_CAP_TASK_ID);
  assert.equal(payoutCapTask.state, "PAID");
  assert.equal(payoutCapTask.history.length, 8);
  // Independent re-read through the library (not the demo's own
  // fields): the only PAYOUT_COMPLETE entry carries 4000 with
  // the pinned ref.
  const belowCompletions = payoutCapTask.history.filter(
    (entry) => entry.event === "PAYOUT_COMPLETE",
  );
  assert.equal(belowCompletions.length, 1);
  assert.equal(belowCompletions[0]?.payoutAmount, DEMO_PAYOUT_CAP_BELOW);
  assert.equal(belowCompletions[0]?.payoutRef, DEMO_PAYOUT_CAP_REF);

  // The cap-reject task: the over-cap 6000 settlement is refused
  // with the verbatim cap error (built here from the pinned
  // constants and the gate's documented wording, never read off
  // the demo's own field), state and history untouched; the
  // at-cap 5000 settlement then lands in PAID.
  assert.equal(payoutCapRejectTask.id, DEMO_PAYOUT_CAP_REJECT_TASK_ID);
  assert.equal(
    payoutCapRejectError,
    `payout amount exceeds maxPayoutAmount: PAYOUT_COMPLETE payoutAmount ${DEMO_PAYOUT_CAP_OVER} exceeds maxPayoutAmount ${DEMO_PAYOUT_CAP}`,
  );
  assert.equal(payoutCapStateAfterReject, "PAYOUT_PENDING");
  assert.equal(payoutCapHistoryLengthAfterReject, 7);
  assert.equal(payoutCapBoundaryAmount, DEMO_PAYOUT_CAP);
  assert.equal(payoutCapRejectTask.state, "PAID");
  assert.equal(payoutCapRejectTask.history.length, 8);
  const capCompletions = payoutCapRejectTask.history.filter(
    (entry) => entry.event === "PAYOUT_COMPLETE",
  );
  assert.equal(capCompletions.length, 1);
  assert.equal(capCompletions[0]?.payoutAmount, DEMO_PAYOUT_CAP);
  assert.equal(capCompletions[0]?.payoutRef, DEMO_PAYOUT_CAP_REJECT_REF);
  // An independent re-drive of the same cap reproduces the
  // rejection — the demo segment is not self-certifying.
  const crossCheck = new TaskLifecycle("cross-check", {
    maxPayoutAmount: DEMO_PAYOUT_CAP,
  });
  for (const event of [
    "PUBLISH",
    "ACCEPT",
    "START_CAPTURE",
    "SUBMIT",
    "BEGIN_REVIEW",
    "APPROVE",
    "REQUEST_PAYOUT",
  ] as const) {
    crossCheck.dispatch(event);
  }
  assert.equal(crossCheck.state, "PAYOUT_PENDING");
  assert.equal(crossCheck.history.length, 7);
  assert.throws(
    () =>
      crossCheck.dispatch("PAYOUT_COMPLETE", {
        payoutAmount: DEMO_PAYOUT_CAP_OVER,
      }),
    (err: unknown) =>
      err instanceof Error && err.message === payoutCapRejectError,
    "the same cap rejects the same over-cap settlement outside the demo",
  );
  assert.equal(crossCheck.state, "PAYOUT_PENDING");
  assert.equal(crossCheck.history.length, 7);
  crossCheck.dispatch("PAYOUT_COMPLETE", {
    payoutAmount: DEMO_PAYOUT_CAP,
  });
  assert.equal(crossCheck.state, "PAID");

  // The segment follows the exact-payout gate segment (the
  // arbitration evidence gate segment now closes the demo
  // after it); its printed lines are pinned literals (every
  // value is a fixed task id, amount, or verbatim error, so no
  // normalization is needed).
  const header =
    "Payout-amount cap (maxPayoutAmount: a settlement above the cap is refused at dispatch, exactly at the cap settles):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Exact-payout gate (requireExactPayout: an underpayment is refused at dispatch, and remainingOwed reads the outstanding balance):",
      ),
    "payout-amount cap segment must follow the exact-payout gate segment",
  );
  assert.ok(
    text.indexOf(
      "Arbitration evidence gate (requireArbitrationEvidence: an unevidenced ruling is refused at dispatch, and the evidence reference lands verbatim on the audit entry):",
    ) > headerAt,
    "arbitration evidence gate segment must follow the payout-amount cap segment",
  );
  for (const line of [
    `  ${DEMO_PAYOUT_CAP_TASK_ID} (constructed with maxPayoutAmount: ${DEMO_PAYOUT_CAP}): PAYOUT_COMPLETE payoutAmount ${DEMO_PAYOUT_CAP_BELOW} -> ${payoutCapTask.state}; history entries: ${payoutCapTask.history.length} (below the cap — the settlement lands as an ordinary PAYOUT_COMPLETE)`,
    `  ${DEMO_PAYOUT_CAP_REJECT_TASK_ID} (constructed with maxPayoutAmount: ${DEMO_PAYOUT_CAP}): PAYOUT_COMPLETE payoutAmount ${DEMO_PAYOUT_CAP_OVER} -> rejected: "${payoutCapRejectError}"; state after rejection: ${payoutCapStateAfterReject}, history entries: ${payoutCapHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  ${DEMO_PAYOUT_CAP_REJECT_TASK_ID}: PAYOUT_COMPLETE payoutAmount ${DEMO_PAYOUT_CAP} -> ${payoutCapRejectTask.state}; history entries: ${payoutCapRejectTask.history.length} (exactly at the cap settles — the boundary is inclusive)`,
  ]) {
    assert.ok(text.includes(line), `missing payout-amount cap line: ${line}`);
  }
});

test("demo payout-amount cap segment is deterministic: two runs print byte-identical payout-cap lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Payout-amount cap (maxPayoutAmount: a settlement above the cap is refused at dispatch, exactly at the cap settles):",
      ),
      // The slice ends before the blank line that opens the
      // arbitration evidence gate segment that now closes the demo.
      ls.indexOf(
        "Arbitration evidence gate (requireArbitrationEvidence: an unevidenced ruling is refused at dispatch, and the evidence reference lands verbatim on the audit entry):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + below-cap landing + over-cap rejection + at-cap
  // landing; every value is a pinned literal, so no
  // normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(a.payoutCapRejectError, b.payoutCapRejectError);
  assert.equal(a.payoutCapStateAfterReject, b.payoutCapStateAfterReject);
  assert.equal(
    a.payoutCapHistoryLengthAfterReject,
    b.payoutCapHistoryLengthAfterReject,
  );
});

test("demo shows the arbitration evidence gate segment in-process: an unevidenced ruling is refused at dispatch, the evidenced ruling lands with the reference verbatim, and evidence on a non-arbitration event is refused", async () => {
  const {
    arbitrationEvidenceTask,
    arbitrationEvidenceMissingError,
    arbitrationEvidenceStateAfterReject,
    arbitrationEvidenceHistoryLengthAfterReject,
    arbitrationEvidenceRecorded,
    arbitrationEvidenceOtherEventTask,
    arbitrationEvidenceOtherEventError,
    arbitrationEvidenceOtherEventStateAfterReject,
    arbitrationEvidenceOtherEventHistoryLengthAfterReject,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The gate-on task: driven to DISPUTED, unevidenced ruling
  // refused with the verbatim error (built here from the pinned
  // constants and the gate's documented wording, never read off
  // the demo's own field), state and history untouched, then the
  // evidenced ruling lands in APPROVED with the reference
  // recorded verbatim on the ruling's audit entry.
  assert.equal(
    arbitrationEvidenceTask.id,
    DEMO_ARBITRATION_EVIDENCE_TASK_ID,
  );
  assert.equal(
    arbitrationEvidenceMissingError,
    `arbitration evidence required: dispatch("ARBITRATE_APPROVE") requires a non-empty evidence reference when requireArbitrationEvidence is enabled`,
  );
  assert.equal(arbitrationEvidenceStateAfterReject, "DISPUTED");
  assert.equal(arbitrationEvidenceHistoryLengthAfterReject, 7);
  assert.equal(arbitrationEvidenceTask.state, "APPROVED");
  assert.equal(arbitrationEvidenceTask.history.length, 8);
  // Independent re-read through the library (not the demo's own
  // fields): the ruling entry carries the evidence verbatim, and
  // the refused unevidenced attempt left no entry behind.
  const rulingEntries = arbitrationEvidenceTask.history.filter(
    (entry) => entry.event === "ARBITRATE_APPROVE",
  );
  assert.equal(rulingEntries.length, 1);
  assert.equal(rulingEntries[0]?.evidence, DEMO_ARBITRATION_EVIDENCE);
  assert.equal(arbitrationEvidenceRecorded, DEMO_ARBITRATION_EVIDENCE);
  assert.equal(
    arbitrationEvidenceTask.history[arbitrationEvidenceTask.history.length - 1]
      ?.event,
    "ARBITRATE_APPROVE",
  );

  // The gate-off probe task: evidence on PUBLISH is refused with
  // the verbatim arbitration-only error, gate on or off, leaving
  // DRAFT / 0 entries.
  assert.equal(
    arbitrationEvidenceOtherEventTask.id,
    DEMO_ARBITRATION_EVIDENCE_OTHER_EVENT_TASK_ID,
  );
  assert.equal(
    arbitrationEvidenceOtherEventError,
    `invalid dispatch options: evidence only allowed on ARBITRATE_APPROVE/ARBITRATE_REJECT/ARBITRATE_SPLIT events, got PUBLISH`,
  );
  assert.equal(arbitrationEvidenceOtherEventStateAfterReject, "DRAFT");
  assert.equal(arbitrationEvidenceOtherEventHistoryLengthAfterReject, 0);
  assert.equal(arbitrationEvidenceOtherEventTask.state, "DRAFT");
  assert.equal(arbitrationEvidenceOtherEventTask.history.length, 0);

  // The segment follows the payout-amount cap segment and is
  // itself followed by the signed quorum snapshot segment; its
  // printed lines are pinned literals (every value is a fixed
  // task id, evidence reference, or verbatim error, so no
  // normalization is needed).
  const header =
    "Arbitration evidence gate (requireArbitrationEvidence: an unevidenced ruling is refused at dispatch, and the evidence reference lands verbatim on the audit entry):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Exact-payout gate (requireExactPayout: an underpayment is refused at dispatch, and remainingOwed reads the outstanding balance):",
      ),
    "arbitration evidence gate segment must follow the exact-payout gate segment",
  );
  for (const line of [
    `  ${DEMO_ARBITRATION_EVIDENCE_TASK_ID} (constructed with requireArbitrationEvidence: true): ARBITRATE_APPROVE with no evidence -> rejected: "${arbitrationEvidenceMissingError}"; state after rejection: ${arbitrationEvidenceStateAfterReject}, history entries: ${arbitrationEvidenceHistoryLengthAfterReject} (nothing was appended — the gate is fail-fast, checked before the audit entry is written)`,
    `  ${DEMO_ARBITRATION_EVIDENCE_TASK_ID}: ARBITRATE_APPROVE with evidence "${DEMO_ARBITRATION_EVIDENCE}" -> ${arbitrationEvidenceTask.state}; audit entry evidence -> "${arbitrationEvidenceRecorded}" (recorded verbatim on the ruling's history entry)`,
    `  ${DEMO_ARBITRATION_EVIDENCE_OTHER_EVENT_TASK_ID} (requireArbitrationEvidence unset — the arbitration-only rule holds with the gate off too): PUBLISH with evidence -> rejected: "${arbitrationEvidenceOtherEventError}"; state after rejection: ${arbitrationEvidenceOtherEventStateAfterReject}, history entries: ${arbitrationEvidenceOtherEventHistoryLengthAfterReject} (evidence is only allowed on ARBITRATE_APPROVE / ARBITRATE_REJECT / ARBITRATE_SPLIT)`,
  ]) {
    assert.ok(text.includes(line), `missing arbitration evidence line: ${line}`);
  }
  assert.ok(
    text.indexOf(
      "Signed quorum snapshot (exportSignedQuorumSnapshot / restoreSignedQuorumSnapshot across a restart, with the verified-vote arbitration gate):",
    ) > headerAt,
    "signed quorum snapshot segment must follow the arbitration evidence gate segment",
  );
  assert.equal(
    lines[lines.indexOf(header) + 4],
    "",
    "a blank line separates the arbitration evidence gate segment from the signed quorum snapshot segment",
  );
});

test("demo arbitration evidence gate segment is deterministic: two runs print byte-identical arbitration evidence lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Arbitration evidence gate (requireArbitrationEvidence: an unevidenced ruling is refused at dispatch, and the evidence reference lands verbatim on the audit entry):",
      ),
      // The slice ends before the blank line that opens the
      // signed quorum snapshot segment that now closes the demo.
      ls.indexOf(
        "Signed quorum snapshot (exportSignedQuorumSnapshot / restoreSignedQuorumSnapshot across a restart, with the verified-vote arbitration gate):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + unevidenced rejection + evidenced ruling +
  // arbitration-only probe; every value is a pinned literal,
  // so no normalization is needed.
  assert.equal(segA.length, 4);
  assert.deepEqual(segA, segment(b.lines));
  assert.equal(
    a.arbitrationEvidenceMissingError,
    b.arbitrationEvidenceMissingError,
  );
  assert.equal(
    a.arbitrationEvidenceRecorded,
    b.arbitrationEvidenceRecorded,
  );
  assert.equal(
    a.arbitrationEvidenceOtherEventError,
    b.arbitrationEvidenceOtherEventError,
  );
});

test("demo shows the signed quorum snapshot segment in-process: a verified quorum survives a signed restart, gates the arbitration, and a forged flag is refused", async () => {
  const {
    signedQuorumTask,
    signedQuorumEnvelope,
    signedQuorumRestored,
    signedQuorumTamperedError,
    signedQuorumDiff,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The task: driven to DISPUTED under fixed timestamps, then
  // arbitrated to APPROVED through the restored quorum under
  // the verified-only gate — the ruling entry is the last one.
  assert.equal(signedQuorumTask.id, DEMO_SIGNED_QUORUM_TASK_ID);
  assert.equal(signedQuorumTask.state, "APPROVED");
  assert.equal(signedQuorumTask.history.length, 8);
  assert.equal(
    signedQuorumTask.history[signedQuorumTask.history.length - 1]?.event,
    "ARBITRATE_APPROVE",
  );
  assert.equal(
    signedQuorumTask.history[signedQuorumTask.history.length - 1]?.at,
    DEMO_SIGNED_QUORUM_NOW,
  );

  // The envelope: v 1, a 64-hex MAC, the fixed expiry, and exactly
  // the two verified approvals (mod-1 without evidence, mod-2
  // with the pinned reference) — read back independently of the
  // demo's own fields.
  assert.equal(signedQuorumEnvelope.v, 1);
  assert.match(signedQuorumEnvelope.mac, /^[0-9a-f]{64}$/);
  assert.equal(
    signedQuorumEnvelope.expiresAt,
    DEMO_SIGNED_QUORUM_EXPIRES_AT,
  );
  assert.equal(signedQuorumEnvelope.snapshot.threshold, 2);
  assert.deepEqual(signedQuorumEnvelope.snapshot.signers, [
    "mod-1",
    "mod-2",
    "mod-3",
  ]);
  assert.deepEqual(signedQuorumEnvelope.snapshot.approvals, [
    { signerId: "mod-1", at: DEMO_SIGNED_QUORUM_NOW, verified: true },
    {
      signerId: "mod-2",
      at: DEMO_SIGNED_QUORUM_NOW,
      evidence: DEMO_SIGNED_QUORUM_EVIDENCE,
      verified: true,
    },
  ]);

  // Independent re-export: a fresh quorum built here with its own
  // generated keys, the same fixed clock / evidence / secret /
  // expiry, exports the byte-identical envelope — the MAC covers
  // the snapshot only, so no key or signature bytes leak into it
  // and the demo output cannot vary between runs.
  const reKeys = ["mod-1", "mod-2", "mod-3"].map(() =>
    generateKeyPairSync("ed25519"),
  );
  const rePublicKeys: Record<string, import("node:crypto").KeyObject> = {};
  const rePrivateKeys: Record<string, import("node:crypto").KeyObject> = {};
  for (const [i, signerId] of ["mod-1", "mod-2", "mod-3"].entries()) {
    rePublicKeys[signerId] = reKeys[i]!.publicKey;
    rePrivateKeys[signerId] = reKeys[i]!.privateKey;
  }
  const reConfig = {
    threshold: 2,
    signers: ["mod-1", "mod-2", "mod-3"],
    now: () => Date.parse(DEMO_SIGNED_QUORUM_NOW),
    signerPublicKeys: rePublicKeys,
  };
  const reQuorum = createQuorum(reConfig);
  reQuorum.approveSigned(
    "mod-1",
    sign(null, approvalStatement("mod-1"), rePrivateKeys["mod-1"]!),
  );
  reQuorum.approveSigned(
    "mod-2",
    sign(null, approvalStatement("mod-2"), rePrivateKeys["mod-2"]!),
    DEMO_SIGNED_QUORUM_EVIDENCE,
  );
  assert.deepEqual(
    exportSignedQuorumSnapshot(reQuorum, DEMO_SIGNED_QUORUM_SECRET, {
      expiresAt: DEMO_SIGNED_QUORUM_EXPIRES_AT,
    }),
    signedQuorumEnvelope,
  );

  // Independent restore: the demo envelope restores under a
  // fresh config (different keys — restore checks the MAC under
  // the secret, never the signatures) with both verified votes
  // counting, before the demo's own mod-3 claim.
  const reRestored = restoreSignedQuorumSnapshot(
    reConfig,
    JSON.parse(JSON.stringify(signedQuorumEnvelope)) as unknown,
    DEMO_SIGNED_QUORUM_SECRET,
    { now: Date.parse(DEMO_SIGNED_QUORUM_NOW) },
  );
  assert.equal(reRestored.hasQuorum(), true);
  assert.equal(reRestored.approvalCount(), 2);
  assert.equal(reRestored.verifiedApprovalCount(), 2);

  // The tampered copy: flipping mod-2's verified flag is refused
  // with the verbatim MAC-mismatch error (built here from the
  // documented wording, never read off the demo's own field).
  assert.equal(
    signedQuorumTamperedError,
    "Quorum: signed snapshot MAC mismatch: the snapshot was tampered with or the secret is wrong",
  );

  // The restored quorum the demo kept: the plain mod-3 claim
  // after the restore brought it to 3 approvals with the
  // verified count still 2 — the mod-3 entry carries no flag.
  assert.equal(signedQuorumRestored.hasQuorum(), true);
  assert.equal(signedQuorumRestored.approvalCount(), 3);
  assert.equal(signedQuorumRestored.verifiedApprovalCount(), 2);
  assert.deepEqual(signedQuorumRestored.approvals(), [
    "mod-1",
    "mod-2",
    "mod-3",
  ]);
  const mod3Entry = signedQuorumRestored
    .approvalLog()
    .find((entry) => entry.signerId === "mod-3");
  assert.equal(mod3Entry?.at, DEMO_SIGNED_QUORUM_NOW);
  assert.equal(mod3Entry?.verified, undefined);

  // The diff: exactly the added mod-3 approval, nothing removed
  // or modified — the restored quorum's extra vote shows up as
  // a diff, not a rewrite.
  assert.equal(signedQuorumDiff.approvalsChanged, true);
  assert.deepEqual(signedQuorumDiff.approvalsAdded, [
    { signerId: "mod-3", at: DEMO_SIGNED_QUORUM_NOW },
  ]);
  assert.equal(signedQuorumDiff.approvalsRemoved, undefined);
  assert.equal(signedQuorumDiff.approvalsModified, undefined);

  // The segment follows the arbitration evidence gate segment (the
  // arbitrated split segment closes the demo after it); its printed
  // lines are pinned literals (every value is a fixed task id,
  // evidence reference, verbatim error, or the deterministic MAC
  // prefix, so no normalization is needed).
  const header =
    "Signed quorum snapshot (exportSignedQuorumSnapshot / restoreSignedQuorumSnapshot across a restart, with the verified-vote arbitration gate):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Arbitration evidence gate (requireArbitrationEvidence: an unevidenced ruling is refused at dispatch, and the evidence reference lands verbatim on the audit entry):",
      ),
    "signed quorum snapshot segment must follow the arbitration evidence gate segment",
  );
  for (const line of [
    `  ${DEMO_SIGNED_QUORUM_TASK_ID}: 2-of-3 moderator quorum — mod-1 and mod-2 approved with Ed25519 signatures at ${DEMO_SIGNED_QUORUM_NOW} (verified: true; mod-2 with evidence "${DEMO_SIGNED_QUORUM_EVIDENCE}"); threshold 2 reached`,
    `  exportSignedQuorumSnapshot(): v ${signedQuorumEnvelope.v}, mac ${signedQuorumEnvelope.mac.slice(0, 16)}… (64 lowercase hex chars, HMAC-SHA256 over the canonical snapshot under the demo secret — the secret is never printed or persisted), expiresAt ${signedQuorumEnvelope.expiresAt}, ${signedQuorumEnvelope.snapshot.approvals.length} approvals (2 verified)`,
    `  tampered envelope rejected: flipping mod-2's verified flag throws "${signedQuorumTamperedError}" — a rewritten snapshot fails before any snapshot parsing`,
    `  after JSON round-trip + restoreSignedQuorumSnapshot(): hasQuorum true, approvalCount 2, verifiedApprovalCount 2 — the verified flags survived the restart because the MAC proves they were written by a holder of the secret`,
    `  restored quorum: mod-3 approves (plain claim) -> approvalCount 3, verifiedApprovalCount still 2; dispatchArbitration(..., "approve", { requireVerifiedApprovals: true }) -> ${signedQuorumTask.state} (history entries: ${signedQuorumTask.history.length})`,
    `  diffQuorumSnapshots(exported, restored): approvalsChanged ${signedQuorumDiff.approvalsChanged}, approvalsAdded mod-3 at ${signedQuorumDiff.approvalsAdded?.[0]?.at} — the restored quorum's extra vote shows up as a diff, not a rewrite`,
  ]) {
    assert.ok(text.includes(line), `missing signed quorum line: ${line}`);
  }
  // The diff line no longer closes the demo — the arbitrated split
  // segment follows it (its own test pins the demo's last line).
  const diffLine = `  diffQuorumSnapshots(exported, restored): approvalsChanged ${signedQuorumDiff.approvalsChanged}, approvalsAdded mod-3 at ${signedQuorumDiff.approvalsAdded?.[0]?.at} — the restored quorum's extra vote shows up as a diff, not a rewrite`;
  const diffAt = lines.indexOf(diffLine);
  assert.ok(diffAt >= 0, "missing signed quorum diff line");
  assert.equal(lines[diffAt + 1], "");
  assert.equal(
    lines[diffAt + 2],
    "Arbitrated split (a disputed task split 70/30 by 5-of-5 quorum — the third arbitration outcome):",
  );
  // The demo secret never appears in the printed output.
  assert.equal(text.includes(DEMO_SIGNED_QUORUM_SECRET), false);
});

test("demo signed quorum snapshot segment is deterministic: two runs print byte-identical signed quorum lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Signed quorum snapshot (exportSignedQuorumSnapshot / restoreSignedQuorumSnapshot across a restart, with the verified-vote arbitration gate):",
      ),
      // The slice stops at the blank separator before the
      // arbitrated split segment, which closes the demo after it.
      ls.indexOf(
        "Arbitrated split (a disputed task split 70/30 by 5-of-5 quorum — the third arbitration outcome):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + quorum votes + export + tamper + restore + ruling
  // + diff; every value is a pinned literal or the
  // deterministic MAC prefix, so no normalization is needed.
  assert.equal(segA.length, 7);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.signedQuorumEnvelope, b.signedQuorumEnvelope);
  assert.equal(a.signedQuorumTamperedError, b.signedQuorumTamperedError);
  assert.deepEqual(a.signedQuorumDiff, b.signedQuorumDiff);
});

test("demo arbitrated split segment walks ARBITRATE_SPLIT to SPLIT_SETTLED", async () => {
  const { arbitrationSplitTask, arbitrationSplitSettlement, lines } =
    await runDemo();
  const text = lines.join("\n");

  // The task: quoted 106.30, driven to DISPUTED under fixed
  // timestamps, then split 70/30 by a 5-of-5 quorum — the ruling
  // entry is the last one.
  assert.equal(arbitrationSplitTask.id, DEMO_ARBITRATION_SPLIT_TASK_ID);
  assert.equal(arbitrationSplitTask.state, "SPLIT_SETTLED");
  assert.equal(arbitrationSplitTask.history.length, 8);
  const last =
    arbitrationSplitTask.history[arbitrationSplitTask.history.length - 1]!;
  assert.deepEqual(
    [last.event, last.from, last.to, last.at, last.actor, last.evidence],
    [
      "ARBITRATE_SPLIT",
      "DISPUTED",
      "SPLIT_SETTLED",
      DEMO_ARBITRATION_SPLIT_NOW,
      "moderator",
      DEMO_ARBITRATION_SPLIT_EVIDENCE,
    ],
  );
  assert.deepEqual(last.splitCents, {
    workerCents: DEMO_ARBITRATION_SPLIT_WORKER_CENTS,
    refundCents: DEMO_ARBITRATION_SPLIT_REFUND_CENTS,
  });

  // The settlement: the pure division recomputed from the quote
  // alone agrees with the ruling entry, share for share.
  assert.deepEqual(arbitrationSplitSettlement, {
    grossCents: DEMO_ARBITRATION_SPLIT_GROSS_CENTS,
    workerCents: DEMO_ARBITRATION_SPLIT_WORKER_CENTS,
    refundCents: DEMO_ARBITRATION_SPLIT_REFUND_CENTS,
    balanced: true,
  });
  assert.equal(
    arbitrationSplitSettlement.workerCents +
      arbitrationSplitSettlement.refundCents,
    DEMO_ARBITRATION_SPLIT_GROSS_CENTS,
  );

  // Independent re-derivation: a fresh task driven here with the
  // same quote and the same 70/30 split through a fresh 5-of-5
  // quorum lands in the same terminal state with the same ruling
  // entry — the demo segment is not self-certifying.
  const reTask = new TaskLifecycle("split-recheck");
  for (const [event, actor, at] of [
    ["PUBLISH", "researcher", "2026-04-05T09:00:00.000Z"],
    ["ACCEPT", "contributor", "2026-04-05T09:05:00.000Z"],
    ["START_CAPTURE", "contributor", "2026-04-05T09:10:00.000Z"],
    ["SUBMIT", "contributor", "2026-04-05T09:15:00.000Z"],
    ["BEGIN_REVIEW", "reviewer", "2026-04-05T09:20:00.000Z"],
    ["REJECT", "reviewer", "2026-04-05T09:25:00.000Z"],
    ["DISPUTE", "contributor", "2026-04-05T09:30:00.000Z"],
  ] as const) {
    reTask.dispatch(event, {
      actor,
      at,
      ...(event === "ACCEPT"
        ? { quotedAmount: DEMO_ARBITRATION_SPLIT_QUOTED }
        : {}),
    });
  }
  const reQuorum = createQuorum({
    threshold: 5,
    signers: ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5"],
  });
  for (const s of ["mod-1", "mod-2", "mod-3", "mod-4", "mod-5"]) {
    reQuorum.approve(s);
  }
  assert.equal(
    dispatchArbitration(reTask, reQuorum, "split", {
      split: {
        workerCents: DEMO_ARBITRATION_SPLIT_WORKER_CENTS,
        refundCents: DEMO_ARBITRATION_SPLIT_REFUND_CENTS,
      },
      actor: "moderator",
      at: DEMO_ARBITRATION_SPLIT_NOW,
      evidence: DEMO_ARBITRATION_SPLIT_EVIDENCE,
    }),
    "SPLIT_SETTLED",
  );
  assert.deepEqual(
    reTask.history[reTask.history.length - 1]!.splitCents,
    arbitrationSplitTask.history[
      arbitrationSplitTask.history.length - 1
    ]!.splitCents,
  );
  assert.deepEqual(
    settleArbitrationSplitCents({
      grossCents: DEMO_ARBITRATION_SPLIT_GROSS_CENTS,
      workerCents: DEMO_ARBITRATION_SPLIT_WORKER_CENTS,
    }),
    arbitrationSplitSettlement,
  );

  // The hash chain covers the split entry: the intact history
  // verifies, and a detached copy with the worker share moved by
  // one cent (refund moved the other way, so the sum still matches)
  // does not.
  assert.equal(verifyHistoryChain(arbitrationSplitTask.history), true);
  const tampered = arbitrationSplitTask.history.map((entry) => {
    const copy = { ...entry };
    if (entry.splitCents !== undefined) {
      copy.splitCents = { ...entry.splitCents };
    }
    return copy;
  });
  const tamperedSplit = tampered[tampered.length - 1]!;
  tamperedSplit.splitCents = {
    workerCents: DEMO_ARBITRATION_SPLIT_WORKER_CENTS + 1,
    refundCents: DEMO_ARBITRATION_SPLIT_REFUND_CENTS - 1,
  };
  assert.equal(verifyHistoryChain(tampered), false);

  // The segment follows the signed quorum snapshot segment
  // (the settlement report transport segment now closes the
  // demo); its printed lines are pinned literals (every value is
  // a fixed task id, quote, share, or the deterministic chain
  // verdict, so no normalization is needed).
  const header =
    "Arbitrated split (a disputed task split 70/30 by 5-of-5 quorum — the third arbitration outcome):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Signed quorum snapshot (exportSignedQuorumSnapshot / restoreSignedQuorumSnapshot across a restart, with the verified-vote arbitration gate):",
      ),
    "arbitrated split segment must follow the signed quorum snapshot segment",
  );
  for (const line of [
    `  ${DEMO_ARBITRATION_SPLIT_TASK_ID} (quoted ${DEMO_ARBITRATION_SPLIT_QUOTED}): PUBLISH -> ACCEPT -> START_CAPTURE -> SUBMIT -> BEGIN_REVIEW -> REJECT -> DISPUTE -> ARBITRATE_SPLIT by quorum 5/5 — final state SPLIT_SETTLED (8 audit entries)`,
    `  split recorded on the audit entry: worker ${DEMO_ARBITRATION_SPLIT_WORKER_CENTS} cents / refund ${DEMO_ARBITRATION_SPLIT_REFUND_CENTS} cents — the two shares sum to the quoted ${DEMO_ARBITRATION_SPLIT_GROSS_CENTS} cents, nothing stays payable`,
    `  settleArbitrationSplitCents(grossCents ${arbitrationSplitSettlement.grossCents}, workerCents ${arbitrationSplitSettlement.workerCents}) -> workerCents ${arbitrationSplitSettlement.workerCents}, refundCents ${arbitrationSplitSettlement.refundCents}, balanced ${arbitrationSplitSettlement.balanced} — the same division the ruling recorded, recomputed from the quote alone (no fee leg: the worker is paid in full, the remainder refunded in full)`,
    `  evidence "${DEMO_ARBITRATION_SPLIT_EVIDENCE}" recorded verbatim on the ruling entry; verifyHistoryChain: true (the split entry is covered by the audit hash chain)`,
  ]) {
    assert.ok(text.includes(line), `missing arbitrated split line: ${line}`);
  }
  assert.equal(
    lines[lines.indexOf(header) + 4],
    `  evidence "${DEMO_ARBITRATION_SPLIT_EVIDENCE}" recorded verbatim on the ruling entry; verifyHistoryChain: true (the split entry is covered by the audit hash chain)`,
  );
});

test("demo arbitrated split segment is deterministic: two runs print byte-identical arbitrated split lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Arbitrated split (a disputed task split 70/30 by 5-of-5 quorum — the third arbitration outcome):",
      ),
      // The slice ends before the blank line that opens the
      // settlement report transport segment that now follows it.
      ls.indexOf(
        "Settlement report transport (one report as JSON, the before/after diff across the closing payment, and a three-report NDJSON batch):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + task chain + split record + settlement recomputation
  // + evidence/chain line; every value is a pinned literal or the
  // deterministic chain verdict, so no normalization is needed.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(
    a.arbitrationSplitSettlement,
    b.arbitrationSplitSettlement,
  );
});

test("demo shows the settlement report transport segment in-process: mid-installment JSON round-trip, before/after diff, and NDJSON batch", async () => {
  const {
    reportTransportTask,
    reportTransportBefore,
    reportTransportJson,
    reportTransportParsed,
    reportTransportReRendered,
    reportTransportAfter,
    reportTransportDiff,
    reportTransportBatch,
    reportTransportNdjson,
    reportTransportImported,
    reportTransportReExported,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The transport task: quoted 100 (10000 minor units), one
  // installment of 30, then the closing payment of 70.
  assert.equal(reportTransportTask.id, DEMO_REPORT_TRANSPORT_TASK_ID);
  assert.equal(reportTransportTask.state, "PAID");
  assert.equal(reportTransportTask.history.length, 9);
  assert.deepEqual(reportTransportBefore, {
    taskId: DEMO_REPORT_TRANSPORT_TASK_ID,
    state: "PAYOUT_PENDING",
    quoted: 10000,
    paid: 3000,
    remaining: 7000,
    complete: false,
  });
  assert.deepEqual(reportTransportAfter, {
    taskId: DEMO_REPORT_TRANSPORT_TASK_ID,
    state: "PAID",
    quoted: 10000,
    paid: 10000,
    remaining: 0,
    payoutRef: DEMO_REPORT_TRANSPORT_FINAL_REF,
    complete: true,
  });
  // JSON round-trip: canonical text pinned byte for byte, the
  // parsed report deep-equals the before report, and the
  // re-render is byte-identical. Independent re-read through
  // the library, not the demo's own fields.
  assert.equal(
    reportTransportJson,
    '{"complete":false,"paid":3000,"quoted":10000,"remaining":7000,"state":"PAYOUT_PENDING","taskId":"DEMO-120"}',
  );
  assert.deepEqual(reportTransportParsed, reportTransportBefore);
  assert.equal(reportTransportReRendered, reportTransportJson);
  assert.equal(
    renderTaskSettlementReportJson(reportTransportBefore),
    reportTransportJson,
  );
  assert.deepEqual(
    parseTaskSettlementReportJson(reportTransportJson),
    reportTransportBefore,
  );
  assert.deepEqual(
    buildTaskSettlementReport(reportTransportTask),
    reportTransportAfter,
  );
  // The diff reports exactly the five moved fields; the quote
  // did not move, so there is no quotedChanged.
  assert.deepEqual(reportTransportDiff, {
    stateChanged: { from: "PAYOUT_PENDING", to: "PAID" },
    paidChanged: { from: 3000, to: 10000 },
    remainingChanged: { from: 7000, to: 0 },
    payoutRefChanged: {
      from: undefined,
      to: DEMO_REPORT_TRANSPORT_FINAL_REF,
    },
    completeChanged: { from: false, to: true },
  });
  assert.deepEqual(
    diffTaskSettlementReport(reportTransportBefore, reportTransportAfter),
    reportTransportDiff,
  );
  // The NDJSON batch: three reports in task-id order, three
  // canonical lines, import deep-equals the batch and the
  // re-export is byte-identical.
  assert.deepEqual(
    reportTransportBatch.map((entry) => entry.taskId),
    [DEMO_EXACT_PAYOUT_TASK_ID, DEMO_PARTIAL_PAYOUT_TASK_ID, DEMO_REPORT_TRANSPORT_TASK_ID],
  );
  const ndjsonLines = reportTransportNdjson
    .split("\n")
    .filter((line) => line !== "");
  assert.equal(ndjsonLines.length, 3);
  assert.deepEqual(reportTransportImported, reportTransportBatch);
  assert.equal(reportTransportReExported, reportTransportNdjson);
  assert.equal(
    taskSettlementReportsToNdjson(reportTransportBatch),
    reportTransportNdjson,
  );
  assert.deepEqual(
    taskSettlementReportsFromNdjson(reportTransportNdjson),
    reportTransportBatch,
  );
  // An independent re-drive of the same installment and
  // closing payment reproduces the same before/after reports
  // — the demo segment is not self-certifying.
  const crossCheck = new TaskLifecycle("cross-check-report");
  crossCheck.dispatch("PUBLISH");
  crossCheck.dispatch("ACCEPT", {
    quotedAmount: DEMO_REPORT_TRANSPORT_QUOTED,
  });
  crossCheck.dispatch("START_CAPTURE");
  crossCheck.dispatch("SUBMIT");
  crossCheck.dispatch("BEGIN_REVIEW");
  crossCheck.dispatch("APPROVE");
  crossCheck.dispatch("REQUEST_PAYOUT");
  crossCheck.dispatch("PARTIAL_PAYOUT", {
    payoutAmount: DEMO_REPORT_TRANSPORT_INSTALLMENT,
    payoutRef: DEMO_REPORT_TRANSPORT_INSTALLMENT_REF,
  });
  assert.deepEqual(buildTaskSettlementReport(crossCheck), {
    ...reportTransportBefore,
    taskId: "cross-check-report",
  });
  crossCheck.dispatch("PAYOUT_COMPLETE", {
    payoutAmount: DEMO_REPORT_TRANSPORT_FINAL,
    payoutRef: DEMO_REPORT_TRANSPORT_FINAL_REF,
  });
  assert.equal(crossCheck.state, "PAID");
  assert.deepEqual(buildTaskSettlementReport(crossCheck), {
    ...reportTransportAfter,
    taskId: "cross-check-report",
  });

  // The segment follows the arbitrated split segment; its printed lines are pinned literals
  // (every value is a fixed task id, amount, or reference,
  // so no normalization is needed).
  const header =
    "Settlement report transport (one report as JSON, the before/after diff across the closing payment, and a three-report NDJSON batch):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Arbitrated split (a disputed task split 70/30 by 5-of-5 quorum — the third arbitration outcome):",
      ),
    "settlement report transport segment must follow the arbitrated split segment",
  );
  for (const line of [
    `  ${DEMO_REPORT_TRANSPORT_TASK_ID} (quoted ${DEMO_REPORT_TRANSPORT_QUOTED} — 10000 minor units): PARTIAL_PAYOUT payoutAmount ${DEMO_REPORT_TRANSPORT_INSTALLMENT} payoutRef ${DEMO_REPORT_TRANSPORT_INSTALLMENT_REF} -> PAYOUT_PENDING; buildTaskSettlementReport -> ${JSON.stringify(reportTransportBefore)} (no payoutRef yet — only the closing entry evidences the settlement)`,
    `  renderTaskSettlementReportJson(before) -> ${reportTransportJson}; parseTaskSettlementReportJson parses it back deep-equal: true; re-render byte-identical: true (canonical JSON, keys sorted)`,
    `  ${DEMO_REPORT_TRANSPORT_TASK_ID}: PAYOUT_COMPLETE payoutAmount ${DEMO_REPORT_TRANSPORT_FINAL} payoutRef ${DEMO_REPORT_TRANSPORT_FINAL_REF} -> PAID; buildTaskSettlementReport -> ${JSON.stringify(reportTransportAfter)}`,
    `  diffTaskSettlementReport(before, after) -> state PAYOUT_PENDING -> PAID, paid 3000 -> 10000, remaining 7000 -> 0, payoutRef undefined -> ${DEMO_REPORT_TRANSPORT_FINAL_REF}, complete false -> true (no quotedChanged — the quote did not move)`,
    `  taskSettlementReportsToNdjson([${DEMO_EXACT_PAYOUT_TASK_ID}, ${DEMO_PARTIAL_PAYOUT_TASK_ID}, ${DEMO_REPORT_TRANSPORT_TASK_ID}] reports) -> 3 lines:`,
    ...ndjsonLines.map((line) => `    ${line}`),
    "  taskSettlementReportsFromNdjson imports the batch back deep-equal: true; re-export byte-identical: true",
  ]) {
    assert.ok(text.includes(line), `missing report transport line: ${line}`);
  }
  assert.equal(
    lines[lines.indexOf(header) + 9],
    "  taskSettlementReportsFromNdjson imports the batch back deep-equal: true; re-export byte-identical: true",
  );
  assert.ok(
    headerAt <
      text.indexOf(
        "Quorum snapshot restore (restoreQuorum across a restart — the plain, unauthenticated form):",
      ),
    "quorum snapshot restore segment must follow the settlement report transport segment",
  );
});

test("demo settlement report transport segment is deterministic: two runs print byte-identical report transport lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Settlement report transport (one report as JSON, the before/after diff across the closing payment, and a three-report NDJSON batch):",
      ),
      // The slice ends before the blank line that opens the
      // quorum snapshot restore segment that now follows it.
      ls.indexOf(
        "Quorum snapshot restore (restoreQuorum across a restart — the plain, unauthenticated form):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + mid-installment report + JSON round-trip +
  // closing report + diff + NDJSON header + three NDJSON
  // lines + import verdict; every value is a pinned literal,
  // so no normalization is needed.
  assert.equal(segA.length, 10);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.reportTransportBefore, b.reportTransportBefore);
  assert.equal(a.reportTransportJson, b.reportTransportJson);
  assert.deepEqual(a.reportTransportAfter, b.reportTransportAfter);
  assert.deepEqual(a.reportTransportDiff, b.reportTransportDiff);
  assert.equal(a.reportTransportNdjson, b.reportTransportNdjson);
  assert.deepEqual(a.reportTransportImported, b.reportTransportImported);
});

test("demo shows the quorum snapshot restore segment in-process: plain restoreQuorum round-trip, then threshold on the second vote", async () => {
  const {
    restoreQuorumSnapshot,
    restoreQuorumRestored,
    restoreQuorumReadings,
    restoreQuorumMismatchError,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The snapshot is exactly the pinned v1 document: threshold 2,
  // the three signers in order, mod-1's approval at the fixed
  // clock and nothing else.
  assert.deepEqual(restoreQuorumSnapshot, {
    v: 1,
    threshold: DEMO_RESTORE_QUORUM_THRESHOLD,
    signers: [...DEMO_RESTORE_QUORUM_SIGNERS],
    approvals: [{ signerId: "mod-1", at: DEMO_RESTORE_QUORUM_NOW }],
  });
  // Readings: one vote and no quorum before the snapshot and
  // right after the restore; the second vote on the restored
  // quorum reaches threshold.
  assert.deepEqual(restoreQuorumReadings, {
    beforeCount: 1,
    beforeHasQuorum: false,
    afterRestoreCount: 1,
    afterRestoreHasQuorum: false,
    afterSecondVoteCount: 2,
    afterSecondVoteHasQuorum: true,
  });
  assert.equal(restoreQuorumRestored.approvalCount(), 2);
  assert.equal(restoreQuorumRestored.hasQuorum(), true);
  assert.equal(
    restoreQuorumMismatchError,
    "invalid quorum snapshot: threshold 2 does not match config threshold 3",
  );

  // Independent re-drive through the library, not the demo's own
  // fields: the same config and first vote reproduce the same
  // snapshot, and a fresh restore of it reads 1 / false before
  // the second vote brings it to 2 / true.
  const config = {
    threshold: DEMO_RESTORE_QUORUM_THRESHOLD,
    signers: DEMO_RESTORE_QUORUM_SIGNERS,
    now: () => Date.parse(DEMO_RESTORE_QUORUM_NOW),
  };
  const crossCheck = createQuorum(config);
  crossCheck.approve("mod-1");
  assert.deepEqual(crossCheck.snapshot(), restoreQuorumSnapshot);
  const crossRestored = restoreQuorum(
    config,
    JSON.parse(JSON.stringify(restoreQuorumSnapshot)) as unknown,
  );
  assert.equal(crossRestored.approvalCount(), 1);
  assert.equal(crossRestored.hasQuorum(), false);
  crossRestored.approve("mod-2");
  assert.equal(crossRestored.approvalCount(), 2);
  assert.equal(crossRestored.hasQuorum(), true);
  assert.throws(
    () =>
      restoreQuorum(
        { ...config, threshold: 3 },
        JSON.parse(JSON.stringify(restoreQuorumSnapshot)) as unknown,
      ),
    /invalid quorum snapshot: threshold 2 does not match config threshold 3/,
  );

  // The segment follows the settlement report transport
  // segment; its printed lines are pinned
  // literals (fixed clock, fixed signer ids).
  const header =
    "Quorum snapshot restore (restoreQuorum across a restart — the plain, unauthenticated form):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Settlement report transport (one report as JSON, the before/after diff across the closing payment, and a three-report NDJSON batch):",
      ),
    "quorum snapshot restore segment must follow the settlement report transport segment",
  );
  for (const line of [
    `  2-of-3 moderator quorum: mod-1 approves at ${DEMO_RESTORE_QUORUM_NOW} -> approvalCount 1, hasQuorum false (one vote short of threshold ${DEMO_RESTORE_QUORUM_THRESHOLD})`,
    `  snapshot() -> ${JSON.stringify(restoreQuorumSnapshot)}; JSON round-trip + restoreQuorum(config, parsed) -> approvalCount 1, hasQuorum false — the recorded vote survived the restart unchanged`,
    "  restored quorum: mod-2 approves -> approvalCount 2, hasQuorum true — collection continues where the pre-restart quorum left off",
    `  config mismatch rejected: restoring under threshold 3 throws "${restoreQuorumMismatchError}" — but the plain snapshot carries no MAC, so restore only snapshots you trust (the signed envelope above is the authenticated form)`,
  ]) {
    assert.ok(text.includes(line), `missing restore quorum line: ${line}`);
  }
  assert.equal(
    lines[lines.indexOf(header) + 4],
    `  config mismatch rejected: restoring under threshold 3 throws "${restoreQuorumMismatchError}" — but the plain snapshot carries no MAC, so restore only snapshots you trust (the signed envelope above is the authenticated form)`,
  );
  assert.ok(
    headerAt <
      text.indexOf(
        "Settlement report CSV (one underpaid report as a spreadsheet row — render, parse back, re-render):",
      ),
    "settlement report CSV segment must follow the quorum snapshot restore segment",
  );
});

test("demo quorum snapshot restore segment is deterministic: two runs print byte-identical restore quorum lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Quorum snapshot restore (restoreQuorum across a restart — the plain, unauthenticated form):",
      ),
      // The slice ends before the blank line that opens the
      // settlement report CSV segment that now follows it.
      ls.indexOf(
        "Settlement report CSV (one underpaid report as a spreadsheet row — render, parse back, re-render):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + first vote + snapshot/restore + second vote +
  // mismatch rejection; every value is a pinned literal, so no
  // normalization is needed.
  assert.equal(segA.length, 5);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.restoreQuorumSnapshot, b.restoreQuorumSnapshot);
  assert.deepEqual(a.restoreQuorumReadings, b.restoreQuorumReadings);
  assert.equal(a.restoreQuorumMismatchError, b.restoreQuorumMismatchError);
});

test("demo shows the settlement report CSV segment in-process: underpaid report renders, parses back deep-equal, re-renders byte-identically", async () => {
  const {
    reportCsvTask,
    reportCsvReport,
    reportCsvText,
    reportCsvParsed,
    reportCsvReRendered,
    lines,
  } = await runDemo();
  const text = lines.join("\n");

  // The underpaid PAID report carries every field, mismatch
  // included; the CSV is exactly the pinned two lines.
  assert.equal(reportCsvTask.state, "PAID");
  const expectedReport = {
    taskId: DEMO_REPORT_CSV_TASK_ID,
    state: "PAID",
    quoted: 10000,
    paid: 9000,
    remaining: 1000,
    payoutRef: DEMO_REPORT_CSV_PAYOUT_REF,
    mismatch: { quoted: 100, paid: 90, delta: -10 },
    complete: true,
  };
  assert.deepEqual(reportCsvReport, expectedReport);
  const expectedCsv =
    "taskId,state,quoted,paid,remaining,payoutRef,mismatchQuoted," +
    "mismatchPaid,mismatchDelta,complete\n" +
    `${DEMO_REPORT_CSV_TASK_ID},PAID,10000,9000,1000,` +
    `${DEMO_REPORT_CSV_PAYOUT_REF},100,90,-10,true`;
  assert.equal(reportCsvText, expectedCsv);
  assert.deepEqual(reportCsvParsed, expectedReport);
  assert.equal(reportCsvReRendered, expectedCsv);

  // Independent re-drive through the library, not the demo's
  // own fields: the pinned CSV parses to the same report and
  // the report re-renders to the same bytes.
  assert.deepEqual(parseTaskSettlementReportCsv(expectedCsv), expectedReport);
  assert.equal(
    renderTaskSettlementReportCsv(reportCsvReport),
    expectedCsv,
  );

  // The segment closes the demo, following the quorum snapshot
  // restore segment; its printed lines are pinned literals.
  const header =
    "Settlement report CSV (one underpaid report as a spreadsheet row — render, parse back, re-render):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Quorum snapshot restore (restoreQuorum across a restart — the plain, unauthenticated form):",
      ),
    "settlement report CSV segment must follow the quorum snapshot restore segment",
  );
  for (const line of [
    `  ${DEMO_REPORT_CSV_TASK_ID} (quoted ${DEMO_REPORT_CSV_QUOTED} — 10000 minor units): PAYOUT_COMPLETE payoutAmount ${DEMO_REPORT_CSV_SETTLED} payoutRef ${DEMO_REPORT_CSV_PAYOUT_REF} -> PAID; buildTaskSettlementReport -> ${JSON.stringify(reportCsvReport)} (underpaid: mismatch quoted 100, paid 90, delta -10)`,
    "  renderTaskSettlementReportCsv(report) -> 2 lines:",
    ...expectedCsv.split("\n").map((line) => `    ${line}`),
    "  parseTaskSettlementReportCsv parses it back deep-equal: true (all eight fields, the mismatch trio flattened into mismatchQuoted/mismatchPaid/mismatchDelta cells); re-render byte-identical: true",
  ]) {
    assert.ok(text.includes(line), `missing report CSV line: ${line}`);
  }
  assert.equal(
    lines[lines.indexOf(header) + 6],
    "",
  );
  assert.equal(
    lines[lines.indexOf(header) + 7],
    "Batch remaining owed (totalRemainingOwed over six tasks — the payer-side reconciliation reading, minor units):",
  );
});

test("demo settlement report CSV segment is deterministic: two runs print byte-identical report CSV lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Settlement report CSV (one underpaid report as a spreadsheet row — render, parse back, re-render):",
      ),
      // The slice ends before the blank line that opens the
      // batch remaining-owed segment that now follows it.
      ls.indexOf(
        "Batch remaining owed (totalRemainingOwed over six tasks — the payer-side reconciliation reading, minor units):",
      ) - 1,
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + task/report + render header + two CSV lines +
  // parse verdict; every value is a pinned literal, so no
  // normalization is needed.
  assert.equal(segA.length, 6);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.reportCsvReport, b.reportCsvReport);
  assert.equal(a.reportCsvText, b.reportCsvText);
  assert.deepEqual(a.reportCsvParsed, b.reportCsvParsed);
  assert.equal(a.reportCsvReRendered, b.reportCsvReRendered);
});

test("demo shows the batch remaining-owed segment in-process: six mixed tasks sum to 14000 minor units", async () => {
  const { batchOwedTasks, batchOwedReadings, batchOwedTotal, lines } =
    await runDemo();
  const text = lines.join("\n");

  assert.deepEqual(
    batchOwedTasks.map((task) => task.id),
    DEMO_BATCH_OWED_INPUTS.map((input) => input.taskId),
  );
  const expectedReadings = [
    { taskId: "DEMO-122", state: "PAID", remaining: 0 },
    { taskId: "DEMO-123", state: "PAID", remaining: 1000 },
    { taskId: "DEMO-124", state: "PAYOUT_PENDING", remaining: 15000 },
    { taskId: "DEMO-125", state: "PAID", remaining: -2000 },
    { taskId: "DEMO-126", state: "PAYOUT_PENDING", remaining: null },
    { taskId: "DEMO-127", state: "PAID", remaining: null },
  ];
  assert.deepEqual(batchOwedReadings, expectedReadings);
  assert.equal(batchOwedTotal, 14000);

  // Independent re-drive through the library, not the demo's
  // own fields: the batch total equals the per-task
  // remainingOwed sum, unobservable balances counting 0.
  assert.equal(totalRemainingOwed(batchOwedTasks), 14000);
  assert.equal(
    batchOwedTasks.reduce(
      (sum, task) => sum + (remainingOwed(task)?.remaining ?? 0),
      0,
    ),
    14000,
  );
  assert.equal(remainingOwed(batchOwedTasks[4]!), undefined);
  assert.equal(remainingOwed(batchOwedTasks[5]!), undefined);

  // The segment closes the demo, following the settlement
  // report CSV segment; its printed lines are pinned literals.
  const header =
    "Batch remaining owed (totalRemainingOwed over six tasks — the payer-side reconciliation reading, minor units):";
  const headerAt = text.indexOf(header);
  assert.ok(
    headerAt >
      text.indexOf(
        "Settlement report CSV (one underpaid report as a spreadsheet row — render, parse back, re-render):",
      ),
    "batch remaining-owed segment must follow the settlement report CSV segment",
  );
  for (const line of [
    "  DEMO-122 (quoted 120, PAYOUT_COMPLETE 120) -> PAID; remaining 0",
    "  DEMO-123 (quoted 100, PAYOUT_COMPLETE 90) -> PAID; remaining 1000",
    "  DEMO-124 (quoted 200, PARTIAL_PAYOUT 50) -> PAYOUT_PENDING; remaining 15000",
    "  DEMO-125 (quoted 80, PAYOUT_COMPLETE 100) -> PAID; remaining -2000",
    "  DEMO-126 (quoted 60, no payment recorded) -> PAYOUT_PENDING; remainingOwed undefined (balance unobservable, contributes 0)",
    "  DEMO-127 (quoteless, PAYOUT_COMPLETE 45) -> PAID; remainingOwed undefined (balance unobservable, contributes 0)",
    "  totalRemainingOwed(tasks) -> 14000 minor units (0 + 1000 + 15000 - 2000 + 0 + 0; the overpayment offsets, unobservable balances contribute 0)",
  ]) {
    assert.ok(text.includes(line), `missing batch owed line: ${line}`);
  }
  assert.equal(lines.indexOf(header) + 7, lines.length - 1);
});

test("demo batch remaining-owed segment is deterministic: two runs print byte-identical batch owed lines", async () => {
  const segment = (ls: string[]) =>
    ls.slice(
      ls.indexOf(
        "Batch remaining owed (totalRemainingOwed over six tasks — the payer-side reconciliation reading, minor units):",
      ),
    );
  const a = await runDemo();
  const b = await runDemo();
  const segA = segment(a.lines);
  // Header + six task readings + total; every value is a
  // pinned literal, so no normalization is needed.
  assert.equal(segA.length, 8);
  assert.deepEqual(segA, segment(b.lines));
  assert.deepEqual(a.batchOwedReadings, b.batchOwedReadings);
  assert.equal(a.batchOwedTotal, b.batchOwedTotal);
});
