import { Router } from 'express';
import { asyncHandler, authenticateInternal, notFound } from '@parikshahub/service-kit';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { queryGatewayStatus } from '../gateway.js';
import { reconcilePayment } from './payments.js';
import {
  applyFailedPayment,
  applySuccessfulPayment,
  reconcilePendingRefunds,
} from '../payments.js';

export const internalRouter = Router();
// Scope the token check to the internal namespace. The router is mounted at
// `/`, so an unscoped `use` would also reject public and user routes that are
// mounted later.
internalRouter.use('/internal', authenticateInternal(env.INTERNAL_API_TOKEN));

internalRouter.post(
  '/internal/payments/reconcile-pending',
  asyncHandler(async (req, res) => {
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 25)));
    const cutoff = new Date(Date.now() - 30_000);

    const pending = await prisma.payment.findMany({
      where: {
        status: { in: ['INITIATED', 'PENDING'] },
        updatedAt: { lt: cutoff },
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });

    let resolved = 0;
    let unknown = 0;
    for (const payment of pending) {
      if (payment.gatewayReference === null) {
        unknown += 1;
        continue;
      }
      const status = await queryGatewayStatus(payment.gatewayReference);
      if (status === null) {
        unknown += 1;
        continue;
      }
      try {
        await reconcilePayment(payment.id, status.status, correlationId);
        resolved += 1;
      } catch {
        unknown += 1;
      }
    }

    res.json({ scanned: pending.length, resolved, unknown });
  }),
);

internalRouter.post(
  '/internal/refunds/reconcile-pending',
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 25)));
    const result = await reconcilePendingRefunds(limit);
    res.json(result);
  }),
);

internalRouter.post(
  '/internal/payments/:paymentId/reconcile',
  asyncHandler(async (req, res) => {
    const paymentId = req.params.paymentId ?? '';
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    if (payment === null) {
      throw notFound('Payment not found');
    }
    if (payment.status === 'SUCCEEDED') {
      res.json({ status: 'SUCCEEDED', changed: false });
      return;
    }
    if (payment.gatewayReference === null) {
      res.json({ status: 'UNKNOWN', changed: false, reason: 'no gateway reference' });
      return;
    }
    const gatewayStatus = await queryGatewayStatus(payment.gatewayReference);
    if (gatewayStatus === null) {
      res.json({ status: 'UNKNOWN', changed: false, reason: 'gateway unavailable' });
      return;
    }

    if (gatewayStatus.status === 'SUCCESS') {
      const outcome = await applySuccessfulPayment(payment.id, correlationId);
      res.json({ status: 'SUCCEEDED', changed: outcome.applied });
      return;
    }
    if (gatewayStatus.status === 'FAILED') {
      const outcome = await applyFailedPayment(payment.id, 'status-query-failed', correlationId);
      res.json({ status: 'FAILED', changed: outcome.applied });
      return;
    }
    res.json({ status: 'PENDING', changed: false });
  }),
);
