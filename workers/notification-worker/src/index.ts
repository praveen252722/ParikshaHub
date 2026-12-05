import { QUEUES } from '@parikshahub/event-contracts';
import {
  internalCall,
  loadWorkerEnv,
  startWorker,
} from '@parikshahub/worker-kit';

const env = loadWorkerEnv();

interface NotificationJob {
  fanoutId?: string;
  limit?: number;
}

function drain(limit: number) {
  return internalCall(env.NOTIFICATION_SERVICE_URL, '/internal/notifications/drain', {
    token: env.INTERNAL_API_TOKEN,
    timeoutMs: 120_000,
    body: { limit },
  });
}

startWorker<NotificationJob>({
  name: 'notification-worker',
  queue: QUEUES.notification,
  redisUrl: env.REDIS_URL,
  settings: { concurrency: 4, lockDurationMs: 300_000 },
  repeatEveryMs: 30_000,
  repeatJobName: 'tick',
  repeatData: { limit: 200 },
  processor: async (job) => {
    if (job.name === 'fanout') {
      if (job.data.fanoutId === undefined) {
        throw new Error('fanout job is missing fanoutId');
      }
      return internalCall(env.NOTIFICATION_SERVICE_URL, '/internal/notifications/fanout', {
        token: env.INTERNAL_API_TOKEN,
        timeoutMs: 300_000,
        body: { fanoutId: job.data.fanoutId },
      });
    }

    if (job.name === 'department-drain') {
      return internalCall(env.NOTIFICATION_SERVICE_URL, '/internal/departments/drain', {
        token: env.INTERNAL_API_TOKEN,
        timeoutMs: 120_000,
        body: {},
      });
    }

    const limit = Math.min(1_000, Math.max(1, job.data.limit ?? 200));
    const notifications = await drain(limit);
    const departments = await internalCall(
      env.NOTIFICATION_SERVICE_URL,
      '/internal/departments/drain',
      { token: env.INTERNAL_API_TOKEN, timeoutMs: 120_000, body: {} },
    );
    return { notifications, departments };
  },
});
