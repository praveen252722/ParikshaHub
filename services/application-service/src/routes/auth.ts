import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asyncHandler, conflict, parse, signToken } from '@parikshahub/service-kit';
import { categorySchema, type AuthUser } from '@parikshahub/shared-types';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { asyncHandler as wrap } from '@parikshahub/service-kit';

const registerSchema = z.object({
  email: z.string().email(),
  mobile: z.string().regex(/^[0-9]{10,15}$/),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  dob: z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid date of birth'),
  gender: z.string().max(30).optional(),
  category: categorySchema,
  isPwd: z.boolean().default(false),
  pwdType: z.string().max(60).optional(),
  scribeRequired: z.boolean().default(false),
});

const loginSchema = z.object({
  // The field is named `email` for compatibility with the existing client, but
  // it accepts either an email address or a staff username (for example `admin`).
  email: z.string().trim().min(1).max(120),
  password: z.string().min(1),
});

export const authRouter = Router();

authRouter.post(
  '/register',
  asyncHandler(async (req, res) => {
    const body = parse(registerSchema, req.body);
    const existing = await prisma.candidate.findFirst({
      where: { OR: [{ email: body.email }, { mobile: body.mobile }] },
      select: { id: true },
    });
    if (existing !== null) {
      throw conflict('An account with this email or mobile already exists');
    }

    const passwordHash = await bcrypt.hash(body.password, 10);
    const candidate = await prisma.candidate.create({
      data: {
        email: body.email,
        mobile: body.mobile,
        passwordHash,
        fullName: body.fullName,
        dob: new Date(body.dob),
        gender: body.gender,
        category: body.category,
        isPwd: body.isPwd,
        pwdType: body.pwdType,
        scribeRequired: body.scribeRequired,
      },
    });

    const token = signToken(
      { sub: candidate.id, role: 'CANDIDATE', name: candidate.fullName },
      env.JWT_SECRET,
    );
    res.status(201).json({
      token,
      candidate: {
        id: candidate.id,
        email: candidate.email,
        mobile: candidate.mobile,
        fullName: candidate.fullName,
        category: candidate.category,
        isPwd: candidate.isPwd,
        scribeRequired: candidate.scribeRequired,
      },
    });
  }),
);

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    const body = parse(loginSchema, req.body);

    const staff = await prisma.user.findFirst({
      where: {
        OR: [{ email: body.email }, { username: body.email }],
      },
    });
    if (staff !== null) {
      const ok = await bcrypt.compare(body.password, staff.passwordHash);
      if (!ok) {
        throw conflict('Invalid email or password');
      }
      const payload: AuthUser = {
        sub: staff.id,
        role: staff.role,
        name: staff.fullName,
        ...(staff.departmentId === null ? {} : { departmentId: staff.departmentId }),
      };
      res.json({ token: signToken(payload, env.JWT_SECRET), user: { ...payload, email: staff.email } });
      return;
    }

    const candidate = await prisma.candidate.findUnique({
      where: { email: body.email },
      include: {
        applications: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true },
        },
      },
    });
    if (candidate === null) {
      throw conflict('Invalid email or password');
    }
    const ok = await bcrypt.compare(body.password, candidate.passwordHash);
    if (!ok) {
      throw conflict('Invalid email or password');
    }

    const latestApplication = candidate.applications[0];
    const payload: AuthUser = {
      sub: candidate.id,
      role: 'CANDIDATE',
      name: candidate.fullName,
      ...(latestApplication === undefined ? {} : { applicationId: latestApplication.id }),
    };
    res.json({
      token: signToken(payload, env.JWT_SECRET),
      user: {
        ...payload,
        email: candidate.email,
        mobile: candidate.mobile,
        category: candidate.category,
        isPwd: candidate.isPwd,
        scribeRequired: candidate.scribeRequired,
      },
    });
  }),
);

authRouter.get(
  '/me',
  wrap(async (req, res) => {
    const header = req.header('authorization') ?? '';
    if (!header.startsWith('Bearer ')) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Missing bearer token' } });
      return;
    }
    const { verifyToken } = await import('@parikshahub/service-kit');
    const user = verifyToken(header.slice(7), env.JWT_SECRET);

    if (user.role === 'CANDIDATE') {
      const candidate = await prisma.candidate.findUnique({
        where: { id: user.sub },
        include: {
          applications: {
            orderBy: { createdAt: 'desc' },
            include: { recruitment: true, payments: { orderBy: { createdAt: 'desc' } } },
          },
        },
      });
      res.json({
        role: user.role,
        candidate: candidate === null
          ? null
          : {
              id: candidate.id,
              email: candidate.email,
              mobile: candidate.mobile,
              fullName: candidate.fullName,
              fatherName: candidate.fatherName,
              address: candidate.address,
              district: candidate.district,
              dob: candidate.dob,
              gender: candidate.gender,
              category: candidate.category,
              isPwd: candidate.isPwd,
              pwdType: candidate.pwdType,
              scribeRequired: candidate.scribeRequired,
              photoKey: candidate.photoKey,
              applications: candidate.applications,
              application: candidate.applications[0] ?? null,
            },
      });
      return;
    }

    const staff = await prisma.user.findUnique({ where: { id: user.sub } });
    res.json({ role: user.role, user: staff });
  }),
);
