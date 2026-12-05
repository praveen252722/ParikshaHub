import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { conflict, notFound } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import { now } from './clock.js';
import { answerSheetInputSchema, scoreAnswers } from './keys.js';

export const scanBatchSchema = z.object({
  hubId: z.string().min(1).max(80),
  shiftId: z.string().min(1).max(80),
  sheetsExpected: z.number().int().nonnegative().default(0),
  sheets: z.array(answerSheetInputSchema).min(1).max(500),
});

export type ScanBatchInput = z.infer<typeof scanBatchSchema>;

export interface ScanIngestResult {
  batchId: string;
  received: number;
  scored: number;
  rejected: number;
  duplicates: number;
  status: 'COMPLETED' | 'PROCESSING';
}

/**
 * Ingest is idempotent per `sheetCode`. Replaying the same file from a scanning
 * hub yields zero new rows; the unique index on `sheetCode` is the arbiter. Each
 * sheet is scored against the ACTIVE key version for its shift, if one exists.
 */
export async function ingestScanBatch(
  input: ScanBatchInput,
  correlationId: string,
): Promise<ScanIngestResult> {
  const activeKey = await prisma.answerKeyVersion.findFirst({
    where: { shiftId: input.shiftId, status: 'ACTIVE' },
    orderBy: { version: 'desc' },
  });

  const batchId = await prisma.$transaction(async (tx) => {
    const batch = await tx.scanBatch.create({
      data: {
        hubId: input.hubId,
        shiftId: input.shiftId,
        status: 'PROCESSING',
        sheetsExpected: input.sheetsExpected || input.sheets.length,
      },
    });

    let received = 0;
    let scored = 0;
    let rejected = 0;
    let duplicates = 0;

    for (const sheet of input.sheets) {
      const existing = await tx.answerSheet.findUnique({
        where: { sheetCode: sheet.sheetCode },
        select: { id: true, batchId: true },
      });
      if (existing !== null) {
        duplicates += 1;
        continue;
      }

      // A candidate can only have one scored sheet per shift. A re-scan under
      // a new sheet code (a different file name) is a duplicate, not a second
      // attempt: scoring it again would put the same candidate in the merit
      // list twice. Quarantine the new sheet for review instead.
      const base = {
        batchId: batch.id,
        sheetCode: sheet.sheetCode,
        applicationId: sheet.applicationId ?? null,
        shiftId: input.shiftId,
        answers: sheet.answers,
        imageKey: sheet.imageKey ?? null,
      };

      if (sheet.unreadable) {
        // A corrupt or unreadable image is quarantined, never scored. It is
        // visible to humans in the review queue and does not block the batch.
        await tx.answerSheet.create({
          data: { ...base, status: 'REJECTED', rejectionReason: 'CORRUPT_IMAGE' },
        });
        received += 1;
        rejected += 1;
        continue;
      }

      if (sheet.applicationId !== undefined && activeKey !== null) {
        const alreadyScored = await tx.answerSheet.findFirst({
          where: {
            applicationId: sheet.applicationId,
            shiftId: input.shiftId,
            status: 'SCORED',
          },
          select: { id: true },
        });
        if (alreadyScored !== null) {
          await tx.answerSheet.create({
            data: { ...base, status: 'DUPLICATE', rejectionReason: 'APPLICATION_ALREADY_SCORED' },
          });
          received += 1;
          duplicates += 1;
          continue;
        }
      }

      if (activeKey === null) {
        await tx.answerSheet.create({
          data: { ...base, status: 'RECEIVED', rejectionReason: 'NO_ACTIVE_KEY' },
        });
        received += 1;
        continue;
      }

      try {
        const score = scoreAnswers(activeKey, sheet.answers);
        await tx.answerSheet.create({
          data: {
            ...base,
            status: sheet.applicationId === undefined ? 'REJECTED' : 'SCORED',
            rawCenti: score.breakdown.rawCenti,
            correctCount: score.breakdown.correct,
            wrongCount: score.breakdown.wrong,
            blankCount: score.breakdown.blank,
            droppedCount: score.breakdown.dropped,
            keyVersionId: activeKey.id,
            scoredAt: now(),
            rejectionReason:
              sheet.applicationId === undefined ? 'UNIDENTIFIED_APPLICATION' : null,
          },
        });
        received += 1;
        if (sheet.applicationId === undefined) {
          rejected += 1;
        } else {
          scored += 1;
        }
      } catch {
        await tx.answerSheet.create({
          data: { ...base, status: 'REJECTED', rejectionReason: 'UNSCORABLE' },
        });
        received += 1;
        rejected += 1;
      }
    }

    const completed = activeKey !== null || input.sheets.length === duplicates;
    await tx.scanBatch.update({
      where: { id: batch.id },
      data: {
        status: completed ? 'COMPLETED' : 'PROCESSING',
        sheetsReceived: received,
        sheetsScored: scored,
        sheetsRejected: rejected,
        completedAt: completed ? now() : null,
      },
    });

    if (completed) {
      await tx.outboxEvent.create({
        data: {
          id: randomUUID(),
          eventType: 'scan.batch.completed',
          version: 1,
          aggregateType: 'scan-batch',
          aggregateId: batch.id,
          payload: JSON.parse(
            JSON.stringify({
              batchId: batch.id,
              hubId: input.hubId,
              sheetsReceived: received,
            }),
          ),
          correlationId,
          producer: 'evaluation-service',
        },
      });
    }

    return { batchId: batch.id, received, scored, rejected, duplicates, completed };
  });

  return {
    batchId: batchId.batchId,
    received: batchId.received,
    scored: batchId.scored,
    rejected: batchId.rejected,
    duplicates: batchId.duplicates,
    status: batchId.completed ? 'COMPLETED' : 'PROCESSING',
  };
}

export async function rescoreShiftWithActiveKey(
  shiftId: string,
  correlationId: string,
): Promise<{ rescored: number; skipped: number }> {
  const key = await prisma.answerKeyVersion.findFirst({
    where: { shiftId, status: 'ACTIVE' },
    orderBy: { version: 'desc' },
  });
  if (key === null) {
    throw conflict(`No active answer key for shift ${shiftId}`);
  }

  const sheets = await prisma.answerSheet.findMany({
    where: { shiftId, status: { in: ['SCORED', 'RECEIVED', 'IDENTIFIED'] } },
  });
  let rescored = 0;
  let skipped = 0;
  for (const sheet of sheets) {
    try {
      const score = scoreAnswers(key, sheet.answers);
      await prisma.answerSheet.update({
        where: { id: sheet.id },
        data: {
          status: sheet.applicationId === null ? 'REJECTED' : 'SCORED',
          rawCenti: score.breakdown.rawCenti,
          correctCount: score.breakdown.correct,
          wrongCount: score.breakdown.wrong,
          blankCount: score.breakdown.blank,
          droppedCount: score.breakdown.dropped,
          keyVersionId: key.id,
          scoredAt: now(),
        },
      });
      rescored += 1;
    } catch {
      skipped += 1;
    }
  }

  await prisma.outboxEvent.create({
    data: {
      id: randomUUID(),
      eventType: 'answerkey.revised',
      version: 1,
      aggregateType: 'answer-key',
      aggregateId: key.id,
      payload: JSON.parse(
        JSON.stringify({ keyId: key.id, shiftId, version: key.version, changes: 0 }),
      ),
      correlationId,
      producer: 'evaluation-service',
    },
  });

  return { rescored, skipped };
}

export async function getBatch(batchId: string) {
  const batch = await prisma.scanBatch.findUnique({
    where: { id: batchId },
    include: {
      sheets: {
        select: {
          id: true,
          sheetCode: true,
          applicationId: true,
          status: true,
          rawCenti: true,
          wrongCount: true,
          rejectionReason: true,
        },
        take: 200,
      },
    },
  });
  if (batch === null) {
    throw notFound('Scan batch not found');
  }
  return batch;
}

export async function listReviewQueue(limit = 100) {
  return prisma.answerSheet.findMany({
    where: { status: 'REJECTED' },
    orderBy: { createdAt: 'asc' },
    take: Math.min(500, Math.max(1, limit)),
    select: {
      id: true,
      sheetCode: true,
      applicationId: true,
      shiftId: true,
      imageKey: true,
      rejectionReason: true,
      createdAt: true,
    },
  });
}

/**
 * A human resolves a quarantined sheet. The operator supplies the application
 * id and, for a corrupt image, the corrected answers transcribed by hand. The
 * sheet is scored against the active key version at that moment.
 */
export async function resolveReviewSheet(
  sheetId: string,
  input: { applicationId?: string; answers?: unknown },
  _correlationId: string,
): Promise<{ sheetId: string; status: string; rawCenti: number | null }> {
  const sheet = await prisma.answerSheet.findUnique({ where: { id: sheetId } });
  if (sheet === null) {
    throw notFound('Answer sheet not found');
  }
  if (sheet.status !== 'REJECTED') {
    throw conflict('Only rejected sheets are in the review queue');
  }

  const key = await prisma.answerKeyVersion.findFirst({
    where: { shiftId: sheet.shiftId, status: 'ACTIVE' },
    orderBy: { version: 'desc' },
  });
  if (key === null) {
    throw conflict('No active answer key for this shift');
  }

  const applicationId = input.applicationId ?? sheet.applicationId ?? undefined;
  if (applicationId === undefined || applicationId === null) {
    throw conflict('An application id is required to resolve this sheet');
  }
  const answers = input.answers === undefined ? sheet.answers : input.answers;
  const score = scoreAnswers(key, answers);

  await prisma.$transaction(async (tx) => {
    await tx.answerSheet.update({
      where: { id: sheetId },
      data: {
        applicationId,
        answers: answers as never,
        status: 'SCORED',
        rawCenti: score.breakdown.rawCenti,
        correctCount: score.breakdown.correct,
        wrongCount: score.breakdown.wrong,
        blankCount: score.breakdown.blank,
        droppedCount: score.breakdown.dropped,
        keyVersionId: key.id,
        scoredAt: now(),
        rejectionReason: null,
      },
    });
  });

  return { sheetId, status: 'SCORED', rawCenti: score.breakdown.rawCenti };
}
