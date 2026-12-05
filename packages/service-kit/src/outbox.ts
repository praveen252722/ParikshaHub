import type { EventEnvelope } from '@parikshahub/event-contracts';
import type { Logger } from '@parikshahub/logger';

/**
 * Transactional outbox relay.
 *
 * Business writes and their event row commit in one database transaction. This
 * relay then publishes the row and stamps `publishedAt`. A crash between publish
 * and stamp causes a duplicate publish, never a lost event; consumers dedupe on
 * event id inside their own transaction.
 */

export interface OutboxRecord {
  id: string;
  eventType: string;
  version: number;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  correlationId: string;
  producer: string;
  occurredAt: Date;
}

export interface OutboxRelayOptions {
  producer: string;
  fetchBatch: (limit: number) => Promise<OutboxRecord[]>;
  markPublished: (ids: string[]) => Promise<void>;
  publish: (event: EventEnvelope) => Promise<void>;
  logger: Logger;
  intervalMs?: number;
  batchSize?: number;
}

export interface OutboxRelay {
  tick: () => Promise<number>;
  stop: () => void;
}

export function startOutboxRelay(options: OutboxRelayOptions): OutboxRelay {
  const intervalMs = options.intervalMs ?? 250;
  const batchSize = options.batchSize ?? 100;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const schedule = (): void => {
    if (stopped) {
      return;
    }
    timer = setTimeout(() => {
      void tick();
    }, intervalMs);
    timer.unref();
  };

  const tick = async (): Promise<number> => {
    if (running || stopped) {
      return 0;
    }
    running = true;
    try {
      const batch = await options.fetchBatch(batchSize);
      if (batch.length === 0) {
        return 0;
      }
      const publishedIds: string[] = [];
      for (const record of batch) {
        const event: EventEnvelope = {
          id: record.id,
          type: record.eventType,
          version: record.version,
          occurredAt: record.occurredAt.toISOString(),
          producer: record.producer,
          correlationId: record.correlationId,
          aggregateType: record.aggregateType,
          aggregateId: record.aggregateId,
          payload: record.payload,
        };
        await options.publish(event);
        publishedIds.push(record.id);
      }
      if (publishedIds.length > 0) {
        await options.markPublished(publishedIds);
      }
      return publishedIds.length;
    } catch (error) {
      options.logger.error({ err: error }, 'outbox relay tick failed; will retry');
      return 0;
    } finally {
      running = false;
      schedule();
    }
  };

  schedule();

  return {
    tick,
    stop: () => {
      stopped = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
    },
  };
}
