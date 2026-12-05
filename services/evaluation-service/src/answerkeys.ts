import { z } from 'zod';
import { prisma } from './db.js';
import { eventRow } from './events.js';
import { now } from './clock.js';
import { keyContentHash, keyQuestionSchema, normaliseKey, scoreAnswers } from './keys.js';

export const createKeySchema = z.object({
  shiftId: z.string().min(1).max(80),
  questions: z.array(keyQuestionSchema).min(1).max(500),
  reason: z.string().max(500).optional(),
  /** Immediately re-normalise and republish if a result already exists. */
  autoRepublish: z.boolean().default(false),
});

export interface KeyCreationResult {
  keyId: string;
  shiftId: string;
  version: number;
  questions: number;
  rescoredSheets: number;
}

/**
 * Publishing a key version is append-only: the previous ACTIVE version is
 * superseded, never mutated. Sheets are re-scored against the new version in
 * the same transaction, so no sheet is ever read with a stale key pointer.
 */
export async function createAnswerKeyVersion(input: {
  shiftId: string;
  questions: z.infer<typeof keyQuestionSchema>[];
  createdBy: string | null;
  correlationId: string;
  /**
   * Test-only crash injection. The transaction rolls back after this many
   * sheets have been re-scored, which proves that a worker killed halfway
   * through re-scoring leaves no partial key or partial marks behind.
   */
  abortAfter?: number;
}): Promise<KeyCreationResult> {
  const questions = normaliseKey(input.questions);
  const contentHash = keyContentHash(input.shiftId, questions);

  return prisma.$transaction(
    async (tx) => {
      const previous = await tx.answerKeyVersion.findFirst({
        where: { shiftId: input.shiftId, status: 'ACTIVE' },
        orderBy: { version: 'desc' },
      });
      const version = (previous?.version ?? 0) + 1;

      if (previous !== null) {
        await tx.answerKeyVersion.update({
          where: { id: previous.id },
          data: { status: 'SUPERSEDED', supersededAt: now() },
        });
      }

      const created = await tx.answerKeyVersion.create({
        data: {
          shiftId: input.shiftId,
          version,
          status: 'ACTIVE',
          questions,
          questionsCount: questions.length,
          contentHash,
          createdBy: input.createdBy,
        },
      });

      const sheets = await tx.answerSheet.findMany({
        where: {
          shiftId: input.shiftId,
          status: { in: ['SCORED', 'IDENTIFIED', 'RECEIVED'] },
        },
      });
      let rescored = 0;
      for (const sheet of sheets) {
        if (input.abortAfter !== undefined && rescored >= input.abortAfter) {
          throw new Error('simulated scoring worker crash');
        }
        try {
          const score = scoreAnswers(created, sheet.answers);
          await tx.answerSheet.update({
            where: { id: sheet.id },
            data: {
              status: 'SCORED',
              rawCenti: score.breakdown.rawCenti,
              correctCount: score.breakdown.correct,
              wrongCount: score.breakdown.wrong,
              blankCount: score.breakdown.blank,
              droppedCount: score.breakdown.dropped,
              keyVersionId: created.id,
              scoredAt: now(),
              rejectionReason: null,
            },
          });
          rescored += 1;
        } catch {
          // A malformed sheet cannot be scored; mark it rejected rather than
          // failing the whole key publication.
          await tx.answerSheet.update({
            where: { id: sheet.id },
            data: { status: 'REJECTED', rejectionReason: 'UNSCORABLE_AFTER_KEY_REVISION' },
          });
        }
      }

      await tx.outboxEvent.create({
        data: eventRow({
          type: 'answerkey.revised',
          aggregateType: 'answer-key',
          aggregateId: created.id,
          correlationId: input.correlationId,
          payload: {
            keyId: created.id,
            shiftId: input.shiftId,
            version,
            changes:
              previous === null
                ? questions.length
                : Math.abs(questions.length - previous.questionsCount),
          },
        }),
      });

      return {
        keyId: created.id,
        shiftId: input.shiftId,
        version,
        questions: questions.length,
        rescoredSheets: rescored,
      };
    },
    { timeout: 120_000 },
  );
}
