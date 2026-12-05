import type { Express } from 'express';
import { createApp, mountErrorHandling, type Logger } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import { adminRouter } from './routes/admin.js';
import { meRouter, publicRouter } from './routes/public.js';
import { internalRouter } from './routes/internal.js';

export function buildApp(): { app: Express; logger: Logger } {
  const { app, logger } = createApp({
    serviceName: 'evaluation-service',
    readiness: async () => {
      await prisma.$queryRaw`SELECT 1`;
      return true;
    },
  });

  app.use('/admin', adminRouter);
  // Internal and public lookups are intentionally unauthenticated (token or
  // application number + DOB), so they must be mounted before the `/results/me`
  // router that applies auth to every `/` path.
  app.use('/', internalRouter);
  app.use('/', publicRouter);
  app.use('/', meRouter);
  mountErrorHandling(app, logger);
  return { app, logger };
}
