# ParikshaHub

Examination and recruitment platform for government recruitment: candidate
applications, fee payments and waivers, deterministic centre allocation, admit
cards, answer-sheet scanning and evaluation, normalisation, merit lists and
result publication with reliable SMS/WhatsApp/department notifications.

The project is built as many small processes around four domain services, six
workers and five external-system simulators, connected by a transactional
outbox and durable RabbitMQ events.

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite 6, TypeScript, Tailwind CSS, React Router |
| Services | Node.js 22+, Express 4, TypeScript (strict, NodeNext) |
| Data | PostgreSQL 16 + Prisma 6 (one database per service) |
| Cache / queues | Redis 7.4, BullMQ |
| Events | RabbitMQ 3.13, topic exchange, retry queues, dead-letter queue |
| Objects | MinIO (S3-compatible) for photos, admit cards, scanned sheets |
| Tests | Vitest, fast-check, Supertest, k6 |
| Runtime | Docker Compose |

## Quick start

```bash
cp .env.example .env      # optional; every value has a Compose default
docker compose up --build
```

The first build compiles the shared runtime image, applies each service's Prisma
migrations, seeds demo data, then starts the four services, six workers, five
simulators and the web app. Open <http://localhost:8080>.

> Docker Desktop with the WSL2 backend is required. The images run as Linux
> containers. On an 8 GB laptop Compose caps container memory; see
> [docs/operations.md](docs/operations.md).

### Demo accounts

| Role | Email | Password | Lands on |
|---|---|---|---|
| Administrator | `admin@pariksha.gov.in` | `Admin@12345` | Admin console |
| Administrator (quick) | `admin` | `admin` | Admin console |
| Candidate | `candidate@example.com` | `Candidate@123` | Candidate dashboard |
| Scanner | `scanner@pariksha.gov.in` | `Scanner@123` | Scanning console |
| Department officer | `department@pariksha.gov.in` | `Department@123` | Department portal |

Seeded candidate application: `PSB-2026-DEMO0001`, date of birth `1999-04-12`,
post `PSB-CLERK-2026`. The seed is idempotent, so restarting `db-init` does not
duplicate rows.

### URLs

| Process | URL |
|---|---|
| Web app | <http://localhost:8080> |
| application-service | <http://localhost:4001> |
| examination-service | <http://localhost:4002> |
| evaluation-service | <http://localhost:4003> |
| notification-service | <http://localhost:4004> |
| Payment gateway simulator | <http://localhost:4010> |
| SMS simulator | <http://localhost:4011> |
| WhatsApp simulator | <http://localhost:4012> |
| Department endpoint simulator | <http://localhost:4013> |
| Scanning hub simulator | <http://localhost:4014> |
| RabbitMQ management | <http://localhost:15672> (`pariksha` / `pariksha_dev_password`) |
| MinIO console | <http://localhost:9001> (`pariksha` / `pariksha_dev_password`) |

## What is implemented

- **Public recruitment portal** — a responsive government-portal homepage fed by
  published `RecruitmentNotification` rows: search by title, department or
  notification number; open/upcoming/closing-soon/closed states; quick links;
  derived announcements; detail dialogs; and an admin draft/edit/publish
  workflow.
- **Candidate application workflow** — Apply Now authentication choice,
  multi-recruitment application form, photo preview/upload and validation,
  recruitment-configured fee/waiver calculation, simulated UPI/PhonePe/Google
  Pay payment with idempotency, strict submission, candidate-selected centre
  and shift with application-time priority and accessibility capacity,
  background PDF admit-card generation with live QR verification, and a
  multi-application dashboard.
- **Admin operations workflow** — a single board-operations page covering
  stages 08–15: answer-sheet scanning/documents, provisional answer keys,
  candidate objections/payments/refunds (including manual refund retry),
  revised key and re-evaluation, normalisation and merit, result publication,
  SMS/WhatsApp notifications, and department selection deliveries. Recruitment
  notifications remain editable from the admin console.
- **Applications** — registration/login, application creation and submission,
  photo upload with presigned URLs, exam fee and objection fee payments,
  idempotent gateway callbacks, reconciliation, waiver eligibility, objections
  with exactly-once refunds.
- **Examination** — districts, shifts, centres and per-shift seat inventory;
  deterministic allocation by application time and district preference;
  reallocation after centre closure; HMAC-signed QR admit cards with
  versioning, reissue and public verification.
- **Evaluation** — versioned answer keys, idempotent scan-batch ingestion,
  quarantine/review queue for corrupt sheets, attendance, shift normalisation
  with a reproducible version hash, merit ranking, append-only result
  publication and numbered corrections, cached public result lookup.
- **Notifications** — deduplicated notification intents, SMS with WhatsApp
  fallback, capped retries, resumable result fan-out, department deliveries.
- **Simulators** — payment gateway (signed callbacks, refunds, failure
  injection), SMS/WhatsApp vendors, scanning hub (BullMQ and synchronous
  modes), department endpoint.

## Verification status

Honest status of what has and has not been run in this environment:

| Check | Status |
|---|---|
| `npm run typecheck` (all workspaces) | **Passes** |
| `npm run test:unit` (unit + fast-check invariants) | **Passes** – 32 tests |
| `npm run build` (web production build) | **Passes** |
| `npm run compose:validate` (static Compose checks) | **Passes** |
| `npm run scenarios` against a live stack | **Not run** — no Docker daemon in the build environment |
| `docker compose up --build` runtime | **Not run** — Docker Desktop/WSL2 unavailable |
| k6 load test | **Not run** — needs a running stack |

The code for every stage exists and typechecks, but the Compose runtime,
database-backed integration tests, scenario runner and load test could not be
executed here. Do not read the scenarios as proven until they have been run
against a live stack.

## Commands

| Command | Description |
|---|---|
| `npm run typecheck` | Strict TypeScript check across every workspace |
| `npm test` | Run the Vitest suite |
| `npm run test:unit` | Unit + property tests only |
| `npm run build` | Build all workspaces (web production bundle) |
| `npm run compose:validate` | Static checks on `docker-compose.yml` |
| `npm run docs:validate` | Parse the OpenAPI document and resolve every `$ref` |
| `npm run infra:up` | `docker compose up -d --build` |
| `npm run infra:down` / `infra:reset` | Stop / stop and delete volumes |
| `npm run infra:check` | Connectivity smoke test against every dependency |
| `npm run seed` | Re-run the idempotent demo seed |
| `npm run seed:admin-demo` | Populate admin workflow data (scan batch, answer key, attendance, normalisation, publication, notifications) and run the duplicate scan-replay check |
| `npm run scenarios` | Run every implemented scenario against a live stack |
| `npm run scenario -- 7` | Run one scenario by id |
| `npm run scenario -- --list` | List scenario ids and titles |
| `npm run load:results` | k6 result-lookup load test |

## Scenario runner

`tests/scenarios/runner.ts` drives the live HTTP APIs (including signed gateway
callbacks, internal worker endpoints and simulator fault controls) and verifies
the outcome in the owning service's database. Implemented scenarios:

| Id | Scenario |
|---|---|
| 1 | Duplicate gateway success callback applies the fee exactly once |
| 2 | Allocation is capacity-safe, one seat per candidate, byte-identical on re-run |
| 3 | Centre closure moves candidates, supersedes old admit cards, reissues |
| 4 | Resumable bulk admit-card generation has no gaps or duplicate live cards |
| 5 | Photo update regenerates only that candidate's card at higher priority |
| 6 | Admit-card status and downloads stay available while generation runs |
| 7 | Scan upload is idempotent when a hub resumes or re-uploads |
| 8 | Unreadable sheets queue for review while the rest of the batch scores |
| 9 | Upheld objections refund exactly once, including after a gateway outage |
| 10 | Revised key re-scores affected sheets, recomputes normalisation and republishes |
| 11 | Re-scoring is atomic when a worker crashes halfway; a retry completes once |
| 12 | Results go live at the announced minute and lookups survive peak load |
| 13 | SMS drops are detected, fall back to WhatsApp and never duplicate |
| 14 | A correction is a new numbered revision and departments are notified |
| 15 | Late attendance excludes an absent candidate from normalisation |
| 16 | Corrupt sheet is quarantined without blocking the batch and can be resolved |
| 17 | A v2 event shape runs beside v1 consumers without breaking either |
| 18 | Merit order is reproducible from published result history |
| i10 | Invariant 10: lookup and cross-candidate access leak nothing |

See [docs/solution.md](docs/solution.md) for the full mapping of invariants,
scenarios and known gaps.

## Repository layout

```
apps/web/                  React portals (candidate, admin, scanner, department)
services/                  application | examination | evaluation | notification
workers/                   payment | allocation | admit-card | scanning | scoring | notification
packages/                  config | logger | shared-types | domain | event-contracts | service-kit | worker-kit | simulator-kit
simulators/                payment-gateway | sms | whatsapp | department-endpoint | scanning-hub
tests/                     unit | invariants | scenarios | load
infra/postgres/init/       per-service database bootstrap
infra/docker/              shared runtime image
scripts/                   seed, infra check, Compose validation
docs/                      architecture | events | operations | solution | OpenAPI
```

## Documentation

- [Architecture](docs/architecture.md) — services, data ownership, flows
- [Events and queues](docs/events.md) — event catalogue, outbox, retries, DLQ
- [Operations](docs/operations.md) — deployment, environment, runbook, scaling
- [Solution](docs/solution.md) — decisions, invariants, scenarios, trade-offs
- [OpenAPI](docs/openapi.yaml) — HTTP surface

## Data ownership

Each service owns a separate PostgreSQL database (`pariksha_application`,
`pariksha_examination`, `pariksha_evaluation`, `pariksha_notification`) and never
reads another service's tables. Cross-service state moves through versioned
events or explicit internal APIs. Workers own no data; they act through service
APIs and queue contracts.

## Environment

See [`.env.example`](.env.example). Compose defaults match the example, so no
`.env` is required locally. Never commit `.env`; production credentials belong in
the platform secret store.
