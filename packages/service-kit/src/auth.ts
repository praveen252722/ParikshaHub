import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import jwt, { type SignOptions } from 'jsonwebtoken';
import {
  internalTokenHeader,
  type AuthUser,
  type Role,
} from '@parikshahub/shared-types';
import { AppError, forbidden, unauthorized } from './errors.js';

export interface AuthedRequest extends Request {
  correlationId: string;
  user?: AuthUser;
}

export function signToken(
  user: AuthUser,
  secret: string,
  expiresIn: NonNullable<SignOptions['expiresIn']> = '12h',
): string {
  return jwt.sign(user, secret, { expiresIn, algorithm: 'HS256' });
}

export function verifyToken(token: string, secret: string): AuthUser {
  try {
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    if (typeof decoded !== 'object' || decoded === null) {
      throw unauthorized('Malformed token payload');
    }
    const candidate = decoded as Partial<AuthUser>;
    if (typeof candidate.sub !== 'string' || typeof candidate.role !== 'string') {
      throw unauthorized('Token is missing subject or role');
    }
    return candidate as AuthUser;
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw unauthorized('Invalid or expired token');
  }
}

export function authenticate(secret: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const header = req.header('authorization');
    if (header === undefined || !header.startsWith('Bearer ')) {
      next(unauthorized('Missing bearer token'));
      return;
    }
    try {
      const user = verifyToken(header.slice('Bearer '.length), secret);
      (req as AuthedRequest).user = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRoles(...roles: Role[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = (req as AuthedRequest).user;
    if (user === undefined) {
      next(unauthorized());
      return;
    }
    if (!roles.includes(user.role)) {
      next(forbidden(`Requires role ${roles.join(' or ')}`));
      return;
    }
    next();
  };
}

export function requireCandidateSelf(param = 'applicationId'): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = (req as AuthedRequest).user;
    if (user === undefined) {
      next(unauthorized());
      return;
    }
    if (user.role === 'CANDIDATE' && user.applicationId !== req.params[param]) {
      next(forbidden('Candidates may only access their own records'));
      return;
    }
    next();
  };
}

function safeEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);
  return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB);
}

/** Workers call service internals with a shared token, not a user JWT. */
export function authenticateInternal(token: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const provided = req.header(internalTokenHeader);
    if (provided === undefined || !safeEqual(provided, token)) {
      next(unauthorized('Invalid internal token'));
      return;
    }
    next();
  };
}

export function authUser(req: Request): AuthUser {
  const user = (req as AuthedRequest).user;
  if (user === undefined) {
    throw unauthorized();
  }
  return user;
}
