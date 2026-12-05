import {
  RabbitBus,
  isUniqueViolation,
  type Logger,
} from '@parikshahub/service-kit';
import {
  SERVICE_QUEUES,
  validateEventPayload,
} from '@parikshahub/event-contracts';
import { prisma } from './db.js';
import { rescoreShiftWithActiveKey } from './scanning.js';
import { now } from './clock.js';

const CONSUMER = 'evaluation-service';

export async function registerConsumers(bus: RabbitBus, logger: Logger): Promise<void> {
  await bus.subscribe({
    queue: SERVICE_QUEUES.evaluation,
    bindings: [
      'application.submitted',
      'scan.batch.completed',
      'attendance.recorded',
      'answerkey.revised',
    ],
    handler: async (event) => {
      try {
        const rescoreShifts: string[] = [];

        await prisma.$transaction(async (tx) => {
          const already = await tx.processedEvent.findUnique({
            where: { consumer_eventId: { consumer: CONSUMER, eventId: event.id } },
          });
          if (already !== null) {
            return;
          }

          if (event.type === 'application.submitted') {
            const payload = validateEventPayload('application.submitted', event.payload, event.version);
            await tx.candidateRef.upsert({
              where: { applicationId: payload.applicationId },
              create: {
                applicationId: payload.applicationId,
                applicationNumber: payload.applicationNumber,
                fullName: payload.fullName,
                dob: new Date(payload.dob),
                mobile: payload.mobile,
                category: payload.category,
                isPwd: payload.isPwd,
              },
              update: {
                applicationNumber: payload.applicationNumber,
                fullName: payload.fullName,
                dob: new Date(payload.dob),
                mobile: payload.mobile,
                category: payload.category,
                isPwd: payload.isPwd,
              },
            });
          }

          if (event.type === 'attendance.recorded') {
            const payload = validateEventPayload('attendance.recorded', event.payload, event.version);
            await tx.attendance.upsert({
              where: {
                applicationId_shiftId: {
                  applicationId: payload.applicationId,
                  shiftId: payload.shiftId,
                },
              },
              create: {
                applicationId: payload.applicationId,
                shiftId: payload.shiftId,
                status: payload.status,
                source: payload.source,
                recordedAt: new Date(payload.recordedAt),
              },
              update: {
                status: payload.status,
                source: payload.source,
                recordedAt: new Date(payload.recordedAt),
              },
            });
          }

          if (event.type === 'answerkey.revised') {
            const payload = validateEventPayload('answerkey.revised', event.payload, event.version);
            rescoreShifts.push(payload.shiftId);
          }

          // scan.batch.completed is informational here: the batch was already
          // scored synchronously during ingestion, so recording the event is
          // enough to make replays a no-op.
          await tx.processedEvent.create({
            data: { consumer: CONSUMER, eventId: event.id, processedAt: now() },
          });
        });

        for (const shiftId of rescoreShifts) {
          try {
            await rescoreShiftWithActiveKey(shiftId, event.correlationId);
          } catch (error) {
            logger.warn({ err: error, shiftId }, 'rescore after key revision failed');
          }
        }
      } catch (error) {
        if (isUniqueViolation(error)) {
          logger.info({ eventId: event.id }, 'duplicate event ignored');
          return;
        }
        throw error;
      }
    },
  });
}
