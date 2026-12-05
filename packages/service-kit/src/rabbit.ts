import amqp from 'amqplib';
import { randomUUID } from 'node:crypto';
import {
  DEAD_LETTER_EXCHANGE,
  DEAD_LETTER_QUEUE,
  EVENT_EXCHANGE,
  REPLAY_EXCHANGE,
  RETRY_EXCHANGE,
  eventEnvelopeSchema,
  type EventEnvelope,
  type EventType,
} from '@parikshahub/event-contracts';
import type { Logger } from '@parikshahub/logger';

type Connection = Awaited<ReturnType<typeof amqp.connect>>;
type ConfirmChannel = Awaited<ReturnType<Connection['createConfirmChannel']>>;

interface RawMessage {
  content: Buffer;
  properties: {
    messageId?: string;
    correlationId?: string;
    headers?: Record<string, unknown>;
  };
  fields: { routingKey: string; deliveryTag: number };
}

export interface Subscription {
  queue: string;
  bindings: readonly EventType[];
  handler: (event: EventEnvelope) => Promise<void>;
  prefetch?: number;
  maxRetries?: number;
}

const RETRY_DELAYS_MS = [5_000, 30_000, 120_000] as const;
const INITIAL_CONNECT_ATTEMPTS = 30;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Durable AMQP bus.
 *
 * - One topic exchange for domain events; routing key = event type.
 * - Failed deliveries go to per-consumer retry queues with TTL, which dead-letter
 *   back to a replay exchange bound to that consumer's queue. This gives durable
 *   exponential back-off without the delayed-message plugin.
 * - After the final attempt the envelope is published to a shared dead-letter
 *   queue and the original delivery is acknowledged.
 */
export class RabbitBus {
  private connection: Connection | null = null;
  private channel: ConfirmChannel | null = null;
  private readonly subscriptions: Subscription[] = [];

  constructor(
    private readonly url: string,
    private readonly logger: Logger,
  ) {}

  async connect(): Promise<void> {
    for (let attempt = 1; attempt <= INITIAL_CONNECT_ATTEMPTS; attempt += 1) {
      try {
        const connection = await amqp.connect(this.url);
        connection.on('error', (error: unknown) => {
          this.logger.error({ err: error }, 'amqp connection error');
        });
        connection.on('close', () => {
          this.logger.warn('amqp connection closed');
        });
        this.connection = connection;
        this.channel = await connection.createConfirmChannel();
        await this.assertTopology(this.channel);
        this.logger.info('amqp connected');
        return;
      } catch (error) {
        if (attempt === INITIAL_CONNECT_ATTEMPTS) {
          throw error;
        }
        this.logger.warn(
          { attempt, err: error instanceof Error ? error.message : String(error) },
          'amqp connect failed, retrying',
        );
        await sleep(Math.min(1_000 * attempt, 5_000));
      }
    }
  }

  private async assertTopology(channel: ConfirmChannel): Promise<void> {
    await channel.assertExchange(EVENT_EXCHANGE, 'topic', { durable: true });
    await channel.assertExchange(RETRY_EXCHANGE, 'direct', { durable: true });
    await channel.assertExchange(REPLAY_EXCHANGE, 'direct', { durable: true });
    await channel.assertExchange(DEAD_LETTER_EXCHANGE, 'topic', { durable: true });

    await channel.assertQueue(DEAD_LETTER_QUEUE, { durable: true });
    await channel.bindQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_EXCHANGE, '#');
  }

  private requireChannel(): ConfirmChannel {
    if (this.channel === null) {
      throw new Error('AMQP channel is not connected');
    }
    return this.channel;
  }

  async publish(event: EventEnvelope): Promise<void> {
    const channel = this.requireChannel();
    await new Promise<void>((resolve, reject) => {
      channel.publish(
        EVENT_EXCHANGE,
        event.type,
        Buffer.from(JSON.stringify(event)),
        {
          persistent: true,
          contentType: 'application/json',
          messageId: event.id,
          correlationId: event.correlationId,
          type: event.type,
          timestamp: Date.now(),
        },
        (error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        },
      );
    });
  }

  async subscribe(subscription: Subscription): Promise<void> {
    const channel = this.requireChannel();
    const { queue, bindings } = subscription;

    await channel.assertQueue(queue, { durable: true });
    for (const type of bindings) {
      await channel.bindQueue(queue, EVENT_EXCHANGE, type);
    }

    // Retry path: retry queues dead-letter to the replay exchange, which routes
    // back to this exact queue regardless of the original event routing key.
    await channel.bindQueue(queue, REPLAY_EXCHANGE, queue);
    for (const delay of RETRY_DELAYS_MS) {
      const retryQueue = `${queue}.retry.${delay}`;
      await channel.assertQueue(retryQueue, {
        durable: true,
        arguments: {
          'x-message-ttl': delay,
          'x-dead-letter-exchange': REPLAY_EXCHANGE,
          'x-dead-letter-routing-key': queue,
        },
      });
      await channel.bindQueue(retryQueue, RETRY_EXCHANGE, retryQueue);
    }

    await channel.prefetch(subscription.prefetch ?? 10);
    await channel.consume(
      queue,
      (message) => {
        if (message === null) {
          return;
        }
        void this.handleDelivery(queue, subscription, message as unknown as RawMessage);
      },
      { noAck: false },
    );

    this.subscriptions.push(subscription);
    this.logger.info({ queue, bindings }, 'consumer subscribed');
  }

  private async handleDelivery(
    queue: string,
    subscription: Subscription,
    message: RawMessage,
  ): Promise<void> {
    const channel = this.requireChannel();
    const raw = message.content.toString('utf8');

    let parsed: EventEnvelope;
    try {
      parsed = eventEnvelopeSchema.parse(JSON.parse(raw));
    } catch (error) {
      this.logger.error(
        { err: error, queue, messageId: message.properties.messageId },
        'unparseable event routed to dead-letter queue',
      );
      this.deadLetter(channel, message, 'unparseable');
      channel.ack(message as unknown as Parameters<ConfirmChannel['ack']>[0]);
      return;
    }

    try {
      await subscription.handler(parsed);
      channel.ack(message as unknown as Parameters<ConfirmChannel['ack']>[0]);
    } catch (error) {
      const retryCount = Number(message.properties.headers?.['x-retry-count'] ?? 0);
      const maxRetries = subscription.maxRetries ?? RETRY_DELAYS_MS.length;
      this.logger.error(
        {
          err: error,
          queue,
          eventId: parsed.id,
          eventType: parsed.type,
          retryCount,
        },
        'event handler failed',
      );

      if (retryCount < maxRetries) {
        const delay = RETRY_DELAYS_MS[Math.min(retryCount, RETRY_DELAYS_MS.length - 1)] ?? 120_000;
        channel.publish(
          RETRY_EXCHANGE,
          `${queue}.retry.${delay}`,
          message.content,
          {
            persistent: true,
            contentType: 'application/json',
            messageId: parsed.id,
            correlationId: parsed.correlationId,
            headers: {
              ...(message.properties.headers ?? {}),
              'x-retry-count': retryCount + 1,
              'x-original-type': parsed.type,
            },
          },
        );
        channel.ack(message as unknown as Parameters<ConfirmChannel['ack']>[0]);
      } else {
        this.deadLetter(channel, message, 'retries-exhausted');
        channel.ack(message as unknown as Parameters<ConfirmChannel['ack']>[0]);
      }
    }
  }

  private deadLetter(channel: ConfirmChannel, message: RawMessage, reason: string): void {
    let type = 'unknown';
    try {
      const body = JSON.parse(message.content.toString('utf8')) as { type?: unknown };
      if (typeof body.type === 'string') {
        type = body.type;
      }
    } catch {
      // keep default
    }
    channel.publish(DEAD_LETTER_EXCHANGE, type, message.content, {
      persistent: true,
      contentType: 'application/json',
      headers: {
        ...(message.properties.headers ?? {}),
        'x-dead-letter-reason': reason,
      },
    });
  }

  async close(): Promise<void> {
    try {
      await this.channel?.close();
    } catch {
      // ignore
    }
    try {
      await this.connection?.close();
    } catch {
      // ignore
    }
    this.channel = null;
    this.connection = null;
  }

  get subscriptionCount(): number {
    return this.subscriptions.length;
  }

  static newEvent(input: {
    type: EventType;
    version?: number;
    producer: string;
    correlationId?: string;
    aggregateType: string;
    aggregateId: string;
    payload: unknown;
  }): EventEnvelope {
    return {
      id: randomUUID(),
      type: input.type,
      version: input.version ?? 1,
      occurredAt: new Date().toISOString(),
      producer: input.producer,
      correlationId: input.correlationId ?? randomUUID(),
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      payload: input.payload,
    };
  }
}
