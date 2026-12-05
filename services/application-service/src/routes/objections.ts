import { Router } from 'express';
import { z } from 'zod';
import {
  asyncHandler,
  authenticate,
  authUser,
  conflict,
  isUniqueViolation,
  notFound,
  parse,
  requireRoles,
} from '@parikshahub/service-kit';
import { fees } from '@parikshahub/shared-types';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { ownedApplication } from '../access.js';
import { eventRow } from '../events.js';
import { createGatewayPayment, refundGateway } from '../gateway.js';
import { markPaymentPending } from '../payments.js';
import { now } from '../clock.js';

const fileSchema = z.object({
  questionId: z.string().min(1).max(60),
  shiftId: z.string().min(1).max(60),
  reason: z.string().min(10).max(2000),
});

const decisionSchema = z.object({
  decision: z.enum(['UPHELD', 'REJECTED']),
  reason: z.string().min(3).max(2000),
});

export const objectionsRouter = Router();
objectionsRouter.use(authenticate(env.JWT_SECRET));

objectionsRouter.post(
  '/applications/:applicationId/objections',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    const body = parse(fileSchema, req.body);

    if (application.status !== 'FEE_PAID' && application.status !== 'FEE_WAIVED') {
      throw conflict('The examination fee must be resolved before filing an objection');
    }

    const existing = await prisma.objection.findUnique({
      where: {
        applicationId_questionId_shiftId: {
          applicationId: application.id,
          questionId: body.questionId,
          shiftId: body.shiftId,
        },
      },
      include: { feePayment: true, refund: true },
    });
    if (existing !== null) {
      res.json({ objection: existing, duplicate: true });
      return;
    }

    let objection;
    try {
      objection = await prisma.$transaction(async (tx) => {
        const created = await tx.objection.create({
          data: {
            applicationId: application.id,
            questionId: body.questionId,
            shiftId: body.shiftId,
            reason: body.reason,
          },
        });
        const payment = await tx.payment.create({
          data: {
            applicationId: application.id,
            purpose: 'OBJECTION_FEE',
            amountPaise: fees.objectionFeePaise,
            idempotencyKey: `objection:${created.id}`,
            status: 'INITIATED',
          },
        });
        return tx.objection.update({
          where: { id: created.id },
          data: { feePaymentId: payment.id },
          include: { feePayment: true },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await prisma.objection.findUniqueOrThrow({
          where: {
            applicationId_questionId_shiftId: {
              applicationId: application.id,
              questionId: body.questionId,
              shiftId: body.shiftId,
            },
          },
          include: { feePayment: true, refund: true },
        });
        res.json({ objection: raced, duplicate: true });
        return;
      }
      throw error;
    }

    if (objection.feePayment !== null && objection.feePayment !== undefined) {
      const gateway = await createGatewayPayment({
        paymentId: objection.feePayment.id,
        applicationId: application.id,
        amountPaise: objection.feePayment.amountPaise,
        purpose: 'OBJECTION_FEE',
        callbackUrl: `${env.SELF_BASE_URL}/payments/callback`,
      });
      await markPaymentPending(
        objection.feePayment.id,
        gateway?.gatewayReference ?? null,
        gateway ?? { error: 'gateway-unreachable' },
      );
    }

    const fresh = await prisma.objection.findUniqueOrThrow({
      where: { id: objection.id },
      include: { feePayment: true, refund: true },
    });
    res.status(201).json({ objection: fresh, duplicate: false });
  }),
);

objectionsRouter.get(
  '/applications/:applicationId/objections',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    const objections = await prisma.objection.findMany({
      where: { applicationId: application.id },
      include: { feePayment: true, refund: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ objections });
  }),
);

objectionsRouter.post(
  '/objections/:objectionId/decision',
  requireRoles('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    const body = parse(decisionSchema, req.body);
    const objectionId = req.params.objectionId ?? '';
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;

    const result = await prisma.$transaction(async (tx) => {
      const objection = await tx.objection.findUnique({
        where: { id: objectionId },
        include: { feePayment: true, refund: true },
      });
      if (objection === null) {
        throw notFound('Objection not found');
      }

      if (objection.refund !== null) {
        return { objection, refund: objection.refund, applied: false };
      }

      if (body.decision === 'REJECTED') {
        if (objection.status === 'REJECTED') {
          return { objection, refund: null, applied: false };
        }
        if (objection.status === 'UPHELD' || objection.status === 'REFUNDED') {
          throw conflict('An upheld objection cannot be rejected');
        }
        const updated = await tx.objection.updateMany({
          where: { id: objectionId, status: 'SUBMITTED' },
          data: {
            status: 'REJECTED',
            decisionReason: body.reason,
            decidedAt: now(),
          },
        });
        if (updated.count === 0) {
          const current = await tx.objection.findUniqueOrThrow({ where: { id: objectionId } });
          return { objection: current, refund: null, applied: false };
        }
        await tx.auditLog.create({
          data: {
            actorId: null,
            actorRole: user.role,
            action: 'objection.rejected',
            entityType: 'objection',
            entityId: objectionId,
            metadata: { reason: body.reason },
            correlationId,
          },
        });
        const current = await tx.objection.findUniqueOrThrow({ where: { id: objectionId } });
        return { objection: current, refund: null, applied: true };
      }

      // UPHOLD: the conditional update serialises concurrent decisions.
      const updated = await tx.objection.updateMany({
        where: { id: objectionId, status: 'SUBMITTED' },
        data: {
          status: 'REFUNDED',
          decisionReason: body.reason,
          decidedAt: now(),
        },
      });
      if (updated.count === 0) {
        const current = await tx.objection.findUniqueOrThrow({
          where: { id: objectionId },
          include: { refund: true },
        });
        return { objection: current, refund: current.refund, applied: false };
      }

      const refund = await tx.refund.create({
        data: {
          objectionId,
          paymentId: objection.feePaymentId,
          amountPaise: objection.feePayment?.amountPaise ?? fees.objectionFeePaise,
          status: 'PENDING_GATEWAY',
        },
      });
      await tx.outboxEvent.create({
        data: eventRow({
          type: 'objection.upheld',
          aggregateType: 'objection',
          aggregateId: objectionId,
          correlationId,
          payload: {
            objectionId,
            applicationId: objection.applicationId,
            questionId: objection.questionId,
            shiftId: objection.shiftId,
            refundId: refund.id,
            amountPaise: refund.amountPaise,
          },
        }),
      });
      await tx.auditLog.create({
        data: {
          actorId: null,
          actorRole: user.role,
          action: 'objection.upheld',
          entityType: 'objection',
          entityId: objectionId,
          metadata: { reason: body.reason, refundId: refund.id },
          correlationId,
        },
      });
      const current = await tx.objection.findUniqueOrThrow({
        where: { id: objectionId },
        include: { refund: true, feePayment: true },
      });
      return { objection: current, refund, applied: true };
    });

    if (result.refund !== null && result.refund.status === 'PENDING_GATEWAY') {
      const fresh = await prisma.objection.findUniqueOrThrow({
        where: { id: objectionId },
        include: { feePayment: true, refund: true },
      });
      const gatewayReference = fresh.feePayment?.gatewayReference;
      if (gatewayReference !== null && gatewayReference !== undefined) {
        const refundResult = await refundGateway({
          gatewayReference,
          amountPaise: result.refund.amountPaise,
          reason: `Objection upheld: ${objectionId}`,
        });
        await prisma.refund.update({
          where: { id: result.refund.id },
          data: {
            status: refundResult?.status === 'REFUNDED' ? 'COMPLETED' : 'FAILED',
            ...(refundResult?.status === 'REFUNDED' ? { completedAt: now() } : {}),
          },
        });
      }
      res.json({ objection: fresh, refund: result.refund, applied: result.applied });
      return;
    }

    res.json(result);
  }),
);

objectionsRouter.get(
  '/admin/objections',
  requireRoles('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 25)));
    const where = status === undefined ? {} : { status: status as never };
    const [items, total] = await Promise.all([
      prisma.objection.findMany({
        where,
        include: { feePayment: true, refund: true, application: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.objection.count({ where }),
    ]);
    res.json({ items, total, page, pageSize });
  }),
);

objectionsRouter.get(
  '/admin/refunds',
  requireRoles('ADMIN', 'SUPER_ADMIN'),
  asyncHandler(async (_req, res) => {
    const refunds = await prisma.refund.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { objection: true },
    });
    res.json({ refunds });
  }),
);
