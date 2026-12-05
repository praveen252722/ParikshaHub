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
import { assignShiftId } from './allocation.js';
import { enqueueSingleAdmitCard } from './queues.js';

const CONSUMER = 'examination-service';

export async function registerConsumers(bus: RabbitBus, logger: Logger): Promise<void> {
  await bus.subscribe({
    queue: SERVICE_QUEUES.examination,
    bindings: ['application.submitted', 'admitcard.reissue.requested'],
    handler: async (event) => {
      try {
        const reissues: Array<{ applicationId: string; reason: string; priority: boolean }> = [];

        await prisma.$transaction(async (tx) => {
          const already = await tx.processedEvent.findUnique({
            where: { consumer_eventId: { consumer: CONSUMER, eventId: event.id } },
          });
          if (already !== null) {
            return;
          }

          if (event.type === 'application.submitted') {
            const payload = validateEventPayload('application.submitted', event.payload, event.version);
            const shifts = await tx.shift.findMany({ select: { id: true } });
            const shiftId =
              shifts.length === 0
                ? null
                : assignShiftId(
                    payload.applicationId,
                    shifts.map((shift) => shift.id),
                  );

            await tx.candidateSnapshot.upsert({
              where: { applicationId: payload.applicationId },
              create: {
                applicationId: payload.applicationId,
                candidateId: payload.candidateId,
                applicationNumber: payload.applicationNumber,
                fullName: payload.fullName,
                fatherName: payload.fatherName ?? null,
                address: payload.address ?? null,
                residentialDistrict: payload.residentialDistrict ?? null,
                educationalQualification: payload.educationalQualification ?? null,
                groundFloorRequired: payload.groundFloorRequired ?? false,
                dob: new Date(payload.dob),
                mobile: payload.mobile,
                photoKey: payload.photoKey,
                category: payload.category,
                isPwd: payload.isPwd,
                scribeRequired: payload.scribeRequired,
                recruitmentId: payload.recruitmentId ?? null,
                recruitmentTitle: payload.recruitmentTitle ?? null,
                notificationNumber: payload.notificationNumber ?? null,
                department: payload.department ?? null,
                districtPreference1: payload.districtPreferences[0],
                districtPreference2: payload.districtPreferences[1],
                districtPreference3: payload.districtPreferences[2],
                applicationTime: new Date(payload.submittedAt),
                shiftId,
              },
              update: {
                fullName: payload.fullName,
                fatherName: payload.fatherName ?? null,
                address: payload.address ?? null,
                residentialDistrict: payload.residentialDistrict ?? null,
                educationalQualification: payload.educationalQualification ?? null,
                groundFloorRequired: payload.groundFloorRequired ?? false,
                mobile: payload.mobile,
                photoKey: payload.photoKey,
                category: payload.category,
                scribeRequired: payload.scribeRequired,
                isPwd: payload.isPwd,
                recruitmentId: payload.recruitmentId ?? null,
                recruitmentTitle: payload.recruitmentTitle ?? null,
                notificationNumber: payload.notificationNumber ?? null,
                department: payload.department ?? null,
              },
            });
          }

          if (event.type === 'admitcard.reissue.requested') {
            const payload = validateEventPayload('admitcard.reissue.requested', event.payload, event.version);
            if (payload.photoKey !== undefined) {
              await tx.candidateSnapshot.updateMany({
                where: { applicationId: payload.applicationId },
                data: { photoKey: payload.photoKey },
              });
            }
            reissues.push({
              applicationId: payload.applicationId,
              reason: payload.reason,
              priority: payload.priority,
            });
          }

          await tx.processedEvent.create({
            data: { consumer: CONSUMER, eventId: event.id },
          });
        });

        for (const reissue of reissues) {
          await enqueueSingleAdmitCard({
            applicationId: reissue.applicationId,
            reason: reissue.reason,
            priority: reissue.priority,
            correlationId: event.correlationId,
          });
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
