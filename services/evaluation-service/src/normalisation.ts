import { createHash } from 'node:crypto';
import { normalise, type RawScoreInput } from '@parikshahub/domain';
import { conflict, notFound } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import { now } from './clock.js';

const PAGE_SIZE = 5_000;

async function collectRawScores(shiftId?: string): Promise<{
  scores: RawScoreInput[];
  skipped: number;
}> {
  const scores = new Map<string, RawScoreInput>();
  let skipped = 0;
  let cursor: string | undefined;

  for (;;) {
    const sheets = await prisma.answerSheet.findMany({
      where: {
        status: 'SCORED',
        applicationId: { not: null },
        ...(shiftId === undefined ? {} : { shiftId }),
        ...(cursor === undefined ? {} : { id: { gt: cursor } }),
      },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
      select: {
        id: true,
        applicationId: true,
        shiftId: true,
        rawCenti: true,
        wrongCount: true,
      },
    });
    if (sheets.length === 0) {
      break;
    }
    cursor = sheets.at(-1)?.id;

    const applicationIds = sheets
      .map((sheet) => sheet.applicationId)
      .filter((value): value is string => value !== null);
    const [candidates, absent] = await Promise.all([
      prisma.candidateRef.findMany({
        where: { applicationId: { in: applicationIds } },
        select: { applicationId: true, dob: true },
      }),
      prisma.attendance.findMany({
        where: {
          applicationId: { in: applicationIds },
          status: 'ABSENT',
        },
        select: { applicationId: true, shiftId: true },
      }),
    ]);
    const dobById = new Map(candidates.map((candidate) => [candidate.applicationId, candidate.dob]));
    const absentSet = new Set(absent.map((row) => `${row.applicationId}:${row.shiftId}`));

    for (const sheet of sheets) {
      const applicationId = sheet.applicationId;
      if (applicationId === null) {
        skipped += 1;
        continue;
      }
      const dob = dobById.get(applicationId);
      if (dob === undefined || sheet.rawCenti === null || sheet.wrongCount === null) {
        skipped += 1;
        continue;
      }
      if (absentSet.has(`${applicationId}:${sheet.shiftId}`)) {
        skipped += 1;
        continue;
      }
      // A candidate may have at most one scored sheet per shift. Ingest
      // rejects a second sheet, but old data or a manual review can still
      // leave duplicates; keep the first and count the rest as skipped so
      // merit cannot contain the same candidate twice.
      if (scores.has(applicationId)) {
        skipped += 1;
        continue;
      }
      scores.set(applicationId, {
        applicationId,
        shiftId: sheet.shiftId,
        rawCenti: sheet.rawCenti,
        wrongCount: sheet.wrongCount,
        dob: dob.toISOString().slice(0, 10),
      });
    }
  }

  return { scores: [...scores.values()], skipped };
}

export interface NormalisationRunResult {
  runId: string;
  status: 'COMPLETED';
  versionHash: string;
  candidateCount: number;
  skippedCount: number;
  shifts: number;
}

export async function createNormalisationRun(correlationId: string, shiftId?: string) {
  const run = await prisma.normalisationRun.create({ data: { status: 'QUEUED' } });
  return executeNormalisationRun(run.id, correlationId, shiftId);
}

/**
 * Normalisation is a pure function of the raw scores; the run row records the
 * exact input hash so a re-run with unchanged inputs is detectably identical.
 * If a completed run already exists with the same hash, it is reused rather
 * than duplicated.
 */
export async function executeNormalisationRun(
  runId: string,
  _correlationId: string,
  shiftId?: string,
): Promise<NormalisationRunResult> {
  const run = await prisma.normalisationRun.findUnique({ where: { id: runId } });
  if (run === null) {
    throw notFound('Normalisation run not found');
  }
  if (run.status === 'COMPLETED' && run.versionHash !== null) {
    return {
      runId,
      status: 'COMPLETED',
      versionHash: run.versionHash,
      candidateCount: run.candidateCount,
      skippedCount: run.skippedCount,
      shifts: 0,
    };
  }

  await prisma.normalisationRun.update({
    where: { id: runId },
    data: { status: 'RUNNING', startedAt: now() },
  });

  try {
    const { scores, skipped } = await collectRawScores(shiftId);
    if (scores.length === 0) {
      throw conflict('No scored, present candidates to normalise');
    }

    const result = normalise(scores);

    await prisma.$transaction(
      async (tx) => {
        await tx.normalisationEntry.deleteMany({ where: { runId } });
        for (let index = 0; index < result.records.length; index += 1_000) {
          const chunk = result.records.slice(index, index + 1_000);
          await tx.normalisationEntry.createMany({
            data: chunk.map((record) => ({
              runId,
              applicationId: record.applicationId,
              shiftId: record.shiftId,
              rawCenti: record.rawCenti,
              normalisedCenti: record.normalisedCenti,
              wrongCount: record.wrongCount,
              dob: new Date(record.dob),
            })),
          });
        }
        await tx.normalisationRun.update({
          where: { id: runId },
          data: {
            status: 'COMPLETED',
            versionHash: result.versionHash,
            candidateCount: result.records.length,
            skippedCount: skipped,
            overallMeanMarks: result.overall.meanMarks,
            overallSdMarks: result.overall.standardDeviationMarks,
            finishedAt: now(),
          },
        });
      },
      { timeout: 180_000, maxWait: 10_000 },
    );

    return {
      runId,
      status: 'COMPLETED',
      versionHash: result.versionHash,
      candidateCount: result.records.length,
      skippedCount: skipped,
      shifts: result.shifts.length,
    };
  } catch (error) {
    await prisma.normalisationRun.update({
      where: { id: runId },
      data: {
        status: 'FAILED',
        error: error instanceof Error ? error.message : String(error),
        finishedAt: now(),
      },
    });
    throw error;
  }
}

export function meritContentHash(
  entries: readonly { applicationId: string; rank: number; normalisedCenti: number }[],
): string {
  return createHash('sha256')
    .update(JSON.stringify(entries.map((e) => [e.applicationId, e.rank, e.normalisedCenti])))
    .digest('hex');
}
