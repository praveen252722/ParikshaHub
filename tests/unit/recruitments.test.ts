import { describe, expect, it } from 'vitest';
import type { RecruitmentNotification } from '../../services/application-service/src/generated/prisma/index.js';
import {
  feeQuote,
  recruitmentWindow,
} from '../../services/application-service/src/recruitments.js';

function record(overrides: Partial<RecruitmentNotification> = {}): RecruitmentNotification {
  return {
    id: 'recruitment-1',
    title: 'Test Recruitment',
    notificationNumber: 'TEST/2026/001',
    department: 'Test Department',
    totalVacancies: 10,
    applicationStartAt: new Date('2026-01-10T00:00:00.000Z'),
    applicationEndAt: new Date('2026-03-10T00:00:00.000Z'),
    examDate: new Date('2026-04-10T00:00:00.000Z'),
    description: null,
    postId: null,
    feePaise: 50_000,
    waiverCategories: ['SC', 'ST', 'PWD', 'ESM'],
    waiverForPwd: true,
    acceptingApplications: true,
    status: 'PUBLISHED',
    publishedAt: new Date('2026-01-01T00:00:00.000Z'),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('recruitment application window', () => {
  it('never exposes a draft as accepting applications', () => {
    const window = recruitmentWindow(record({ status: 'DRAFT' }), new Date('2026-01-12T00:00:00Z'));
    expect(window.applicationStatus).toBe('DRAFT');
    expect(window.isAcceptingApplications).toBe(false);
  });

  it('is upcoming before the start date', () => {
    const window = recruitmentWindow(record(), new Date('2026-01-05T00:00:00Z'));
    expect(window.applicationStatus).toBe('UPCOMING');
    expect(window.isAcceptingApplications).toBe(false);
  });

  it('is open inside the window', () => {
    const window = recruitmentWindow(record(), new Date('2026-01-12T00:00:00Z'));
    expect(window.applicationStatus).toBe('OPEN');
    expect(window.isAcceptingApplications).toBe(true);
    expect(window.closingSoon).toBe(false);
    expect(window.daysUntilClose).toBe(57);
  });

  it('marks an open window that closes within 30 days as closing soon', () => {
    const window = recruitmentWindow(record(), new Date('2026-03-01T00:00:00Z'));
    expect(window.applicationStatus).toBe('OPEN');
    expect(window.isAcceptingApplications).toBe(true);
    expect(window.closingSoon).toBe(true);
    expect(window.daysUntilClose).toBe(9);
  });

  it('is closed after the closing date', () => {
    const window = recruitmentWindow(record(), new Date('2026-03-11T00:00:00Z'));
    expect(window.applicationStatus).toBe('CLOSED');
    expect(window.isAcceptingApplications).toBe(false);
  });

  it('honours an admin closing applications early', () => {
    const window = recruitmentWindow(
      record({ acceptingApplications: false }),
      new Date('2026-01-12T00:00:00Z'),
    );
    expect(window.applicationStatus).toBe('CLOSED');
    expect(window.isAcceptingApplications).toBe(false);
  });
});

describe('recruitment fee quote', () => {
  it('uses the recruitment fee and charges a non-eligible candidate', () => {
    const quote = feeQuote(
      record({ feePaise: 75_000, waiverCategories: ['SC', 'ST'], waiverForPwd: true }),
      { category: 'GENERAL', isPwd: false },
    );
    expect(quote.examFeePaise).toBe(75_000);
    expect(quote.waiverAmountPaise).toBe(0);
    expect(quote.payablePaise).toBe(75_000);
    expect(quote.waived).toBe(false);
  });

  it('waives the fee for a configured category', () => {
    const quote = feeQuote(
      record({ feePaise: 50_000, waiverCategories: ['SC'], waiverForPwd: true }),
      { category: 'SC', isPwd: false },
    );
    expect(quote.waiverAmountPaise).toBe(50_000);
    expect(quote.payablePaise).toBe(0);
    expect(quote.waived).toBe(true);
  });

  it('honours the PwD waiver switch and an explicit board override', () => {
    const pwdWaived = feeQuote(
      record({ feePaise: 50_000, waiverCategories: [], waiverForPwd: true }),
      { category: 'GENERAL', isPwd: true },
    );
    expect(pwdWaived.waived).toBe(true);

    const pwdNotWaived = feeQuote(
      record({ feePaise: 50_000, waiverCategories: [], waiverForPwd: false }),
      { category: 'GENERAL', isPwd: true },
    );
    expect(pwdNotWaived.waived).toBe(false);
    expect(pwdNotWaived.payablePaise).toBe(50_000);

    const override = feeQuote(
      record({ feePaise: 50_000, waiverCategories: [], waiverForPwd: false }),
      { category: 'GENERAL', isPwd: false },
      { waiverApproved: true },
    );
    expect(override.waived).toBe(true);
    expect(override.payablePaise).toBe(0);
  });
});
