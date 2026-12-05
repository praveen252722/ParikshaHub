import { createHash, randomUUID } from 'node:crypto';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import {
  admitCardObjectKey,
  signAdmitCardQr,
  verifyAdmitCardQr,
} from '@parikshahub/domain';
import { notFound } from '@parikshahub/service-kit';
import { prisma } from './db.js';
import { env } from './env.js';
import { eventRow } from './events.js';
import { getObjectBuffer, presignedDownload, putObject } from './storage.js';
import { now } from './clock.js';

interface CardView {
  snapshot: {
    applicationId: string;
    applicationNumber: string;
    fullName: string;
    fatherName: string | null;
    address: string | null;
    residentialDistrict: string | null;
    educationalQualification: string | null;
    dob: Date;
    mobile: string;
    category: string;
    photoKey: string | null;
    isPwd: boolean;
    groundFloorRequired: boolean;
    scribeRequired: boolean;
    recruitmentTitle: string | null;
    notificationNumber: string | null;
    department: string | null;
  };
  centre: { name: string; code: string; address: string | null };
  shift: { code: string; examDay: number; number: number; startsAt: Date; endsAt: Date };
  seatNumber: number;
}

function formatDateTime(value: Date): string {
  return value.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderPdf(
  view: CardView,
  version: number,
  photo: Buffer | null,
  qr: Buffer,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(16).text('Saptagiri State Recruitment Board', { align: 'center' });
    doc.moveDown(0.3);
    doc
      .fontSize(12)
      .text(view.snapshot.recruitmentTitle ?? 'Common Written Examination', { align: 'center' });
    doc.fontSize(10).text('Admit Card / Hall Ticket', { align: 'center' });
    if (view.snapshot.notificationNumber !== null) {
      doc.fontSize(9).text(`Notification No. ${view.snapshot.notificationNumber}`, {
        align: 'center',
      });
    }
    doc.moveDown(1);

    if (photo !== null) {
      try {
        doc.image(photo, 430, 110, { fit: [110, 140] });
      } catch {
        doc.rect(430, 110, 110, 140).stroke();
      }
    } else {
      doc.rect(430, 110, 110, 140).stroke();
      doc.fontSize(8).text('Photo not on file', 440, 175, { width: 90, align: 'center' });
    }

    const reportingAt = new Date(view.shift.startsAt.getTime() - 30 * 60 * 1000);
    const lines: Array<[string, string]> = [
      ['Application No.', view.snapshot.applicationNumber],
      ['Candidate', view.snapshot.fullName],
      ['Father / guardian', view.snapshot.fatherName ?? '—'],
      ['Date of birth', view.snapshot.dob.toISOString().slice(0, 10)],
      ['Category', view.snapshot.category],
      ['Mobile', view.snapshot.mobile],
      ['Recruitment', view.snapshot.recruitmentTitle ?? '—'],
      ['Notification No.', view.snapshot.notificationNumber ?? '—'],
      ['Department', view.snapshot.department ?? '—'],
      ['Centre', `${view.centre.name} (${view.centre.code})`],
      ['Centre address', view.centre.address ?? 'As notified by the board'],
      ['Exam date', formatDateTime(view.shift.startsAt)],
      ['Shift', `${view.shift.code} - Day ${view.shift.examDay}, Shift ${view.shift.number}`],
      ['Reporting time', formatDateTime(reportingAt)],
      ['Exam ends', formatDateTime(view.shift.endsAt)],
      ['Seat number', String(view.seatNumber)],
      [
        'Accessibility',
        view.snapshot.scribeRequired
          ? 'Scribe permitted'
          : view.snapshot.groundFloorRequired || view.snapshot.isPwd
            ? 'Ground-floor seating'
            : 'None',
      ],
      ['Card version', `v${version}`],
      ['Issued on', now().toISOString().slice(0, 10)],
    ];

    doc.fontSize(9.5);
    for (const [label, value] of lines) {
      doc.font('Helvetica-Bold').text(`${label}: `, { continued: true });
      doc.font('Helvetica').text(value);
      doc.moveDown(0.16);
    }

    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(8).text('Important instructions');
    doc.font('Helvetica').fontSize(7.5).text(
      [
        '1. Carry a printed copy of this admit card and a valid photo identity document.',
        '2. Report at the centre at least 30 minutes before the reporting time.',
        '3. Electronic devices, books and unauthorised material are not permitted.',
        '4. The QR code is the verification source; a card is valid only while its version is READY and its allocation is ACTIVE.',
        '5. Follow all instructions issued by the invigilator and the board.',
      ].join('\n'),
      { width: 360 },
    );
    doc.image(qr, 430, 600, { width: 110 });
    doc.fontSize(7).text('Verify this QR code at the official ParikshaHub portal.', 48, 740, {
      width: 300,
    });

    doc.end();
  });
}

export interface GenerateCardResult {
  generated: boolean;
  cardId?: string;
  version?: number;
  reason?: string;
}

export async function generateAdmitCard(
  applicationId: string,
  reason: string,
  correlationId: string,
): Promise<GenerateCardResult> {
  const allocation = await prisma.allocation.findFirst({
    where: { applicationId, status: 'ACTIVE' },
    include: { centre: true, shift: true },
  });
  const snapshot = await prisma.candidateSnapshot.findUnique({ where: { applicationId } });
  if (allocation === null || snapshot === null) {
    return { generated: false, reason: 'NO_ACTIVE_ALLOCATION' };
  }

  const existingReady = await prisma.admitCard.findFirst({
    where: { applicationId, status: 'READY' },
    orderBy: { version: 'desc' },
  });
  if (existingReady !== null && reason !== 'PHOTO_UPDATED' && reason !== 'REALLOCATION') {
    return {
      generated: false,
      cardId: existingReady.id,
      version: existingReady.version,
      reason: 'ALREADY_READY',
    };
  }

  const latest = await prisma.admitCard.findFirst({
    where: { applicationId },
    orderBy: { version: 'desc' },
  });
  const version = (latest?.version ?? 0) + 1;
  const cardId = randomUUID();
  const qrToken = signAdmitCardQr({ cardId, applicationId, version }, env.QR_SIGNING_SECRET);

  await prisma.admitCard.create({
    data: {
      id: cardId,
      applicationId,
      version,
      allocationId: allocation.id,
      status: 'GENERATING',
      qrToken,
    },
  });

  try {
    const photo =
      snapshot.photoKey === null ? null : await getObjectBuffer(snapshot.photoKey);
    const qr = await QRCode.toBuffer(
      `${env.PUBLIC_API_URL}/admit-cards/verify/${qrToken}`,
      { width: 180, margin: 1 },
    );

    const pdf = await renderPdf(
      {
        snapshot: {
          applicationId: snapshot.applicationId,
          applicationNumber: snapshot.applicationNumber,
          fullName: snapshot.fullName,
          fatherName: snapshot.fatherName,
          address: snapshot.address,
          residentialDistrict: snapshot.residentialDistrict,
          educationalQualification: snapshot.educationalQualification,
          dob: snapshot.dob,
          mobile: snapshot.mobile,
          category: snapshot.category,
          photoKey: snapshot.photoKey,
          isPwd: snapshot.isPwd,
          groundFloorRequired: snapshot.groundFloorRequired,
          scribeRequired: snapshot.scribeRequired,
          recruitmentTitle: snapshot.recruitmentTitle,
          notificationNumber: snapshot.notificationNumber,
          department: snapshot.department,
        },
        centre: {
          name: allocation.centre.name,
          code: allocation.centre.code,
          address: allocation.centre.address,
        },
        shift: {
          code: allocation.shift.code,
          examDay: allocation.shift.examDay,
          number: allocation.shift.number,
          startsAt: allocation.shift.startsAt,
          endsAt: allocation.shift.endsAt,
        },
        seatNumber: allocation.seatNumber,
      },
      version,
      photo,
      qr,
    );

    const objectKey = admitCardObjectKey(applicationId, version);
    await putObject(objectKey, pdf, 'application/pdf');
    const checksum = createHash('sha256').update(pdf).digest('hex');

    await prisma.$transaction(async (tx) => {
      await tx.admitCard.updateMany({
        where: { applicationId, version: { lt: version } },
        data: { status: 'SUPERSEDED', supersededAt: now() },
      });
      await tx.admitCard.update({
        where: { id: cardId },
        data: { status: 'READY', objectKey, checksum, issuedAt: now() },
      });
      await tx.outboxEvent.create({
        data: eventRow({
          type: 'admitcard.ready',
          aggregateType: 'admit-card',
          aggregateId: cardId,
          correlationId,
          payload: { applicationId, cardId, version, objectKey },
        }),
      });
    });

    return { generated: true, cardId, version };
  } catch (error) {
    await prisma.admitCard.update({
      where: { id: cardId },
      data: { status: 'FAILED' },
    });
    throw error;
  }
}

export async function admitCardStatus(applicationId: string) {
  const card = await prisma.admitCard.findFirst({
    where: { applicationId },
    orderBy: { version: 'desc' },
  });
  if (card === null) {
    return { status: 'NOT_GENERATED' as const, applicationId };
  }
  return {
    status: card.status,
    applicationId,
    cardId: card.id,
    version: card.version,
    issuedAt: card.issuedAt,
    downloadPath:
      card.status === 'READY' ? `/admit-cards/${applicationId}/download` : null,
  };
}

export async function admitCardDownloadUrl(applicationId: string): Promise<string | null> {
  const card = await prisma.admitCard.findFirst({
    where: { applicationId, status: 'READY' },
    orderBy: { version: 'desc' },
  });
  if (card === null || card.objectKey === null) {
    return null;
  }
  return presignedDownload(card.objectKey);
}

export interface VerificationResult {
  valid: boolean;
  reason?: string;
  card?: { applicationId: string; version: number; issuedAt: string | null };
  centre?: { name: string; code: string; address: string | null };
  shift?: { code: string; examDay: number; number: number };
}

export async function verifyAdmitCard(token: string): Promise<VerificationResult> {
  const payload = verifyAdmitCardQr(token, env.QR_SIGNING_SECRET);
  if (payload === null) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }
  const card = await prisma.admitCard.findUnique({ where: { id: payload.cardId } });
  if (
    card === null ||
    card.applicationId !== payload.applicationId ||
    card.version !== payload.version
  ) {
    return { valid: false, reason: 'CARD_NOT_FOUND' };
  }
  if (card.status !== 'READY') {
    return { valid: false, reason: card.status };
  }
  const allocation = await prisma.allocation.findUnique({
    where: { id: card.allocationId },
    include: { centre: true, shift: true },
  });
  if (allocation === null || allocation.status !== 'ACTIVE') {
    return { valid: false, reason: 'ALLOCATION_INACTIVE' };
  }
  return {
    valid: true,
    card: {
      applicationId: card.applicationId,
      version: card.version,
      issuedAt: card.issuedAt?.toISOString() ?? null,
    },
    centre: {
      name: allocation.centre.name,
      code: allocation.centre.code,
      address: allocation.centre.address,
    },
    shift: {
      code: allocation.shift.code,
      examDay: allocation.shift.examDay,
      number: allocation.shift.number,
    },
  };
}

export interface CardRunStep {
  done: boolean;
  processed: number;
  generated: number;
  failed: number;
  cursor: string | null;
  total: number;
}

/**
 * One resumable chunk of a bulk admit-card run. The cursor is persisted before
 * the worker acknowledges the job, so a killed worker resumes with no gaps.
 * Card rows are unique per (applicationId, version), so a re-delivered chunk
 * cannot create duplicates.
 */
export async function admitCardRunStep(
  cardRunId: string,
  limit: number,
  correlationId: string,
): Promise<CardRunStep> {
  const cardRun = await prisma.admitCardRun.findUnique({ where: { id: cardRunId } });
  if (cardRun === null) {
    throw notFound('Admit card run not found');
  }
  if (cardRun.status === 'COMPLETED') {
    return {
      done: true,
      processed: 0,
      generated: 0,
      failed: 0,
      cursor: cardRun.cursorApplicationId,
      total: cardRun.total,
    };
  }

  const baseWhere =
    cardRun.runId === null
      ? { status: 'ACTIVE' as const }
      : { status: 'ACTIVE' as const, runId: cardRun.runId };

  const total = await prisma.allocation.count({ where: baseWhere });
  const allocations = await prisma.allocation.findMany({
    where: {
      ...baseWhere,
      ...(cardRun.cursorApplicationId === null
        ? {}
        : { applicationId: { gt: cardRun.cursorApplicationId } }),
    },
    orderBy: { applicationId: 'asc' },
    take: limit,
    select: { applicationId: true },
  });

  let generated = 0;
  let failed = 0;
  for (const allocation of allocations) {
    try {
      const result = await generateAdmitCard(
        allocation.applicationId,
        'ALLOCATION_RUN',
        correlationId,
      );
      if (result.generated) {
        generated += 1;
      }
    } catch {
      failed += 1;
    }
  }

  const cursor = allocations.at(-1)?.applicationId ?? cardRun.cursorApplicationId;
  const done = allocations.length < limit;
  await prisma.admitCardRun.update({
    where: { id: cardRunId },
    data: {
      cursorApplicationId: cursor,
      total,
      generated: { increment: generated },
      status: done ? 'COMPLETED' : 'RUNNING',
      ...(done ? { finishedAt: now() } : {}),
    },
  });

  return {
    done,
    processed: allocations.length,
    generated,
    failed,
    cursor,
    total,
  };
}
