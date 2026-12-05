import { z } from 'zod';

/** Roles are carried in the JWT and enforced by every service. */
export const roleSchema = z.enum([
  'CANDIDATE',
  'ADMIN',
  'SCANNER',
  'DEPARTMENT',
  'SUPER_ADMIN',
]);
export type Role = z.infer<typeof roleSchema>;

export const categorySchema = z.enum(['GENERAL', 'OBC', 'SC', 'ST', 'EWS', 'PWD', 'ESM']);
export type Category = z.infer<typeof categorySchema>;

export const CHANNELS = ['SMS', 'WHATSAPP', 'DEPARTMENT'] as const;
export type Channel = (typeof CHANNELS)[number];

export const correlationHeader = 'x-correlation-id';
export const internalTokenHeader = 'x-internal-token';

export interface AuthUser {
  sub: string;
  role: Role;
  name?: string;
  /** Present for DEPARTMENT accounts. */
  departmentId?: string;
  /** Present for CANDIDATE accounts. */
  applicationId?: string;
}

/** All money is stored and transported as integer paise. */
export const money = {
  rupeesToPaise(rupees: number): number {
    return Math.round(rupees * 100);
  },
  paiseToRupees(paise: number): number {
    return paise / 100;
  },
  formatInr(paise: number): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2,
    }).format(paise / 100);
  },
} as const;

export const fees = {
  examFeePaise: 50_000,
  objectionFeePaise: 10_000,
} as const;

/**
 * Waiver policy derived from the brief: eligible applicants pay nothing.
 * We treat SC, ST, PWD and ESM categories as eligible by default. The
 * application-service still allows an admin override (`waiverApproved`) so the
 * policy can be corrected without code changes.
 */
export const waiverEligibleCategories: readonly Category[] = ['SC', 'ST', 'PWD', 'ESM'];

export function isFeeWaived(input: {
  category: Category;
  isPwd: boolean;
  waiverApproved: boolean;
}): boolean {
  return (
    input.waiverApproved ||
    input.isPwd ||
    waiverEligibleCategories.includes(input.category)
  );
}

/** Injectable clock: the whole platform can be told what time it is. */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};

/**
 * Time is injectable. CLOCK_NOW freezes the platform clock for deterministic
 * tests (result publication at an exact minute, deadline behaviour). Without
 * it, wall-clock time is used.
 */
export function createClock(fixedIso?: string): Clock {
  if (fixedIso === undefined || fixedIso === '') {
    return systemClock;
  }
  const fixed = new Date(fixedIso);
  if (Number.isNaN(fixed.getTime())) {
    throw new Error(`Invalid CLOCK_NOW value: ${fixedIso}`);
  }
  return { now: () => new Date(fixed) };
}

export function clockFromEnv(env: NodeJS.ProcessEnv = process.env): Clock {
  return createClock(env.CLOCK_NOW);
}

/** Marks are integer centi-marks: 1 mark = 100. Avoids binary float drift. */
export const marks = {
  centiPerMark: 100,
  correctCenti: 100,
  wrongCenti: -25,
  blankCenti: 0,
  droppedCenti: 100,
} as const;

export function centiToMarks(centi: number): number {
  return centi / 100;
}

/** Round half away from zero to two decimal places, returned as centi. */
export function roundToCenti(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value) * 100);
}

export const db = {
  /** Maximum rows per transaction chunk when iterating bulk data. */
  bulkChunkSize: 1_000,
  /** Maximum events pulled by the outbox relay per tick. */
  outboxBatchSize: 100,
} as const;
