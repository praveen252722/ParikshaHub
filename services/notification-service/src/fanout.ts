import { env } from './env.js';
import { prisma } from './db.js';
import { now } from './clock.js';
import { createNotifications } from './notifications.js';
import { logger } from './logger.js';

interface Recipient {
  applicationId: string;
  applicationNumber: string;
  fullName: string;
  mobile: string;
  rank: number;
}

interface RecipientsPage {
  items: Recipient[];
  nextCursor: string | null;
}

async function fetchRecipients(
  publicationId: string,
  cursor: string | null,
): Promise<RecipientsPage> {
  const url = new URL(
    `${env.EVALUATION_SERVICE_URL}/internal/results/${encodeURIComponent(publicationId)}/recipients`,
  );
  url.searchParams.set('limit', String(env.FANOUT_PAGE_SIZE));
  if (cursor !== null) {
    url.searchParams.set('cursor', cursor);
  }
  const response = await fetch(url, {
    headers: { 'x-internal-token': env.INTERNAL_API_TOKEN },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`recipient page failed with ${response.status}`);
  }
  return (await response.json()) as RecipientsPage;
}

function messageFor(kind: string, recipient: Recipient): { template: string; body: string } {
  if (kind === 'CORRECTED') {
    return {
      template: 'RESULT_CORRECTED',
      body:
        `Saptagiri Board: a corrected result has been published for application ` +
        `${recipient.applicationNumber}. Your revised rank is ${recipient.rank}. ` +
        `Check the candidate portal for details.`,
    };
  }
  return {
    template: 'RESULT_PUBLISHED',
    body:
      `Saptagiri Board: results are published for application ` +
      `${recipient.applicationNumber}. Your rank is ${recipient.rank}. ` +
      `Check the candidate portal for your scorecard.`,
  };
}

export interface FanoutRunResult {
  fanoutId: string;
  created: number;
  total: number;
  completed: boolean;
}

/**
 * Resumable fan-out. Each page is inserted with `skipDuplicates` and the cursor
 * is advanced in the same statement, so a crash can only re-read a page, never
 * duplicate a message. The unique dedupe key on `Notification` is the final
 * line of defence.
 */
export async function runResultFanout(fanoutId: string): Promise<FanoutRunResult> {
  const fanout = await prisma.resultFanout.findUnique({ where: { id: fanoutId } });
  if (fanout === null) {
    throw new Error('Fanout not found');
  }
  if (fanout.status === 'COMPLETED') {
    return { fanoutId, created: fanout.created, total: fanout.total, completed: true };
  }

  await prisma.resultFanout.update({
    where: { id: fanoutId },
    data: { status: 'RUNNING', attempts: { increment: 1 }, lastError: null },
  });

  let cursor = fanout.cursor;
  let created = 0;
  let total = fanout.total;

  try {
    for (;;) {
      const page = await fetchRecipients(fanout.publicationId, cursor);
      total = Math.max(total, fanout.created + page.items.length);

      const notifications = page.items
        .filter((recipient) => recipient.mobile.length > 0)
        .map((recipient) => {
          const message = messageFor(fanout.kind, recipient);
          return {
            channel: 'SMS' as const,
            fallbackChannel: 'WHATSAPP' as const,
            recipient: recipient.mobile,
            template: message.template,
            body: message.body,
            dedupeKey: `${fanout.kind}:${fanout.publicationId}:${recipient.applicationId}`,
            applicationId: recipient.applicationId,
            metadata: {
              publicationId: fanout.publicationId,
              revision: fanout.revision,
              rank: recipient.rank,
            },
          };
        });

      const inserted = await createNotifications(notifications);
      created += inserted;
      cursor = page.nextCursor;

      await prisma.resultFanout.update({
        where: { id: fanoutId },
        data: {
          cursor,
          created: { increment: inserted },
          total,
        },
      });

      if (page.nextCursor === null) {
        break;
      }
    }

    await prisma.resultFanout.update({
      where: { id: fanoutId },
      data: { status: 'COMPLETED', finishedAt: now(), lastError: null },
    });
    return { fanoutId, created, total, completed: true };
  } catch (error) {
    await prisma.resultFanout.update({
      where: { id: fanoutId },
      data: {
        status: 'FAILED',
        lastError: error instanceof Error ? error.message : String(error),
      },
    });
    logger.error({ err: error, fanoutId }, 'result fanout failed');
    throw error;
  }
}
