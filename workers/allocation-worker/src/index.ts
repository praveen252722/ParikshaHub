import { QUEUES } from '@parikshahub/event-contracts';
import {
  internalCall,
  loadWorkerEnv,
  startWorker,
} from '@parikshahub/worker-kit';

const env = loadWorkerEnv();

interface AllocationJob {
  runId: string;
  correlationId?: string;
}

startWorker<AllocationJob>({
  name: 'allocation-worker',
  queue: QUEUES.allocation,
  redisUrl: env.REDIS_URL,
  settings: { concurrency: 1, lockDurationMs: 300_000 },
  processor: async (job) => {
    if (typeof job.data.runId !== 'string' || job.data.runId.length === 0) {
      throw new Error('allocation job is missing runId');
    }
    return internalCall(
      env.EXAMINATION_SERVICE_URL,
      '/internal/allocation/run',
      {
        token: env.INTERNAL_API_TOKEN,
        timeoutMs: 240_000,
        correlationId: job.data.correlationId,
        body: { runId: job.data.runId, correlationId: job.data.correlationId },
      },
    );
  },
});
