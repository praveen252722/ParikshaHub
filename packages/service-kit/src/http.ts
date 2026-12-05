import express, { type Express } from 'express';
import { randomUUID } from 'node:crypto';
import { correlationHeader } from '@parikshahub/shared-types';
import { createLogger, type Logger } from '@parikshahub/logger';
import { AppError, asyncHandler, errorHandler, notFound } from './errors.js';
import type { AuthedRequest } from './auth.js';

export interface CreateAppOptions {
  serviceName: string;
  logger?: Logger;
  readiness?: () => Promise<boolean>;
}

export interface ServiceApp {
  app: Express;
  logger: Logger;
}

export function createApp(options: CreateAppOptions): ServiceApp {
  const logger =
    options.logger ??
    createLogger({ service: options.serviceName, level: process.env.LOG_LEVEL });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  app.use((req, res, next) => {
    const incoming = req.header(correlationHeader);
    const correlationId =
      incoming !== undefined && incoming.length > 0 && incoming.length <= 128
        ? incoming
        : randomUUID();
    (req as AuthedRequest).correlationId = correlationId;
    res.setHeader(correlationHeader, correlationId);
    const startedAt = performance.now();
    res.on('finish', () => {
      logger.info(
        {
          correlationId,
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Math.round(performance.now() - startedAt),
        },
        'http.request',
      );
    });
    next();
  });

  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok', service: options.serviceName });
  });

  app.get(
    '/health/ready',
    asyncHandler(async (_req, res) => {
      const ready = options.readiness === undefined ? true : await options.readiness();
      res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not-ready' });
    }),
  );

  return { app, logger };
}

/** Must be mounted after all routes. */
export function mountErrorHandling(app: Express, logger: Logger): void {
  app.use((_req, _res, next) => {
    next(notFound());
  });
  app.use(errorHandler(logger));
}

export interface StartServerOptions {
  app: Express;
  port: number;
  logger: Logger;
  onShutdown?: () => Promise<void>;
}

export async function startServer(options: StartServerOptions): Promise<void> {
  const server = options.app.listen(options.port, () => {
    options.logger.info({ port: options.port }, 'service listening');
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    options.logger.info({ signal }, 'graceful shutdown started');
    const force = setTimeout(() => {
      options.logger.error('graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 15_000);
    force.unref();

    server.close(() => {
      void (async () => {
        try {
          await options.onShutdown?.();
        } catch (error) {
          options.logger.error({ err: error }, 'shutdown hook failed');
        } finally {
          clearTimeout(force);
          process.exit(0);
        }
      })();
    });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

export { AppError };
