import { prisma } from './db.js';
import { env } from './env.js';
import { now } from './clock.js';
import { sendToChannel, sendDepartment, type NotificationChannel } from './providers.js';
import { logger } from './logger.js';

export interface NotificationInput {
  channel: NotificationChannel;
  fallbackChannel?: NotificationChannel | null;
  recipient: string;
  template: string;
  body: string;
  dedupeKey: string;
  applicationId?: string | null;
  eventId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function createNotifications(inputs: readonly NotificationInput[]): Promise<number> {
  if (inputs.length === 0) {
    return 0;
  }
  const result = await prisma.notification.createMany({
    data: inputs.map((input) => ({
      channel: input.channel,
      fallbackChannel: input.fallbackChannel ?? null,
      recipient: input.recipient,
      template: input.template,
      body: input.body,
      dedupeKey: input.dedupeKey,
      applicationId: input.applicationId ?? null,
      eventId: input.eventId ?? null,
      metadata:
        input.metadata === undefined
          ? undefined
          : JSON.parse(JSON.stringify(input.metadata)),
    })),
    skipDuplicates: true,
  });
  return result.count;
}

interface ClaimedNotification {
  id: string;
  channel: NotificationChannel;
  fallbackChannel: NotificationChannel | null;
  recipient: string;
  body: string;
  attempts: number;
}

export interface DrainResult {
  claimed: number;
  sent: number;
  failed: number;
  retried: number;
}

async function recoverStaleClaims(): Promise<void> {
  await prisma.$executeRawUnsafe(
    `UPDATE "Notification"
       SET "status" = 'PENDING', "claimedAt" = NULL
     WHERE "status" = 'SENDING'
       AND "claimedAt" < now() - interval '5 minutes'`,
  );
}

async function claimNotifications(limit: number): Promise<ClaimedNotification[]> {
  return prisma.$queryRawUnsafe<ClaimedNotification[]>(
    `UPDATE "Notification" AS n
        SET "status" = 'SENDING', "claimedAt" = now()
      WHERE n."id" IN (
        SELECT "id" FROM "Notification"
         WHERE "status" = 'PENDING'
           AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now())
         ORDER BY "createdAt" ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
      )
      RETURNING n."id", n."channel", n."fallbackChannel", n."recipient", n."body", n."attempts"`,
    limit,
  );
}

async function deliverOne(row: ClaimedNotification): Promise<'sent' | 'failed' | 'retried'> {
  const primary = await sendToChannel(row.channel, row.recipient, row.body);
  let result = primary;
  let usedFallback = false;

  if (
    !primary.ok &&
    row.fallbackChannel !== null &&
    row.fallbackChannel !== row.channel
  ) {
    const fallback = await sendToChannel(row.fallbackChannel, row.recipient, row.body);
    if (fallback.ok) {
      result = { ...fallback, providerRef: `${row.fallbackChannel}:${fallback.providerRef ?? ''}` };
      usedFallback = true;
    }
  }

  const attempts = row.attempts + 1;

  if (result.ok) {
    await prisma.notification.update({
      where: { id: row.id },
      data: {
        status: 'SENT',
        attempts,
        sentAt: now(),
        providerRef: result.providerRef ?? null,
        lastError: usedFallback ? `primary ${row.channel} failed; fallback used` : null,
        claimedAt: null,
        nextAttemptAt: null,
      },
    });
    return 'sent';
  }

  if (attempts >= env.MAX_DELIVERY_ATTEMPTS) {
    await prisma.notification.update({
      where: { id: row.id },
      data: {
        status: 'FAILED',
        attempts,
        lastError: result.error ?? 'delivery failed',
        claimedAt: null,
        nextAttemptAt: null,
      },
    });
    return 'failed';
  }

  const delay = env.RETRY_BASE_MS * 2 ** (attempts - 1);
  await prisma.notification.update({
    where: { id: row.id },
    data: {
      status: 'PENDING',
      attempts,
      lastError: result.error ?? 'delivery failed',
      claimedAt: null,
      nextAttemptAt: new Date(Date.now() + delay),
    },
  });
  return 'retried';
}

export async function drainNotifications(limit = 200): Promise<DrainResult> {
  await recoverStaleClaims();
  const rows = await claimNotifications(limit);
  let sent = 0;
  let failed = 0;
  let retried = 0;
  for (const row of rows) {
    try {
      const outcome = await deliverOne(row);
      if (outcome === 'sent') {
        sent += 1;
      } else if (outcome === 'failed') {
        failed += 1;
      } else {
        retried += 1;
      }
    } catch (error) {
      logger.error({ err: error, notificationId: row.id }, 'notification delivery crashed');
      await prisma.notification.updateMany({
        where: { id: row.id, status: 'SENDING' },
        data: {
          status: 'PENDING',
          lastError: error instanceof Error ? error.message : String(error),
          claimedAt: null,
          nextAttemptAt: new Date(Date.now() + env.RETRY_BASE_MS),
        },
      });
      retried += 1;
    }
  }
  return { claimed: rows.length, sent, failed, retried };
}

export async function retryNotification(id: string): Promise<boolean> {
  const result = await prisma.notification.updateMany({
    where: { id, status: { in: ['FAILED', 'PENDING'] } },
    data: { status: 'PENDING', nextAttemptAt: null, claimedAt: null },
  });
  return result.count > 0;
}

interface ClaimedDelivery {
  id: string;
  departmentId: string;
  kind: string;
  resultRevision: number;
  payloadRef: string;
  attempts: number;
}

export interface DepartmentDrainResult {
  claimed: number;
  delivered: number;
  failed: number;
}

export async function drainDepartmentDeliveries(limit = 100): Promise<DepartmentDrainResult> {
  await prisma.$executeRawUnsafe(
    `UPDATE "DepartmentDelivery"
        SET "status" = 'PENDING'
      WHERE "status" = 'SENDING'
        AND "createdAt" < now() - interval '5 minutes'`,
  );
  const rows = await prisma.$queryRawUnsafe<ClaimedDelivery[]>(
    `UPDATE "DepartmentDelivery" AS d
        SET "status" = 'SENDING'
      WHERE d."id" IN (
        SELECT "id" FROM "DepartmentDelivery"
         WHERE "status" = 'PENDING'
           AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now())
         ORDER BY "createdAt" ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED
      )
      RETURNING d."id", d."departmentId", d."kind", d."resultRevision", d."payloadRef", d."attempts"`,
    limit,
  );

  let delivered = 0;
  let failed = 0;
  for (const row of rows) {
    const result = await sendDepartment(row.departmentId, {
      kind: row.kind,
      resultRevision: row.resultRevision,
      payloadRef: row.payloadRef,
    });
    const attempts = row.attempts + 1;
    if (result.ok) {
      await prisma.departmentDelivery.update({
        where: { id: row.id },
        data: {
          status: 'DELIVERED',
          attempts,
          deliveredAt: now(),
          lastError: null,
          nextAttemptAt: null,
        },
      });
      delivered += 1;
    } else if (attempts >= env.MAX_DELIVERY_ATTEMPTS) {
      await prisma.departmentDelivery.update({
        where: { id: row.id },
        data: { status: 'FAILED', attempts, lastError: result.error ?? 'delivery failed' },
      });
      failed += 1;
    } else {
      await prisma.departmentDelivery.update({
        where: { id: row.id },
        data: {
          status: 'PENDING',
          attempts,
          lastError: result.error ?? 'delivery failed',
          nextAttemptAt: new Date(Date.now() + env.RETRY_BASE_MS * 2 ** (attempts - 1)),
        },
      });
    }
  }
  return { claimed: rows.length, delivered, failed };
}

export interface DepartmentInput {
  departmentId: string;
  kind: string;
  resultRevision: number;
  payloadRef: string;
  dedupeKey: string;
}

export async function createDepartmentDeliveries(
  inputs: readonly DepartmentInput[],
): Promise<number> {
  if (inputs.length === 0) {
    return 0;
  }
  const result = await prisma.departmentDelivery.createMany({
    data: inputs.map((input) => ({
      departmentId: input.departmentId,
      kind: input.kind,
      resultRevision: input.resultRevision,
      payloadRef: input.payloadRef,
      dedupeKey: input.dedupeKey,
    })),
    skipDuplicates: true,
  });
  return result.count;
}
