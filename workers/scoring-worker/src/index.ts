import { QUEUES } from '@parikshahub/event-contracts';
import {
  internalCall,
  loadWorkerEnv,
  startWorker,
} from '@parikshahub/worker-kit';

const env = loadWorkerEnv();

interface ScoringJob {
  runId?: string;
  shiftId?: string;
  normalisationId?: string;
  reason?: string;
  correctionOfPublicationId?: string;
  correlationId?: string;
}

interface PendingRuns {
  runs: Array<{ id: string }>;
}

async function executeRun(runId: string, shiftId: string | undefined, correlationId?: string) {
  return internalCall(
    env.EVALUATION_SERVICE_URL,
    `/internal/normalisation/runs/${encodeURIComponent(runId)}/execute`,
    {
      token: env.INTERNAL_API_TOKEN,
      timeoutMs: 240_000,
      correlationId,
      body: { shiftId, correlationId },
    },
  );
}

startWorker<ScoringJob>({
  name: 'scoring-worker',
  queue: QUEUES.scoring,
  redisUrl: env.REDIS_URL,
  settings: { concurrency: 1, lockDurationMs: 300_000 },
  repeatEveryMs: 30_000,
  repeatJobName: 'tick',
  repeatData: {},
  processor: async (job) => {
    if (job.name === 'publish') {
      if (job.data.normalisationId === undefined) {
        throw new Error('publish job is missing normalisationId');
      }
      return internalCall(env.EVALUATION_SERVICE_URL, '/internal/results/publish', {
        token: env.INTERNAL_API_TOKEN,
        timeoutMs: 240_000,
        correlationId: job.data.correlationId,
        body: {
          normalisationId: job.data.normalisationId,
          reason: job.data.reason,
          correctionOfPublicationId: job.data.correctionOfPublicationId,
          correlationId: job.data.correlationId,
        },
      });
    }

    if (job.name === 'normalisation') {
      if (job.data.runId === undefined) {
        throw new Error('normalisation job is missing runId');
      }
      return executeRun(job.data.runId, job.data.shiftId, job.data.correlationId);
    }

    // Recovery tick: pick up normalisation runs that were created but whose
    // queue trigger was lost.
    const pending = await internalCall<PendingRuns>(
      env.EVALUATION_SERVICE_URL,
      '/internal/normalisation/pending?limit=5',
      {
        method: 'GET',
        token: env.INTERNAL_API_TOKEN,
        timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
      },
    );
    const results = [];
    for (const run of pending.runs) {
      results.push(await executeRun(run.id, undefined));
    }
    // Promote any publication whose announced minute has arrived, so go-live
    // does not depend on a candidate making the first request.
    await internalCall(
      env.EVALUATION_SERVICE_URL,
      '/internal/results/promote',
      {
        method: 'POST',
        token: env.INTERNAL_API_TOKEN,
        timeoutMs: env.INTERNAL_HTTP_TIMEOUT_MS,
      },
    );
    return { executed: results.length };
  },
});
