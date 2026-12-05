import type { Request } from 'express';
import { authUser, forbidden, notFound } from '@parikshahub/service-kit';
import { prisma } from './db.js';

export async function ownedApplication(req: Request, applicationId: string) {
  const user = authUser(req);
  const application = await prisma.application.findUnique({
    where: { id: applicationId },
    include: { candidate: true },
  });
  if (application === null) {
    throw notFound('Application not found');
  }
  if (user.role === 'CANDIDATE' && application.candidateId !== user.sub) {
    throw forbidden('Candidates may only access their own application');
  }
  return application;
}

export function assertCandidate(req: Request): string {
  const user = authUser(req);
  if (user.role !== 'CANDIDATE') {
    throw forbidden('Candidate account required');
  }
  return user.sub;
}
