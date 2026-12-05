# Architecture

Status: implementation complete; runtime verification pending because Docker
Desktop is not installed in the build environment (see the README verification
table). This document describes the implemented system.

## Guiding constraints

- 900,000 applicants, 450 centres, 30 districts, 3 shifts over 2 days,
  150 questions per shift.
- ~2 million result lookups in the first hour after publication.
- Correctness under retries, duplicates, timeouts, crashes and restarts takes
  priority over feature breadth.
- Every service owns its schema. Cross-service reads happen through versioned
  events or explicit APIs, never through shared tables.

## Services and data ownership

| Service | Owns | Local database | Responsibilities |
|---|---|---|---|
| application-service | Candidates, applications, recruitment notifications, payments, objections, refunds, profiles/photos | `pariksha_application` | Registration, application lifecycle, fee payment, waiver eligibility, payment idempotency and reconciliation, exactly-once refunds |
| examination-service | Districts, centres, shifts, seat inventory, allocations, admit cards | `pariksha_examination` | Capacity, deterministic allocation, centre closure reallocation, admit-card validity and reissue |
| evaluation-service | Scanned sheets, answer keys, scoring, normalisation, merit lists, publications | `pariksha_evaluation` | Batch ingestion, manual review, scoring, normalisation, merit, append-only publication |
| notification-service | Notification intents, delivery attempts, fan-out cursors, department deliveries | `pariksha_notification` | SMS, WhatsApp, department notifications, retries, vendor tracking |
| web (app) | No data | — | Candidate, admin, scanning and department portals; calls service APIs |

Workers do not own data. They execute jobs against a service's API or its
outbox/queue contracts, and are horizontally scalable.

## Process topology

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

## Local topology

- PostgreSQL 16 with four databases created on first boot by
  `infra/postgres/init/01-databases.sql`. `db-init` runs each service's Prisma
  migrations and the idempotent seed before dependent processes start.
- Redis for BullMQ queues, result-lookup cache and rate-limit-friendly state.
- RabbitMQ topic exchange (`parikshahub.events`) with durable per-service queues,
  TTL retry queues on `parikshahub.retry`, replay on `parikshahub.replay`, and a
  dead-letter queue `parikshahub.dead-letter`.
- MinIO for photos, admit-card PDFs and scanned sheet images. Presigned URLs are
  signed against a separate public endpoint so host browsers can reach MinIO
  while containers keep using the compose-internal service name.
- All stateful containers have healthchecks, named volumes, bounded memory and
  log rotation. The one-shot `minio-init` job blocks on MinIO health.

## Reliability patterns

1. **Transactional outbox** — a business row and its event row commit in one
   database transaction; a relay publishes and marks dispatched. No event is
   lost or published without the state change.
2. **Idempotent consumers** — dedupe on `(consumer, eventId)` with a unique
   constraint; handlers are safe to run repeatedly.
3. **Idempotency keys** — payment callbacks keyed by gateway reference;
   duplicate callbacks return the stored outcome. Objection refunds are unique
   per objection so a replayed decision cannot refund twice; the payment worker
   retries a refund whose gateway call failed, and the gateway deduplicates by
   `(gatewayReference, amountPaise)`.
4. **Deterministic allocation** — pure function of preferences, application
   time, capacity and a fixed seed, so re-running produces identical output and
   the same `planHash`.
5. **At-least-once + dedupe** — queues guarantee at-least-once delivery; unique
   constraints and state guards provide effectively-once effects.
6. **Schema versioning** — every event carries `version`; consumers dispatch on
   it and normalise the old and new payload shapes, so producers can roll
   forward while old consumers are still running.
7. **Correlation IDs** — generated at the edge, propagated via HTTP header and
   AMQP headers, included in every structured log line.
8. **Graceful shutdown** — stop accepting work, drain in-flight jobs, close
   connections, then exit; workers are safe to kill mid-job.
9. **Resumable bulk work** — admit-card runs store a cursor and progress;
   result fan-out stores a cursor per publication so a crash resumes instead of
   restarting or skipping pages.

## Key flows

### Recruitment notifications

1. Admins create a notification through `/admin/recruitments`. New rows are
   `DRAFT` and are never returned by the public feed.
2. Publishing sets `PUBLISHED` and records `publishedAt`. Only published rows are
   returned by `/recruitments`; editing a published row updates the public feed
   on the next request.
3. The server derives `OPEN`/`UPCOMING`/`CLOSED`, `isAcceptingApplications` and
   `closingSoon` from the application window and the admin's
   `acceptingApplications` switch. The homepage uses those fields for the
   "Apply Now" state instead of re-implementing date logic in the browser.
4. Search matches title, department and notification number. Announcements are
   derived from the same published rows, so there is no separate hardcoded
   announcement feed.

### Application and fee

1. Candidate registers, creates an application, submits it. Submission writes
   `application.submitted` to the outbox in the same transaction.
2. Payment initiation creates a `PENDING` payment with an idempotency key and
   calls the gateway simulator. The signed callback or the reconciliation worker
   moves it to `SUCCEEDED`/`FAILED`.
3. The application status becomes `FEE_PAID` or `FEE_WAIVED`. The examination
   service consumes `application.submitted` and stores the candidate snapshot.

### Allocation and admit cards

1. `POST /admin/allocation/run` (or the allocation worker) loads snapshots,
   centres and capacities, runs the pure allocator, writes assignments and a
   `planHash`, and emits `allocation.run.completed`.
2. Shift assignment is `sha256(applicationId) mod shiftCount`, independent of
   arrival order.
3. Admit-card generation is a resumable cursor over active allocations. Each card
   is a new version when the photo or centre changes; older versions are
   superseded. The QR token is HMAC-signed and re-validated against live card
   state on scan.

### Scanning and evaluation

1. A scanning hub posts a batch to `/internal/scan-batches`. Each sheet is keyed
   by `sheetCode`; replays create no new row. Corrupt images are quarantined as
   `REJECTED/CORRUPT_IMAGE` and do not block the batch.
2. Sheets are scored against the `ACTIVE` answer-key version for their shift.
   Each scored row stores the key version, raw centi-marks and the image key.
3. Normalisation runs per shift with population standard deviation, emits a
   `versionHash` over sorted inputs, and reuses an identical completed run.
4. Publication requires every expected sheet to be scored against the final key;
   publication creates a numbered revision `N`, writes immutable `ResultRecord`
   rows and emits `result.published`. Corrections create `N+1`, supersede `N`
   and emit `result.corrected`. A future `publishAt` stages the revision as
   `DRAFT`; promotion is a single conditional update performed by the scoring
   worker tick or lazily by the first lookup after the announced minute, and it
   invalidates cached pre-publication 404s.
5. Public lookup is cached in Redis for 60 seconds, keyed by
   `sha256(applicationNumber|dob)`, and returns an indistinguishable 404 for an
   unknown application and a wrong date of birth.

### Notifications

1. Consumers turn domain events into notification intents with a deterministic
   `dedupeKey`, so replays do not duplicate messages.
2. Result publication starts a resumable fan-out that pages through recipients,
   stores its cursor on `ResultFanout`, and enqueues notification rows.
3. Delivery claims rows with `FOR UPDATE SKIP LOCKED`, tries SMS first, falls
   back to WhatsApp, and stops after 3 attempts. Department deliveries are
   tracked separately.

## Ports

| Process | Port |
|---|---|
| web (Compose/nginx) | 8080 |
| web (Vite dev) | 5173 |
| application-service | 4001 |
| examination-service | 4002 |
| evaluation-service | 4003 |
| notification-service | 4004 |
| payment-gateway simulator | 4010 |
| sms-vendor simulator | 4011 |
| whatsapp-vendor simulator | 4012 |
| department-endpoint simulator | 4013 |
| scanning-hub simulator | 4014 |

## Why one database per service locally

A single PostgreSQL instance keeps laptop resource use low, while separate
databases (not schemas) make accidental cross-service joins fail immediately.
Production can split instances behind the same connection contracts.

## Security boundaries

- Public routes are unauthenticated only where required: login/registration,
  public result lookup, district/shift listing, and QR verification.
- Candidate routes use JWT and check ownership of the application.
- Admin routes require `ADMIN` or `SUPER_ADMIN`; scanner and department routes
  require their roles.
- Worker-to-service calls use `x-internal-token`, which is never exposed to the
  browser. The web server proxies only the public service prefixes.
- Gateway callbacks are verified with an HMAC signature over
  `gatewayReference:status:amountPaise`.
- Document access uses short-lived presigned URLs; the bucket is private.

## Known constraints

- Load tests target a scaled-down local dataset; production figures are
  extrapolated with a documented model rather than fabricated.
- Normalisation edge cases (zero standard deviation, single-candidate shift) are
  specified and tested explicitly instead of being guessed at runtime.
- MinIO uses a pinned release locally; deployment should mirror the same tag.
