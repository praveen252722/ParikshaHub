import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  asyncHandler,
  authenticate,
  authUser,
  notFound,
  parse,
  requireRoles,
} from '@parikshahub/service-kit';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { createAnswerKeyVersion, createKeySchema } from '../answerkeys.js';
import { ingestScanBatch, scanBatchSchema, getBatch, listReviewQueue, resolveReviewSheet } from '../scanning.js';
import {
  createNormalisationRun,
  executeNormalisationRun,
  meritContentHash,
} from '../normalisation.js';
import { buildMeritList } from '@parikshahub/domain';
import { publishResults, getPublication, listPublications } from '../results.js';
import { invalidateResultCache } from '../cache.js';
import { logger } from '../logger.js';
import { now } from '../clock.js';

const attendanceSchema = z.object({
  shiftId: z.string().min(1).max(80),
  source: z.string().min(1).max(80).default('manual'),
  records: z
    .array(
      z.object({
        applicationId: z.string().uuid(),
        status: z.enum(['PRESENT', 'ABSENT']),
        recordedAt: z.string().datetime().optional(),
      }),
    )
    .min(1)
    .max(1_000),
});

const normalisationSchema = z.object({
  shiftId: z.string().min(1).max(80).optional(),
});

const publishSchema = z.object({
  normalisationId: z.string().uuid(),
  reason: z.string().max(500).optional(),
  correctionOfPublicationId: z.string().uuid().optional(),
  /** Announced minute; when in the future the revision is staged. */
  publishAt: z.string().datetime().optional(),
});

export const adminRouter = Router();
adminRouter.use(authenticate(env.JWT_SECRET));
adminRouter.use(requireRoles('ADMIN', 'SUPER_ADMIN'));

adminRouter.post(
  '/answer-keys',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    const body = parse(createKeySchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const created = await createAnswerKeyVersion({
      shiftId: body.shiftId,
      questions: body.questions,
      createdBy: user.sub,
      correlationId,
    });

    let republished: Awaited<ReturnType<typeof publishResults>> | null = null;
    if (body.autoRepublish) {
      const latest = await prisma.resultPublication.findFirst({
        where: { status: 'PUBLISHED' },
        orderBy: { revision: 'desc' },
      });
      if (latest !== null) {
        const run = await createNormalisationRun(correlationId);
        republished = await publishResults({
          normalisationId: run.runId,
          reason: body.reason ?? 'Answer key revision',
          correctionOfPublicationId: latest.id,
          correlationId,
        });
        await invalidateResultCache(logger);
      }
    }

    res.status(201).json({ key: created, republished });
  }),
);

adminRouter.get(
  '/answer-keys',
  asyncHandler(async (req, res) => {
    const shiftId = typeof req.query.shiftId === 'string' ? req.query.shiftId : undefined;
    const keys = await prisma.answerKeyVersion.findMany({
      where: shiftId === undefined ? {} : { shiftId },
      orderBy: [{ shiftId: 'asc' }, { version: 'desc' }],
      take: 200,
      select: {
        id: true,
        shiftId: true,
        version: true,
        status: true,
        questionsCount: true,
        contentHash: true,
        createdAt: true,
        supersededAt: true,
      },
    });
    res.json({ keys });
  }),
);

adminRouter.get(
  '/answer-keys/:keyId',
  asyncHandler(async (req, res) => {
    const key = await prisma.answerKeyVersion.findUnique({
      where: { id: req.params.keyId ?? '' },
    });
    if (key === null) {
      throw notFound('Answer key not found');
    }
    res.json({ key });
  }),
);

adminRouter.post(
  '/scan-batches',
  asyncHandler(async (req, res) => {
    const body = parse(scanBatchSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const result = await ingestScanBatch(body, correlationId);
    res.status(201).json(result);
  }),
);

adminRouter.get(
  '/scan-batches/:batchId',
  asyncHandler(async (req, res) => {
    res.json({ batch: await getBatch(req.params.batchId ?? '') });
  }),
);

adminRouter.get(
  '/scan-batches',
  asyncHandler(async (req, res) => {
    const shiftId = typeof req.query.shiftId === 'string' ? req.query.shiftId : undefined;
    const batches = await prisma.scanBatch.findMany({
      where: shiftId === undefined ? {} : { shiftId },
      orderBy: { receivedAt: 'desc' },
      take: 50,
    });
    res.json({ batches });
  }),
);

adminRouter.post(
  '/attendance',
  asyncHandler(async (req, res) => {
    const body = parse(attendanceSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const recordedAt = now();
    let upserted = 0;
    await prisma.$transaction(async (tx) => {
      for (const record of body.records) {
        await tx.attendance.upsert({
          where: {
            applicationId_shiftId: {
              applicationId: record.applicationId,
              shiftId: body.shiftId,
            },
          },
          create: {
            applicationId: record.applicationId,
            shiftId: body.shiftId,
            status: record.status,
            source: body.source,
            recordedAt: record.recordedAt === undefined ? recordedAt : new Date(record.recordedAt),
          },
          update: { status: record.status, source: body.source },
        });
        upserted += 1;
      }
      const first = body.records[0];
      if (first !== undefined) {
        await tx.outboxEvent.create({
          data: {
            id: randomUUID(),
            eventType: 'attendance.recorded',
            version: 1,
            aggregateType: 'attendance',
            aggregateId: `${first.applicationId}:${body.shiftId}`,
            payload: JSON.parse(
              JSON.stringify({
                applicationId: first.applicationId,
                shiftId: body.shiftId,
                status: first.status,
                recordedAt: recordedAt.toISOString(),
                source: body.source,
              }),
            ),
            correlationId,
            producer: 'evaluation-service',
          },
        });
      }
    });
    res.status(201).json({ shiftId: body.shiftId, upserted });
  }),
);

adminRouter.get(
  '/attendance',
  asyncHandler(async (req, res) => {
    const shiftId = typeof req.query.shiftId === 'string' ? req.query.shiftId : undefined;
    const rows = await prisma.attendance.groupBy({
      by: ['shiftId', 'status'],
      where: shiftId === undefined ? {} : { shiftId },
      _count: { _all: true },
    });
    res.json({ attendance: rows });
  }),
);

adminRouter.post(
  '/normalisation/run',
  asyncHandler(async (req, res) => {
    const body = parse(normalisationSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const result = await createNormalisationRun(correlationId, body.shiftId);
    res.status(201).json(result);
  }),
);

adminRouter.get(
  '/normalisation/runs',
  asyncHandler(async (_req, res) => {
    const runs = await prisma.normalisationRun.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ runs });
  }),
);

adminRouter.get(
  '/normalisation/runs/:runId',
  asyncHandler(async (req, res) => {
    const run = await prisma.normalisationRun.findUnique({
      where: { id: req.params.runId ?? '' },
    });
    if (run === null) {
      throw notFound('Normalisation run not found');
    }
    res.json({ run });
  }),
);

adminRouter.post(
  '/normalisation/runs/:runId/execute',
  asyncHandler(async (req, res) => {
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const result = await executeNormalisationRun(req.params.runId ?? '', correlationId);
    res.json(result);
  }),
);

adminRouter.post(
  '/results/publish',
  asyncHandler(async (req, res) => {
    const body = parse(publishSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const result = await publishResults({
      normalisationId: body.normalisationId,
      reason: body.reason,
      correctionOfPublicationId: body.correctionOfPublicationId,
      publishAt: body.publishAt === undefined ? undefined : new Date(body.publishAt),
      correlationId,
    });
    await invalidateResultCache(logger);
    res.status(201).json(result);
  }),
);

adminRouter.post(
  '/results/:publicationId/correct',
  asyncHandler(async (req, res) => {
    const body = parse(
      z.object({ reason: z.string().min(3).max(500) }),
      req.body,
    );
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const previous = await getPublication(req.params.publicationId ?? '');
    const run = await createNormalisationRun(correlationId);
    const result = await publishResults({
      normalisationId: run.runId,
      reason: body.reason,
      correctionOfPublicationId: previous.id,
      correlationId,
    });
    await invalidateResultCache(logger);
    res.status(201).json(result);
  }),
);

adminRouter.get(
  '/results',
  asyncHandler(async (_req, res) => {
    res.json({ publications: await listPublications() });
  }),
);

adminRouter.get(
  '/results/:publicationId',
  asyncHandler(async (req, res) => {
    const publication = await getPublication(req.params.publicationId ?? '');
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 50)));
    const [records, total] = await Promise.all([
      prisma.resultRecord.findMany({
        where: { publicationId: publication.id },
        orderBy: { rank: 'asc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.resultRecord.count({ where: { publicationId: publication.id } }),
    ]);
    res.json({ publication, records, total, page, pageSize });
  }),
);

adminRouter.get(
  '/review-sheets',
  asyncHandler(async (req, res) => {
    const limit = Number(req.query.limit ?? 100);
    const sheets = await listReviewQueue(Number.isFinite(limit) ? limit : 100);
    res.json({ sheets, total: sheets.length });
  }),
);

adminRouter.post(
  '/review-sheets/:sheetId/resolve',
  asyncHandler(async (req, res) => {
    const body = parse(
      z.object({
        applicationId: z.string().uuid().optional(),
        answers: z
          .array(
            z.object({
              questionNumber: z.number().int().positive(),
              selectedOptions: z.array(z.string().min(1).max(8)).max(6).default([]),
            }),
          )
          .optional(),
      }),
      req.body ?? {},
    );
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const result = await resolveReviewSheet(req.params.sheetId ?? '', body, correlationId);
    res.json(result);
  }),
);

adminRouter.post(
  '/results/:publicationId/rebuild-merit',
  asyncHandler(async (req, res) => {
    const publication = await getPublication(req.params.publicationId ?? '');
    const records = await prisma.resultRecord.findMany({
      where: { publicationId: publication.id },
      orderBy: { rank: 'asc' },
    });
    const refs = await prisma.candidateRef.findMany({
      where: { applicationId: { in: records.map((record) => record.applicationId) } },
      select: { applicationId: true, dob: true },
    });
    const dobById = new Map(refs.map((ref) => [ref.applicationId, ref.dob]));
    const rebuilt = buildMeritList(
      records.map((record) => ({
        applicationId: record.applicationId,
        normalisedCenti: record.normalisedCenti,
        wrongCount: record.wrongCount,
        dob: (dobById.get(record.applicationId) ?? new Date(0)).toISOString().slice(0, 10),
      })),
    );
    const rebuiltByApplication = new Map(rebuilt.map((entry) => [entry.applicationId, entry]));
    const mismatches = records
      .filter((record) => rebuiltByApplication.get(record.applicationId)?.rank !== record.rank)
      .map((record) => ({
        applicationId: record.applicationId,
        storedRank: record.rank,
        rebuiltRank: rebuiltByApplication.get(record.applicationId)?.rank ?? null,
      }));
    const rebuiltHash = meritContentHash(
      rebuilt.map((entry) => ({
        applicationId: entry.applicationId,
        rank: entry.rank,
        normalisedCenti: entry.normalisedCenti,
      })),
    );
    const storedMerit = await prisma.meritList.findUnique({
      where: { id: publication.meritListId },
      select: { contentHash: true },
    });
    res.json({
      publicationId: publication.id,
      revision: publication.revision,
      records: records.length,
      matches: mismatches.length === 0,
      rebuiltHash,
      storedHash: storedMerit?.contentHash ?? null,
      hashMatches: storedMerit?.contentHash === rebuiltHash,
      mismatches: mismatches.slice(0, 100),
    });
  }),
);

adminRouter.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const [candidates, sheets, batches, attendance, runs, publications, keys] =
      await Promise.all([
        prisma.candidateRef.count(),
        prisma.answerSheet.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.scanBatch.count(),
        prisma.attendance.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.normalisationRun.count(),
        prisma.resultPublication.count(),
        prisma.answerKeyVersion.count({ where: { status: 'ACTIVE' } }),
      ]);
    res.json({
      candidates,
      sheets: Object.fromEntries(sheets.map((row) => [row.status, row._count._all])),
      scanBatches: batches,
      attendance: Object.fromEntries(attendance.map((row) => [row.status, row._count._all])),
      normalisationRuns: runs,
      publications,
      activeKeys: keys,
    });
  }),
);
