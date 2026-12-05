import { Router } from 'express';
import {
  asyncHandler,
  authenticate,
  authUser,
  forbidden,
  parse,
} from '@parikshahub/service-kit';
import { z } from 'zod';
import { env } from '../env.js';
import { logger } from '../logger.js';
import { cacheGet, cacheKey, cacheSet, invalidateResultCache } from '../cache.js';
import {
  lookupResultByApplicationId,
  lookupResultByNumber,
  promoteDuePublications,
} from '../results.js';
import { prisma } from '../db.js';

const lookupSchema = z.object({
  applicationNumber: z.string().min(3).max(40),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * Promotion is lazy so the platform works even when the scoring worker is
 * down. The first lookup after the announced minute flips the revision and
 * clears any cached pre-publication 404s before answering.
 */
async function promoteIfDue(): Promise<void> {
  const promoted = await promoteDuePublications();
  if (promoted > 0) {
    await invalidateResultCache(logger);
  }
}

export const publicRouter = Router();

/**
 * Public result lookup is intentionally generic: a wrong application number and
 * a wrong date of birth return the identical 404. Successful payloads are
 * cached for a short TTL (default 60s) to absorb the ~2M lookups/hour peak;
 * publication invalidates the namespace immediately.
 */
publicRouter.get(
  '/results/lookup',
  asyncHandler(async (req, res) => {
    await promoteIfDue();
    const body = parse(lookupSchema, req.query);
    const key = cacheKey(body.applicationNumber, body.dob);

    const cached = await cacheGet<{ found: boolean; result: unknown }>(key);
    if (cached !== null) {
      res.setHeader('x-cache', 'hit');
      res.status(cached.found ? 200 : 404).json(cached);
      return;
    }

    const result = await lookupResultByNumber(body.applicationNumber, body.dob);
    const payload = { found: result !== null, result };
    // Negative lookups are not cached: caching a pre-publication 404 would make
    // the announced minute racy, and it would also make wrong-DOB probing cheap.
    if (result !== null) {
      await cacheSet(key, payload, env.RESULT_CACHE_TTL_SECONDS);
    }
    res.setHeader('x-cache', 'miss');
    res.status(result === null ? 404 : 200).json(payload);
  }),
);

publicRouter.get(
  '/results/latest',
  asyncHandler(async (_req, res) => {
    await promoteIfDue();
    const publication = await prisma.resultPublication.findFirst({
      where: { status: 'PUBLISHED' },
      orderBy: { revision: 'desc' },
      select: {
        id: true,
        revision: true,
        resultCount: true,
        publishedAt: true,
      },
    });
    res.json({ publication });
  }),
);

export const meRouter = Router();
meRouter.use(authenticate(env.JWT_SECRET));

meRouter.get(
  '/results/me',
  asyncHandler(async (req, res) => {
    await promoteIfDue();
    const user = authUser(req);
    if (user.role !== 'CANDIDATE') {
      throw forbidden('Candidate account required');
    }
    if (user.applicationId === undefined) {
      res.status(404).json({ found: false, reason: 'NO_APPLICATION' });
      return;
    }
    const result = await lookupResultByApplicationId(user.applicationId);
    res.status(result === null ? 404 : 200).json({ found: result !== null, result });
  }),
);
