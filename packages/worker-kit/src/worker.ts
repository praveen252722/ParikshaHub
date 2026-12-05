import { createWorker, createQueue, type WorkerSettings } from '@parikshahub/service-kit';
import { createLogger, type Logger } from '@parikshahub/logger';
import { Queue } from 'bullmq';

export interface WorkerBootstrap<T> {
  name: string;
  queue: string;
  redisUrl: string;
  processor: (job: {
    id?: string;
    name: string;
    data: T;
    attemptsMade: number;
  }) => Promise<unknown>;
  settings?: WorkerSettings;
  /** Optional period (ms) for a repeatable recovery tick. */
  repeatEveryMs?: number;
  repeatJobName?: string;
  repeatData?: unknown;
}

export interface RunningWorker {
  logger: Logger;
  close: () => Promise<void>;
}

/**
 * Workers are idempotent by construction (all effects go through service
 * endpoints that dedupe), so BullMQ retries are safe. A repeatable tick exists
 * for pull-based recovery when enqueueing itself failed earlier.
 */
export function startWorker<T>(bootstrap: WorkerBootstrap<T>): RunningWorker {
  const logger = createLogger({ service: bootstrap.name, level: process.env.LOG_LEVEL });

  const worker = createWorker<T>(
    bootstrap.queue,
    bootstrap.redisUrl,
    async (job) => {
      const startedAt = Date.now();
      try {
        const result = await bootstrap.processor(job);
        logger.info(
          { jobId: job.id, jobName: job.name, durationMs: Date.now() - startedAt },
          'job completed',
        );
        return result;
      } catch (error) {
        logger.error(
          { err: error, jobId: job.id, jobName: job.name, attemptsMade: job.attemptsMade },
          'job failed',
        );
        throw error;
      }
    },
    bootstrap.settings,
  );

  worker.on('failed', (job, error) => {
    logger.warn({ jobId: job?.id, err: error.message }, 'job attempt failed');
  });

  let repeatQueue: Queue | null = null;
  if (bootstrap.repeatEveryMs !== undefined && bootstrap.repeatJobName !== undefined) {
    repeatQueue = createQueue(bootstrap.queue, bootstrap.redisUrl);
    void repeatQueue
      .add(bootstrap.repeatJobName, bootstrap.repeatData ?? {}, {
        repeat: { every: bootstrap.repeatEveryMs },
        jobId: `repeat:${bootstrap.repeatJobName}`,
        removeOnComplete: { count: 50 },
      })
      .catch((error: unknown) => {
        logger.error({ err: error }, 'failed to register repeatable tick');
      });
  }

  let closing = false;
  const close = async (): Promise<void> => {
    if (closing) {
      return;
    }
    closing = true;
    logger.info('worker shutting down');
    await worker.close();
    await repeatQueue?.close();
  };

  process.on('SIGTERM', () => void close().then(() => process.exit(0)));
  process.on('SIGINT', () => void close().then(() => process.exit(0)));

  logger.info({ queue: bootstrap.queue }, 'worker started');
  return { logger, close };
}
