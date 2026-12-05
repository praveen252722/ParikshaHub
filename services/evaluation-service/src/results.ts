import { buildMeritList, type MeritCandidate } from '@parikshahub/domain';
import { conflict, notFound } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import type { Prisma } from './generated/prisma/index.js';
import { eventRow } from './events.js';
import { now } from './clock.js';
import { env } from './env.js';
import { meritContentHash } from './normalisation.js';

const PAGE_SIZE = 5_000;

interface PublicationEventInput {
  publicationId: string;
  revision: number;
  previousRevision: number | null;
  reason: string;
  resultCount: number;
  meritListId: string;
  normalisationId: string;
  correlationId: string;
}

/**
 * The publication event and its per-department feed events are written in the
 * same transaction as the status change. A scheduled publication emits them
 * when it is promoted, not when it is staged.
 */
async function emitPublicationEvents(
  tx: Prisma.TransactionClient,
  input: PublicationEventInput,
): Promise<void> {
  const departments = env.AFFECTED_DEPARTMENTS.split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

  await tx.outboxEvent.create({
    data:
      input.previousRevision === null
        ? eventRow({
            type: 'result.published',
            aggregateType: 'result-publication',
            aggregateId: input.publicationId,
            correlationId: input.correlationId,
            payload: {
              publicationId: input.publicationId,
              revision: input.revision,
              publishedAt: now().toISOString(),
              resultCount: input.resultCount,
              meritListId: input.meritListId,
              normalisationId: input.normalisationId,
            },
          })
        : eventRow({
            type: 'result.corrected',
            aggregateType: 'result-publication',
            aggregateId: input.publicationId,
            correlationId: input.correlationId,
            payload: {
              publicationId: input.publicationId,
              revision: input.revision,
              previousRevision: input.previousRevision,
              reason: input.reason,
              affectedDepartments: departments,
            },
          }),
  });

  for (const departmentId of departments) {
    await tx.outboxEvent.create({
      data: eventRow({
        type: 'department.notification.requested',
        aggregateType: 'department',
        aggregateId: departmentId,
        correlationId: input.correlationId,
        payload: {
          departmentId,
          kind: input.previousRevision === null ? 'SELECTION_LIST' : 'REVISION',
          resultRevision: input.revision,
          payloadRef: input.publicationId,
        },
      }),
    });
  }
}

async function collectMeritCandidates(normalisationId: string): Promise<{
  candidates: MeritCandidate[];
  rawById: Map<string, number>;
}> {
  const candidates: MeritCandidate[] = [];
  const rawById = new Map<string, number>();
  let cursor: string | undefined;
  for (;;) {
    const rows = await prisma.normalisationEntry.findMany({
      where: {
        runId: normalisationId,
        ...(cursor === undefined ? {} : { id: { gt: cursor } }),
      },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
      select: {
        id: true,
        applicationId: true,
        rawCenti: true,
        normalisedCenti: true,
        wrongCount: true,
        dob: true,
      },
    });
    if (rows.length === 0) {
      break;
    }
    cursor = rows.at(-1)?.id;
    for (const row of rows) {
      rawById.set(row.applicationId, row.rawCenti);
      candidates.push({
        applicationId: row.applicationId,
        normalisedCenti: row.normalisedCenti,
        wrongCount: row.wrongCount,
        dob: row.dob.toISOString().slice(0, 10),
      });
    }
  }
  return { candidates, rawById };
}

export interface PublishResult {
  publicationId: string;
  revision: number;
  resultCount: number;
  meritListId: string;
  contentHash: string;
  status: 'PUBLISHED' | 'SCHEDULED';
  scheduledAt: string | null;
}

export interface PublishInput {
  normalisationId: string;
  correlationId: string;
  reason?: string;
  /** When set, this publication is a correction of an older revision. */
  correctionOfPublicationId?: string;
  /**
   * Announced minute. When it is in the future the revision is staged as a
   * DRAFT and promoted atomically by `promoteDuePublications`.
   */
  publishAt?: Date;
}

/**
 * Result publication is append-only. Corrections never mutate the previous
 * revision; they create revision N+1, supersede revision N and emit
 * `result.corrected` so downstream department feeds can reconcile.
 *
 * A scheduled publication writes its records immediately but stays DRAFT and
 * keeps the previous revision live until the announced minute. Promotion is a
 * single conditional update, so two evaluators cannot both go live.
 */
export async function publishResults(input: PublishInput): Promise<PublishResult> {
  const run = await prisma.normalisationRun.findUnique({
    where: { id: input.normalisationId },
  });
  if (run === null) {
    throw notFound('Normalisation run not found');
  }
  if (run.status !== 'COMPLETED') {
    throw conflict('Normalisation run must be COMPLETED before publishing');
  }

  // Invariant 6: nothing is published while a sheet is still waiting to be
  // scored. Corrupt sheets are REJECTED and visible in the review queue; they
  // do not block publication, but an unscored RECEIVED/IDENTIFIED sheet does.
  const pendingSheets = await prisma.answerSheet.count({
    where: { status: { in: ['RECEIVED', 'IDENTIFIED'] } },
  });
  if (pendingSheets > 0) {
    throw conflict(`Cannot publish: ${pendingSheets} sheet(s) have not been scored`);
  }

  let previous: Awaited<ReturnType<typeof prisma.resultPublication.findFirst>> = null;
  if (input.correctionOfPublicationId !== undefined) {
    previous = await prisma.resultPublication.findUnique({
      where: { id: input.correctionOfPublicationId },
    });
    if (previous === null) {
      throw notFound('Publication being corrected was not found');
    }
    if (previous.status !== 'PUBLISHED') {
      throw conflict('Only a PUBLISHED revision can be corrected');
    }
    if (input.reason === undefined || input.reason.trim().length < 3) {
      throw conflict('A correction reason is required');
    }
  } else {
    // A fresh publication still supersedes the active revision. Otherwise two
    // rows would both be PUBLISHED and "latest" would depend on query order.
    previous = await prisma.resultPublication.findFirst({
      where: { status: 'PUBLISHED' },
      orderBy: { revision: 'desc' },
    });
  }

  const { candidates, rawById } = await collectMeritCandidates(input.normalisationId);
  if (candidates.length === 0) {
    throw conflict('No candidates in this normalisation run');
  }
  const merit = buildMeritList(candidates);
  const contentHash = meritContentHash(merit);

  const maxRevision =
    (await prisma.resultPublication.aggregate({ _max: { revision: true } }))._max.revision ?? 0;
  const revision = maxRevision + 1;

  const publishAt = input.publishAt ?? now();
  const scheduled = publishAt.getTime() > now().getTime() + 1_000;

  const meritList = await prisma.meritList.create({
    data: {
      runId: input.normalisationId,
      contentHash,
      candidateCount: merit.length,
    },
  });

  const publication = await prisma.resultPublication.create({
    data: {
      revision,
      status: 'DRAFT',
      normalisationId: input.normalisationId,
      meritListId: meritList.id,
      resultCount: merit.length,
      reason: input.reason ?? null,
      scheduledAt: scheduled ? publishAt : null,
    },
  });

  await prisma.$transaction(
    async (tx) => {
      for (let index = 0; index < merit.length; index += 1_000) {
        const chunk = merit.slice(index, index + 1_000);
        await tx.resultRecord.createMany({
          data: chunk.map((entry) => ({
            publicationId: publication.id,
            applicationId: entry.applicationId,
            rank: entry.rank,
            rawCenti: rawById.get(entry.applicationId) ?? 0,
            normalisedCenti: entry.normalisedCenti,
            wrongCount: entry.wrongCount,
            status: 'PUBLISHED',
          })),
        });
      }

      if (scheduled) {
        return;
      }

      if (previous !== null) {
        await tx.resultPublication.update({
          where: { id: previous.id },
          data: { status: 'SUPERSEDED' },
        });
      }

      await tx.resultPublication.update({
        where: { id: publication.id },
        data: { status: 'PUBLISHED', publishedAt: now() },
      });

      await emitPublicationEvents(tx, {
        publicationId: publication.id,
        revision,
        previousRevision: previous?.revision ?? null,
        reason: input.reason ?? 'correction',
        resultCount: merit.length,
        meritListId: meritList.id,
        normalisationId: input.normalisationId,
        correlationId: input.correlationId,
      });
    },
    { timeout: 180_000, maxWait: 10_000 },
  );

  return {
    publicationId: publication.id,
    revision,
    resultCount: merit.length,
    meritListId: meritList.id,
    contentHash,
    status: scheduled ? 'SCHEDULED' : 'PUBLISHED',
    scheduledAt: scheduled ? publishAt.toISOString() : null,
  };
}

/**
 * Promote every staged publication whose announced minute has arrived. The
 * conditional update is the concurrency guard: whichever request wins flips
 * the row, supersedes the previous revision and writes the outbox events in
 * one transaction. Returns the number promoted.
 */
export async function promoteDuePublications(limit = 20): Promise<number> {
  const due = await prisma.resultPublication.findMany({
    where: {
      status: 'DRAFT',
      scheduledAt: { not: null, lte: now() },
    },
    orderBy: { revision: 'asc' },
    take: limit,
  });

  let promoted = 0;
  for (const publication of due) {
    await prisma.$transaction(
      async (tx) => {
        const claimed = await tx.resultPublication.updateMany({
          where: { id: publication.id, status: 'DRAFT' },
          data: { status: 'PUBLISHED', publishedAt: now() },
        });
        if (claimed.count === 0) {
          return;
        }

        const previous = await tx.resultPublication.findFirst({
          where: {
            status: 'PUBLISHED',
            revision: { lt: publication.revision },
          },
          orderBy: { revision: 'desc' },
        });
        if (previous !== null) {
          await tx.resultPublication.update({
            where: { id: previous.id },
            data: { status: 'SUPERSEDED' },
          });
        }

        await emitPublicationEvents(tx, {
          publicationId: publication.id,
          revision: publication.revision,
          previousRevision: previous?.revision ?? null,
          reason: publication.reason ?? 'correction',
          resultCount: publication.resultCount,
          meritListId: publication.meritListId,
          normalisationId: publication.normalisationId,
          correlationId: `promotion:${publication.id}`,
        });
        promoted += 1;
      },
      { timeout: 180_000, maxWait: 10_000 },
    );
  }
  return promoted;
}

export interface PublicResult {
  applicationNumber: string;
  fullName: string;
  rank: number;
  rawMarks: number;
  normalisedMarks: number;
  wrongCount: number;
  revision: number;
  publishedAt: string | null;
  status: string;
}

export async function lookupResultByNumber(
  applicationNumber: string,
  dob: string,
): Promise<PublicResult | null> {
  const candidate = await prisma.candidateRef.findUnique({ where: { applicationNumber } });
  if (candidate === null) {
    return null;
  }
  if (candidate.dob.toISOString().slice(0, 10) !== dob) {
    return null;
  }
  return lookupResultByApplicationId(candidate.applicationId, candidate.fullName, applicationNumber);
}

export async function lookupResultByApplicationId(
  applicationId: string,
  fullName?: string,
  applicationNumber?: string,
): Promise<PublicResult | null> {
  const record = await prisma.resultRecord.findFirst({
    where: { applicationId, publication: { status: 'PUBLISHED' } },
    orderBy: { publication: { revision: 'desc' } },
    include: { publication: true },
  });
  if (record === null) {
    return null;
  }
  const candidate = await prisma.candidateRef.findUnique({ where: { applicationId } });
  return {
    applicationNumber: applicationNumber ?? candidate?.applicationNumber ?? '',
    fullName: fullName ?? candidate?.fullName ?? '',
    rank: record.rank,
    rawMarks: record.rawCenti / 100,
    normalisedMarks: record.normalisedCenti / 100,
    wrongCount: record.wrongCount,
    revision: record.publication.revision,
    publishedAt: record.publication.publishedAt?.toISOString() ?? null,
    status: record.status,
  };
}

export async function getPublication(publicationId: string) {
  const publication = await prisma.resultPublication.findUnique({
    where: { id: publicationId },
  });
  if (publication === null) {
    throw notFound('Result publication not found');
  }
  return publication;
}

export async function listPublications() {
  return prisma.resultPublication.findMany({
    orderBy: { revision: 'desc' },
    take: 50,
  });
}
