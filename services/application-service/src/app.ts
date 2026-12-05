import type { Express } from 'express';
import { createApp, mountErrorHandling, type Logger } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import { authRouter } from './routes/auth.js';
import { applicationsRouter, uploadsRouter } from './routes/applications.js';
import { paymentCallbackRouter, paymentsRouter } from './routes/payments.js';
import { objectionsRouter } from './routes/objections.js';
import { adminRouter } from './routes/admin.js';
import { internalRouter } from './routes/internal.js';
import { publicRouter } from './routes/public.js';

export function buildApp(): { app: Express; logger: Logger } {
  const { app, logger } = createApp({
    serviceName: 'application-service',
    readiness: async () => {
      await prisma.$queryRaw`SELECT 1`;
      return true;
    },
  });

  app.use('/auth', authRouter);
  app.use('/uploads', uploadsRouter);
  // Public and internal routers must be mounted before the routers that apply a
  // router-wide `authenticate` middleware. A router mounted at `/` runs its
  // middleware for every path, so mounting it first would shadow the gateway
  // callback and the worker-only internal API.
  app.use('/', paymentCallbackRouter);
  app.use('/', publicRouter);
  app.use('/', internalRouter);
  app.use('/applications', applicationsRouter);
  app.use('/', paymentsRouter);
  app.use('/', objectionsRouter);
  app.use('/', adminRouter);

  mountErrorHandling(app, logger);
  return { app, logger };
}
