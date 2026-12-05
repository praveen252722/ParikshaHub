# Solution document

ParikshaHub is an examination and recruitment platform for a government board:
900,000 applicants, 450 centres across 30 districts, three shifts over two days,
150 questions per shift, ~2 million result lookups in the first hour and ~900,000
result notifications.

This document records the requirements as derived, the decisions and trade-offs,
how each invariant is enforced, which scenarios are automated, what was verified,
and what is still missing.

## 1. Requirements derived

### Functional

1. **Applications and fees** — registration, application submission, photo
   upload, ₹500 exam fee with full waiver eligibility, payment retries and
   reconciliation.
2. **Examination setup** — districts, shifts, centres, per-shift seat inventory,
   accessibility (ground-floor and scribe seats).
3. **Allocation** — deterministic placement by application time and district
   preference; reallocation when a centre closes.
4. **Admit cards** — generated in bulk, versioned, reissued on photo or centre
   change, verifiable by QR, downloadable while generation is in progress.
5. **Scanning and evaluation** — idempotent batch ingestion, quarantine for
   unreadable sheets, scoring against a versioned key, attendance handling,
   shift normalisation.
6. **Results** — merit ranking, publication at an announced minute, numbered
   corrections, public lookup by application number and date of birth.
7. **Objections** — ₹100 per question, refunded exactly once when upheld.
8. **Notifications** — SMS with WhatsApp fallback, no duplicate per channel,
   department feeds including retries when a department endpoint is down.
9. **Operations** — one-command startup, scalable workers, observable failures.

### Non-functional

- Correctness under duplicate, late, out-of-order and malformed messages.
- No silent data loss between a state change and its event.
- Read models for admit-card status and results survive backend workers being
  down.
- Every request, job and event traceable by correlation id.
- Time is injectable so the publication minute can be tested.
- A reviewer with only a container runtime can run everything.

## 2. Architecture

```
                        ┌───────────────────────────┐
            browser ───▶ │ web (nginx + SPA, :8080)  │
                        └─────────────┬─────────────┘
                                      │ /api/app|exam|eval|notify
        ┌──────────────┬──────────────┼───────────────┬────────────────┐
        ▼              ▼              ▼               ▼                ▼
 application      examination     evaluation     notification      simulators
  :4001             :4002           :4003            :4004        :4010–:4014
        │              │              │               │
        └──────────────┴──────┬───────┴───────────────┘
                              ▼
                    PostgreSQL (4 DBs) · Redis · RabbitMQ · MinIO
                              ▲
        ┌────────────┬────────┼─────────┬──────────────┬─────────────┐
   payment-worker  allocation  admit-card  scanning      scoring   notification
```

### Service boundaries and reasons

| Boundary | Why it is separate |
|---|---|
| application | Owns the candidate identity, fee and objection lifecycle; the busiest write path and the only place that talks to the payment gateway. |
| examination | Owns seat inventory and admit cards; allocation is CPU-heavy and must be re-runnable without touching fees. |
| evaluation | Owns answer keys, sheets, scoring, normalisation and merit; the only service that needs the scan volume and the result read model. |
| notification | Owns delivery state and vendor retries; isolating it means a slow SMS vendor cannot block scoring or publication. |
| workers | Bulk or retryable work with its own scaling and failure semantics; a worker can be killed without losing committed state. |
| simulators | Replace external vendors so failure modes are reproducible and no real credentials are needed. |

### Broker and queue choice

RabbitMQ was chosen for domain events because it gives durable topic exchanges,
per-consumer queues, publisher confirms and dead-lettering without building a
custom log. BullMQ on Redis was chosen for jobs because it already provides
delayed retries, priorities, concurrency and stalled-job recovery, which are
exactly the semantics needed for admit cards, scanning and notifications.
Kafka would add operational weight without a need for replayable long-retention
streams.

### Data ownership

Each service has its own PostgreSQL database and Prisma migration history.
Cross-service data arrives through events or internal HTTP. The evaluation
service keeps a `CandidateRef` read model built from `application.submitted`;
the examination service keeps a `CandidateSnapshot`. Neither joins to the
application database.

### Reliability primitives

- Transactional outbox + relay (state and event commit together).
- Consumer dedupe on `(consumer, eventId)`.
- Idempotency keys for payments and objections.
- Deterministic allocation with a `planHash`.
- Resumable cursors for admit-card runs and result fan-out.
- `FOR UPDATE SKIP LOCKED` claims for notification delivery.
- TTL retry queues, then a shared dead-letter queue.
- Injectable clock (`CLOCK_NOW`) for publication-time tests.
- Correlation ids through HTTP, AMQP headers and logs.

## 3. Key decisions (short records)

**ADR-1: Separate database per service.** Rejected a shared schema because
accidental joins would hide boundary violations. Cost: cross-service read models
must be rebuilt from events, which is done for candidates and results.

**ADR-2: Money in paise, marks in centi-marks.** Integer arithmetic avoids
floating-point drift in fees, refunds and marks. Conversion to rupees/marks
happens only at the presentation edge.

**ADR-3: Deterministic allocation, not random.** Candidates are ordered by
application time then application id; centres by id; shift by
`sha256(applicationId) mod shiftCount`. Re-running the same input produces the
same plan and `planHash`, which is the evidence used by scenario 2.

**ADR-4: Population standard deviation for normalisation.** The cohort is the
whole shift, not a sample. `normalised = ((raw - shiftMean) / shiftSd) *
overallSd + overallMean`, rounded to two decimals. A zero shift SD (one
candidate or identical marks) uses the overall mean; a zero overall SD returns
the overall mean. These edge cases are unit-tested rather than guessed.

**ADR-5: Merit tie-breaks are explicit.** Normalised marks desc, wrong answers
asc, date of birth asc, application id as the final stable key. The final key is
our own deterministic choice; it is documented so two identical candidates never
swap ranks between runs.

**ADR-6: Append-only publications.** A correction creates revision `N+1`, marks
`N` superseded and emits `result.corrected`. Rows are never edited in place, so
a candidate or department can see what changed and why.

**ADR-7: Cache the public lookup, do not cache the authoritative record.** The
lookup is keyed by `sha256(applicationNumber|dob)` for 60 seconds. Corrections
invalidate the cache. The database remains the source of truth, and a cache miss
still works if scoring workers are stopped.

**ADR-8: HMAC QR tokens, live state check.** The QR contains card id,
application id and version signed with `QR_SIGNING_SECRET`. Verification also
reads the live card row, so a superseded card is invalid even if its QR is
cryptographically valid.

**ADR-9: Notifications dedupe by intent, not by delivery.** A notification row
has a unique `dedupeKey` derived from the event and recipient. Replays create no
new row. Delivery attempts are tracked separately with capped retries and
SMS→WhatsApp fallback.

**ADR-10: Resumable fan-out.** A `ResultFanout` row stores a cursor per
publication. A crash resumes from the last page; rows are deduped, so at-least-
once processing yields exactly-once messages.

**ADR-11: Time is injected.** Services read `CLOCK_NOW` when set, so publication
deadlines and "before the announced minute" behaviour can be tested without
waiting or changing the host clock.

**ADR-12: Simulators with per-request injection.** Payment, SMS, WhatsApp,
scanning and department simulators accept `x-simulate: FAIL|SLOW` and expose
control endpoints. This keeps failure tests deterministic and avoids real vendor
accounts.

## 4. Invariants and enforcement

| # | Invariant | Enforcement | Test |
|---|---|---|---|
| 1 | Exam fee charged once; upheld objection refunded once | Payment idempotency key + gateway reference uniqueness; refund unique per objection; transactional state guards | Unit + scenario 1, 9 |
| 2 | No centre/shift over capacity | Allocator checks per-shift seats; capacity counters refreshed in the same transaction | Property test + scenario 2 |
| 3 | One seat per candidate; rerun identical | Unique allocation per application; deterministic ordering; `planHash` | Property test + scenario 2 |
| 4 | No sheet lost or scored twice | `sheetCode` unique; second scored sheet for the same application/shift is a duplicate; dedupe in normalisation | Scenario 7 + property test |
| 5 | Every mark traceable to sheet, key and normalisation | `AnswerSheet` stores `imageKey`, `keyVersionId`; `NormalisationEntry` stores run and raw/normalised marks | Unit + scenario 14 |
| 6 | Publish only after all sheets scored against final key; nothing before announced minute | Publication requires a completed normalisation; a future `publishAt` stages the revision as DRAFT and promotion is a conditional update; lookup promotes due revisions and clears cached 404s | Scenario 12 + unit tests |
| 7 | Published result never changes silently | Append-only revisions, supersede, reason, `result.corrected` | Scenario 14 |
| 8 | Replaced/withdrawn admit card invalid everywhere, including QR | Card versioning, supersede on reissue/reallocation, live state check on verify | Scenario 3 + QR unit tests |
| 9 | Every candidate notified at least once; no duplicate per channel | Fan-out over all result recipients; unique dedupe key; fallback channel; retries | Scenario 13 + fan-out logic |
| 10 | No cross-candidate data leak | Ownership checks on candidate routes; uniform 404 for lookup; no answer-sheet keys in public payload | Scenario 10 |

## 5. Scenarios

`tests/scenarios/runner.ts` drives the running system through HTTP (including
signed gateway callbacks and internal worker endpoints) and verifies the result
in the owning database. Run `npm run scenarios` or `npm run scenario -- <id>`.

| # | Scenario | Runner | Notes |
|---|---|---|---|
| 1 | Gateway timeout, then duplicate success callback | Yes | Replays a signed success callback twice and asserts one successful payment |
| 2 | 9 lakh allocation, no overfill, identical rerun | Yes | Scaled down; checks capacity, one seat per candidate and identical `planHash` |
| 3 | Centre with 900 candidates cancels | Yes | Moves only affected candidates, supersedes old cards, reissues |
| 4 | Bulk admit cards, worker killed halfway | Yes | Run is resumable by cursor; verifies no gaps and one live card per candidate |
| 5 | Photo update regenerates only that card | Yes | Uploads a real object, checks only one new version and priority reissue |
| 6 | Thousands download while generation runs | Yes | Concurrent status/download reads stay 200/202 while the bulk run continues |
| 7 | Hub upload breaks, resumes; another uploads twice | Yes | Same sheet code replays are duplicates and score once |
| 8 | 3,000 unreadable sheets go to review | Yes | Scaled down: unreadable sheets are quarantined while healthy sheets score |
| 9 | 12,000 objections, upheld refunds once | Yes | Repeats each decision, asserts one refund per objection, then proves a gateway outage leaves the refund `FAILED` and the worker retry completes it exactly once |
| 10 | Revised key changes answers and drops a question | Yes | New key version re-scores every sheet, normalisation and publication use the revised marks. Per-question "why marks changed" diff is not exposed in the UI. |
| 11 | Scoring worker crashes mid re-score | Yes | The key-revision transaction is aborted after one sheet; every sheet stays on the old key, then the retry re-scores all sheets exactly once |
| 12 | Results live at the announced minute; lookups during peak | Yes | Stages a future `publishAt`, proves a 404 before the minute, then 100 concurrent 200s after promotion with the scoring worker stopped (when Docker is available) |
| 13 | 9 lakh SMS, 100/s vendor drops 2%, fallback, no duplicates | Yes | The SMS simulator drops every message deterministically; the same notification falls back to WhatsApp, is deduplicated and records the fallback |
| 14 | Wrong normalisation corrected, departments notified | Yes | Correction creates revision `N+1`, supersedes `N`, department delivery appears |
| 15 | Late attendance; absent candidate's sheet flagged | Yes | Absent candidate is excluded from normalisation; no result entry |
| 16 | Corrupt sheet does not block the queue | Yes | Quarantine, review queue, resolve, healthy sheet unaffected |
| 17 | Event shape changes; old and new services side by side | Yes | A v2 `admitcard.ready` renames `objectKey` to `storageKey`; the consumer dispatches on envelope version, normalises both shapes and rejects a malformed v2 |
| 18 | Merit list deleted and rebuilt from history | Yes | Rebuild endpoint recomputes ranks and content hash from published records |

The runner has not been executed against a live stack in this environment
because Docker is unavailable. Until it is run, treat the "Yes" rows as
implemented but unproven at runtime.

## 6. Tests

- `tests/unit/domain.test.ts` — scoring rules, normalisation edge cases, merit
  tie-breaks, allocation determinism, QR signing, event schema validation.
- `tests/invariants/domain.property.test.ts` — fast-check generates random
  candidates, capacities, marks and action sequences; asserts invariants 2–4
  (capacity, one seat, determinism) and normalisation invariants.
- `tests/scenarios/runner.ts` — end-to-end scenarios above.
- `tests/load/result-lookups.js` — k6 ramping arrival-rate test to 800 req/s,
  above the ~556 req/s implied by 2M/hour, with p95/p99 thresholds.

Verified locally: typecheck across all workspaces, 23 unit/property tests, web
production build and static Compose validation. Not verified locally: Compose
runtime, database migrations against a live PostgreSQL, scenario runner and k6.

## 7. Scale model

These are calculations from the design, not measurements.

- **Allocation**: 900k candidates, 450 centres × 3 shifts = 1,350 capacity
  buckets. Sorting dominates; a single worker should finish in minutes. The
  algorithm is O(n log n) and memory-bound, so shard by district if needed.
- **Admit cards**: 900k PDFs. If one worker renders ~20 cards/s (~100 KB each),
  it produces ~72k/hour; six workers finish in roughly two hours, and the run is
  resumable if one dies. Priority single reissues use a separate queue priority.
- **Result lookups**: 2M/hour ≈ 556 req/s. With a 60-second Redis cache and a
  small hot set, evaluation replicas plus Redis should absorb this; the database
  sees only misses. The k6 profile ramps to 800 req/s to find the knee.
- **Notifications**: 900k messages. A vendor limited to 100/s needs ~2.5 hours;
  the worker claims batches with `SKIP LOCKED`, so adding workers scales
  linearly until the vendor limit. A 2% silent drop is handled by status
  callbacks/retries and WhatsApp fallback.
- **Storage**: 900k scanned sheets at ~200 KB ≈ 180 GB; object storage, not the
  database. Admit-card PDFs add ~90 GB unless generated on demand.

## 8. Known gaps and limitations

1. **Runtime not verified.** Docker Desktop/WSL2 is unavailable in the build
   environment, so migrations, Compose, integration tests, scenarios and load
   tests have not run here.
2. **Scenario 10 exposes revised marks, not a per-question explanation.** The
   runner verifies re-scoring, normalisation and republication; the public
   payload shows the new marks and revision, not a question-by-question diff.
3. **Scenario 11's crash is injected inside the re-scoring transaction.** It
   proves rollback and retry, but it does not kill a real process mid-write.
   The same property follows from the transaction boundary; a real kill test is
   still worth running on the deployed stack.
4. **Scenario 12 stops the scoring worker only when the Docker CLI is
   available.** The runner does this with `docker stop` and restarts it
   afterwards. If Docker is absent it still proves the scheduled minute and the
   peak reads, but the "worker stopped" leg is skipped.
5. **Vendor rate limiting is not enforced.** The SMS simulator supports an
   arbitrary `dropRate` and a deterministic 100% drop for the scenario, but it
   does not model a 100/s token bucket. Batching and `SKIP LOCKED` claims are
   the production mechanism.
6. **One department endpoint.** Departments are configured by
   `AFFECTED_DEPARTMENTS`; the simulator has one endpoint, so per-department
   outage testing is not automated. Retry and backoff are exercised by the
   delivery code, not by a scenario that keeps one department down for a day.
7. **No real gateway/vendor integration.** All external calls are simulators.
8. **Authentication is HS256 JWT with a shared secret.** Production should use
   asymmetric keys or an identity provider, plus refresh/rotation.
9. **The seed creates one demo post and a small centre set.** Scaled load tests
   need a generated dataset, which is not included.

## 9. AI usage

AI assisted with implementation, refactoring and documentation. Its output was
checked by:

- strict TypeScript compilation across every workspace;
- the unit and fast-check property suites;
- a production web build;
- static Compose validation;
- manual review of each service's routes, Prisma schema and event contracts
  against the requirements.

AI-generated code was not assumed correct: the runtime checks above are the
evidence. Where a check could not be run (Docker, live databases, scenarios,
k6), this document says so rather than claiming success.
