export type Role = 'CANDIDATE' | 'ADMIN' | 'SCANNER' | 'DEPARTMENT' | 'SUPER_ADMIN';

export interface Session {
  token: string;
  role: Role;
  name?: string;
  email?: string;
  applicationId?: string;
  departmentId?: string;
}

export const SESSION_KEY = 'parikshahub.session';

export type RecruitmentStatus = 'DRAFT' | 'PUBLISHED';
export type ApplicationWindowStatus = 'DRAFT' | 'UPCOMING' | 'OPEN' | 'CLOSED';

export interface RecruitmentNotification {
  id: string;
  title: string;
  notificationNumber: string;
  department: string;
  totalVacancies: number;
  applicationStartAt: string;
  applicationEndAt: string;
  examDate: string;
  description: string | null;
  postId: string | null;
  feePaise: number;
  waiverCategories: string[];
  waiverForPwd: boolean;
  acceptingApplications: boolean;
  status: RecruitmentStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  applicationStatus: ApplicationWindowStatus;
  isAcceptingApplications: boolean;
  closingSoon: boolean;
  daysUntilClose: number | null;
}

export interface RecruitmentInput {
  title: string;
  notificationNumber: string;
  department: string;
  totalVacancies: number;
  applicationStartAt: string;
  applicationEndAt: string;
  examDate: string;
  description?: string;
  postId?: string;
  feePaise: number;
  waiverCategories: string[];
  waiverForPwd: boolean;
  acceptingApplications: boolean;
}

export interface FeeQuote {
  examFeePaise: number;
  waiverAmountPaise: number;
  payablePaise: number;
  waived: boolean;
  reason: string;
}

export interface CandidateProfile {
  id: string;
  email: string;
  mobile: string;
  fullName: string;
  fatherName: string | null;
  address: string | null;
  district: string | null;
  dob: string;
  gender: string | null;
  category: string;
  isPwd: boolean;
  pwdType: string | null;
  scribeRequired: boolean;
  photoKey: string | null;
}

export interface PaymentRecord {
  id: string;
  purpose: 'EXAM_FEE' | 'OBJECTION_FEE';
  amountPaise: number;
  status: string;
  gatewayReference: string | null;
  idempotencyKey: string;
  method: string | null;
  payerMobile: string | null;
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ApplicationStatus =
  | 'DRAFT'
  | 'FEE_PENDING'
  | 'FEE_WAIVED'
  | 'FEE_PAID'
  | 'RESULT_PUBLISHED';

export interface ApplicationRecord {
  id: string;
  candidateId: string;
  recruitmentId: string | null;
  applicationNumber: string;
  postId: string;
  fatherName: string | null;
  address: string | null;
  district: string | null;
  educationalQualification: string | null;
  groundFloorRequired: boolean;
  photoKey: string | null;
  districtPreferences: [string, string, string];
  status: ApplicationStatus;
  waiverApproved: boolean;
  feePaise: number;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  recruitment?: RecruitmentNotification | null;
  payments?: PaymentRecord[];
  candidate?: CandidateProfile;
}

export type MockPaymentResult =
  | {
      status: 'WAIVED';
      applicationId: string;
      amountPaise: 0;
      fee: FeeQuote;
      simulated: true;
      message: string;
    }
  | {
      status: 'SUCCEEDED';
      payment: PaymentRecord;
      duplicate: boolean;
      fee: FeeQuote;
      simulated: true;
      transactionReference: string;
    };

export interface ApplicationContext {
  recruitment: RecruitmentNotification;
  window: {
    applicationStatus: string;
    isAcceptingApplications: boolean;
    closingSoon: boolean;
    daysUntilClose: number | null;
  };
  candidate: CandidateProfile;
  application: ApplicationRecord | null;
  fee: FeeQuote;
}

export interface ApplicationInput {
  recruitmentId?: string;
  mobile: string;
  fatherName: string;
  address: string;
  district: string;
  dob: string;
  gender: string;
  category: string;
  isPwd: boolean;
  pwdType?: string;
  scribeRequired: boolean;
  educationalQualification: string;
  groundFloorRequired: boolean;
  districtPreferences: [string, string, string];
  photoKey?: string;
}

export interface ExamState {
  ready: boolean;
  applicationId: string;
  snapshot: {
    applicationId: string;
    candidateId: string;
    applicationNumber: string;
    fullName: string;
    recruitmentId: string | null;
    recruitmentTitle: string | null;
    notificationNumber: string | null;
    department: string | null;
    districtPreferences: [string, string, string];
    isPwd: boolean;
    groundFloorRequired: boolean;
    scribeRequired: boolean;
    applicationTime: string;
  };
  allocation:
    | null
    | {
        id: string;
        centre: { id: string; code: string; name: string; address: string | null };
        shift: {
          id: string;
          code: string;
          examDay: number;
          number: number;
          startsAt: string;
          endsAt: string;
        };
        seatNumber: number;
        preferenceIndex: number;
        selectedByCandidate: boolean;
        status: string;
      };
  admitCard: {
    status: string;
    version?: number;
    issuedAt?: string | null;
    downloadPath?: string | null;
  };
}

export interface CentreSlot {
  shiftId: string;
  code: string;
  examDay: number;
  number: number;
  startsAt: string;
  endsAt: string;
  capacity: number;
  allocated: number;
  availableSeats: number;
  groundFloorAvailable: number;
  scribeAvailable: number;
  priorityEligible?: boolean;
  accessibilityEligible?: boolean;
  selectable?: boolean;
  reason?: string | null;
}

export interface CentreOption {
  centre: {
    id: string;
    code: string;
    name: string;
    address: string | null;
    districtId: string;
    districtName: string;
  };
  slots: CentreSlot[];
}

export interface SelectionOptions {
  ready: boolean;
  applicationId: string;
  snapshot: ExamState['snapshot'];
  currentAllocation: ExamState['allocation'];
  centres: CentreOption[];
}

export interface ReservationResult {
  allocationId: string;
  applicationId: string;
  centre: { id: string; code: string; name: string; address: string | null };
  shift: {
    id: string;
    code: string;
    examDay: number;
    number: number;
    startsAt: string;
    endsAt: string;
  };
  seatNumber: number;
  alreadyReserved: boolean;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const BASES = {
  app: '/api/app',
  exam: '/api/exam',
  eval: '/api/eval',
  notify: '/api/notify',
} as const;

type Base = keyof typeof BASES;

function token(): string | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw === null) {
      return null;
    }
    return (JSON.parse(raw) as Session).token;
  } catch {
    return null;
  }
}

async function request<T>(
  base: Base,
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options.auth !== false) {
    const value = token();
    if (value !== null) {
      headers.authorization = `Bearer ${value}`;
    }
  }
  const response = await fetch(`${BASES[base]}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  const payload: unknown = text.length === 0 ? {} : JSON.parse(text);
  if (!response.ok) {
    const error = payload as { error?: { message?: string; code?: string } };
    throw new ApiError(
      error.error?.message ?? `Request failed with ${response.status}`,
      response.status,
      error.error?.code,
    );
  }
  return payload as T;
}

export const api = {
  // ---- application service ----
  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: Record<string, unknown> }>('app', '/auth/login', {
      method: 'POST',
      body,
      auth: false,
    }),
  register: (body: Record<string, unknown>) =>
    request<{ token: string; candidate: Record<string, unknown> }>('app', '/auth/register', {
      method: 'POST',
      body,
      auth: false,
    }),
  me: () => request<Record<string, any>>('app', '/auth/me'),
  createApplication: (body: Record<string, unknown>) =>
    request<Record<string, any>>('app', '/applications', { method: 'POST', body }),
  submitApplication: (id: string) =>
    request<Record<string, any>>('app', `/applications/${id}/submit`, { method: 'POST', body: {} }),
  initiatePayment: (id: string, idempotencyKey: string) =>
    request<Record<string, any>>('app', `/applications/${id}/payments`, {
      method: 'POST',
      body: { idempotencyKey },
    }),
  listPayments: (id: string) =>
    request<Record<string, any>>('app', `/applications/${id}/payments`),
  presign: (contentType: string) =>
    request<{ key: string; uploadUrl: string }>('app', '/uploads/presign', {
      method: 'POST',
      body: { contentType },
    }),
  setPhoto: (id: string, photoKey: string) =>
    request<Record<string, any>>('app', `/applications/${id}/photo`, {
      method: 'PUT',
      body: { photoKey },
    }),
  fileObjection: (id: string, body: Record<string, unknown>) =>
    request<Record<string, any>>('app', `/applications/${id}/objections`, { method: 'POST', body }),
  listObjections: (id: string) =>
    request<Record<string, any>>('app', `/applications/${id}/objections`),
  adminStats: () => request<Record<string, any>>('app', '/admin/stats'),
  adminApplications: (status?: string) =>
    request<Record<string, any>>('app', `/admin/applications${status ? `?status=${status}` : ''}`),
  adminObjections: () => request<Record<string, any>>('app', '/admin/objections'),
  decideObjection: (id: string, body: { decision: 'UPHELD' | 'REJECTED'; reason: string }) =>
    request<Record<string, any>>('app', `/objections/${id}/decision`, { method: 'POST', body }),
  adminRefunds: () => request<Record<string, any>>('app', '/admin/refunds'),
  adminReconcileRefunds: (limit = 25) =>
    request<{
      scanned: number;
      completed: number;
      failed: number;
      skipped: number;
    }>('app', `/admin/refunds/reconcile?limit=${limit}`, { method: 'POST', body: {} }),
  myApplications: () =>
    request<{ items: ApplicationRecord[]; count: number }>('app', '/applications'),
  applicationContext: (recruitmentId: string) =>
    request<ApplicationContext>(
      'app',
      `/applications/context/${encodeURIComponent(recruitmentId)}`,
    ),
  applicationDetail: (applicationId: string) =>
    request<{ application: ApplicationRecord }>(
      'app',
      `/applications/${encodeURIComponent(applicationId)}`,
    ),
  createRecruitmentApplication: (body: ApplicationInput) =>
    request<{
      application: ApplicationRecord;
      created: boolean;
      alreadySubmitted?: boolean;
      fee: FeeQuote;
    }>('app', '/applications', { method: 'POST', body }),
  updateRecruitmentApplication: (applicationId: string, body: ApplicationInput) =>
    request<{ application: ApplicationRecord; fee: FeeQuote }>(
      'app',
      `/applications/${encodeURIComponent(applicationId)}`,
      { method: 'PUT', body },
    ),
  submitRecruitmentApplication: (applicationId: string) =>
    request<{
      application: ApplicationRecord;
      alreadySubmitted: boolean;
      feeStatus: string;
    }>('app', `/applications/${encodeURIComponent(applicationId)}/submit`, {
      method: 'POST',
      body: { strict: true },
    }),
  mockPayment: (
    applicationId: string,
    body: {
      amountPaise: number;
      mobile: string;
      method: 'UPI' | 'PHONEPE' | 'GOOGLE_PAY';
      idempotencyKey: string;
    },
  ) =>
    request<MockPaymentResult>(
      'app',
      `/applications/${encodeURIComponent(applicationId)}/payments/mock`,
      { method: 'POST', body },
    ),
  photoDownloadUrl: (key: string) =>
    request<{ key: string; url: string; expiresInSeconds: number }>(
      'app',
      '/uploads/presign-download',
      { method: 'POST', body: { key } },
    ),
  recruitments: (search?: string) => {
    const trimmed = search?.trim() ?? '';
    return request<{ items: RecruitmentNotification[]; total: number; search: string | null }>(
      'app',
      `/recruitments${trimmed.length > 0 ? `?search=${encodeURIComponent(trimmed)}` : ''}`,
      { auth: false },
    );
  },
  adminRecruitments: () =>
    request<{ items: RecruitmentNotification[] }>('app', '/admin/recruitments'),
  createRecruitment: (body: RecruitmentInput) =>
    request<{ recruitment: RecruitmentNotification }>('app', '/admin/recruitments', {
      method: 'POST',
      body,
    }),
  updateRecruitment: (id: string, body: RecruitmentInput) =>
    request<{ recruitment: RecruitmentNotification }>(
      'app',
      `/admin/recruitments/${encodeURIComponent(id)}`,
      { method: 'PUT', body },
    ),
  publishRecruitment: (id: string) =>
    request<{ recruitment: RecruitmentNotification }>(
      'app',
      `/admin/recruitments/${encodeURIComponent(id)}/publish`,
      { method: 'POST', body: {} },
    ),

  // ---- examination service ----
  districts: () => request<{ districts: any[] }>('exam', '/districts', { auth: false }),
  shifts: () => request<{ shifts: any[] }>('exam', '/shifts', { auth: false }),
  availableCentres: (districtIds: string[]) =>
    request<{ centres: CentreOption[] }>(
      'exam',
      `/centres/available${
        districtIds.length === 0
          ? ''
          : `?districtIds=${encodeURIComponent(districtIds.join(','))}`
      }`,
      { auth: false },
    ),
  examState: (applicationId: string) =>
    request<ExamState>(
      'exam',
      `/applications/${encodeURIComponent(applicationId)}/exam-state`,
    ),
  selectionOptions: (applicationId: string) =>
    request<SelectionOptions>(
      'exam',
      `/applications/${encodeURIComponent(applicationId)}/selection`,
    ),
  reserveSelection: (applicationId: string, body: { centreId: string; shiftId: string }) =>
    request<ReservationResult>(
      'exam',
      `/applications/${encodeURIComponent(applicationId)}/selection`,
      { method: 'POST', body },
    ),
  admitCardStatus: (applicationId: string) =>
    request<Record<string, any>>('exam', `/admit-cards/${applicationId}/status`),
  admitCardUrl: (applicationId: string) =>
    request<{ url?: string; status?: string }>('exam', `/admit-cards/${applicationId}/download-url`),
  verifyAdmitCard: (token: string) =>
    request<Record<string, any>>('exam', `/admit-cards/verify/${encodeURIComponent(token)}`, {
      auth: false,
    }),
  examOverview: () => request<Record<string, any>>('exam', '/admin/overview'),
  createDistrict: (body: Record<string, unknown>) =>
    request<Record<string, any>>('exam', '/admin/districts', { method: 'POST', body }),
  createShift: (body: Record<string, unknown>) =>
    request<Record<string, any>>('exam', '/admin/shifts', { method: 'POST', body }),
  createCentre: (body: Record<string, unknown>) =>
    request<Record<string, any>>('exam', '/admin/centres', { method: 'POST', body }),
  listCentres: () => request<Record<string, any>>('exam', '/admin/centres'),
  runAllocation: () =>
    request<Record<string, any>>('exam', '/admin/allocation/run', { method: 'POST', body: {} }),
  allocationRuns: () => request<Record<string, any>>('exam', '/admin/allocation/runs'),
  cancelCentre: (centreId: string, reason: string) =>
    request<Record<string, any>>('exam', `/admin/centres/${centreId}/cancel`, {
      method: 'POST',
      body: { reason },
    }),
  runAdmitCards: () =>
    request<Record<string, any>>('exam', '/admin/admit-cards/run', { method: 'POST', body: {} }),

  // ---- evaluation service ----
  evalOverview: () => request<Record<string, any>>('eval', '/admin/overview'),
  createAnswerKey: (body: Record<string, unknown>) =>
    request<Record<string, any>>('eval', '/admin/answer-keys', { method: 'POST', body }),
  answerKeys: () => request<Record<string, any>>('eval', '/admin/answer-keys'),
  createScanBatch: (body: Record<string, unknown>) =>
    request<Record<string, any>>('eval', '/admin/scan-batches', { method: 'POST', body }),
  scanBatches: () => request<Record<string, any>>('eval', '/admin/scan-batches'),
  recordAttendance: (body: Record<string, unknown>) =>
    request<Record<string, any>>('eval', '/admin/attendance', { method: 'POST', body }),
  runNormalisation: () =>
    request<Record<string, any>>('eval', '/admin/normalisation/run', { method: 'POST', body: {} }),
  normalisationRuns: () => request<Record<string, any>>('eval', '/admin/normalisation/runs'),
  publishResults: (body: Record<string, unknown>) =>
    request<Record<string, any>>('eval', '/admin/results/publish', { method: 'POST', body }),
  correctPublication: (publicationId: string, reason: string) =>
    request<Record<string, any>>('eval', `/admin/results/${publicationId}/correct`, {
      method: 'POST',
      body: { reason },
    }),
  publications: () => request<Record<string, any>>('eval', '/admin/results'),
  publicationDetail: (id: string) => request<Record<string, any>>('eval', `/admin/results/${id}`),
  latestResult: () => request<Record<string, any>>('eval', '/results/latest', { auth: false }),
  lookupResult: (applicationNumber: string, dob: string) =>
    request<Record<string, any>>(
      'eval',
      `/results/lookup?applicationNumber=${encodeURIComponent(applicationNumber)}&dob=${encodeURIComponent(dob)}`,
      { auth: false },
    ),
  myResult: () => request<Record<string, any>>('eval', '/results/me'),

  // ---- notification service ----
  notificationStats: () => request<Record<string, any>>('notify', '/admin/notifications/stats'),
  notifications: (status?: string) =>
    request<Record<string, any>>('notify', `/admin/notifications${status ? `?status=${status}` : ''}`),
  retryNotification: (id: string) =>
    request<Record<string, any>>('notify', `/admin/notifications/${id}/retry`, {
      method: 'POST',
      body: {},
    }),
  fanouts: () => request<Record<string, any>>('notify', '/admin/fanouts'),
  departmentDeliveries: () => request<Record<string, any>>('notify', '/admin/departments/deliveries'),
};
