import type { Candidate, RecruitmentNotification } from './generated/prisma/index.js';

/**
 * The public status of a recruitment's application window.
 *
 * `status` is the admin publication state. The homepage needs a second,
 * time-derived status so an application can be open, upcoming or closed even
 * while the notification itself remains published.
 */
export type ApplicationWindowStatus = 'DRAFT' | 'UPCOMING' | 'OPEN' | 'CLOSED';

const DAY_MS = 86_400_000;

/** Show the "Closing soon" treatment when the deadline is this close. */
export const CLOSING_SOON_DAYS = 30;

export interface RecruitmentWindow {
  applicationStatus: ApplicationWindowStatus;
  isAcceptingApplications: boolean;
  closingSoon: boolean;
  daysUntilClose: number | null;
}

export function recruitmentWindow(
  record: RecruitmentNotification,
  at: Date = new Date(),
): RecruitmentWindow {
  if (record.status !== 'PUBLISHED') {
    return {
      applicationStatus: 'DRAFT',
      isAcceptingApplications: false,
      closingSoon: false,
      daysUntilClose: null,
    };
  }

  const now = at.getTime();
  const start = record.applicationStartAt.getTime();
  const end = record.applicationEndAt.getTime();
  const daysUntilClose = Math.ceil((end - now) / DAY_MS);

  if (!record.acceptingApplications) {
    return {
      applicationStatus: 'CLOSED',
      isAcceptingApplications: false,
      closingSoon: false,
      daysUntilClose,
    };
  }

  if (now < start) {
    return {
      applicationStatus: 'UPCOMING',
      isAcceptingApplications: false,
      closingSoon: false,
      daysUntilClose,
    };
  }

  if (now > end) {
    return {
      applicationStatus: 'CLOSED',
      isAcceptingApplications: false,
      closingSoon: false,
      daysUntilClose,
    };
  }

  return {
    applicationStatus: 'OPEN',
    isAcceptingApplications: true,
    closingSoon: daysUntilClose <= CLOSING_SOON_DAYS,
    daysUntilClose,
  };
}

/**
 * The view shared by the public homepage and the admin list. Keeping the
 * derived fields on the server means "Apply Now" cannot drift from the
 * database clock or from an admin's `acceptingApplications` switch.
 */
export function publicRecruitment(
  record: RecruitmentNotification,
  at: Date = new Date(),
): RecruitmentNotification & RecruitmentWindow {
  return { ...record, ...recruitmentWindow(record, at) };
}

export interface FeeQuote {
  examFeePaise: number;
  waiverAmountPaise: number;
  payablePaise: number;
  waived: boolean;
  reason: string;
}

/**
 * The recruitment owns the fee and its waiver policy. The candidate's category
 * and PwD state decide whether the waiver applies; an admin approval overrides
 * both. The client never supplies a payable amount.
 */
export function feeQuote(
  recruitment: RecruitmentNotification,
  candidate: Pick<Candidate, 'category' | 'isPwd'>,
  options: { waiverApproved?: boolean } = {},
): FeeQuote {
  const categories = recruitment.waiverCategories.map((value) => value.toUpperCase());
  const categoryEligible = categories.includes(candidate.category);
  const pwdEligible = recruitment.waiverForPwd && candidate.isPwd;
  const waived = options.waiverApproved === true || categoryEligible || pwdEligible;
  const fee = Math.max(0, recruitment.feePaise);
  const waiverAmount = waived ? fee : 0;

  let reason = 'Full fee payable';
  if (waived) {
    if (options.waiverApproved === true) {
      reason = 'Fee waiver approved by the board';
    } else if (pwdEligible) {
      reason = 'Fee waived for PwD candidates';
    } else {
      reason = `Fee waived for ${candidate.category} category`;
    }
  }

  return {
    examFeePaise: fee,
    waiverAmountPaise: waiverAmount,
    payablePaise: fee - waiverAmount,
    waived,
    reason,
  };
}
