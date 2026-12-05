import type { Express } from 'express';
import { createApp, mountErrorHandling, type Logger } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import { adminRouter } from './routes/admin.js';
import { candidateRouter } from './routes/candidate.js';
import { publicRouter } from './routes/public.js';
import { internalRouter } from './routes/internal.js';

export function buildApp(): { app: Express; logger: Logger } {
  const { app, logger } = createApp({
    serviceName: 'examination-service',
    readiness: async () => {
      await prisma.$queryRaw`SELECT 1`;
      return true;
    },
  });

  app.use('/admin', adminRouter);
  // See application-service/app.ts: internal and public routes are mounted
  // before the candidate router, whose router-wide auth would otherwise run
  // first for every `/` path.
  app.use('/', internalRouter);
  app.use('/', publicRouter);
  app.use('/', candidateRouter);
  mountErrorHandling(app, logger);
  return { app, logger };
}
