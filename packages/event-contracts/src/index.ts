import { z } from 'zod';
import { categorySchema } from '@parikshahub/shared-types';

/**
 * Versioned event catalogue. Routing key = event type (unversioned); the
 * envelope carries `version`. Additive payload changes keep the version;
 * breaking changes bump it and consumers must accept both during rollout.
 */

export const EVENT_EXCHANGE = 'parikshahub.events';
export const RETRY_EXCHANGE = 'parikshahub.retry';
export const REPLAY_EXCHANGE = 'parikshahub.replay';
export const DEAD_LETTER_EXCHANGE = 'parikshahub.dlx';
export const DEAD_LETTER_QUEUE = 'parikshahub.dead-letter';

export const QUEUES = {
  paymentReconcile: 'payment-reconcile',
  allocation: 'allocation',
  admitCard: 'admit-card',
  scanIngest: 'scan-ingest',
  scoring: 'scoring',
  notification: 'notification',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const SERVICE_QUEUES = {
  application: 'application-service.events',
  examination: 'examination-service.events',
  evaluation: 'evaluation-service.events',
  notification: 'notification-service.events',
} as const;

export const eventEnvelopeSchema = z.object({
  id: z.string().uuid(),
  type: z.string().min(1),
  version: z.number().int().positive(),
  occurredAt: z.string().datetime(),
  producer: z.string().min(1),
  correlationId: z.string().min(1),
  aggregateType: z.string().min(1),
  aggregateId: z.string().min(1),
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

const districtPreferences = z.tuple([z.string().min(1), z.string().min(1), z.string().min(1)]);

const applicationSubmittedV1 = z.object({
  applicationId: z.string().uuid(),
  candidateId: z.string().uuid(),
  applicationNumber: z.string().min(1),
  submittedAt: z.string().datetime(),
  fullName: z.string().min(1),
  fatherName: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  residentialDistrict: z.string().nullable().optional(),
  educationalQualification: z.string().nullable().optional(),
  groundFloorRequired: z.boolean().optional(),
  dob: z.string().min(10),
  mobile: z.string().min(10),
  photoKey: z.string().nullable(),
  category: categorySchema,
  isPwd: z.boolean(),
  pwdType: z.string().nullable(),
  scribeRequired: z.boolean(),
  recruitmentId: z.string().uuid().nullable().optional(),
  recruitmentTitle: z.string().nullable().optional(),
  notificationNumber: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  districtPreferences,
  feePaise: z.number().int().nonnegative(),
  feeStatus: z.enum(['PAID', 'WAIVED', 'PENDING']),
});

const paymentSucceededV1 = z.object({
  paymentId: z.string().uuid(),
  applicationId: z.string().uuid(),
  purpose: z.enum(['EXAM_FEE', 'OBJECTION_FEE']),
  amountPaise: z.number().int().positive(),
  gatewayReference: z.string().min(1),
});

const paymentFailedV1 = z.object({
  paymentId: z.string().uuid(),
  applicationId: z.string().uuid(),
  purpose: z.enum(['EXAM_FEE', 'OBJECTION_FEE']),
  reason: z.string().min(1),
});

const objectionFiledV1 = z.object({
  objectionId: z.string().uuid(),
  applicationId: z.string().uuid(),
  questionId: z.string().min(1),
  shiftId: z.string().min(1),
  feePaymentId: z.string().uuid().nullable(),
});

const objectionUpheldV1 = z.object({
  objectionId: z.string().uuid(),
  applicationId: z.string().uuid(),
  questionId: z.string().min(1),
  shiftId: z.string().min(1),
  refundId: z.string().uuid(),
  amountPaise: z.number().int().positive(),
});

const allocationRunCompletedV1 = z.object({
  runId: z.string().uuid(),
  planHash: z.string().min(1),
  assigned: z.number().int().nonnegative(),
  unallocated: z.number().int().nonnegative(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
});

const centreReallocationCompletedV1 = z.object({
  centreId: z.string().uuid(),
  runId: z.string().uuid(),
  moved: z.number().int().nonnegative(),
  planHash: z.string().min(1),
});

const admitCardReissueRequestedV1 = z.object({
  applicationId: z.string().uuid(),
  reason: z.enum(['PHOTO_UPDATED', 'CENTRE_CHANGED', 'MANUAL', 'REALLOCATION']),
  priority: z.boolean(),
  /** Present when the reissue was caused by a photo change. */
  photoKey: z.string().nullable().optional(),
});

const admitCardReadyV1 = z.object({
  applicationId: z.string().uuid(),
  cardId: z.string().uuid(),
  version: z.number().int().positive(),
  objectKey: z.string().min(1),
});

/**
 * v2 renames `objectKey` to `storageKey` and adds `centreCode`. This is a
 * breaking shape change on purpose: it proves that a consumer can run beside
 * an older producer by dispatching on the envelope version and normalising.
 */
const admitCardReadyV2 = z.object({
  applicationId: z.string().uuid(),
  cardId: z.string().uuid(),
  version: z.number().int().positive(),
  storageKey: z.string().min(1),
  centreCode: z.string().min(1),
});

const scanBatchCompletedV1 = z.object({
  batchId: z.string().uuid(),
  hubId: z.string().min(1),
  sheetsReceived: z.number().int().nonnegative(),
});

const sheetScoredV1 = z.object({
  sheetId: z.string().uuid(),
  applicationId: z.string().uuid(),
  shiftId: z.string().min(1),
  rawCenti: z.number().int(),
  wrongCount: z.number().int().nonnegative(),
  keyVersionId: z.string().uuid(),
});

const answerKeyRevisedV1 = z.object({
  keyId: z.string().uuid(),
  shiftId: z.string().min(1),
  version: z.number().int().positive(),
  changes: z.number().int().nonnegative(),
});

const resultPublishedV1 = z.object({
  publicationId: z.string().uuid(),
  revision: z.number().int().positive(),
  publishedAt: z.string().datetime(),
  resultCount: z.number().int().nonnegative(),
  meritListId: z.string().uuid(),
  normalisationId: z.string().uuid(),
});

const resultCorrectedV1 = z.object({
  publicationId: z.string().uuid(),
  revision: z.number().int().positive(),
  previousRevision: z.number().int().positive(),
  reason: z.string().min(1),
  affectedDepartments: z.array(z.string().min(1)),
});

const departmentNotificationRequestedV1 = z.object({
  departmentId: z.string().min(1),
  kind: z.enum(['SELECTION_LIST', 'REVISION']),
  resultRevision: z.number().int().positive(),
  payloadRef: z.string().min(1),
});

const attendanceRecordedV1 = z.object({
  applicationId: z.string().uuid(),
  shiftId: z.string().min(1),
  status: z.enum(['PRESENT', 'ABSENT']),
  recordedAt: z.string().datetime(),
  source: z.string().min(1),
});

export const eventSchemas = {
  'application.submitted': applicationSubmittedV1,
  'payment.succeeded': paymentSucceededV1,
  'payment.failed': paymentFailedV1,
  'objection.filed': objectionFiledV1,
  'objection.upheld': objectionUpheldV1,
  'allocation.run.completed': allocationRunCompletedV1,
  'centre.reallocation.completed': centreReallocationCompletedV1,
  'admitcard.reissue.requested': admitCardReissueRequestedV1,
  'admitcard.ready': admitCardReadyV1,
  'scan.batch.completed': scanBatchCompletedV1,
  'sheet.scored': sheetScoredV1,
  'answerkey.revised': answerKeyRevisedV1,
  'result.published': resultPublishedV1,
  'result.corrected': resultCorrectedV1,
  'department.notification.requested': departmentNotificationRequestedV1,
  'attendance.recorded': attendanceRecordedV1,
} as const;

/**
 * Shapes that exist in more than one version. Consumers must keep accepting
 * the older shape while producers roll forward; routing keys stay unversioned
 * and the envelope version selects the parser.
 */
export const eventSchemasV2 = {
  'admitcard.ready': admitCardReadyV2,
} as const;

export type EventType = keyof typeof eventSchemas;
export type EventPayload<T extends EventType> = z.infer<(typeof eventSchemas)[T]>;

export function isKnownEventType(type: string): type is EventType {
  return type in eventSchemas;
}

export function latestEventVersion(type: EventType): number {
  return type in eventSchemasV2 ? 2 : 1;
}

export function validateEventPayload<T extends EventType>(
  type: T,
  payload: unknown,
  version = 1,
): EventPayload<T> {
  if (version >= 2 && type === 'admitcard.ready') {
    const parsed = admitCardReadyV2.parse(payload);
    // Normalise the new field name so every consumer keeps one internal shape.
    return {
      applicationId: parsed.applicationId,
      cardId: parsed.cardId,
      version: parsed.version,
      objectKey: parsed.storageKey,
    } as EventPayload<T>;
  }
  return eventSchemas[type].parse(payload) as EventPayload<T>;
}

/** Static consumer wiring; the topology is asserted by every service at boot. */
export const CONSUMER_BINDINGS: Readonly<Record<keyof typeof SERVICE_QUEUES, readonly EventType[]>> = {
  application: ['payment.succeeded', 'payment.failed'],
  examination: ['application.submitted', 'admitcard.reissue.requested'],
  evaluation: [
    'application.submitted',
    'scan.batch.completed',
    'attendance.recorded',
    'answerkey.revised',
  ],
  notification: [
    'application.submitted',
    'result.published',
    'result.corrected',
    'admitcard.ready',
    'admitcard.reissue.requested',
    'objection.upheld',
    'department.notification.requested',
  ],
};
