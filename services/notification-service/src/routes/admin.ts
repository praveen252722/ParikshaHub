import { Router } from 'express';
import {
  asyncHandler,
  authenticate,
  notFound,
  requireRoles,
} from '@parikshahub/service-kit';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { retryNotification } from '../notifications.js';

export const adminRouter = Router();
adminRouter.use(authenticate(env.JWT_SECRET));
adminRouter.use(requireRoles('ADMIN', 'SUPER_ADMIN'));

adminRouter.get(
  '/notifications',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const channel = typeof req.query.channel === 'string' ? req.query.channel : undefined;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize ?? 50)));
    const where = {
      ...(status === undefined ? {} : { status: status as never }),
      ...(channel === undefined ? {} : { channel: channel as never }),
    };
    const [items, total] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.notification.count({ where }),
    ]);
    res.json({ items, total, page, pageSize });
  }),
);

adminRouter.get(
  '/notifications/stats',
  asyncHandler(async (_req, res) => {
    const [byStatus, byChannel, fanouts, departments, contacts] = await Promise.all([
      prisma.notification.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.notification.groupBy({ by: ['channel'], _count: { _all: true } }),
      prisma.resultFanout.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.departmentDelivery.groupBy({ by: ['status'], _count: { _all: true } }),
      prisma.contact.count(),
    ]);
    res.json({
      notifications: Object.fromEntries(byStatus.map((row) => [row.status, row._count._all])),
      channels: Object.fromEntries(byChannel.map((row) => [row.channel, row._count._all])),
      fanouts: Object.fromEntries(fanouts.map((row) => [row.status, row._count._all])),
      departments: Object.fromEntries(departments.map((row) => [row.status, row._count._all])),
      contacts,
    });
  }),
);

adminRouter.post(
  '/notifications/:notificationId/retry',
  asyncHandler(async (req, res) => {
    const id = req.params.notificationId ?? '';
    const existing = await prisma.notification.findUnique({ where: { id } });
    if (existing === null) {
      throw notFound('Notification not found');
    }
    const reset = await retryNotification(id);
    res.json({ notificationId: id, requeued: reset });
  }),
);

adminRouter.get(
  '/fanouts',
  asyncHandler(async (_req, res) => {
    const fanouts = await prisma.resultFanout.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ fanouts });
  }),
);

adminRouter.get(
  '/departments/deliveries',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const deliveries = await prisma.departmentDelivery.findMany({
      where: status === undefined ? {} : { status: status as never },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    res.json({ deliveries });
  }),
);

adminRouter.post(
  '/departments/deliveries/:deliveryId/retry',
  asyncHandler(async (req, res) => {
    const id = req.params.deliveryId ?? '';
    const existing = await prisma.departmentDelivery.findUnique({ where: { id } });
    if (existing === null) {
      throw notFound('Department delivery not found');
    }
    await prisma.departmentDelivery.updateMany({
      where: { id, status: { in: ['FAILED', 'PENDING'] } },
      data: { status: 'PENDING', nextAttemptAt: null },
    });
    res.json({ deliveryId: id, requeued: true });
  }),
);
