import { QUEUES } from '@parikshahub/event-contracts';
import {
  internalCall,
  loadWorkerEnv,
  startWorker,
} from '@parikshahub/worker-kit';

const env = loadWorkerEnv();

interface ReconcileJob {
  limit?: number;
  paymentId?: string;
}

startWorker<ReconcileJob>({
  name: 'payment-worker',
  queue: QUEUES.paymentReconcile,
  redisUrl: env.REDIS_URL,
  settings: { concurrency: 2 },
  repeatEveryMs: 60_000,
  repeatJobName: 'tick',
  repeatData: { limit: 50 },
  processor: async (job) => {
    if (job.name === 'single' && job.data.paymentId !== undefined) {
      return internalCall(
        env.APPLICATION_SERVICE_URL,
        `/internal/payments/${encodeURIComponent(job.data.paymentId)}/reconcile`,
        { token: env.INTERNAL_API_TOKEN, timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS },
      );
    }
    const limit = Math.min(200, Math.max(1, job.data.limit ?? 50));
    const [payments, refunds] = await Promise.all([
      internalCall(
        env.APPLICATION_SERVICE_URL,
        `/internal/payments/reconcile-pending?limit=${limit}`,
        { token: env.INTERNAL_API_TOKEN, timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS },
      ),
      internalCall(
        env.APPLICATION_SERVICE_URL,
        `/internal/refunds/reconcile-pending?limit=${limit}`,
        { token: env.INTERNAL_API_TOKEN, timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS },
      ),
    ]);
    return { payments, refunds };
  },
});
