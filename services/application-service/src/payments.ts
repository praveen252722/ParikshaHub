import { randomUUID } from 'node:crypto';
import { conflict, notFound } from '@parikshahub/service-kit';
import type { Payment } from './generated/prisma/index.js';
import { prisma } from './db.js';
import { eventRow } from './events.js';
import { now } from './clock.js';
import { refundGateway } from './gateway.js';
import { feeQuote, type FeeQuote } from './recruitments.js';

/**
 * Payment state transitions live here so callbacks, status queries and the
 * reconciliation worker all use the same guarded logic.
 *
 * Exactly-once effects rely on:
 *  - `gatewayReference` uniqueness
 *  - a conditional UPDATE on status (only one concurrent caller wins)
 *  - the outbox row being written in the same transaction as the status change
 */

export interface PaymentOutcome {
  payment: Payment;
  applied: boolean;
  duplicate: boolean;
}

export async function applySuccessfulPayment(
  paymentId: string,
  correlationId: string,
): Promise<PaymentOutcome> {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      include: { objection: true },
    });
    if (payment === null) {
      throw notFound('Payment not found');
    }
    if (payment.status === 'SUCCEEDED') {
      return { payment, applied: false, duplicate: true };
    }

    const updated = await tx.payment.updateMany({
      where: { id: paymentId, status: { not: 'SUCCEEDED' } },
      data: { status: 'SUCCEEDED' },
    });

    if (updated.count === 0) {
      const current = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      return { payment: current, applied: false, duplicate: true };
    }

    if (payment.purpose === 'EXAM_FEE') {
      await tx.application.updateMany({
        where: {
          id: payment.applicationId,
          status: { in: ['DRAFT', 'FEE_PENDING', 'FEE_WAIVED'] },
        },
        data: { status: 'FEE_PAID' },
      });
      await tx.outboxEvent.create({
        data: eventRow({
          type: 'payment.succeeded',
          aggregateType: 'payment',
          aggregateId: payment.id,
          correlationId,
          payload: {
            paymentId: payment.id,
            applicationId: payment.applicationId,
            purpose: payment.purpose,
            amountPaise: payment.amountPaise,
            gatewayReference: payment.gatewayReference ?? payment.id,
          },
        }),
      });
    } else if (payment.objection !== null) {
      await tx.outboxEvent.create({
        data: eventRow({
          type: 'objection.filed',
          aggregateType: 'objection',
          aggregateId: payment.objection.id,
          correlationId,
          payload: {
            objectionId: payment.objection.id,
            applicationId: payment.applicationId,
            questionId: payment.objection.questionId,
            shiftId: payment.objection.shiftId,
            feePaymentId: payment.id,
          },
        }),
      });
    }

    return { payment, applied: true, duplicate: false };
  });
}

export async function applyFailedPayment(
  paymentId: string,
  reason: string,
  correlationId: string,
): Promise<PaymentOutcome> {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (payment === null) {
      throw notFound('Payment not found');
    }
    if (payment.status === 'SUCCEEDED' || payment.status === 'REFUNDED') {
      // A failure must never downgrade a confirmed success.
      return { payment, applied: false, duplicate: false };
    }

    const updated = await tx.payment.updateMany({
      where: { id: paymentId, status: { in: ['INITIATED', 'PENDING', 'FAILED'] } },
      data: { status: 'FAILED' },
    });
    if (updated.count === 0) {
      const current = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
      return { payment: current, applied: false, duplicate: false };
    }

    await tx.outboxEvent.create({
      data: eventRow({
        type: 'payment.failed',
        aggregateType: 'payment',
        aggregateId: payment.id,
        correlationId,
        payload: {
          paymentId: payment.id,
          applicationId: payment.applicationId,
          purpose: payment.purpose,
          reason,
        },
      }),
    });
    return { payment, applied: true, duplicate: false };
  });
}

export async function markPaymentPending(
  paymentId: string,
  gatewayReference: string | null,
  gatewayPayload: unknown,
): Promise<void> {
  await prisma.payment.updateMany({
    where: { id: paymentId, status: 'INITIATED' },
    data: {
      status: 'PENDING',
      ...(gatewayReference === null ? {} : { gatewayReference }),
      ...(gatewayPayload === undefined
        ? {}
        : { gatewayPayload: JSON.parse(JSON.stringify(gatewayPayload)) }),
    },
  });
}

export function assertAmountMatches(payment: Payment, amountPaise: number): void {
  if (payment.amountPaise !== amountPaise) {
    throw conflict(
      `Amount mismatch: expected ${payment.amountPaise}, received ${amountPaise}`,
    );
  }
}

export function paymentTimestamp(): Date {
  return now();
}

export type MockPaymentMethod = 'UPI' | 'PHONEPE' | 'GOOGLE_PAY';

export type MockPaymentResult =
  | {
      status: 'WAIVED';
      applicationId: string;
      amountPaise: 0;
      fee: FeeQuote;
      simulated: true;
      message: string;
    }
  | {
      status: 'SUCCEEDED';
      payment: Payment;
      duplicate: boolean;
      fee: FeeQuote;
      simulated: true;
      transactionReference: string;
    };

/**
 * Demo payment path used by the application form. No gateway is called and no
 * money moves. The application row is locked so two concurrent submissions
 * cannot create two successful exam-fee payments. The client sends an
 * idempotency key, but a different key cannot create a second success either.
 */
export async function simulateExamPayment(input: {
  applicationId: string;
  amountPaise: number;
  mobile: string;
  method: MockPaymentMethod;
  idempotencyKey: string;
  correlationId: string;
}): Promise<MockPaymentResult> {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Application" WHERE id = ${input.applicationId} FOR UPDATE`;

    const application = await tx.application.findUnique({
      where: { id: input.applicationId },
      include: { candidate: true, recruitment: true },
    });
    if (application === null) {
      throw notFound('Application not found');
    }
    if (application.recruitment === null) {
      throw conflict('This application is not linked to a recruitment fee configuration');
    }

    const quote = feeQuote(application.recruitment, application.candidate, {
      waiverApproved: application.waiverApproved,
    });

    if (quote.payablePaise === 0 || application.status === 'FEE_WAIVED') {
      await tx.application.update({
        where: { id: application.id },
        data: { status: 'FEE_WAIVED', feePaise: 0, waiverApproved: true },
      });
      return {
        status: 'WAIVED',
        applicationId: application.id,
        amountPaise: 0,
        fee: quote,
        simulated: true,
        message: 'Fee waived. No payment is required.',
      };
    }

    const existingForKey = await tx.payment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existingForKey !== null) {
      if (existingForKey.applicationId !== application.id) {
        throw conflict('This idempotency key belongs to another application');
      }
      return {
        status: 'SUCCEEDED',
        payment: existingForKey,
        duplicate: true,
        fee: quote,
        simulated: true,
        transactionReference:
          existingForKey.gatewayReference ?? existingForKey.id,
      };
    }

    const existingSuccess = await tx.payment.findFirst({
      where: {
        applicationId: application.id,
        purpose: 'EXAM_FEE',
        status: 'SUCCEEDED',
      },
      orderBy: { createdAt: 'desc' },
    });
    if (existingSuccess !== null) {
      return {
        status: 'SUCCEEDED',
        payment: existingSuccess,
        duplicate: true,
        fee: quote,
        simulated: true,
        transactionReference:
          existingSuccess.gatewayReference ?? existingSuccess.id,
      };
    }

    if (input.amountPaise !== quote.payablePaise) {
      throw conflict(
        `Payment amount mismatch: expected ${quote.payablePaise}, received ${input.amountPaise}`,
      );
    }

    const payment = await tx.payment.create({
      data: {
        applicationId: application.id,
        purpose: 'EXAM_FEE',
        amountPaise: quote.payablePaise,
        status: 'SUCCEEDED',
        gatewayReference: `MOCK-${randomUUID()}`,
        idempotencyKey: input.idempotencyKey,
        method: input.method,
        payerMobile: input.mobile,
        simulated: true,
        gatewayPayload: {
          simulated: true,
          method: input.method,
          mobile: input.mobile,
          amountPaise: quote.payablePaise,
          note: 'ParikshaHub demo payment. No money was debited.',
        },
      },
    });

    await tx.application.update({
      where: { id: application.id },
      data: {
        status: 'FEE_PAID',
        feePaise: quote.payablePaise,
        waiverApproved: false,
      },
    });

    await tx.outboxEvent.create({
      data: eventRow({
        type: 'payment.succeeded',
        aggregateType: 'payment',
        aggregateId: payment.id,
        correlationId: input.correlationId,
        payload: {
          paymentId: payment.id,
          applicationId: application.id,
          purpose: payment.purpose,
          amountPaise: payment.amountPaise,
          gatewayReference: payment.gatewayReference ?? payment.id,
        },
      }),
    });

    return {
      status: 'SUCCEEDED',
      payment,
      duplicate: false,
      fee: quote,
      simulated: true,
      transactionReference: payment.gatewayReference ?? payment.id,
    };
  });
}

export interface RefundReconcileResult {
  scanned: number;
  completed: number;
  failed: number;
  skipped: number;
}

/**
 * Refunds that were created but whose gateway call failed are retried here.
 * The gateway deduplicates by `(gatewayReference, amountPaise)`, and the
 * `Refund` row is unique per objection, so a retry can never produce a second
 * refund. This closes the "upheld but gateway was down" gap without making the
 * decision endpoint depend on the gateway being available.
 */
export async function reconcilePendingRefunds(
  limit = 25,
): Promise<RefundReconcileResult> {
  const pending = await prisma.refund.findMany({
    where: { status: { in: ['PENDING_GATEWAY', 'FAILED'] } },
    orderBy: { createdAt: 'asc' },
    take: limit,
    include: {
      payment: true,
      objection: { include: { feePayment: true } },
    },
  });

  let completed = 0;
  let failed = 0;
  let skipped = 0;
  for (const refund of pending) {
    const gatewayReference =
      refund.payment?.gatewayReference ??
      refund.objection.feePayment?.gatewayReference ??
      null;
    if (gatewayReference === null) {
      skipped += 1;
      continue;
    }
    const result = await refundGateway({
      gatewayReference,
      amountPaise: refund.amountPaise,
      reason: `Objection refund retry: ${refund.objectionId}`,
    });
    if (result?.status === 'REFUNDED') {
      await prisma.refund.update({
        where: { id: refund.id },
        data: { status: 'COMPLETED', completedAt: now() },
      });
      completed += 1;
    } else {
      await prisma.refund.update({
        where: { id: refund.id },
        data: { status: 'FAILED' },
      });
      failed += 1;
    }
  }
  return { scanned: pending.length, completed, failed, skipped };
}
