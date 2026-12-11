# Security policy and trust boundaries

> This is a demo/state-machine library, not a production payment system.
> Every claim below is verifiable against the source in `src/`.

## Scope

`dataquest-task-lifecycle` models the rules of a two-sided human-data
marketplace task lifecycle reproduced from the DataQuest portfolio case
study: state transitions from `DRAFT` to `PAID`, an append-only audit
history, and payout webhook signing. It is an off-chain reproduction —
it holds no real money, runs no on-chain code, and moves no payment.
Its only cryptography is in `node:crypto`: SHA-256 / HMAC-SHA256 for the
audit hash chain (`src/taskLifecycle.ts`) and HMAC-SHA256 for payout
webhook signatures (`src/settlementWebhook.ts`), plus Ed25519 signing
and verification for the opt-in public-key payout webhook path
(`ed25519=<base64>`, backlog #1547) in the same module.

## Trust model

### Caller-trust decisions (NOT enforced by this library)

- **The RBAC actor is a caller assertion, NOT identity.**
  `TaskLifecycleOptions.rolePolicy` maps events to allowed actor names
  and `dispatch(..., { actor })` checks the supplied string against that
  allowlist (`src/taskLifecycle.ts`; README "Event-level RBAC") — but
  the caller *asserts* the actor string and nothing verifies who the
  caller is. Anyone who can call `dispatch` can claim to be
  `"senior-moderator"`. The policy guarantees only that dispatches
  violating the *declared* allowlist do not happen and that the audit
  trail records the actor string it was given. Real identity
  authentication — sessions, signatures, verified credentials —
  remains entirely the caller's responsibility.
- **`auditSecret` management is the caller's responsibility.**
  The optional keyed audit chain (see below) is only as strong as the
  secret behind it. The library never generates, stores, or transmits
  the secret, and the secret is never written into a snapshot
  (`src/taskLifecycle.ts`: `toJSON()` excludes it; a restored task must
  be handed the secret again via `fromJSON(snapshot, { auditSecret })`).
  A `Buffer` secret is defensively copied at construction so later
  caller mutation cannot change it. Anyone who obtains the secret can
  rewrite the log and re-MAC it.
- **Payout webhook secret distribution is the caller's responsibility.**
  `src/settlementWebhook.ts` documents this in its header comment and
  the README repeats it: whoever holds the secret can forge
  `sha256=<hex>` signatures. This library does not generate, store, or
  distribute secrets — store the secret like any other API credential.
  The same holds for the opt-in Ed25519 path (backlog #1547): the
  sender keeps the private key and publishes the public key, or its
  `keyId` → key mapping, out of band. A public key is not a secret and
  can be shared freely, but a receiver that resolves keys from an
  untrusted directory can be pointed at an attacker's key, so the
  mapping itself must come from a source the receiver trusts; an
  unknown `keyId` fails closed (`false`), and a resolver that throws
  or returns a non-Ed25519-public key fails closed the same way.
  What the library *does* offer is rotation support on the verify side:
  `verifyPayoutWebhook` accepts a `{ secrets: [...] }` candidate set, so
  during the caller's own rotation window signatures made with either
  the old or the new secret verify (any-match wins, all-mismatch fails
  closed). Signing always uses the single current secret given to
  `buildPayoutWebhook`; the rotation schedule itself stays entirely
  with the caller.
- **Receiver-side trust.** `buildPayoutWebhook` derives every payload
  field from the audit-backed `PAYOUT_COMPLETE` history entry (nothing
  is invented), but the receiver must verify the signature over the raw
  body bytes and deduplicate on `eventId`; an unverified receiver is
  trusting the network, not the library. That deduplication step is
  included as `PayoutEventDedupe` (`src/settlementWebhook.ts`): a
  receiver-side TTL + LRU store run after a successful verify. It is
  single-process and in-memory only — a multi-process receiver must
  deduplicate over shared storage instead.
- **SLA deadlines do not expire tasks by themselves.** A deadline set
  with `setSlaDeadline` is advisory only (README "SLA deadlines"): the
  library provides no scheduler or timer. Expiry stays an explicit
  `EXPIRE` dispatch by the caller (for example via the `expiredTasks` /
  `actOnStaleTasks` watchdog helpers), so it lands in the audit history.
- **`payoutRef` / `payoutAmount` are advisory and unevidenced.**
  `dispatch(..., { payoutRef, payoutAmount })` records what the caller
  claims an external payment system did; the library cannot observe
  that payment, so a `PAID` task whose `PAYOUT_COMPLETE` entry carries
  neither field still builds a webhook (the payload simply omits them)
  — a missing reference is unevidenced, not a build failure. The opt-in
  `requirePayoutRef: true` constructor flag tightens this for callers
  who want it: a `PAYOUT_COMPLETE` dispatch without a `payoutRef` then
  throws. The same opt-in exists for the amount:
  `requirePayoutAmount: true` makes a `PAYOUT_COMPLETE` dispatch
  without a `payoutAmount` throw (a present amount is still validated
  as finite, non-negative, and at most 2 decimal places; 0 is legal).
  `quotedAmount` has the same advisory status on the quote side.

- **Quorum approvals are caller-trust claims, NOT signatures — unless
  you opt into `approveSigned()`.**
  `createQuorum` (`src/quorum.ts`) counts approvals recorded by
  `approve(signerId)`, which asserts a signer id and verifies nothing
  about who called it — anyone who can call `approve` can claim to be
  `"mod-3"`. `dispatchArbitration` (`src/arbitration.ts`) guarantees
  only that the *count* reached the threshold before the ruling
  dispatches; it cannot prove the voters are who they claim to be.
  The opt-in `approveSigned()` (Ed25519, `signerPublicKeys` +
  `statementContext`, mirroring escrow-state-machine-ts) verifies
  each vote against the canonical statement
  `dataquest-quorum:approve:<signerId>` and marks it `verified:
  true` — but a verified vote proves only that the holder of the
  registered key signed that statement, not that the key belongs to
  the person the signer id names, and not that the arbitration is
  fair. `:` is a reserved separator in the canonical statement, so
  signer ids and statement contexts containing it are rejected at
  construction and at the mint point — otherwise two different
  (signer, context) pairs could mint byte-identical statements and
  one signature could be re-read as another signer's vote in another
  arbitration. A revoked verified vote can be re-approved by re-presenting
  the same signature: this port keeps no revoked-signature tombstone
  (Ed25519 signatures are deterministic). The quorum snapshot is
  likewise unauthenticated plain JSON: a `verified: true` flag in it
  survives the restore exactly as recorded, so a rewritten file —
  flag included — restores silently; restore only snapshots you
  trust. The opt-in `exportSignedQuorumSnapshot(quorum, secret)` /
  `restoreSignedQuorumSnapshot(config, envelope, secret, opts?)`
  (backlog #1527) wraps the snapshot in an HMAC-SHA256 envelope
  `{ v: 1, snapshot, mac }` — same shape and canonical form as the
  `PayoutEventDedupe` and task signed snapshots — and verifies the
  MAC in constant time before any snapshot parsing, so a rewritten
  file fails closed; an optional `expiresAt` / `maxAgeMs` bounds
  the envelope's life (covered by the MAC, checked after it).
  `diffQuorumSnapshots(a, b)` compares two snapshots field by
  field for audit review. `dispatchArbitration` accepts the opt-in
  `requireVerifiedApprovals: true` (backlog #1536), which re-counts
  the gate on signature-verified votes only
  (`verifiedApprovalCount()` / `verifiedApprovals()`, same expiry
  semantics as `hasQuorum()`) — a below-threshold verified count
  refuses with `arbitration requires quorum: <v>/<threshold> verified
  approvals` and leaves the task untouched. The gate changes what is
  *required*, not what a verified vote *means*: it is still signature
  authenticity, not arbitration fairness, and a duck-typed quorum
  without the verified views fails closed under the option instead of
  being trusted on its plain count. Unlike escrow-state-machine-ts,
  this port's unsigned restore keeps `verified: true` flags exactly as
  recorded, so a restored quorum reads the restored verified count —
  the flag is only as trustworthy as the snapshot itself.

### Enforced by the library (verifiable in `src/`)

- **Audit hash chain: tamper evidence by default, a MAC when keyed.**
  Every history entry carries `prevHash`/`hash` over a canonical
  serialization (genesis `prevHash` is `"GENESIS"`).
  `verifyHistoryChain(history)` (`src/taskLifecycle.ts`) recomputes the
  chain and returns `false` on tampering, deletion, or reordering.
  The default chain is **unkeyed** SHA-256 — tamper *evidence*, not a
  MAC: it catches edits made without recomputing the hashes, not a
  full-log rewrite by someone who recomputes them. With an
  `auditSecret`, every link becomes HMAC-SHA256 over the same canonical
  input, and verification is fail-closed across modes: a keyed chain
  does not verify without the secret or with the wrong one, and an
  unkeyed chain does not verify when a secret is supplied. An empty or
  non-string/non-`Buffer` secret is a configuration error
  (`assertAuditSecret` in `src/taskLifecycle.ts`). The MAC comparison
  itself runs in constant time (`timingSafeEqual` after a length guard),
  so an online verifier exposes no per-byte timing oracle.

  Dedupe snapshots get the same treatment as an opt-in layer:
  `PayoutEventDedupe.exportSignedSnapshot(secret)` wraps the
  unsigned `{ v: 1, entries }` snapshot in an HMAC-SHA256 envelope
  `{ v: 1, snapshot, mac }` (same shape and canonical form as the
  sibling escrow `SettlementEventDedupe` signed snapshot and the
  rfc9421 `ReplayCache` signed snapshot), and
  `restoreSignedSnapshot(envelope, secret)` verifies the MAC in
  constant time before any snapshot parsing. A rewritten persisted
  file — a deleted consumed `eventId`, an injected forged one, a
  shifted `seenAtMs` — then fails closed at startup instead of
  silently reopening the double-payout window or discarding a
  legitimate payout as an apparent duplicate. The unsigned
  snapshot stays accepted as trusted configuration, and the two
  forms never accept each other, so a signed restore cannot
  silently downgrade. The MAC is integrity protection only, not
  encryption: the eventIds inside are wire-visible values, and the
  secret is never written into the envelope — a restored dedupe
  must be handed the secret again, like the audit secret above, and
  key storage and distribution remain the caller's responsibility.
  The envelope can also carry an optional expiry (`expiresAt` /
  `maxAgeMs` on export, covered by the MAC); restore rejects an
  expired envelope (`now > Date.parse(expiresAt)`) after the MAC
  check and before any snapshot parsing, so a stolen envelope stops
  working at its expiry instead of resurrecting state indefinitely.
  An envelope without `expiresAt` never expires.

  Task snapshots get the same treatment as an opt-in layer:
  `TaskLifecycle.exportSignedSnapshot(secret)` wraps the whole
  `TaskSnapshot` in an HMAC-SHA256 envelope `{ v: 1, snapshot, mac }`
  (same shape and canonical form as the sibling escrow `Escrow`
  signed snapshot and this repo's `PayoutEventDedupe` signed
  snapshot), and `restoreSignedSnapshot(envelope, secret, opts)`
  verifies the MAC in constant time before any snapshot parsing.
  The audit hash chain covers history entries only, so without the
  envelope a rewritten persisted file could push an SLA deadline
  back, loosen a budget or a policy, or clear consumed idempotency
  keys without breaking any history link; with it, any such rewrite
  fails closed at restore with no task produced. The envelope secret
  need not equal the task's `auditSecret` — `opts.auditSecret` is
  still handed through to `fromJSON`, so a keyed chain re-verifies
  under its own key — and the unsigned snapshot stays accepted as
  trusted configuration, the two forms never accepting each other.
  The envelope can also carry an optional expiry (`expiresAt` /
  `maxAgeMs` on export, covered by the MAC); restore rejects an
  expired envelope (`now > Date.parse(expiresAt)`) after the MAC
  check and before any snapshot parsing, so a stolen envelope stops
  working at its expiry instead of resurrecting revoked state
  indefinitely. An envelope without `expiresAt` never expires.

  Outbox snapshots get the same treatment:
  `PayoutWebhookOutbox.exportSignedSnapshot(secret)` wraps the
  unsigned `{ v: 1, entries }` snapshot in an HMAC-SHA256 envelope
  `{ v: 1, snapshot, mac }` (same shape and canonical form as the
  dedupe envelope), and `restoreSignedSnapshot(envelope, secret,
  opts)` (alias `fromSignedSnapshot`) verifies the MAC in constant
  time before any snapshot parsing. A rewritten persisted file — a
  lowered `attempts` count that resurrects a dead letter, an inflated
  one that pushes a still-retryable pair into the dead letter, a
  forged `lastError`/`lastAt` or `(endpoint, eventId)` key — then
  fails closed at startup instead of silently rewriting the failure
  ledger. The unsigned snapshot stays accepted as trusted
  configuration, and the two forms never accept each other, so a
  signed restore cannot silently downgrade. The MAC is integrity
  protection only, not encryption: the endpoints and eventIds inside
  are wire-visible values, and the secret is never written into the
  envelope — a restored outbox must be handed the secret again, like
  the audit key above, and key storage and distribution remain the
  caller's responsibility. The envelope can also carry an optional
  expiry (`expiresAt` / `maxAgeMs` on export, covered by the MAC);
  restore rejects an expired envelope
  (`now > Date.parse(expiresAt)`) after the MAC check and before
  any snapshot parsing, so a stolen envelope stops working at its
  expiry instead of resurrecting dead letters indefinitely. An
  envelope without `expiresAt` never expires.

  Settlement summaries get the same treatment as an opt-in layer:
  `renderTaskSettlementsJson(summary, { auditSecret })` wraps the
  summary in an HMAC-SHA256 envelope `{ v: 1, summary, mac }` (same
  shape and canonical form as the dedupe and outbox envelopes above,
  and the sibling escrow `buildSettlementReport(history,
  { auditKey })`), and `parseTaskSettlementsJson(text,
  { auditSecret })` verifies the MAC in constant time before any
  summary parsing. A rewritten persisted file — a shifted `paidTotal`
  that hides an overpayment, a deleted `mismatched` count — then
  fails closed at import instead of silently restating the batch
  position. The unsigned JSON stays accepted as trusted
  configuration, and the two forms never accept each other, so a
  signed import cannot silently downgrade. The MAC is integrity
  protection only, not encryption: the figures inside are
  wire-visible values, and the secret is never written into the
  envelope — a keyed summary must be handed the secret again on
  import, like the audit secret above, and key storage and
  distribution remain the caller's responsibility. Authenticating
  the document is not re-verifying the histories it claims to
  summarize: a correctly-signed summary of invented figures still
  parses, and chain verification still belongs to
  `verifyHistoryChain` over the tasks' own histories. Single-task
  settlement reports get the same opt-in layer:
  `renderTaskSettlementReportJson(report, { auditSecret })` wraps
  the report in `{ v: 1, report, mac }` and
  `parseTaskSettlementReportJson(text, { auditSecret })` verifies
  the MAC in constant time before the shape check and settlement
  arithmetic recomputation, so a rewritten persisted report fails
  closed at import while a correctly-signed but arithmetically
  wrong report still reports the arithmetic error. The two forms
  never accept each other, and the secret is never written into
  the envelope. The single-report CSV gets the trailer form of
  the same layer: `renderTaskSettlementReportCsv(report,
  { auditSecret })` appends a `#mac:v1:<hex>` line after the
  data row — HMAC-SHA256 over the domain-separated plain CSV
  text, the format escrow's keyed single-report CSV uses — and
  `parseTaskSettlementReportCsv(text, { auditSecret })` verifies
  it in constant time before any CSV parsing, so a figure edited
  in the spreadsheet hop fails closed at import while the plain
  rows stay readable. The two forms never accept each other,
  and the secret is never written into the text. The batch
  summary CSV gets the same trailer layer:
  `renderTaskSettlementsCsv(summary, { auditSecret })` appends a
  `#mac:v1:<hex>` line after the data row — HMAC-SHA256 over the
  domain-separated plain CSV text (`task-settlements-summary-csv:v1`,
  distinct from the single-report tag) — and
  `parseTaskSettlementsCsv(text, { auditSecret })` verifies it in
  constant time before any CSV parsing, so a total edited in the
  spreadsheet hop fails closed at import. The two forms never
  accept each other, and the secret is never written into the
  text.
- **Strict snapshot and history validation.** `TaskLifecycle.fromJSON`
  runs `parseSnapshot` (`src/taskLifecycle.ts`) on untrusted input:
  the schema-version gate (`v`, when present, must be exactly
  `SNAPSHOT_VERSION` = 1; any other value is rejected before structural
  checks), unknown fields are rejected fail-closed at both the snapshot
  and history-entry level (never silently dropped), `seq` runs from 1
  with no gaps, the from/to chain is continuous, and the hash chain is
  re-verified on rehydration.
- **Payout webhook verification is constant-time and fail-closed.**
  `verifyPayoutWebhook` (`src/settlementWebhook.ts`) compares with
  `timingSafeEqual`; malformed signatures return `false` rather than
  throwing, so hostile input cannot turn verification into an
  unhandled exception. The opt-in Ed25519 path (backlog #1547) fails
  closed the same way — `crypto.verify` over the resolved public
  key, with an unknown `keyId`, a bad resolver return, or a
  malformed `ed25519=` body all returning `false` — so a hostile
  input cannot turn that path into an exception either. Opt-in key-id
  pinning (backlog #1618): pass `{ expectedKeyId }` to pin the one
  signing key the receiver accepts on the Ed25519 path — after the
  signature matches, a `keyId` that differs from the pin (or a missing
  one) returns `false`, so a sender holding two registered keys cannot
  have either one accepted; the pin compares the observed header value,
  not the key the resolver returned. The HMAC path has no key id to
  bind and is unaffected. Verify over the raw body bytes — the object
  overload re-stringifies with sorted (canonical) key order, so a
  receiver that rebuilds the payload object in a different key order
  still verifies, but raw bytes are the transport-safe path. An empty
  secret (positional, or any entry of `secrets`) is a caller
  configuration error and throws; passing both the positional secret
  and `secrets` also throws. **Signatures do not expire on their own:**
  without the opt-in `maxAgeMs`, a legitimately-signed payload from a
  year ago still verifies. Pass `VerifyPayoutWebhookOptions.maxAgeMs`
  to fail-closed reject payloads older than the window, and the
  companion `maxFutureSkewMs` to also reject payloads whose `at` lies
  further in the future than the tolerated clock skew; both boundaries
  are inclusive, the signature is checked first, and an unparseable
  `at` returns `false`. Together the two form a two-sided freshness
  window. Neither bound replaces deduplication on `eventId`.
- **Payout webhook delivery rejects plaintext by default.**
  `deliverPayoutWebhook` (and each fan-out endpoint in
  `deliverPayoutWebhookToMany`) throws a caller configuration error
  before any request when the URL is `http:` unless the caller
  explicitly sets `allowInsecureHttp: true` (call-level, or per
  endpoint for fan-out). The payload carries a settlement amount and
  the `X-Hub-Signature-256` HMAC header, so plaintext delivery would
  let the signature be captured and replayed in full. Honest limit:
  this only rejects plaintext — it performs no certificate validation
  or TLS pinning, so an `https:` URL to an untrusted endpoint is
  still accepted, and the opt-in must only be used for loopback/test
  receivers or endpoints secured some other way.
- **Event-level RBAC allowlist (when a policy is set).** A task
  constructed with `rolePolicy` rejects a dispatch of a listed event
  whose `actor` is missing or not in the allowlist with
  `actor not authorized for …`, before anything is appended — no
  history entry and no idempotency key is consumed. Events the policy
  does not list are unrestricted, and a task with no policy skips the
  check entirely. Invalid policies throw at construction. This enforces
  the *declared* allowlist only; it does not authenticate the actor
  (see the caller-trust section above).
- **Optimistic-concurrency guard (when `expectedSeq` is passed).**
  `dispatch` rejects a caller whose `expectedSeq` no longer equals the
  current history length with `dispatch conflict: …`, before any other
  check and with no side effects (no append, no idempotency key
  consumed, no listener notified) — two writers racing off the same
  snapshot cannot both advance the task in-process. It is not a
  distributed lock: separate processes hold separate histories and
  still need store-level compare-and-swap.
- **In-process history integrity.** `task.history` returns a frozen,
  detached copy on every call (array and entries), so consumers cannot
  rewrite the audit log at runtime; `dispatch()` remains the only
  append path.

## Money precision (known limitation)

Amounts are plain JavaScript numbers, not big-decimal arithmetic.
`payoutAmount` and `quotedAmount` are validated at dispatch (finite
number ≥ 0; anything else throws) and must also pass a minor-unit
round-trip gate (`toMinorUnits(x) / 100 === x`): more than two
decimal places is rejected, never silently stored. Amounts that pass
are stored verbatim on the audit entry with no rounding at write
time (`src/taskLifecycle.ts`).

Conversion and aggregation run in integer minor units (cents).
`toMinorUnits` converts decimal-exactly — integer arithmetic on the
shortest decimal string, ties rounding half away from zero — and
fails fast, throwing `minor units conversion overflowed: …`, on a
non-finite input, an input too large to represent in minor units, or
a minor-unit count past `Number.MAX_SAFE_INTEGER`. The aggregation
helpers (`totalPaidOut`, `totalQuoted`,
`summarizeTaskSettlements`) convert each entry with `toMinorUnits`
and sum in integer cents, checking `Number.isSafeInteger` after
every addition; an overflowing batch throws `… computation
overflowed: inputs too large` instead of returning `Infinity`. The
only rounding that remains is per entry, not per total: a legacy
sub-cent amount read from an old snapshot is rounded to the nearest
cent by `toMinorUnits` when it is converted, never at the batch
total. This behaviour is covered by the test suite
(`test/minorUnits.test.ts`, `test/totalPaidOutOverflow.test.ts`,
`test/summarizeTaskSettlements.test.ts`).

An optional `maxPayoutAmount` cap (`new TaskLifecycle(id,
{ maxPayoutAmount: N })`) rejects a `PAYOUT_COMPLETE` whose amount
exceeds the cap at dispatch time, compared in integer minor units
(the cap itself must be a positive finite minor-unit amount,
validated at construction). The cap is a caller-configured
ceiling, not proof the payment happened — it bounds what the audit
trail will record, nothing more — and it never constrains the
`quotedAmount` on `ACCEPT`, only the settled amount.

Do not use for precision-critical accounting.

## Deliberately NOT here (production would need it)

- Real payment execution or any on-chain settlement
- Identity authentication (this repo's `rolePolicy` is only a
  caller-supplied actor allowlist — see above)
- Secret management, storage, or distribution for webhook secrets or
  the `auditSecret` (rotation-window *verification* accepts multiple
  candidate secrets, but the library never generates, stores, or
  schedules the rotation itself)
- A deadline scheduler (`EXPIRE` is dispatched by the caller; SLA
  deadlines are advisory only)
- Durable storage, a shared/distributed idempotency store (consumed
  dispatch keys persist only inside each task's own `toJSON()`
  snapshot, and `PayoutEventDedupe` is single-process in-memory), or
  concurrency control beyond the single-process `expectedSeq`
  optimistic guard on `dispatch`
- A durable notification fan-out: `subscribe()` listeners are
  in-memory and fire-and-forget, and webhook delivery is in-process
  with retries but no durable queue — if the process dies mid-delivery
  or mid-fan-out, the caller must reconcile and re-deliver, letting
  receivers deduplicate on `eventId`
- Big-decimal / precision-critical money arithmetic (see above)
- Reputation or quality scoring (out of scope for the case study)

## Reporting a security issue

If you find a security problem in this demo, please open an issue on
this repository describing it. Do not include secrets, private keys, or
any credentials in the report.

Reference and demo use only.
