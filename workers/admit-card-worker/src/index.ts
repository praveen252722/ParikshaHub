import { QUEUES } from '@parikshahub/event-contracts';
import {
  internalCall,
  loadWorkerEnv,
  startWorker,
} from '@parikshahub/worker-kit';

const env = loadWorkerEnv();

interface AdmitCardJob {
  cardRunId?: string;
  runId?: string;
  applicationId?: string;
  reason?: string;
  priority?: boolean;
  correlationId?: string;
  limit?: number;
}

interface StepResult {
  done: boolean;
  processed: number;
  generated: number;
  failed: number;
  total: number;
}

startWorker<AdmitCardJob>({
  name: 'admit-card-worker',
  queue: QUEUES.admitCard,
  redisUrl: env.REDIS_URL,
  settings: { concurrency: 2, lockDurationMs: 300_000, maxStalledCount: 5 },
  processor: async (job) => {
    if (job.name === 'single') {
      if (job.data.applicationId === undefined) {
        throw new Error('single admit-card job is missing applicationId');
      }
      return internalCall(
        env.EXAMINATION_SERVICE_URL,
        `/internal/admit-cards/generate/${encodeURIComponent(job.data.applicationId)}`,
        {
          token: env.INTERNAL_API_TOKEN,
          timeoutMs: 120_000,
          correlationId: job.data.correlationId,
          body: {
            reason: job.data.reason ?? 'MANUAL',
            correlationId: job.data.correlationId,
          },
        },
      );
    }

    if (job.data.cardRunId === undefined) {
      throw new Error('bulk admit-card job is missing cardRunId');
    }
    const limit = Math.min(100, Math.max(1, job.data.limit ?? 50));
    let totalGenerated = 0;
    let totalFailed = 0;

    // Each step persists its cursor before returning, so continuation is safe
    // across worker restarts. The loop stops when the service reports done.
    for (let attempt = 0; attempt < 20_000; attempt += 1) {
      const step = await internalCall<StepResult>(
        env.EXAMINATION_SERVICE_URL,
        `/internal/admit-cards/run/${encodeURIComponent(job.data.cardRunId)}/step`,
        {
          token: env.INTERNAL_API_TOKEN,
          timeoutMs: 120_000,
          correlationId: job.data.correlationId,
          body: { limit, correlationId: job.data.correlationId },
        },
      );
      totalGenerated += step.generated;
      totalFailed += step.failed;
      if (step.done || step.processed === 0) {
        return {
          cardRunId: job.data.cardRunId,
          generated: totalGenerated,
          failed: totalFailed,
          done: step.done,
        };
      }
    }
    throw new Error('admit-card bulk run exceeded the safety iteration limit');
  },
});
