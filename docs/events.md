# Events and queues

ParikshaHub separates two kinds of asynchronous work:

- **Domain events** — facts already committed by a service, published through a
  transactional outbox to RabbitMQ. Other services react to them.
- **Jobs** — commands executed by workers through BullMQ on Redis. Jobs may be
  retried, delayed or repeated; domain events are the audit trail of state
  changes.

## Exchanges and queues

| Name | Kind | Purpose |
|---|---|---|
| `parikshahub.events` | topic exchange | Primary domain events; routing key = event type |
| `<service>.events` | durable queue | One queue per consuming service, bound to the events it cares about |
| `parikshahub.retry` | direct exchange | Failed deliveries are published to a delay queue |
| `<queue>.retry.<delay>` | durable queue | TTL queue (5 s / 30 s / 120 s) that dead-letters back to the replay exchange |
| `parikshahub.replay` | direct exchange | Re-injects a retried message onto its original queue |
| `parikshahub.dlx` | topic exchange | Final destination for exhausted or unparseable messages |
| `parikshahub.dead-letter` | durable queue | Human inspection / replay |

Consumer queues:

| Queue | Service | Consumes |
|---|---|---|
| `application-service.events` | application | `payment.succeeded`, `payment.failed` |
| `examination-service.events` | examination | `application.submitted` |
| `evaluation-service.events` | evaluation | `application.submitted`, `scan.batch.completed`, `attendance.recorded`, `answerkey.revised` |
| `notification-service.events` | notification | `application.submitted`, `result.published`, `result.corrected`, `admitcard.ready`, `admitcard.reissue.requested`, `objection.upheld`, `department.notification.requested` |

BullMQ queues:

| Queue | Worker | Work |
|---|---|---|
| `payment-reconcile` | payment-worker | Poll pending payments; resolve gateway status |
| `allocation` | allocation-worker | Execute an allocation run |
| `admit-card` | admit-card-worker | Generate or reissue admit cards, resumable by cursor |
| `scan-ingest` | scanning-worker | Forward a scanning-hub batch to evaluation |
| `scoring` | scoring-worker | Run pending normalisation and publish recovery |
| `notification` | notification-worker | Drain notification intents and result fan-out |

## Envelope

Every event has the same envelope. The payload is validated with Zod on both
producer and consumer side.

```json
{
  "id": "0b0f5e0e-4a2d-4b9a-9c1d-6a0f2e7b9d11",
  "type": "payment.succeeded",
  "version": 1,
  "occurredAt": "2026-12-05T09:15:00.000Z",
  "producer": "application-service",
  "correlationId": "req-7d1f...",
  "aggregateType": "payment",
  "aggregateId": "8c9e...",
  "payload": { "...": "..." }
}
```

Routing key is the unversioned type. Additive payload changes keep the version;
breaking changes bump it and consumers accept both during rollout. The envelope
version selects the parser: `validateEventPayload(type, payload, version)`.
`admitcard.ready` has a v1 shape (`objectKey`) and a v2 shape (`storageKey` plus
`centreCode`); the consumer normalises v2 back to the v1 internal shape, so an
old and a new producer can run side by side.

## Catalogue

| Type | Producer | Payload (summary) |
|---|---|---|
| `application.submitted` | application | application, candidate, preferences, fee status |
| `payment.succeeded` | application | payment id, application, purpose, amount, gateway reference |
| `payment.failed` | application | payment id, application, purpose, reason |
| `objection.filed` | application | objection, application, question, shift, fee payment |
| `objection.upheld` | application | objection, application, question, shift, refund id, amount |
| `allocation.run.completed` | examination | run, plan hash, assigned/unallocated, start/finish |
| `centre.reallocation.completed` | examination | centre, run, moved count, plan hash |
| `admitcard.reissue.requested` | examination | application, reason, priority |
| `admitcard.ready` | examination | application, card, version, object key |
| `scan.batch.completed` | evaluation | batch, hub, sheets received |
| `sheet.scored` | evaluation | sheet, application, shift, raw centi, wrong count, key version |
| `answerkey.revised` | evaluation | key, shift, version, change count |
| `result.published` | evaluation | publication, revision, publishedAt, count, merit list, normalisation |
| `result.corrected` | evaluation | publication, revision, previous revision, reason, affected departments |
| `department.notification.requested` | evaluation | department, kind, result revision, payload reference |
| `attendance.recorded` | evaluation | application, shift, status, recordedAt, source |

The authoritative Zod schemas live in
[`packages/event-contracts/src/index.ts`](../packages/event-contracts/src/index.ts).

## Transactional outbox

Each service has an `OutboxEvent` table. A handler writes the business row and
the outbox row in the same transaction. A relay loop:

1. selects unpublished rows ordered by `occurredAt`;
2. publishes to `parikshahub.events` with publisher confirms;
3. marks `publishedAt` only after the broker confirms.

If the process dies between publish and mark, the event is republished; the
consumer dedupe makes that harmless.

## Consumer semantics

- Every consumer records `(consumer, eventId)` in `ProcessedEvent` with a unique
  constraint. A duplicate delivery is acknowledged without re-running the side
  effect.
- A handler that throws is retried up to three times with backoff
  (5 s, 30 s, 120 s). The retry counter travels in the `x-retry-count` header.
- After the final retry the message is published to `parikshahub.dlx` with
  `x-dead-letter-reason: retries-exhausted`. Unparseable messages are
  dead-lettered immediately.
- Queues and exchanges are durable; messages are persistent. A broker restart
  does not lose accepted events.

## Publication timing

`result.published` carries `publishedAt`. An admin may stage a revision with a
future `publishAt`: records are written but the publication stays `DRAFT`, the
previous revision stays live, and no event is emitted. Promotion is a single
conditional update that flips the row to `PUBLISHED`, supersedes the previous
revision and writes the outbox events in one transaction. The scoring worker's
recovery tick calls `/internal/results/promote`, and the public lookup promotes
lazily before answering, so go-live does not depend on a candidate being first
or on the scoring worker being up. Cached pre-publication 404s are invalidated
when a promotion happens.

## Replay

Replay a dead-lettered event by publishing its original body back to
`parikshahub.replay` with the original queue as the routing key. Because
consumers dedupe by event id, replaying an already-processed event is safe.

```bash
# inspect
docker compose exec rabbitmq rabbitmqctl list_queues name messages

# replay one message (simplified; use the management UI for ad-hoc work)
# 1. open http://localhost:15672 → Queues → parikshahub.dead-letter
# 2. copy the payload
# 3. publish to exchange parikshahub.replay, routing key = target queue
```

## Department verification

A department receives `department.notification.requested` as an HTTP `POST` to
`DEPARTMENT_ENDPOINT_URL/deliveries` with:

```json
{
  "departmentId": "dept-revenue",
  "payload": {
    "kind": "REVISION",
    "resultRevision": 3,
    "payloadRef": "<publication-id>"
  }
}
```

The request carries `x-department-signature`: HMAC-SHA256 over the exact JSON
body `{"departmentId":...,"payload":...}` using `DEPARTMENT_WEBHOOK_SECRET`. A
department verifies the signature before trusting the feed, then fetches the
revision or selection list by `payloadRef`. Failed deliveries are retried with
backoff up to `MAX_DELIVERY_ATTEMPTS`; the department simulator implements the
same check so the demo is end to end.

## Simulator fault controls

Every simulator exposes:

- `GET /_control/state` — current process-wide injection.
- `POST /_control/inject` — set `{ mode: "OK"|"FAIL"|"SLOW", delayMs, failureRate, dropRate }`.
- `POST /_control/reset` — clear recorded messages/deliveries.

`dropRate` models a vendor that accepts a request and then silently drops it; the
SMS and WhatsApp simulators return `status: "DROPPED"` and the notification
provider treats that as a failed primary, falling back to the other channel.
Per-request `x-simulate: FAIL|SLOW` remains available for ad-hoc tests.

## Ordering

Events are not globally ordered. Handlers that need ordering use state guards
(e.g. only apply a callback while the payment is `PENDING`) or compare versions
(admit-card version, publication revision) rather than relying on delivery
order.
