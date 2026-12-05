import { randomUUID } from 'node:crypto';
import type { EventType } from '@parikshahub/event-contracts';
import type { Prisma } from './generated/prisma/index.js';

export const PRODUCER = 'notification-service';

export function eventRow(input: {
  type: EventType;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  correlationId: string;
}): Prisma.OutboxEventCreateManyInput {
  return {
    id: randomUUID(),
    eventType: input.type,
    version: 1,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    payload: JSON.parse(JSON.stringify(input.payload)) as Prisma.InputJsonValue,
    correlationId: input.correlationId,
    producer: PRODUCER,
  };
}
