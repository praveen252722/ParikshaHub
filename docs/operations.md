# Operations

This is the runbook for running ParikshaHub locally and adapting it to a real
deployment. The Compose stack is the reference topology; production replaces the
simulators with real vendors and separates stateful services.

## Prerequisites

- Docker Desktop with the WSL2 backend (Linux containers), 8 GB RAM or more.
- Node.js 22+ and npm 10+ for running tests and scripts on the host.
- Free host ports: 4001–4004, 4010–4014, 5432, 5672, 6379, 8080, 9000, 9001,
  15672.

`npm run infra:check` verifies from the host that PostgreSQL, Redis, RabbitMQ and
MinIO are reachable.

## First start

```bash
cp .env.example .env      # optional
docker compose up --build
```

Startup order is enforced with healthchecks:

1. `postgres`, `redis`, `rabbitmq`, `minio` become healthy.
2. `minio-init` creates the private bucket and exits.
3. `db-init` applies all four Prisma migration sets and runs the idempotent
   seed, then exits.
4. Services start, then workers, then simulators and web.

First build takes several minutes because it compiles the shared TypeScript
runtime image. Later starts reuse the layer cache.

Open <http://localhost:8080>. Demo logins are in the [README](../README.md).

## Daily commands

```bash
docker compose ps                     # health and state
docker compose logs -f application-service
docker compose logs -f payment-worker
docker compose down                   # stop, keep volumes
docker compose down -v                # stop and delete all data
docker compose up -d --build          # rebuild after code changes
docker compose restart scoring-worker # restart one process
```

`npm run seed` re-runs the seed from the host against `127.0.0.1`; it is safe to
repeat.

## Environment variables

### Infrastructure

| Variable | Default | Meaning |
|---|---|---|
| `POSTGRES_USER` / `POSTGRES_PASSWORD` | `pariksha` / `pariksha_dev_password` | Database credentials |
| `POSTGRES_PORT` | `5432` | Host port |
| `REDIS_PORT` | `6379` | Host port |
| `RABBITMQ_USER` / `RABBITMQ_PASSWORD` | `pariksha` / `pariksha_dev_password` | Broker credentials |
| `RABBITMQ_PORT` / `RABBITMQ_MANAGEMENT_PORT` | `5672` / `15672` | Host ports |
| `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` | `pariksha` / `pariksha_dev_password` | Object storage credentials |
| `MINIO_PORT` / `MINIO_CONSOLE_PORT` | `9000` / `9001` | Host ports |
| `MINIO_BUCKET` | `parikshahub-documents` | Private bucket name |

### Service settings

| Variable | Service | Default | Meaning |
|---|---|---|---|
| `PORT` | all services | 4001–4004 | Listen port |
| `DATABASE_URL` (per service) | all | compose DSN | Prisma connection |
| `REDIS_URL` | all | `redis://127.0.0.1:6379` | Cache and BullMQ |
| `RABBITMQ_URL` | all | `amqp://...@rabbitmq:5672` | Events |
| `JWT_SECRET` | all | dev secret | HS256 signing key; **rotate in production** |
| `INTERNAL_API_TOKEN` | all | dev token | Worker/service-to-service calls |
| `GATEWAY_WEBHOOK_SECRET` | application | dev secret | HMAC for payment callbacks |
| `PAYMENT_GATEWAY_URL` | application | `http://...:4010` | Gateway simulator |
| `QR_SIGNING_SECRET` | examination | dev secret | Admit-card QR HMAC |
| `MINIO_ENDPOINT` / `MINIO_PORT` | app, exam | `minio` / `9000` | Container-internal access |
| `MINIO_PUBLIC_ENDPOINT` / `MINIO_PUBLIC_PORT` | app, exam | `127.0.0.1` / `9000` | Host-facing presigned URL host |
| `RESULT_CACHE_TTL_SECONDS` | evaluation | `60` | Public lookup cache |
| `EVALUATION_SERVICE_URL` | notification | `http://...:4003` | Recipient paging |
| `SMS_SIMULATOR_URL` / `WHATSAPP_SIMULATOR_URL` | notification | `:4011` / `:4012` | Vendors |
| `DEPARTMENT_ENDPOINT_URL` | notification | `:4013` | Department sink |
| `MAX_DELIVERY_ATTEMPTS` | notification | `3` | Delivery attempts before giving up |
| `RETRY_BASE_MS` | notification | `2000` | Retry backoff base |
| `FANOUT_PAGE_SIZE` | notification | `500` | Recipients per fan-out page |
| `CLOCK_NOW` | services | unset | Freeze "now" for deterministic tests |

The complete list with validation lives in each service's `src/env.ts`.

## Health

- Liveness: `GET /health/live` on each service (used by Compose).
- Readiness: `GET /health/ready` checks the service's dependencies.
- Broker: <http://localhost:15672> → Queues. A sustained non-zero
  `parikshahub.dead-letter` depth needs attention.
- Objects: <http://localhost:9001> → `parikshahub-documents`.

## Runbook

### A service restarts in a loop

1. `docker compose logs <service> --tail=200`.
2. Most common causes: database migration not applied, bad env value, or a
   dependency still starting. `docker compose ps` shows health.
3. Confirm `db-init` exited 0: `docker compose logs db-init`.

### Payments stay `PENDING`

1. Check the gateway simulator: `docker compose logs payment-gateway-simulator`.
2. Check `payment-worker` logs. It polls pending payments and reconciles.
3. Inspect one payment in the application database:
   ```sql
   select id, status, "gatewayReference", "updatedAt"
   from "Payment" order by "createdAt" desc limit 10;
   ```
4. If the gateway intentionally failed, use the simulator's failure injection to
   reproduce and verify the state transition.

### Allocation looks wrong

- Re-run `POST /admin/allocation/run`; the result must have the same
  `planHash`. A different hash means inputs changed.
- Capacity is per `(centre, shift)`. Check `CentreShiftCapacity` counters against
  active `Allocation` counts before blaming the allocator.

### Admit-card run appears stuck

- `GET /admin/admit-cards/runs` shows cursor and status.
- Re-triggering the run resumes from the stored cursor; it does not restart.
- Ensure `admit-card-worker` is healthy and MinIO is reachable.

### Results not visible

1. `GET /admin/results` – is there a `PUBLISHED` revision?
2. A revision staged with a future `publishAt` is `DRAFT` with `scheduledAt`
   set. Promotion happens on the next lookup or scoring-worker tick; check that
   `scheduledAt <= now()`.
3. Check `publishedAt` against the current time; lookups intentionally return
   404 before the announced minute.
4. Cache: the lookup is cached for `RESULT_CACHE_TTL_SECONDS`; a correction or a
   promotion invalidates it explicitly. If you changed data by hand, flush the
   relevant Redis keys.
5. For a stale revision, use the correction route; never edit
   `ResultPublication` rows in place.

### Notifications not delivered

- `GET /admin/notifications?status=PENDING` and the fan-out cursor table show
  backlog.
- `POST /internal/notifications/drain` forces a drain (internal token required).
- SMS failure falls back to WhatsApp; both failing after three attempts marks
  the intent `FAILED`. Retry from the admin route or re-enqueue.
- Check the vendor simulators: `sms-simulator`, `whatsapp-simulator`.

### Dead-letter queue growing

1. Open the management UI and inspect `parikshahub.dead-letter`.
2. `x-dead-letter-reason` distinguishes `unparseable` from `retries-exhausted`.
3. Fix the consumer, then republish to `parikshahub.replay` with the target
   queue as routing key. Dedupe makes replay safe.

### Presigned URLs do not load

The browser cannot resolve `minio` (a Compose-internal name). Set
`MINIO_PUBLIC_ENDPOINT` / `MINIO_PUBLIC_PORT` to the host-visible address. In
production this must be the public object-storage endpoint or a CDN origin.

## Running the scenario runner

The runner needs the live stack and seeded data:

```bash
docker compose up -d --build
npm run scenarios
npm run scenario -- 1 2 7 10
```

It reads `APPLICATION_URL`, `EXAMINATION_URL`, `EVALUATION_URL`,
`NOTIFICATION_URL`, `SMS_URL`, `WHATSAPP_URL`, `INTERNAL_API_TOKEN`,
`GATEWAY_WEBHOOK_SECRET` and the four `*_DATABASE_URL` values, defaulting to the
local Compose ports. It writes test data (candidate accounts, applications,
scans, publications) into the running databases; use a disposable stack.
Scenario 12 stops `parikshahub-scoring-worker` with the Docker CLI and restarts
it afterwards; set `SCENARIO_REQUIRE_DOCKER=1` to make a missing CLI a failure
instead of a skipped leg.

## Load test

```bash
k6 run tests/load/result-lookups.js
BASE_URL=http://localhost:4003 APPLICATION_NUMBER=PSB-2026-DEMO0001 DOB=1999-04-12 \
  k6 run tests/load/result-lookups.js
```

The profile ramps to 800 req/s, above the ~556 req/s implied by 2M lookups per
hour. Thresholds: <1% failures, p95 < 250 ms, p99 < 500 ms. Report the machine
specs alongside results; a laptop result is not a production capacity claim.

## Scaling model

- **Result lookups** are read-heavy and cacheable. Scale evaluation-service
  replicas behind a load balancer and keep Redis close to them. At 2M/hour the
  cache hit path should dominate; the database only sees misses and corrections.
- **Workers** are stateless and horizontally scalable; BullMQ distributes jobs.
  Keep one `scoring-worker` per database shard if you shard by exam.
- **PostgreSQL** can be split per service immediately (already separate
  databases). Add read replicas for evaluation reads before sharding.
- **RabbitMQ** queues are durable; use quorum queues and a three-node cluster in
  production.
- **MinIO** should be replaced by the deployment's S3-compatible store with
  versioning and lifecycle rules for scanned sheets.

## Backup and recovery

- `pg_dump` each service database independently; restore in any order because
  cross-service consistency is event-driven, not transactional.
- Enable object-store versioning for the documents bucket. Database rows
  reference object keys; losing objects breaks traceability of marks.
- RabbitMQ is not a system of record. The outbox table is the source of truth
  for unpublished events; after restoring a database, the relay republishes
  what was committed but not yet marked published.
- Keep publication revisions immutable. Restoring an older database snapshot can
  roll back a correction; reconcile by publishing a new revision with a reason
  rather than editing history.

## Security checklist for deployment

- Replace every dev secret: `JWT_SECRET`, `INTERNAL_API_TOKEN`,
  `GATEWAY_WEBHOOK_SECRET`, `QR_SIGNING_SECRET`, database and broker passwords.
- Terminate TLS at the edge and set secure cookie/header policy; the app uses
  bearer tokens, so keep them out of URLs and logs.
- Keep the object bucket private; presigned URLs must be short-lived.
- Restrict the RabbitMQ management UI and MinIO console to the private network.
- Rotate gateway and vendor credentials through the secret store, not `.env`.
- Audit `SUPER_ADMIN` actions; the seed only creates a demo `ADMIN`.
