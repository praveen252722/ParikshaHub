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
import { categorySchema } from '@parikshahub/shared-types';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { publicRecruitment } from '../recruitments.js';
import { reconcilePendingRefunds } from '../payments.js';

export const adminRouter = Router();
adminRouter.use(authenticate(env.JWT_SECRET));
adminRouter.use(requireRoles('ADMIN', 'SUPER_ADMIN'));

const recruitmentInputSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    notificationNumber: z.string().trim().min(2).max(60),
    department: z.string().trim().min(2).max(120),
    totalVacancies: z.coerce.number().int().min(0).max(10_000_000),
    applicationStartAt: z.coerce.date(),
    applicationEndAt: z.coerce.date(),
    examDate: z.coerce.date(),
    description: z.string().trim().max(4000).nullish(),
    postId: z.string().trim().max(60).nullish(),
    feePaise: z.coerce.number().int().min(0).max(10_000_000).default(50000),
    waiverCategories: z.array(categorySchema).default([]),
    waiverForPwd: z.boolean().default(true),
    acceptingApplications: z.boolean().default(true),
  })
  .refine(
    (value) => value.applicationStartAt.getTime() < value.applicationEndAt.getTime(),
    {
      message: 'Application start date must be before the closing date',
      path: ['applicationEndAt'],
    },
  );

type RecruitmentInput = z.infer<typeof recruitmentInputSchema>;

function recruitmentData(input: RecruitmentInput) {
  return {
    title: input.title,
    notificationNumber: input.notificationNumber,
    department: input.department,
    totalVacancies: input.totalVacancies,
    applicationStartAt: input.applicationStartAt,
    applicationEndAt: input.applicationEndAt,
    examDate: input.examDate,
    description: input.description?.trim() || null,
    postId: input.postId?.trim() || null,
    feePaise: input.feePaise,
    waiverCategories: input.waiverCategories,
    waiverForPwd: input.waiverForPwd,
    acceptingApplications: input.acceptingApplications,
  };
}

adminRouter.get(
  '/admin/recruitments',
  asyncHandler(async (_req, res) => {
    const items = await prisma.recruitmentNotification.findMany({
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
    });
    const at = new Date();
    res.json({ items: items.map((item) => publicRecruitment(item, at)) });
  }),
);

adminRouter.post(
  '/admin/recruitments',
  asyncHandler(async (req, res) => {
    const input = parse(recruitmentInputSchema, req.body);
    try {
      const created = await prisma.recruitmentNotification.create({
        data: { ...recruitmentData(input), status: 'DRAFT' },
      });
      res.status(201).json({ recruitment: publicRecruitment(created) });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('A notification with this number already exists');
      }
      throw error;
    }
  }),
);

adminRouter.put(
  '/admin/recruitments/:recruitmentId',
  asyncHandler(async (req, res) => {
    const input = parse(recruitmentInputSchema, req.body);
    const recruitmentId = req.params.recruitmentId ?? '';
    const existing = await prisma.recruitmentNotification.findUnique({
      where: { id: recruitmentId },
    });
    if (existing === null) {
      throw notFound('Recruitment notification not found');
    }

    try {
      const updated = await prisma.recruitmentNotification.update({
        where: { id: recruitmentId },
        data: recruitmentData(input),
      });
      res.json({ recruitment: publicRecruitment(updated) });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('A notification with this number already exists');
      }
      throw error;
    }
  }),
);

adminRouter.post(
  '/admin/recruitments/:recruitmentId/publish',
  asyncHandler(async (req, res) => {
    const recruitmentId = req.params.recruitmentId ?? '';
    const existing = await prisma.recruitmentNotification.findUnique({
      where: { id: recruitmentId },
    });
    if (existing === null) {
      throw notFound('Recruitment notification not found');
    }

    const updated = await prisma.recruitmentNotification.update({
      where: { id: recruitmentId },
      data: {
        status: 'PUBLISHED',
        publishedAt: existing.publishedAt ?? new Date(),
      },
    });
    res.json({ recruitment: publicRecruitment(updated) });
  }),
);

adminRouter.post(
  '/admin/refunds/reconcile',
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 25)));
    res.json(await reconcilePendingRefunds(limit));
  }),
);

adminRouter.get(
  '/admin/stats',
  asyncHandler(async (_req, res) => {
    const [candidates, applicationGroups, paymentGroups, objectionGroups, revenue] =
      await Promise.all([
        prisma.candidate.count(),
        prisma.application.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.payment.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.objection.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.payment.aggregate({
          where: { status: 'SUCCEEDED', purpose: 'EXAM_FEE' },
          _sum: { amountPaise: true },
          _count: { _all: true },
        }),
      ]);

    res.json({
      candidates,
      applications: Object.fromEntries(
        applicationGroups.map((group) => [group.status, group._count._all]),
      ),
      payments: Object.fromEntries(
        paymentGroups.map((group) => [group.status, group._count._all]),
      ),
      objections: Object.fromEntries(
        objectionGroups.map((group) => [group.status, group._count._all]),
      ),
      revenue: {
        examFeePaise: revenue._sum.amountPaise ?? 0,
        successfulExamPayments: revenue._count._all,
      },
    });
  }),
);

adminRouter.get(
  '/admin/applications',
  asyncHandler(async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 25)));
    const where = status === undefined ? {} : { status: status as never };

    const [items, total] = await Promise.all([
      prisma.application.findMany({
        where,
        include: {
          candidate: {
            select: {
              id: true,
              fullName: true,
              email: true,
              mobile: true,
              category: true,
              isPwd: true,
              photoKey: true,
            },
          },
          payments: { select: { id: true, status: true, amountPaise: true, purpose: true } },
          objections: { select: { id: true, status: true, questionId: true } },
        },
        orderBy: { submittedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.application.count({ where }),
    ]);
    res.json({ items, total, page, pageSize });
  }),
);

adminRouter.post(
  '/admin/waivers/:applicationId',
  asyncHandler(async (req, res) => {
    const body = parse(z.object({ approved: z.boolean() }), req.body);
    const user = authUser(req);
    const applicationId = req.params.applicationId ?? '';
    const application = await prisma.application.findUnique({ where: { id: applicationId } });
    if (application === null) {
      throw notFound('Application not found');
    }

    const updated = await prisma.application.update({
      where: { id: applicationId },
      data: {
        waiverApproved: body.approved,
        ...(body.approved && application.status === 'FEE_PENDING'
          ? { status: 'FEE_WAIVED', feePaise: 0 }
          : {}),
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: null,
        actorRole: user.role,
        action: body.approved ? 'waiver.approved' : 'waiver.revoked',
        entityType: 'application',
        entityId: applicationId,
      },
    });
    res.json({ application: updated });
  }),
);
