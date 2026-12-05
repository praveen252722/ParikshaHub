import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  asyncHandler,
  authenticate,
  conflict,
  isUniqueViolation,
  notFound,
  parse,
  unauthorized,
} from '@parikshahub/service-kit';
import { fees } from '@parikshahub/shared-types';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { ownedApplication } from '../access.js';
import {
  applyFailedPayment,
  applySuccessfulPayment,
  assertAmountMatches,
  markPaymentPending,
  simulateExamPayment,
  type MockPaymentMethod,
} from '../payments.js';
import { createGatewayPayment } from '../gateway.js';

const initiateSchema = z.object({
  idempotencyKey: z.string().min(8).max(120),
});

const mockPaymentSchema = z.object({
  amountPaise: z.number().int().nonnegative(),
  mobile: z.string().regex(/^[0-9]{10,15}$/, 'Enter a valid mobile number'),
  method: z.enum(['UPI', 'PHONEPE', 'GOOGLE_PAY']),
  idempotencyKey: z.string().min(8).max(120),
});

const callbackSchema = z
  .object({
    paymentId: z.string().uuid().optional(),
    gatewayReference: z.string().min(1).optional(),
    status: z.enum(['SUCCESS', 'FAILED']),
    amountPaise: z.number().int().positive(),
    reason: z.string().max(500).optional(),
  })
  .refine((value) => value.paymentId !== undefined || value.gatewayReference !== undefined, {
    message: 'paymentId or gatewayReference is required',
  });

function verifyWebhookSignature(
  signature: string | undefined,
  gatewayReference: string | undefined,
  paymentId: string | undefined,
  status: string,
  amountPaise: number,
): void {
  const expected = createHmac('sha256', env.GATEWAY_WEBHOOK_SECRET)
    .update(`${gatewayReference ?? paymentId ?? ''}:${status}:${amountPaise}`)
    .digest('hex');

  if (signature === undefined) {
    if (env.NODE_ENV === 'production') {
      throw unauthorized('Missing gateway signature');
    }
    return;
  }
  const provided = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    provided.length !== expectedBuffer.length ||
    !timingSafeEqual(provided, expectedBuffer)
  ) {
    throw unauthorized('Invalid gateway signature');
  }
}

async function findPayment(input: {
  paymentId?: string;
  gatewayReference?: string;
}) {
  if (input.paymentId !== undefined) {
    const byId = await prisma.payment.findUnique({ where: { id: input.paymentId } });
    if (byId !== null) {
      return byId;
    }
  }
  if (input.gatewayReference !== undefined) {
    return prisma.payment.findUnique({ where: { gatewayReference: input.gatewayReference } });
  }
  return null;
}

export const paymentsRouter = Router();
paymentsRouter.use(authenticate(env.JWT_SECRET));

paymentsRouter.post(
  '/applications/:applicationId/payments',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    const body = parse(initiateSchema, req.body);

    if (application.status === 'FEE_WAIVED') {
      res.json({ status: 'WAIVED', amountPaise: 0 });
      return;
    }
    if (application.status === 'FEE_PAID') {
      res.json({ status: 'ALREADY_PAID', amountPaise: application.feePaise });
      return;
    }

    let payment = await prisma.payment.findUnique({
      where: { idempotencyKey: body.idempotencyKey },
    });

    if (payment === null) {
      try {
        payment = await prisma.payment.create({
          data: {
            applicationId: application.id,
            purpose: 'EXAM_FEE',
            amountPaise: fees.examFeePaise,
            idempotencyKey: body.idempotencyKey,
            status: 'INITIATED',
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          payment = await prisma.payment.findUniqueOrThrow({
            where: { idempotencyKey: body.idempotencyKey },
          });
        } else {
          throw error;
        }
      }
    }

    if (payment.status === 'SUCCEEDED') {
      res.json({
        payment: {
          id: payment.id,
          status: payment.status,
          amountPaise: payment.amountPaise,
          gatewayReference: payment.gatewayReference,
        },
        duplicate: true,
      });
      return;
    }

    const gateway = await createGatewayPayment({
      paymentId: payment.id,
      applicationId: application.id,
      amountPaise: payment.amountPaise,
      purpose: payment.purpose,
      callbackUrl: `${env.SELF_BASE_URL}/payments/callback`,
    });

    if (gateway === null) {
      // Timeout or transport failure: keep the payment in a recoverable state.
      await markPaymentPending(payment.id, null, { error: 'gateway-unreachable' });
    } else {
      await markPaymentPending(payment.id, gateway.gatewayReference, gateway);
    }

    const fresh = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    res.status(201).json({
      payment: {
        id: fresh.id,
        status: fresh.status,
        amountPaise: fresh.amountPaise,
        gatewayReference: fresh.gatewayReference,
      },
      note:
        gateway === null
          ? 'Gateway did not answer; reconciliation will resolve this payment.'
          : 'Await gateway callback or query status.',
    });
  }),
);

paymentsRouter.post(
  '/applications/:applicationId/payments/mock',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    const body = parse(mockPaymentSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const result = await simulateExamPayment({
      applicationId: application.id,
      amountPaise: body.amountPaise,
      mobile: body.mobile,
      method: body.method as MockPaymentMethod,
      idempotencyKey: body.idempotencyKey,
      correlationId,
    });
    res.status(result.status === 'SUCCEEDED' && !result.duplicate ? 201 : 200).json(result);
  }),
);

paymentsRouter.get(
  '/applications/:applicationId/payments',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    const payments = await prisma.payment.findMany({
      where: { applicationId: application.id },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ payments });
  }),
);

export const paymentCallbackRouter = Router();

paymentCallbackRouter.post(
  '/payments/callback',
  asyncHandler(async (req, res) => {
    const body = parse(callbackSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;

    verifyWebhookSignature(
      req.header('x-gateway-signature'),
      body.gatewayReference,
      body.paymentId,
      body.status,
      body.amountPaise,
    );

    const payment = await findPayment(body);
    if (payment === null) {
      throw notFound('Payment not found for callback');
    }
    assertAmountMatches(payment, body.amountPaise);

    if (body.gatewayReference !== undefined && payment.gatewayReference === null) {
      try {
        await prisma.payment.updateMany({
          where: { id: payment.id, gatewayReference: null },
          data: { gatewayReference: body.gatewayReference },
        });
      } catch (error) {
        if (!isUniqueViolation(error)) {
          throw error;
        }
      }
    }

    if (body.status === 'SUCCESS') {
      const outcome = await applySuccessfulPayment(payment.id, correlationId);
      res.json({ ok: true, applied: outcome.applied, duplicate: outcome.duplicate });
      return;
    }

    const outcome = await applyFailedPayment(
      payment.id,
      body.reason ?? 'gateway-reported-failure',
      correlationId,
    );
    res.json({ ok: true, applied: outcome.applied, duplicate: outcome.duplicate });
  }),
);

/** Used by the reconciliation worker to resolve an unknown payment. */
export async function reconcilePayment(
  paymentId: string,
  gatewayStatus: 'SUCCESS' | 'FAILED' | 'PENDING',
  correlationId: string,
): Promise<'SUCCEEDED' | 'FAILED' | 'PENDING'> {
  if (gatewayStatus === 'SUCCESS') {
    await applySuccessfulPayment(paymentId, correlationId);
    return 'SUCCEEDED';
  }
  if (gatewayStatus === 'FAILED') {
    await applyFailedPayment(paymentId, 'status-query-failed', correlationId);
    return 'FAILED';
  }
  const updated = await prisma.payment.updateMany({
    where: { id: paymentId, status: 'INITIATED' },
    data: { status: 'PENDING' },
  });
  if (updated.count === 0) {
    throw conflict('Payment is not in a pending state');
  }
  return 'PENDING';
}
