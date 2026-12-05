import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { QUEUES } from '@parikshahub/event-contracts';
import { createQueue } from '@parikshahub/service-kit';
import { env } from './env.js';

let queue: Queue | null = null;

function notificationQueue(): Queue {
  if (queue === null) {
    queue = createQueue(QUEUES.notification, env.REDIS_URL);
  }
  return queue;
}

/**
 * Draining is a trigger, not the source of truth: rows are read from the
 * database with SKIP LOCKED, so a lost job only delays delivery until the next
 * periodic drain. Duplicate drain jobs are therefore harmless.
 */
export async function enqueueDrain(): Promise<void> {
  await notificationQueue().add(
    'drain',
    {},
    { jobId: `drain:${Date.now()}:${randomUUID().slice(0, 8)}` },
  );
}

export async function enqueueFanout(fanoutId: string): Promise<void> {
  await notificationQueue().add(
    'fanout',
    { fanoutId },
    { jobId: `fanout:${fanoutId}`, attempts: 8, backoff: { type: 'exponential', delay: 3_000 } },
  );
}

export async function enqueueDepartmentDrain(): Promise<void> {
  await notificationQueue().add(
    'department-drain',
    {},
    { jobId: `dept-drain:${Date.now()}:${randomUUID().slice(0, 8)}` },
  );
}

export async function closeNotificationQueue(): Promise<void> {
  await queue?.close();
  queue = null;
}
