import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  asyncHandler,
  authenticate,
  conflict,
  notFound,
  parse,
  requireRoles,
} from '@parikshahub/service-kit';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { enqueueBulkAdmitCards, enqueueSingleAdmitCard } from '../queues.js';
import { enqueueAllocationRun } from '../allocation-queue.js';
import { reallocateClosedCentre } from '../allocation.js';
import { admitCardStatus } from '../admitcard.js';

const districtSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(120),
});

const shiftSchema = z.object({
  code: z.string().min(1).max(30),
  examDay: z.number().int().min(1).max(10),
  number: z.number().int().min(1).max(10),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
});

const centreSchema = z.object({
  districtId: z.string().uuid(),
  code: z.string().min(2).max(30),
  name: z.string().min(2).max(160),
  address: z.string().trim().max(300).optional(),
  capacity: z.number().int().positive().max(50_000),
  groundFloorSeats: z.number().int().nonnegative(),
  scribeSeats: z.number().int().nonnegative(),
});

const cancelSchema = z.object({
  reason: z.string().min(3).max(500),
});

export const adminRouter = Router();
adminRouter.use(authenticate(env.JWT_SECRET));
adminRouter.use(requireRoles('ADMIN', 'SUPER_ADMIN'));

adminRouter.post(
  '/districts',
  asyncHandler(async (req, res) => {
    const body = parse(districtSchema, req.body);
    const district = await prisma.district.upsert({
      where: { code: body.code },
      create: body,
      update: { name: body.name },
    });
    res.status(201).json({ district });
  }),
);

adminRouter.get(
  '/districts',
  asyncHandler(async (_req, res) => {
    const districts = await prisma.district.findMany({
      orderBy: { code: 'asc' },
      include: { _count: { select: { centres: true } } },
    });
    res.json({ districts });
  }),
);

adminRouter.post(
  '/shifts',
  asyncHandler(async (req, res) => {
    const body = parse(shiftSchema, req.body);
    const shift = await prisma.shift.upsert({
      where: { code: body.code },
      create: {
        code: body.code,
        examDay: body.examDay,
        number: body.number,
        startsAt: new Date(body.startsAt),
        endsAt: new Date(body.endsAt),
      },
      update: {
        examDay: body.examDay,
        number: body.number,
        startsAt: new Date(body.startsAt),
        endsAt: new Date(body.endsAt),
      },
    });
    res.status(201).json({ shift });
  }),
);

adminRouter.get(
  '/shifts',
  asyncHandler(async (_req, res) => {
    const shifts = await prisma.shift.findMany({ orderBy: [{ examDay: 'asc' }, { number: 'asc' }] });
    res.json({ shifts });
  }),
);

adminRouter.post(
  '/centres',
  asyncHandler(async (req, res) => {
    const body = parse(centreSchema, req.body);
    const district = await prisma.district.findUnique({ where: { id: body.districtId } });
    if (district === null) {
      throw notFound('District not found');
    }
    const shifts = await prisma.shift.findMany({ select: { id: true } });
    if (shifts.length === 0) {
      throw conflict('Create examination shifts before centres');
    }

    const centre = await prisma.centre.create({
      data: {
        districtId: body.districtId,
        code: body.code,
        name: body.name,
        address: body.address ?? null,
        capacity: body.capacity,
        groundFloorSeats: body.groundFloorSeats,
        scribeSeats: body.scribeSeats,
        capacities: {
          create: shifts.map((shift) => ({
            shiftId: shift.id,
            capacity: body.capacity,
            groundFloorSeats: body.groundFloorSeats,
            scribeSeats: body.scribeSeats,
          })),
        },
      },
      include: { capacities: true },
    });
    res.status(201).json({ centre });
  }),
);

adminRouter.get(
  '/centres',
  asyncHandler(async (req, res) => {
    const districtId = typeof req.query.districtId === 'string' ? req.query.districtId : undefined;
    const centres = await prisma.centre.findMany({
      where: districtId === undefined ? {} : { districtId },
      orderBy: { code: 'asc' },
      include: {
        district: true,
        capacities: { include: { shift: true } },
      },
    });
    res.json({ centres });
  }),
);

adminRouter.post(
  '/allocation/run',
  asyncHandler(async (req, res) => {
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const runId = randomUUID();
    await prisma.allocationRun.create({ data: { id: runId, status: 'QUEUED' } });
    try {
      await enqueueAllocationRun({ runId, correlationId });
    } catch {
      res.status(202).json({ runId, queued: false, note: 'Queue unavailable; run remains QUEUED' });
      return;
    }
    res.status(202).json({ runId, queued: true });
  }),
);

adminRouter.get(
  '/allocation/runs/:runId',
  asyncHandler(async (req, res) => {
    const run = await prisma.allocationRun.findUnique({
      where: { id: req.params.runId ?? '' },
    });
    if (run === null) {
      throw notFound('Allocation run not found');
    }
    res.json({ run });
  }),
);

adminRouter.get(
  '/allocation/runs',
  asyncHandler(async (_req, res) => {
    const runs = await prisma.allocationRun.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ runs });
  }),
);

adminRouter.post(
  '/centres/:centreId/cancel',
  asyncHandler(async (req, res) => {
    const body = parse(cancelSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const result = await reallocateClosedCentre(
      req.params.centreId ?? '',
      body.reason,
      correlationId,
    );
    res.json(result);
  }),
);

adminRouter.post(
  '/admit-cards/run',
  asyncHandler(async (req, res) => {
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const latestRun = await prisma.allocationRun.findFirst({
      where: { status: 'COMPLETED' },
      orderBy: { finishedAt: 'desc' },
    });
    if (latestRun === null) {
      throw conflict('No completed allocation run');
    }
    const cardRunId = await enqueueBulkAdmitCards({
      runId: latestRun.id,
      reason: 'MANUAL_BULK',
      correlationId,
    });
    res.status(202).json({ runId: latestRun.id, cardRunId, queued: true });
  }),
);

adminRouter.post(
  '/admit-cards/:applicationId/regenerate',
  asyncHandler(async (req, res) => {
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const applicationId = req.params.applicationId ?? '';
    const status = await admitCardStatus(applicationId);
    if (status.status === 'NOT_GENERATED') {
      throw notFound('No allocation or card for this application');
    }
    await enqueueSingleAdmitCard({
      applicationId,
      reason: 'MANUAL',
      priority: true,
      correlationId,
    });
    res.status(202).json({ applicationId, queued: true });
  }),
);

adminRouter.get(
  '/admit-cards/runs',
  asyncHandler(async (_req, res) => {
    const runs = await prisma.admitCardRun.findMany({
      orderBy: { requestedAt: 'desc' },
      take: 50,
    });
    res.json({ runs });
  }),
);

adminRouter.get(
  '/admit-cards',
  asyncHandler(async (req, res) => {
    const applicationId =
      typeof req.query.applicationId === 'string' ? req.query.applicationId : undefined;
    const cards = await prisma.admitCard.findMany({
      where: applicationId === undefined ? {} : { applicationId },
      orderBy: [{ applicationId: 'asc' }, { version: 'desc' }],
      take: 200,
    });
    res.json({ cards });
  }),
);

adminRouter.get(
  '/allocation/assignments',
  asyncHandler(async (req, res) => {
    const runId = typeof req.query.runId === 'string' ? req.query.runId : undefined;
    const assignments = await prisma.allocation.findMany({
      where: runId === undefined ? {} : { runId },
      orderBy: { applicationId: 'asc' },
      take: 5_000,
    });
    res.json({ assignments, total: assignments.length });
  }),
);

adminRouter.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const [
      districts,
      centres,
      shifts,
      snapshots,
      allocated,
      cardGroups,
      closures,
    ] = await Promise.all([
      prisma.district.count(),
      prisma.centre.count({ where: { active: true } }),
      prisma.shift.count(),
      prisma.candidateSnapshot.count(),
      prisma.allocation.count({ where: { status: 'ACTIVE' } }),
      prisma.admitCard.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.centreClosure.count(),
    ]);

    const allocatedIds = await prisma.allocation.findMany({
      where: { status: 'ACTIVE' },
      select: { applicationId: true },
    });
    const unallocated = await prisma.candidateSnapshot.count({
      where: { applicationId: { notIn: allocatedIds.map((row) => row.applicationId) } },
    });

    res.json({
      districts,
      activeCentres: centres,
      shifts,
      candidates: snapshots,
      allocated,
      unallocated,
      centreClosures: closures,
      admitCards: Object.fromEntries(
        cardGroups.map((group) => [group.status, group._count._all]),
      ),
    });
  }),
);
