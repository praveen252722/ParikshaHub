import { Queue } from 'bullmq';
import { QUEUES } from '@parikshahub/event-contracts';
import { createQueue } from '@parikshahub/service-kit';
import { env } from './env.js';
import { now } from './clock.js';
import { prisma } from './db.js';

let queue: Queue | null = null;

function admitCardQueue(): Queue {
  if (queue === null) {
    queue = createQueue(QUEUES.admitCard, env.REDIS_URL);
  }
  return queue;
}

/**
 * Enqueueing is best-effort at the API boundary: if Redis is briefly
 * unavailable the card run is still persisted and can be re-queued by an admin
 * or the recovery worker. Queue delivery is never the source of truth.
 */
export async function enqueueBulkAdmitCards(input: {
  runId: string;
  reason: string;
  correlationId: string;
}): Promise<string> {
  const cardRun = await prisma.admitCardRun.create({
    data: { runId: input.runId, reason: input.reason, status: 'QUEUED' },
  });
  try {
    await admitCardQueue().add(
      'bulk',
      {
        cardRunId: cardRun.id,
        runId: input.runId,
        correlationId: input.correlationId,
      },
      { jobId: `bulk:${cardRun.id}`, priority: 10 },
    );
  } catch {
    // logged by the caller's request logger; persisted state remains resumable
  }
  return cardRun.id;
}

export async function enqueueSingleAdmitCard(input: {
  applicationId: string;
  reason: string;
  priority: boolean;
  correlationId: string;
}): Promise<void> {
  try {
    await admitCardQueue().add(
      'single',
      {
        applicationId: input.applicationId,
        reason: input.reason,
        correlationId: input.correlationId,
      },
      {
        jobId: `single:${input.applicationId}:${now().getTime()}`,
        priority: input.priority ? 1 : 5,
      },
    );
  } catch {
    // recoverable: the card row is created when generation is retried
  }
}

export async function closeQueues(): Promise<void> {
  await queue?.close();
  queue = null;
}
