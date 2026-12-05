import { randomUUID } from 'node:crypto';
import type { EventType } from '@parikshahub/event-contracts';
import type { Prisma } from './generated/prisma/index.js';

export const PRODUCER = 'application-service';

export interface AppendEventInput {
  type: EventType;
  version?: number;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  correlationId: string;
}

/**
 * Builds an outbox row. Callers must create it in the same transaction as the
 * business write it describes.
 */
export function eventRow(input: AppendEventInput): Prisma.OutboxEventCreateManyInput {
  return {
    id: randomUUID(),
    eventType: input.type,
    version: input.version ?? 1,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    payload: JSON.parse(JSON.stringify(input.payload)) as Prisma.InputJsonValue,
    correlationId: input.correlationId,
    producer: PRODUCER,
  };
}
