import { Router } from 'express';
import {
  asyncHandler,
  authenticate,
  authUser,
  forbidden,
} from '@parikshahub/service-kit';
import { env } from '../env.js';
import { prisma } from '../db.js';
import { admitCardDownloadUrl, admitCardStatus } from '../admitcard.js';
import {
  examState,
  reserveSelection,
  selectionOptions,
} from '../selection.js';

export const candidateRouter = Router();
candidateRouter.use(authenticate(env.JWT_SECRET));

async function assertSelfOrStaff(applicationId: string, user: ReturnType<typeof authUser>): Promise<void> {
  if (user.role !== 'CANDIDATE') {
    return;
  }
  const snapshot = await prisma.candidateSnapshot.findUnique({
    where: { applicationId },
    select: { candidateId: true },
  });
  if (snapshot === null || snapshot.candidateId !== user.sub) {
    throw forbidden('Candidates may only access their own application');
  }
}

candidateRouter.get(
  '/admit-cards/:applicationId/status',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    const applicationId = req.params.applicationId ?? '';
    await assertSelfOrStaff(applicationId, user);
    res.json(await admitCardStatus(applicationId));
  }),
);

candidateRouter.get(
  '/admit-cards/:applicationId/download-url',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    const applicationId = req.params.applicationId ?? '';
    await assertSelfOrStaff(applicationId, user);

    const status = await admitCardStatus(applicationId);
    if (status.status !== 'READY') {
      res.status(202).json({ status: status.status, url: null });
      return;
    }
    const url = await admitCardDownloadUrl(applicationId);
    if (url === null) {
      res.status(503).json({ error: { code: 'STORAGE_UNAVAILABLE', message: 'Try again shortly' } });
      return;
    }
    res.json({ status: 'READY', url });
  }),
);

candidateRouter.get(
  '/admit-cards/:applicationId/download',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    const applicationId = req.params.applicationId ?? '';
    await assertSelfOrStaff(applicationId, user);

    const status = await admitCardStatus(applicationId);
    if (status.status !== 'READY') {
      res.status(202).json({
        status: status.status,
        message:
          status.status === 'NOT_GENERATED'
            ? 'Admit card not generated yet'
            : 'Admit card is being generated',
      });
      return;
    }
    const url = await admitCardDownloadUrl(applicationId);
    if (url === null) {
      res.status(503).json({ error: { code: 'STORAGE_UNAVAILABLE', message: 'Try again shortly' } });
      return;
    }
    res.redirect(302, url);
  }),
);

candidateRouter.get(
  '/applications/:applicationId/exam-state',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    res.json(await examState(req.params.applicationId ?? '', user));
  }),
);

candidateRouter.get(
  '/applications/:applicationId/selection',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    res.json(await selectionOptions(req.params.applicationId ?? '', user));
  }),
);

candidateRouter.post(
  '/applications/:applicationId/selection',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    const body = req.body as { centreId?: unknown; shiftId?: unknown };
    if (typeof body.centreId !== 'string' || typeof body.shiftId !== 'string') {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'centreId and shiftId are required',
        },
      });
      return;
    }
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const result = await reserveSelection(
      req.params.applicationId ?? '',
      body.centreId,
      body.shiftId,
      user,
      correlationId,
    );
    res.status(result.alreadyReserved ? 200 : 201).json(result);
  }),
);
