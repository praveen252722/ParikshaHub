import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  asyncHandler,
  authenticate,
  authUser,
  conflict,
  forbidden,
  isUniqueViolation,
  notFound,
  parse,
} from '@parikshahub/service-kit';
import {
  categorySchema,
  fees,
  isFeeWaived,
  type Category,
} from '@parikshahub/shared-types';
import { prisma } from '../db.js';
import { env } from '../env.js';
import { assertCandidate, ownedApplication } from '../access.js';
import { eventRow } from '../events.js';
import {
  presignPhotoDownload,
  presignPhotoUpload,
  validatePhotoObject,
} from '../storage.js';
import { now } from '../clock.js';
import {
  feeQuote,
  publicRecruitment,
  recruitmentWindow,
} from '../recruitments.js';

const districtPreferencesSchema = z
  .tuple([z.string().min(1), z.string().min(1), z.string().min(1)])
  .refine((values) => new Set(values).size === 3, {
    message: 'Choose three different district preferences',
  });

const legacyCreateSchema = z.object({
  postId: z.string().min(1).max(60),
  districtPreferences: z.tuple([
    z.string().min(1),
    z.string().min(1),
    z.string().min(1),
  ]),
});

const detailedFields = {
  mobile: z.string().regex(/^[0-9]{10,15}$/, 'Enter a valid mobile number'),
  fatherName: z.string().trim().min(2).max(120),
  address: z.string().trim().min(5).max(500),
  district: z.string().trim().min(1).max(120),
  dob: z.string().refine((value) => !Number.isNaN(Date.parse(value)), 'Invalid date of birth'),
  gender: z.string().trim().min(1).max(30),
  category: categorySchema,
  isPwd: z.boolean().default(false),
  pwdType: z.string().trim().max(60).optional(),
  scribeRequired: z.boolean().default(false),
  educationalQualification: z.string().trim().min(1).max(120),
  groundFloorRequired: z.boolean().default(false),
  districtPreferences: districtPreferencesSchema,
  photoKey: z.string().min(1).max(512).optional(),
};

const detailedCreateSchema = z.object({
  recruitmentId: z.string().uuid(),
  ...detailedFields,
});

const detailedUpdateSchema = z.object(detailedFields);

const submitSchema = z.object({
  strict: z.boolean().optional(),
});

const photoSchema = z.object({
  photoKey: z.string().min(1).max(512),
});

const presignSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
});

const presignDownloadSchema = z.object({
  key: z.string().min(1).max(512),
});

type DetailedFields = z.infer<typeof detailedUpdateSchema>;

type ApplicationPrefs = {
  districtPreference1: string;
  districtPreference2: string;
  districtPreference3: string;
};

function applicationView<T extends ApplicationPrefs>(application: T) {
  const {
    districtPreference1,
    districtPreference2,
    districtPreference3,
    ...rest
  } = application;
  return {
    ...rest,
    districtPreferences: [
      districtPreference1,
      districtPreference2,
      districtPreference3,
    ] as [string, string, string],
  };
}

function candidateView(candidate: {
  id: string;
  email: string;
  mobile: string;
  fullName: string;
  fatherName: string | null;
  address: string | null;
  district: string | null;
  dob: Date;
  gender: string | null;
  category: Category;
  isPwd: boolean;
  pwdType: string | null;
  scribeRequired: boolean;
  photoKey: string | null;
}) {
  return {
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
  };
}

export const applicationsRouter = Router();
applicationsRouter.use(authenticate(env.JWT_SECRET));

function applicationNumber(): string {
  return `PSB-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

function submittedPayload(
  application: {
    id: string;
    candidateId: string;
    applicationNumber: string;
    postId: string;
    fatherName: string | null;
    address: string | null;
    district: string | null;
    educationalQualification: string | null;
    groundFloorRequired: boolean;
    photoKey: string | null;
    recruitmentId: string | null;
    districtPreference1: string;
    districtPreference2: string;
    districtPreference3: string;
    feePaise: number;
    submittedAt: Date | null;
    recruitment?: {
      title: string;
      notificationNumber: string;
      department: string;
    } | null;
  },
  candidate: {
    fullName: string;
    fatherName: string | null;
    address: string | null;
    district: string | null;
    dob: Date;
    mobile: string;
    photoKey: string | null;
    category: Category;
    isPwd: boolean;
    pwdType: string | null;
    scribeRequired: boolean;
  },
  feeStatus: 'PAID' | 'WAIVED' | 'PENDING',
) {
  return {
    applicationId: application.id,
    candidateId: application.candidateId,
    applicationNumber: application.applicationNumber,
    postId: application.postId,
    submittedAt: (application.submittedAt ?? now()).toISOString(),
    fullName: candidate.fullName,
    fatherName: application.fatherName ?? candidate.fatherName,
    address: application.address ?? candidate.address,
    residentialDistrict: application.district ?? candidate.district,
    educationalQualification: application.educationalQualification,
    groundFloorRequired: application.groundFloorRequired,
    dob: candidate.dob.toISOString().slice(0, 10),
    mobile: candidate.mobile,
    photoKey: application.photoKey ?? candidate.photoKey,
    category: candidate.category,
    isPwd: candidate.isPwd,
    pwdType: candidate.pwdType,
    scribeRequired: candidate.scribeRequired,
    recruitmentId: application.recruitmentId,
    recruitmentTitle: application.recruitment?.title ?? null,
    notificationNumber: application.recruitment?.notificationNumber ?? null,
    department: application.recruitment?.department ?? null,
    districtPreferences: [
      application.districtPreference1,
      application.districtPreference2,
      application.districtPreference3,
    ] as [string, string, string],
    feePaise: application.feePaise,
    feeStatus,
  };
}

async function loadPublishedRecruitment(recruitmentId: string) {
  const recruitment = await prisma.recruitmentNotification.findFirst({
    where: { id: recruitmentId, status: 'PUBLISHED' },
  });
  if (recruitment === null) {
    throw notFound('Recruitment notification not found');
  }
  return recruitment;
}

function assertAccepting(recruitment: Awaited<ReturnType<typeof loadPublishedRecruitment>>): void {
  const window = recruitmentWindow(recruitment);
  if (!window.isAcceptingApplications) {
    if (window.applicationStatus === 'UPCOMING') {
      throw conflict('Applications for this recruitment have not opened yet');
    }
    throw conflict('Applications are closed for this recruitment');
  }
}

async function updateCandidateProfile(candidateId: string, body: DetailedFields) {
  try {
    return await prisma.candidate.update({
      where: { id: candidateId },
      data: {
        mobile: body.mobile,
        fatherName: body.fatherName,
        address: body.address,
        district: body.district,
        dob: new Date(body.dob),
        gender: body.gender,
        category: body.category,
        isPwd: body.isPwd,
        pwdType: body.pwdType ?? null,
        scribeRequired: body.scribeRequired,
        ...(body.photoKey === undefined ? {} : { photoKey: body.photoKey }),
      },
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict('This mobile number is already registered to another candidate');
    }
    throw error;
  }
}

function detailedApplicationData(
  body: DetailedFields,
  recruitment: Awaited<ReturnType<typeof loadPublishedRecruitment>>,
  quote: ReturnType<typeof feeQuote>,
) {
  return {
    recruitmentId: recruitment.id,
    postId: recruitment.postId ?? recruitment.notificationNumber,
    fatherName: body.fatherName,
    address: body.address,
    district: body.district,
    educationalQualification: body.educationalQualification,
    groundFloorRequired: body.groundFloorRequired,
    photoKey: body.photoKey,
    districtPreference1: body.districtPreferences[0],
    districtPreference2: body.districtPreferences[1],
    districtPreference3: body.districtPreferences[2],
    feePaise: quote.examFeePaise,
    waiverApproved: quote.waived,
  };
}

applicationsRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const candidateId = assertCandidate(req);
    const items = await prisma.application.findMany({
      where: { candidateId },
      orderBy: { createdAt: 'desc' },
      include: {
        recruitment: true,
        payments: { orderBy: { createdAt: 'desc' } },
      },
    });
    res.json({ items: items.map((item) => applicationView(item)), count: items.length });
  }),
);

applicationsRouter.get(
  '/context/:recruitmentId',
  asyncHandler(async (req, res) => {
    const candidateId = assertCandidate(req);
    const recruitment = await loadPublishedRecruitment(req.params.recruitmentId ?? '');
    const candidate = await prisma.candidate.findUnique({ where: { id: candidateId } });
    if (candidate === null) {
      throw notFound('Candidate account not found');
    }
    const application = await prisma.application.findFirst({
      where: { candidateId, recruitmentId: recruitment.id },
      include: {
        recruitment: true,
        payments: { orderBy: { createdAt: 'desc' } },
      },
    });
    const quote = feeQuote(recruitment, candidate, {
      waiverApproved: application?.waiverApproved,
    });
    res.json({
      recruitment: publicRecruitment(recruitment),
      window: recruitmentWindow(recruitment),
      candidate: candidateView(candidate),
      application: application === null ? null : applicationView(application),
      fee: quote,
    });
  }),
);

applicationsRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const candidateId = assertCandidate(req);

    if (typeof req.body?.recruitmentId === 'string') {
      const body = parse(detailedCreateSchema, req.body);
      const recruitment = await loadPublishedRecruitment(body.recruitmentId);
      assertAccepting(recruitment);

      const existing = await prisma.application.findFirst({
        where: { candidateId, recruitmentId: recruitment.id },
        include: {
          candidate: true,
          recruitment: true,
          payments: { orderBy: { createdAt: 'desc' } },
        },
      });
      if (existing !== null && existing.submittedAt !== null) {
        res.json({
          application: applicationView(existing),
          created: false,
          alreadySubmitted: true,
          fee: feeQuote(recruitment, existing.candidate, {
            waiverApproved: existing.waiverApproved,
          }),
        });
        return;
      }

      if (body.photoKey !== undefined) {
        await validatePhotoObject(candidateId, body.photoKey);
      }
      const candidate = await updateCandidateProfile(candidateId, body);
      const quote = feeQuote(recruitment, candidate);
      const data = detailedApplicationData(body, recruitment, quote);
      const photoKey = body.photoKey ?? candidate.photoKey;

      let created = false;
      let application;
      if (existing === null) {
        created = true;
        try {
          application = await prisma.application.create({
            data: {
              candidateId,
              applicationNumber: applicationNumber(),
              status: 'DRAFT',
              ...data,
              photoKey,
            },
            include: { recruitment: true, payments: true },
          });
        } catch (error) {
          if (!isUniqueViolation(error)) {
            throw error;
          }
          const raced = await prisma.application.findFirst({
            where: { candidateId, postId: data.postId },
            include: {
              candidate: true,
              recruitment: true,
              payments: { orderBy: { createdAt: 'desc' } },
            },
          });
          if (raced === null) {
            throw error;
          }
          if (raced.submittedAt !== null) {
            res.json({
              application: applicationView(raced),
              created: false,
              alreadySubmitted: true,
              fee: feeQuote(recruitment, raced.candidate, {
                waiverApproved: raced.waiverApproved,
              }),
            });
            return;
          }
          application = await prisma.application.update({
            where: { id: raced.id },
            data: { ...data, photoKey },
            include: { recruitment: true, payments: true },
          });
          created = false;
        }
      } else {
        application = await prisma.application.update({
          where: { id: existing.id },
          data: { ...data, photoKey },
          include: { recruitment: true, payments: true },
        });
      }

      res.status(created ? 201 : 200).json({
        application: applicationView(application),
        created,
        fee: quote,
      });
      return;
    }

    // Legacy application creation kept for the original assessment flows.
    const body = parse(legacyCreateSchema, req.body);
    const existing = await prisma.application.findFirst({
      where: { candidateId },
      orderBy: { createdAt: 'desc' },
    });
    if (existing !== null) {
      res.json({ application: applicationView(existing), created: false });
      return;
    }

    try {
      const application = await prisma.application.create({
        data: {
          candidateId,
          applicationNumber: applicationNumber(),
          postId: body.postId,
          districtPreference1: body.districtPreferences[0],
          districtPreference2: body.districtPreferences[1],
          districtPreference3: body.districtPreferences[2],
        },
      });
      res.status(201).json({ application: applicationView(application), created: true });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const raced = await prisma.application.findFirst({
          where: { candidateId },
          orderBy: { createdAt: 'desc' },
        });
        res.json({ application: raced === null ? null : applicationView(raced), created: false });
        return;
      }
      throw error;
    }
  }),
);

applicationsRouter.put(
  '/:applicationId',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    if (application.submittedAt !== null) {
      throw conflict('Submitted applications cannot be edited');
    }
    if (application.recruitmentId === null) {
      throw conflict('This application is not linked to a recruitment notification');
    }
    const recruitment = await prisma.recruitmentNotification.findUnique({
      where: { id: application.recruitmentId },
    });
    if (recruitment === null) {
      throw notFound('Recruitment notification not found');
    }

    const body = parse(detailedUpdateSchema, req.body);
    if (body.photoKey !== undefined) {
      await validatePhotoObject(application.candidateId, body.photoKey);
    }
    const candidate = await updateCandidateProfile(application.candidateId, body);
    const quote = feeQuote(recruitment, candidate);
    const data = detailedApplicationData(body, recruitment, quote);
    const updated = await prisma.application.update({
      where: { id: application.id },
      data: { ...data, photoKey: body.photoKey ?? candidate.photoKey },
      include: { recruitment: true, payments: true },
    });
    res.json({ application: applicationView(updated), fee: quote });
  }),
);

applicationsRouter.get(
  '/:applicationId',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    const full = await prisma.application.findUniqueOrThrow({
      where: { id: application.id },
      include: {
        candidate: true,
        recruitment: true,
        payments: { orderBy: { createdAt: 'desc' } },
      },
    });
    res.json({
      application: applicationView({
        ...full,
        candidate: candidateView(full.candidate),
      }),
    });
  }),
);

applicationsRouter.post(
  '/:applicationId/submit',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    const body = parse(submitSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;

    if (application.submittedAt !== null) {
      res.json({ application: applicationView(application), alreadySubmitted: true });
      return;
    }

    const recruitment =
      application.recruitmentId === null
        ? null
        : await prisma.recruitmentNotification.findUnique({
            where: { id: application.recruitmentId },
          });
    const strict = body.strict === true || recruitment !== null;

    if (strict) {
      const missing: string[] = [];
      if (application.recruitmentId === null) missing.push('recruitment');
      if (application.fatherName === null || application.fatherName.trim().length === 0) {
        missing.push("father's name");
      }
      if (application.address === null || application.address.trim().length === 0) {
        missing.push('address');
      }
      if (application.district === null || application.district.trim().length === 0) {
        missing.push('district');
      }
      if (
        application.educationalQualification === null ||
        application.educationalQualification.trim().length === 0
      ) {
        missing.push('educational qualification');
      }
      if (application.photoKey === null && application.candidate.photoKey === null) {
        missing.push('photograph');
      }
      if (
        application.districtPreference1.length === 0 ||
        application.districtPreference2.length === 0 ||
        application.districtPreference3.length === 0
      ) {
        missing.push('three district preferences');
      }
      if (missing.length > 0) {
        throw conflict(`Complete the application before submitting: ${missing.join(', ')}`);
      }
    }

    const quote =
      recruitment === null
        ? null
        : feeQuote(recruitment, application.candidate, {
            waiverApproved: application.waiverApproved,
          });
    const legacyWaived = isFeeWaived({
      category: application.candidate.category,
      isPwd: application.candidate.isPwd,
      waiverApproved: application.waiverApproved,
    });
    const payable =
      quote === null ? (legacyWaived ? 0 : fees.examFeePaise) : quote.payablePaise;
    const existingPayment = await prisma.payment.findFirst({
      where: {
        applicationId: application.id,
        purpose: 'EXAM_FEE',
        status: 'SUCCEEDED',
      },
    });
    if (strict && payable > 0 && existingPayment === null) {
      throw conflict('Pay the application fee before submitting the application');
    }

    const feeStatus: 'PAID' | 'WAIVED' | 'PENDING' =
      payable === 0 ? 'WAIVED' : existingPayment !== null ? 'PAID' : 'PENDING';
    const nextStatus =
      payable === 0 ? 'FEE_WAIVED' : existingPayment !== null ? 'FEE_PAID' : 'FEE_PENDING';
    const submittedAt = now();

    const outcome = await prisma.$transaction(async (tx) => {
      const changed = await tx.application.updateMany({
        where: { id: application.id, submittedAt: null },
        data: {
          status: nextStatus,
          feePaise: payable,
          waiverApproved: payable === 0,
          submittedAt,
        },
      });
      if (changed.count === 0) {
        return {
          application: await tx.application.findUniqueOrThrow({
            where: { id: application.id },
            include: { candidate: true, recruitment: true },
          }),
          emitted: false,
        };
      }
      const fresh = await tx.application.findUniqueOrThrow({
        where: { id: application.id },
        include: { candidate: true, recruitment: true },
      });
      await tx.outboxEvent.create({
        data: eventRow({
          type: 'application.submitted',
          aggregateType: 'application',
          aggregateId: application.id,
          correlationId,
          payload: submittedPayload(fresh, fresh.candidate, feeStatus),
        }),
      });
      return { application: fresh, emitted: true };
    });

    res.json({
      application: applicationView(outcome.application),
      alreadySubmitted: !outcome.emitted,
      feeStatus,
    });
  }),
);

applicationsRouter.put(
  '/:applicationId/photo',
  asyncHandler(async (req, res) => {
    const application = await ownedApplication(req, req.params.applicationId ?? '');
    const body = parse(photoSchema, req.body);
    const correlationId = (req as typeof req & { correlationId: string }).correlationId;
    await validatePhotoObject(application.candidateId, body.photoKey);
    const reissueRequested = application.submittedAt !== null;

    await prisma.$transaction(async (tx) => {
      await tx.candidate.update({
        where: { id: application.candidateId },
        data: { photoKey: body.photoKey },
      });
      await tx.application.update({
        where: { id: application.id },
        data: { photoKey: body.photoKey },
      });
      if (reissueRequested) {
        await tx.outboxEvent.create({
          data: eventRow({
            type: 'admitcard.reissue.requested',
            aggregateType: 'application',
            aggregateId: application.id,
            correlationId,
            payload: {
              applicationId: application.id,
              reason: 'PHOTO_UPDATED',
              priority: true,
              photoKey: body.photoKey,
            },
          }),
        });
      }
    });

    res.json({
      applicationId: application.id,
      photoKey: body.photoKey,
      reissueRequested,
    });
  }),
);

const uploadsRouter = Router();
uploadsRouter.use(authenticate(env.JWT_SECRET));
uploadsRouter.post(
  '/presign',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    if (user.role !== 'CANDIDATE') {
      throw forbidden('Only candidates upload photos');
    }
    const body = parse(presignSchema, req.body);
    const upload = await presignPhotoUpload(user.sub, body.contentType);
    res.json(upload);
  }),
);
uploadsRouter.post(
  '/presign-download',
  asyncHandler(async (req, res) => {
    const user = authUser(req);
    if (user.role !== 'CANDIDATE') {
      throw forbidden('Only candidates access their photographs');
    }
    const body = parse(presignDownloadSchema, req.body);
    res.json(await presignPhotoDownload(user.sub, body.key));
  }),
);

export { uploadsRouter };
