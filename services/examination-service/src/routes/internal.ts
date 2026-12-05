import { Router } from 'express';
import { z } from 'zod';
import {
  asyncHandler,
  authenticateInternal,
  parse,
} from '@parikshahub/service-kit';
import { env } from '../env.js';
import { executeAllocationRun, reallocateClosedCentre } from '../allocation.js';
import { admitCardRunStep, generateAdmitCard } from '../admitcard.js';

const runSchema = z.object({
  runId: z.string().uuid(),
  correlationId: z.string().min(1).optional(),
});

const reallocateSchema = z.object({
  reason: z.string().min(3).max(500),
  correlationId: z.string().min(1).optional(),
});

const stepSchema = z.object({
  limit: z.number().int().min(1).max(100).default(10),
  correlationId: z.string().min(1).optional(),
});

const generateSchema = z.object({
  reason: z.string().min(1).max(60).default('MANUAL'),
  correlationId: z.string().min(1).optional(),
});

export const internalRouter = Router();
// See application-service/internal.ts: the router is mounted at `/`, so the
// token check must only apply to `/internal/*`.
internalRouter.use('/internal', authenticateInternal(env.INTERNAL_API_TOKEN));

function correlation(req: { header: (name: string) => string | undefined }, fallback?: string): string {
  return req.header('x-correlation-id') ?? fallback ?? 'internal';
}

internalRouter.post(
  '/internal/allocation/run',
  asyncHandler(async (req, res) => {
    const body = parse(runSchema, req.body);
    const result = await executeAllocationRun(
      body.runId,
      correlation(req, body.correlationId),
    );
    res.json(result);
  }),
);

internalRouter.post(
  '/internal/centres/:centreId/reallocate',
  asyncHandler(async (req, res) => {
    const body = parse(reallocateSchema, req.body);
    const result = await reallocateClosedCentre(
      req.params.centreId ?? '',
      body.reason,
      correlation(req, body.correlationId),
    );
    res.json(result);
  }),
);

internalRouter.post(
  '/internal/admit-cards/run/:cardRunId/step',
  asyncHandler(async (req, res) => {
    const body = parse(stepSchema, req.body);
    const result = await admitCardRunStep(
      req.params.cardRunId ?? '',
      body.limit,
      correlation(req, body.correlationId),
    );
    res.json(result);
  }),
);

internalRouter.post(
  '/internal/admit-cards/generate/:applicationId',
  asyncHandler(async (req, res) => {
    const body = parse(generateSchema, req.body);
    const result = await generateAdmitCard(
      req.params.applicationId ?? '',
      body.reason,
      correlation(req, body.correlationId),
    );
    res.json(result);
  }),
);
