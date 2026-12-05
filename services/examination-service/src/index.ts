import { RabbitBus, startOutboxRelay, startServer } from '@parikshahub/service-kit';
import { buildApp } from './app.js';
import { env } from './env.js';
import { prisma } from './db.js';
import { registerConsumers } from './consumers.js';
import { closeQueues } from './queues.js';
import { closeAllocationQueue } from './allocation-queue.js';

const { app, logger } = buildApp();
const bus = new RabbitBus(env.RABBITMQ_URL, logger);

await bus.connect();
await registerConsumers(bus, logger);

const relay = startOutboxRelay({
  producer: 'examination-service',
  logger,
  fetchBatch: (limit) =>
    prisma.outboxEvent.findMany({
      where: { publishedAt: null },
      orderBy: { occurredAt: 'asc' },
      take: limit,
    }),
  markPublished: async (ids) => {
    await prisma.outboxEvent.updateMany({
      where: { id: { in: ids } },
      data: { publishedAt: new Date() },
    });
  },
  publish: (event) => bus.publish(event),
});

await startServer({
  app,
  port: env.PORT,
  logger,
  onShutdown: async () => {
    relay.stop();
    await closeQueues();
    await closeAllocationQueue();
    await bus.close();
    await prisma.$disconnect();
  },
});
