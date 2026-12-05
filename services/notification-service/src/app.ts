import type { Express } from 'express';
import { createApp, mountErrorHandling, type Logger } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import { adminRouter } from './routes/admin.js';
import { internalRouter } from './routes/internal.js';

export function buildApp(): { app: Express; logger: Logger } {
  const { app, logger } = createApp({
    serviceName: 'notification-service',
    readiness: async () => {
      await prisma.$queryRaw`SELECT 1`;
      return true;
    },
  });

  app.use('/admin', adminRouter);
  app.use('/', internalRouter);
  mountErrorHandling(app, logger);
  return { app, logger };
}
