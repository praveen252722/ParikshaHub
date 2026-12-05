import { Queue } from 'bullmq';
import { QUEUES } from '@parikshahub/event-contracts';
import { createQueue } from '@parikshahub/service-kit';
import { env } from './env.js';

let queue: Queue | null = null;

function allocationQueue(): Queue {
  if (queue === null) {
    queue = createQueue(QUEUES.allocation, env.REDIS_URL);
  }
  return queue;
}

export async function enqueueAllocationRun(input: {
  runId: string;
  correlationId: string;
}): Promise<void> {
  await allocationQueue().add(
    'run',
    { runId: input.runId, correlationId: input.correlationId },
    { jobId: `allocation:${input.runId}` },
  );
}

export async function closeAllocationQueue(): Promise<void> {
  await queue?.close();
  queue = null;
}
