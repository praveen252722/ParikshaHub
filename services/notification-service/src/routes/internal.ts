import { Router } from 'express';
import { z } from 'zod';
import {
  asyncHandler,
  authenticateInternal,
  parse,
} from '@parikshahub/service-kit';
import { eventEnvelopeSchema } from '@parikshahub/event-contracts';
import { env } from '../env.js';
import { logger } from '../logger.js';
import { handleNotificationEvent } from '../consumers.js';
import {
  createNotifications,
  drainDepartmentDeliveries,
  drainNotifications,
} from '../notifications.js';
import { runResultFanout } from '../fanout.js';
import { enqueueDrain } from '../queues.js';

const drainSchema = z.object({
  limit: z.number().int().min(1).max(1_000).default(200),
});

const fanoutSchema = z.object({
  fanoutId: z.string().uuid(),
});

const testSchema = z.object({
  channel: z.enum(['SMS', 'WHATSAPP']).default('SMS'),
  recipient: z.string().min(3).max(30),
  body: z.string().min(1).max(2_000),
  dedupeKey: z.string().min(3).max(200).optional(),
});

export const internalRouter = Router();
// See application-service/internal.ts: the router is mounted at `/`, so the
// token check must only apply to `/internal/*`.
internalRouter.use('/internal', authenticateInternal(env.INTERNAL_API_TOKEN));

internalRouter.post(
  '/internal/events',
  asyncHandler(async (req, res) => {
    // Replay/injection path used by the scenario runner and for manual
    // debugging. It runs the exact same handler as the broker consumer, so a
    // v1 and a v2 producer can be exercised side by side.
    const event = parse(eventEnvelopeSchema, req.body);
    await handleNotificationEvent(event, logger);
    res.status(202).json({ accepted: true, eventId: event.id });
  }),
);

internalRouter.post(
  '/internal/notifications/drain',
  asyncHandler(async (req, res) => {
    const body = parse(drainSchema, req.body ?? {});
    const result = await drainNotifications(body.limit);
    res.json(result);
  }),
);

internalRouter.post(
  '/internal/notifications/enqueue-drain',
  asyncHandler(async (_req, res) => {
    await enqueueDrain();
    res.json({ enqueued: true });
  }),
);

internalRouter.post(
  '/internal/notifications/fanout',
  asyncHandler(async (req, res) => {
    const body = parse(fanoutSchema, req.body);
    const result = await runResultFanout(body.fanoutId);
    res.json(result);
  }),
);

internalRouter.post(
  '/internal/departments/drain',
  asyncHandler(async (_req, res) => {
    res.json(await drainDepartmentDeliveries());
  }),
);

internalRouter.post(
  '/internal/notifications/test',
  asyncHandler(async (req, res) => {
    const body = parse(testSchema, req.body);
    const created = await createNotifications([
      {
        channel: body.channel,
        fallbackChannel: body.channel === 'SMS' ? 'WHATSAPP' : 'SMS',
        recipient: body.recipient,
        template: 'MANUAL_TEST',
        body: body.body,
        dedupeKey:
          body.dedupeKey ?? `manual:${body.channel}:${body.recipient}:${Date.now()}`,
      },
    ]);
    await enqueueDrain();
    res.status(201).json({ created });
  }),
);
