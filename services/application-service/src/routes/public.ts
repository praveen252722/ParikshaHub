import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, notFound, parse } from '@parikshahub/service-kit';
import { prisma } from '../db.js';
import { Prisma } from '../generated/prisma/index.js';
import { publicRecruitment } from '../recruitments.js';

const listQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/**
 * Public recruitment feed. Only PUBLISHED rows are exposed; draft and
 * unpublished notifications stay behind the admin API.
 */
export const publicRouter = Router();

publicRouter.get(
  '/recruitments',
  asyncHandler(async (req, res) => {
    const query = parse(listQuerySchema, req.query);
    const search = query.search ?? '';
    const where: Prisma.RecruitmentNotificationWhereInput = { status: 'PUBLISHED' };

    if (search.length > 0) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { department: { contains: search, mode: 'insensitive' } },
        { notificationNumber: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.recruitmentNotification.findMany({
        where,
        orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
        take: query.limit,
      }),
      prisma.recruitmentNotification.count({ where }),
    ]);

    const at = new Date();
    res.json({
      items: items.map((item) => publicRecruitment(item, at)),
      total,
      search: search.length === 0 ? null : search,
    });
  }),
);

publicRouter.get(
  '/recruitments/:recruitmentId',
  asyncHandler(async (req, res) => {
    const item = await prisma.recruitmentNotification.findFirst({
      where: {
        id: req.params.recruitmentId ?? '',
        status: 'PUBLISHED',
      },
    });
    if (item === null) {
      throw notFound('Recruitment notification not found');
    }
    res.json({ recruitment: publicRecruitment(item) });
  }),
);
