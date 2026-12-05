import { Router } from 'express';
import { asyncHandler } from '@parikshahub/service-kit';
import { prisma } from '../db.js';
import { verifyAdmitCard } from '../admitcard.js';
import { availableCentres } from '../selection.js';

export const publicRouter = Router();

publicRouter.get(
  '/districts',
  asyncHandler(async (_req, res) => {
    const districts = await prisma.district.findMany({ orderBy: { code: 'asc' } });
    res.json({ districts });
  }),
);

publicRouter.get(
  '/centres/available',
  asyncHandler(async (req, res) => {
    const raw = typeof req.query.districtIds === 'string' ? req.query.districtIds : '';
    const districtIds = raw
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0)
      .slice(0, 3);
    res.json({ centres: await availableCentres(districtIds) });
  }),
);

publicRouter.get(
  '/shifts',
  asyncHandler(async (_req, res) => {
    const shifts = await prisma.shift.findMany({
      orderBy: [{ examDay: 'asc' }, { number: 'asc' }],
      select: { id: true, code: true, examDay: true, number: true, startsAt: true, endsAt: true },
    });
    res.json({ shifts });
  }),
);

publicRouter.get(
  '/admit-cards/verify/:token',
  asyncHandler(async (req, res) => {
    const result = await verifyAdmitCard(req.params.token ?? '');
    res.status(result.valid ? 200 : 404).json(result);
  }),
);
