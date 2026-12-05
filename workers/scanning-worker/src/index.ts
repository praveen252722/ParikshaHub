import { QUEUES } from '@parikshahub/event-contracts';
import {
  internalCall,
  loadWorkerEnv,
  startWorker,
} from '@parikshahub/worker-kit';

const env = loadWorkerEnv();

interface ScanIngestJob {
  hubId: string;
  shiftId: string;
  sheetsExpected?: number;
  sheets: Array<{
    sheetCode: string;
    applicationId?: string;
    answers: Array<{ questionNumber: number; selectedOptions: string[] }>;
    imageKey?: string;
    unreadable?: boolean;
  }>;
  correlationId?: string;
}

startWorker<ScanIngestJob>({
  name: 'scanning-worker',
  queue: QUEUES.scanIngest,
  redisUrl: env.REDIS_URL,
  settings: { concurrency: 2, lockDurationMs: 120_000 },
  processor: async (job) => {
    if (!Array.isArray(job.data.sheets) || job.data.sheets.length === 0) {
      throw new Error('scan job contains no sheets');
    }
    return internalCall(env.EVALUATION_SERVICE_URL, '/internal/scan-batches', {
      token: env.INTERNAL_API_TOKEN,
      timeoutMs: 120_000,
      correlationId: job.data.correlationId,
      body: {
        hubId: job.data.hubId,
        shiftId: job.data.shiftId,
        sheetsExpected: job.data.sheetsExpected ?? job.data.sheets.length,
        sheets: job.data.sheets,
      },
    });
  },
});
