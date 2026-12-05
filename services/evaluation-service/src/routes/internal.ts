import { Router } from 'express';
import { z } from 'zod';
import {
  asyncHandler,
  authenticateInternal,
  parse,
} from '@parikshahub/service-kit';
import { env } from '../env.js';
import { logger } from '../logger.js';
import { invalidateResultCache } from '../cache.js';
import { ingestScanBatch, scanBatchSchema } from '../scanning.js';
import { executeNormalisationRun } from '../normalisation.js';
import { publishResults, promoteDuePublications } from '../results.js';
import { createAnswerKeyVersion } from '../answerkeys.js';
import { keyQuestionSchema } from '../keys.js';
import { prisma } from '../db.js';

const runSchema = z.object({
  runId: z.string().uuid(),
  shiftId: z.string().min(1).max(80).optional(),
  correlationId: z.string().min(1).optional(),
});

const publishSchema = z.object({
  normalisationId: z.string().uuid(),
  reason: z.string().max(500).optional(),
  correctionOfPublicationId: z.string().uuid().optional(),
  publishAt: z.string().datetime().optional(),
  correlationId: z.string().min(1).optional(),
});

const internalKeySchema = z.object({
  shiftId: z.string().min(1).max(80),
  questions: z.array(keyQuestionSchema).min(1).max(500),
  reason: z.string().max(500).optional(),
  /** Test-only: roll back after this many sheets have been re-scored. */
  abortAfter: z.number().int().positive().optional(),
});

export const internalRouter = Router();
// See application-service/internal.ts: the router is mounted at `/`, so the
// token check must only apply to `/internal/*`.
internalRouter.use('/internal', authenticateInternal(env.INTERNAL_API_TOKEN));

function correlation(req: { header: (name: string) => string | undefined }, fallback?: string): string {
  return req.header('x-correlation-id') ?? fallback ?? 'internal';
}

internalRouter.post(
  '/internal/scan-batches',
  asyncHandler(async (req, res) => {
    const body = parse(scanBatchSchema, req.body);
    const result = await ingestScanBatch(body, correlation(req));
    res.status(201).json(result);
  }),
);

internalRouter.get(
  '/internal/normalisation/pending',
  asyncHandler(async (req, res) => {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit ?? 10)));
    const runs = await prisma.normalisationRun.findMany({
      where: { status: 'QUEUED' },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true, createdAt: true },
    });
    res.json({ runs });
  }),
);

internalRouter.post(
  '/internal/normalisation/runs/:runId/execute',
  asyncHandler(async (req, res) => {
    const body = parse(runSchema.omit({ runId: true }), req.body ?? {});
    const result = await executeNormalisationRun(
      req.params.runId ?? '',
      correlation(req, body.correlationId),
      body.shiftId,
    );
    res.json(result);
  }),
);

internalRouter.post(
  '/internal/answer-keys',
  asyncHandler(async (req, res) => {
    const body = parse(internalKeySchema, req.body);
    const result = await createAnswerKeyVersion({
      shiftId: body.shiftId,
      questions: body.questions,
      createdBy: null,
      correlationId: correlation(req),
      abortAfter: body.abortAfter,
    });
    res.status(201).json({ key: result });
  }),
);

internalRouter.get(
  '/internal/results/:publicationId/recipients',
  asyncHandler(async (req, res) => {
    const publicationId = req.params.publicationId ?? '';
    const limit = Math.min(1_000, Math.max(1, Number(req.query.limit ?? 500)));
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;

    const records = await prisma.resultRecord.findMany({
      where: {
        publicationId,
        ...(cursor === undefined ? {} : { applicationId: { gt: cursor } }),
      },
      orderBy: { applicationId: 'asc' },
      take: limit,
      select: { applicationId: true, rank: true },
    });
    const candidates = await prisma.candidateRef.findMany({
      where: { applicationId: { in: records.map((record) => record.applicationId) } },
      select: {
        applicationId: true,
        fullName: true,
        mobile: true,
        applicationNumber: true,
      },
    });
    const byId = new Map(candidates.map((candidate) => [candidate.applicationId, candidate]));
    const items = records.map((record) => {
      const candidate = byId.get(record.applicationId);
      return {
        applicationId: record.applicationId,
        rank: record.rank,
        fullName: candidate?.fullName ?? '',
        mobile: candidate?.mobile ?? '',
        applicationNumber: candidate?.applicationNumber ?? '',
      };
    });
    res.json({
      items,
      nextCursor: records.length < limit ? null : (records.at(-1)?.applicationId ?? null),
    });
  }),
);

internalRouter.post(
  '/internal/results/publish',
  asyncHandler(async (req, res) => {
    const body = parse(publishSchema, req.body);
    const result = await publishResults({
      normalisationId: body.normalisationId,
      reason: body.reason,
      correctionOfPublicationId: body.correctionOfPublicationId,
      publishAt: body.publishAt === undefined ? undefined : new Date(body.publishAt),
      correlationId: correlation(req, body.correlationId),
    });
    res.json(result);
  }),
);

internalRouter.post(
  '/internal/results/promote',
  asyncHandler(async (_req, res) => {
    const promoted = await promoteDuePublications();
    if (promoted > 0) {
      await invalidateResultCache(logger);
    }
    res.json({ promoted });
  }),
);
