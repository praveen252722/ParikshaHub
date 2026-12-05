import {
  RabbitBus,
  isUniqueViolation,
  type Logger,
} from '@parikshahub/service-kit';
import {
  SERVICE_QUEUES,
  validateEventPayload,
  type EventEnvelope,
} from '@parikshahub/event-contracts';
import { prisma } from './db.js';
import { now } from './clock.js';
import {
  enqueueDepartmentDrain,
  enqueueDrain,
  enqueueFanout,
} from './queues.js';

const CONSUMER = 'notification-service';

function rupees(paise: number): string {
  return `Rs ${(paise / 100).toFixed(2)}`;
}

export async function handleNotificationEvent(
  event: EventEnvelope,
  logger: Logger,
): Promise<void> {
      let needDrain = false;
      let needDepartmentDrain = false;
      const fanoutIds: string[] = [];

      try {
        await prisma.$transaction(async (tx) => {
          const already = await tx.processedEvent.findUnique({
            where: { consumer_eventId: { consumer: CONSUMER, eventId: event.id } },
          });
          if (already !== null) {
            return;
          }

          if (event.type === 'application.submitted') {
            const payload = validateEventPayload('application.submitted', event.payload, event.version);
            await tx.contact.upsert({
              where: { applicationId: payload.applicationId },
              create: {
                applicationId: payload.applicationId,
                applicationNumber: payload.applicationNumber,
                fullName: payload.fullName,
                mobile: payload.mobile,
              },
              update: {
                applicationNumber: payload.applicationNumber,
                fullName: payload.fullName,
                mobile: payload.mobile,
              },
            });
          }

          if (event.type === 'admitcard.ready') {
            const payload = validateEventPayload('admitcard.ready', event.payload, event.version);
            const contact = await tx.contact.findUnique({
              where: { applicationId: payload.applicationId },
            });
            if (contact !== null) {
              const inserted = await tx.notification.createMany({
                data: [
                  {
                    channel: 'SMS',
                    fallbackChannel: 'WHATSAPP',
                    recipient: contact.mobile,
                    template: 'ADMIT_CARD_READY',
                    body:
                      `Saptagiri Board: your admit card (version ${payload.version}) ` +
                      `for application ${contact.applicationNumber} is ready. ` +
                      `Download it from the candidate portal.`,
                    dedupeKey: `admitcard.ready:${payload.cardId}`,
                    applicationId: payload.applicationId,
                    eventId: event.id,
                    metadata: { cardId: payload.cardId, version: payload.version },
                  },
                ],
                skipDuplicates: true,
              });
              if (inserted.count > 0) {
                needDrain = true;
              }
            }
          }

          if (event.type === 'admitcard.reissue.requested') {
            // The reissued card triggers its own `admitcard.ready` notice; this
            // event is recorded only so replays are idempotent.
            validateEventPayload('admitcard.reissue.requested', event.payload, event.version);
          }

          if (event.type === 'objection.upheld') {
            const payload = validateEventPayload('objection.upheld', event.payload, event.version);
            const contact = await tx.contact.findUnique({
              where: { applicationId: payload.applicationId },
            });
            if (contact !== null) {
              const inserted = await tx.notification.createMany({
                data: [
                  {
                    channel: 'SMS',
                    fallbackChannel: 'WHATSAPP',
                    recipient: contact.mobile,
                    template: 'OBJECTION_REFUNDED',
                    body:
                      `Saptagiri Board: your objection for question ${payload.questionId} ` +
                      `was upheld. ${rupees(payload.amountPaise)} will be refunded to the ` +
                      `original payment method.`,
                    dedupeKey: `objection.upheld:${payload.objectionId}`,
                    applicationId: payload.applicationId,
                    eventId: event.id,
                    metadata: {
                      objectionId: payload.objectionId,
                      refundId: payload.refundId,
                    },
                  },
                ],
                skipDuplicates: true,
              });
              if (inserted.count > 0) {
                needDrain = true;
              }
            }
          }

          if (event.type === 'result.published' || event.type === 'result.corrected') {
            const type = event.type;
            const payload =
              type === 'result.published'
                ? validateEventPayload('result.published', event.payload, event.version)
                : validateEventPayload('result.corrected', event.payload, event.version);
            const key = `fanout:${payload.publicationId}`;
            const created = await tx.resultFanout.createMany({
              data: [
                {
                  key,
                  publicationId: payload.publicationId,
                  revision: payload.revision,
                  kind: type === 'result.published' ? 'PUBLISHED' : 'CORRECTED',
                },
              ],
              skipDuplicates: true,
            });
            const fanout = await tx.resultFanout.findUnique({ where: { key } });
            if (fanout !== null && (created.count > 0 || fanout.status !== 'COMPLETED')) {
              fanoutIds.push(fanout.id);
            }
            // Departments are notified through the explicit
            // `department.notification.requested` event so the recipient list
            // is owned by the administration, not inferred here.
          }

          if (event.type === 'department.notification.requested') {
            const payload = validateEventPayload(
              'department.notification.requested',
              event.payload,
              event.version,
            );
            const inserted = await tx.departmentDelivery.createMany({
              data: [
                {
                  departmentId: payload.departmentId,
                  kind: payload.kind,
                  resultRevision: payload.resultRevision,
                  payloadRef: payload.payloadRef,
                  dedupeKey: `department:${payload.departmentId}:${payload.kind}:${payload.resultRevision}`,
                },
              ],
              skipDuplicates: true,
            });
            if (inserted.count > 0) {
              needDepartmentDrain = true;
            }
          }

          await tx.processedEvent.create({
            data: { consumer: CONSUMER, eventId: event.id, processedAt: now() },
          });
        });

        if (needDrain) {
          await enqueueDrain().catch((error: unknown) => {
            logger.warn({ err: error }, 'drain enqueue failed; periodic drain will recover');
          });
        }
        if (needDepartmentDrain) {
          await enqueueDepartmentDrain().catch((error: unknown) => {
            logger.warn({ err: error }, 'department drain enqueue failed');
          });
        }
        for (const fanoutId of fanoutIds) {
          await enqueueFanout(fanoutId).catch((error: unknown) => {
            logger.warn({ err: error, fanoutId }, 'fanout enqueue failed');
          });
        }
      } catch (error) {
        if (isUniqueViolation(error)) {
          logger.info({ eventId: event.id }, 'duplicate event ignored');
          return;
        }
        throw error;
      }
}

export async function registerConsumers(bus: RabbitBus, logger: Logger): Promise<void> {
  await bus.subscribe({
    queue: SERVICE_QUEUES.notification,
    bindings: [
      'application.submitted',
      'result.published',
      'result.corrected',
      'admitcard.ready',
      'admitcard.reissue.requested',
      'objection.upheld',
      'department.notification.requested',
    ],
    handler: (event) => handleNotificationEvent(event, logger),
  });
}
