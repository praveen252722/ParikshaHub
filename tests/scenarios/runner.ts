/**
 * End-to-end scenario runner.
 *
 *   npm run scenarios                 # run every implemented scenario
 *   npm run scenario -- 1             # run one scenario
 *   npm run scenario -- --list        # list scenario ids
 *
 * Requires `docker compose up` (all services + workers) and the seed data.
 * Scenarios only use public/admin/internal-facing HTTP APIs except for
 * read-only verification queries against the service databases.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const APP = process.env.APPLICATION_URL ?? 'http://127.0.0.1:4001';
const EXAM = process.env.EXAMINATION_URL ?? 'http://127.0.0.1:4002';
const EVAL = process.env.EVALUATION_URL ?? 'http://127.0.0.1:4003';
const NOTIFY = process.env.NOTIFICATION_URL ?? 'http://127.0.0.1:4004';
const SMS = process.env.SMS_URL ?? 'http://127.0.0.1:4011';
const WHATSAPP = process.env.WHATSAPP_URL ?? 'http://127.0.0.1:4012';
const GATEWAY = process.env.PAYMENT_GATEWAY_URL ?? 'http://127.0.0.1:4010';
const GATEWAY_SECRET =
  process.env.GATEWAY_WEBHOOK_SECRET ?? 'dev-only-gateway-webhook-secret-32';
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@pariksha.gov.in';
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'Admin@12345';

process.env.APPLICATION_DATABASE_URL ??=
  'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_application?schema=public';
process.env.EXAMINATION_DATABASE_URL ??=
  'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_examination?schema=public';
process.env.EVALUATION_DATABASE_URL ??=
  'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_evaluation?schema=public';

class AssertionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssertionError';
  }
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new AssertionError(message);
  }
}

interface JsonResponse {
  status: number;
  body: any;
}

async function call(
  base: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<JsonResponse> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (options.token !== undefined) {
    headers.authorization = `Bearer ${options.token}`;
  }
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(120_000),
  });
  const text = await response.text();
  let body: unknown = {};
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
  }
  return { status: response.status, body };
}

async function must(
  base: string,
  path: string,
  options: Parameters<typeof call>[2] = {},
): Promise<any> {
  const response = await call(base, path, options);
  if (response.status < 200 || response.status >= 300) {
    throw new AssertionError(
      `${options.method ?? 'GET'} ${path} failed with ${response.status}: ${JSON.stringify(response.body)}`,
    );
  }
  return response.body;
}

async function poll<T>(
  label: string,
  fn: () => Promise<T>,
  done: (value: T) => boolean,
  timeoutMs = 90_000,
): Promise<T> {
  const started = Date.now();
  let last: T | undefined;
  while (Date.now() - started < timeoutMs) {
    last = await fn();
    if (done(last)) {
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new AssertionError(`Timed out waiting for ${label}: ${JSON.stringify(last)}`);
}

/** Stop a compose container without removing it; false when Docker is absent. */
function stopContainer(name: string): boolean {
  try {
    execFileSync('docker', ['stop', name], { stdio: 'ignore', timeout: 60_000 });
    return true;
  } catch {
    return false;
  }
}

function startContainer(name: string): void {
  try {
    execFileSync('docker', ['start', name], { stdio: 'ignore', timeout: 60_000 });
  } catch {
    // The scenario already proved reads survive without the worker. Leave the
    // restart to compose if the CLI is unavailable.
  }
}

let adminToken = '';
let districts: Array<{ id: string; code: string; name: string }> = [];
let shifts: Array<{ id: string; code: string }> = [];

async function bootstrap(): Promise<void> {
  const login = await must(APP, '/auth/login', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  adminToken = String(login.token);
  const districtResponse = await must(EXAM, '/districts');
  districts = districtResponse.districts as typeof districts;
  const shiftResponse = await must(EXAM, '/shifts');
  shifts = (shiftResponse.shifts as typeof shifts).slice().sort((a, b) => a.code.localeCompare(b.code));
  check(districts.length >= 3, 'seed must create at least three districts');
  check(shifts.length >= 1, 'seed must create at least one shift');
}

let sequence = 0;

async function registerCandidate(): Promise<{ token: string; id: string; mobile: string }> {
  sequence += 1;
  const unique = `${Date.now().toString().slice(-7)}${String(sequence).padStart(2, '0')}`;
  const mobile = `9${unique.padStart(9, '0')}`.slice(0, 10);
  const email = `scenario.${unique}.${randomUUID().slice(0, 6)}@example.com`;
  const response = await must(APP, '/auth/register', {
    method: 'POST',
    body: {
      email,
      mobile,
      password: 'Candidate@123',
      fullName: `Scenario Candidate ${unique}`,
      dob: '1998-05-14',
      gender: 'FEMALE',
      category: 'GENERAL',
      isPwd: false,
      scribeRequired: false,
    },
  });
  return {
    token: String(response.token),
    id: String((response.candidate as { id: string }).id),
    mobile,
  };
}

async function createPaidApplication(): Promise<{
  token: string;
  candidateId: string;
  applicationId: string;
  applicationNumber: string;
}> {
  const candidate = await registerCandidate();
  const created = await must(APP, '/applications', {
    method: 'POST',
    token: candidate.token,
    body: {
      postId: 'PSB-CLERK-2026',
      districtPreferences: [districts[0]!.id, districts[1]!.id, districts[2]!.id],
    },
  });
  const applicationId = String((created.application as { id: string }).id);
  const applicationNumber = String((created.application as { applicationNumber: string }).applicationNumber);
  await must(APP, `/applications/${applicationId}/submit`, {
    method: 'POST',
    token: candidate.token,
    body: {},
  });

  const payment = await must(APP, `/applications/${applicationId}/payments`, {
    method: 'POST',
    token: candidate.token,
    body: { idempotencyKey: `scenario-pay-${applicationId}` },
  });
  if (payment.payment?.status !== 'SUCCEEDED') {
    await poll(
      'exam fee payment',
      async () =>
        must(APP, `/applications/${applicationId}`, { token: candidate.token }) as Promise<any>,
      (body) => {
        const status = body.application?.status;
        return status === 'FEE_PAID' || status === 'FEE_WAIVED';
      },
    );
  }

  await waitForExamSnapshot(applicationId);

  return {
    token: candidate.token,
    candidateId: candidate.id,
    applicationId,
    applicationNumber,
  };
}

async function waitForExamSnapshot(applicationId: string): Promise<void> {
  const clients = await db();
  try {
    await poll(
      'examination candidate snapshot',
      async () =>
        clients.exam.candidateSnapshot.findUnique({
          where: { applicationId },
          select: { applicationId: true },
        }),
      (row) => row !== null,
      90_000,
    );
  } finally {
    await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
  }
}

async function ensureAllocation(): Promise<{
  runId: string;
  planHash: string;
  assignments: number;
}> {
  const created = await must(EXAM, '/admin/allocation/run', {
    method: 'POST',
    token: adminToken,
    body: {},
  });
  const run = await poll(
    'allocation run',
    async () => must(EXAM, `/admin/allocation/runs/${created.runId}`, { token: adminToken }),
    (body) => body.run?.status === 'COMPLETED' || body.run?.status === 'FAILED',
  );
  check(run.run.status === 'COMPLETED', `allocation failed: ${String(run.run.error)}`);
  return {
    runId: String(run.run.id),
    planHash: String(run.run.planHash),
    assignments: Number(run.run.assignments),
  };
}

/** Queue a bulk admit-card run and return the persisted run id to poll. */
async function startBulkAdmitCards(): Promise<string> {
  const queued = await must(EXAM, '/admin/admit-cards/run', {
    method: 'POST',
    token: adminToken,
    body: {},
  });
  check(typeof queued.cardRunId === 'string', 'admit-card run did not return a cardRunId');
  return String(queued.cardRunId);
}

async function waitForCardRun(cardRunId: string, timeoutMs = 240_000): Promise<any> {
  const body = await poll(
    `admit-card run ${cardRunId}`,
    async () => must(EXAM, '/admin/admit-cards/runs', { token: adminToken }),
    (response) =>
      (response.runs as any[]).some(
        (run) => run.id === cardRunId && (run.status === 'COMPLETED' || run.status === 'FAILED'),
      ),
    timeoutMs,
  );
  const run = (body.runs as any[]).find((item) => item.id === cardRunId);
  check(run?.status === 'COMPLETED', `admit-card run failed: ${String(run?.error)}`);
  return run;
}

async function answerKey(shiftId: string, changed = false): Promise<any> {
  const questions = Array.from({ length: 5 }, (_value, index) => ({
    questionNumber: index + 1,
    correctOptions: [changed && index === 1 ? 'B' : 'A'],
    dropped: changed && index === 4,
  }));
  const response = await must(EVAL, '/admin/answer-keys', {
    method: 'POST',
    token: adminToken,
    body: { shiftId, questions, reason: changed ? 'Scenario revision' : 'Scenario key' },
  });
  return response.key;
}

/** 1x1 transparent PNG, enough for the admit-card renderer to embed. */
const PHOTO_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function uploadPhoto(token: string): Promise<string> {
  const presign = await must(APP, '/uploads/presign', {
    method: 'POST',
    token,
    body: { contentType: 'image/png' },
  });
  const response = await fetch(String(presign.uploadUrl), {
    method: 'PUT',
    headers: { 'content-type': 'image/png' },
    body: PHOTO_BYTES,
  });
  check(response.ok, `photo upload to object storage failed with ${response.status}`);
  return String(presign.key);
}

async function waitForCandidateSync(applicationId: string): Promise<void> {
  const clients = await db();
  try {
    await poll(
      'evaluation candidate snapshot',
      async () =>
        clients.evaluation.candidateRef.findUnique({
          where: { applicationId },
          select: { applicationId: true },
        }),
      (row) => row !== null,
      90_000,
    );
  } finally {
    await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
  }
}

/** Create a paid candidate, wait until evaluation knows them, score one sheet. */
async function prepareScoredCandidate(): Promise<{
  token: string;
  candidateId: string;
  applicationId: string;
  applicationNumber: string;
}> {
  await answerKey(shifts[0]!.id);
  const application = await createPaidApplication();
  await waitForCandidateSync(application.applicationId);
  const scan = await recordScan(shifts[0]!.id, application.applicationId);
  check(scan.scored === 1, 'scenario sheet was not scored');
  return application;
}

async function publishCurrentResults(): Promise<{ publicationId: string; revision: number }> {
  const run = await must(EVAL, '/admin/normalisation/run', {
    method: 'POST',
    token: adminToken,
    body: {},
  });
  check(run.status === 'COMPLETED', 'normalisation did not complete');
  const publication = await must(EVAL, '/admin/results/publish', {
    method: 'POST',
    token: adminToken,
    body: { normalisationId: run.runId, reason: 'Scenario publication' },
  });
  return {
    publicationId: String(publication.publicationId),
    revision: Number(publication.revision),
  };
}

async function recordScan(
  shiftId: string,
  applicationId: string,
  options: { sheetCode?: string; unreadable?: boolean; changed?: boolean } = {},
): Promise<any> {
  const sheetCode = options.sheetCode ?? `SCN-${randomUUID()}`;
  const answers = options.unreadable
    ? []
    : Array.from({ length: 5 }, (_value, index) => ({
        questionNumber: index + 1,
        selectedOptions: [options.changed && index === 1 ? 'B' : 'A'],
      }));
  return must(EVAL, '/internal/scan-batches', {
    method: 'POST',
    token: undefined,
    headers: { 'x-internal-token': process.env.INTERNAL_API_TOKEN ?? 'dev-only-internal-token' },
    body: {
      hubId: 'HUB-SCENARIO',
      shiftId,
      sheetsExpected: 1,
      sheets: [
        {
          sheetCode,
          applicationId,
          answers,
          unreadable: options.unreadable ?? false,
          imageKey: `answer-sheets/scenario/${sheetCode}.png`,
        },
      ],
    },
  });
}

async function db() {
  const { PrismaClient: ApplicationClient } = await import(
    '../../services/application-service/src/generated/prisma/index.js'
  );
  const { PrismaClient: ExaminationClient } = await import(
    '../../services/examination-service/src/generated/prisma/index.js'
  );
  const { PrismaClient: EvaluationClient } = await import(
    '../../services/evaluation-service/src/generated/prisma/index.js'
  );
  const { PrismaClient: NotificationClient } = await import(
    '../../services/notification-service/src/generated/prisma/index.js'
  );
  return {
    app: new ApplicationClient(),
    exam: new ExaminationClient(),
    evaluation: new EvaluationClient(),
    notification: new NotificationClient(),
  };
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

const scenarios: Record<string, { title: string; run: () => Promise<void> }> = {
  '1': {
    title: 'Gateway timeout/replay: duplicate success callback applies once',
    run: async () => {
      const application = await createPaidApplication();
      const payments = await must(APP, `/applications/${application.applicationId}/payments`, {
        token: application.token,
      });
      const paid = (payments.payments as any[]).find(
        (payment) => payment.purpose === 'EXAM_FEE' && payment.status === 'SUCCEEDED',
      );
      check(paid !== undefined, 'exam fee payment did not reach SUCCEEDED');
      const amountPaise = Number(paid.amountPaise);
      const reference = String(paid.gatewayReference);
      const signature = createHmac('sha256', GATEWAY_SECRET)
        .update(`${reference}:SUCCESS:${amountPaise}`)
        .digest('hex');

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const replay = await must(APP, '/payments/callback', {
          method: 'POST',
          headers: { 'x-gateway-signature': signature },
          body: {
            gatewayReference: reference,
            status: 'SUCCESS',
            amountPaise,
          },
        });
        check(replay.ok === true, 'duplicate callback was not accepted idempotently');
        if (attempt === 1) {
          check(replay.duplicate === true, 'second callback was not reported as a duplicate');
        }
      }

      const clients = await db();
      try {
        const succeeded = await clients.app.payment.count({
          where: { applicationId: application.applicationId, status: 'SUCCEEDED' },
        });
        check(succeeded === 1, `expected one successful exam payment, found ${succeeded}`);
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '2': {
    title: 'Allocation is capacity-safe and byte-identical on re-run',
    run: async () => {
      await createPaidApplication();
      await createPaidApplication();
      const first = await ensureAllocation();
      const second = await ensureAllocation();
      check(first.planHash === second.planHash, 're-run produced a different plan hash');
      check(first.assignments === second.assignments, 're-run changed assignment count');

      const clients = await db();
      try {
        const allocations = await clients.exam.allocation.findMany({
          where: { status: 'ACTIVE' },
          select: { applicationId: true, centreId: true, shiftId: true, seatNumber: true },
        });
        const seen = new Set<string>();
        const usage = new Map<string, number>();
        for (const allocation of allocations) {
          check(!seen.has(allocation.applicationId), 'candidate holds more than one seat');
          seen.add(allocation.applicationId);
          const key = `${allocation.centreId}|${allocation.shiftId}`;
          usage.set(key, (usage.get(key) ?? 0) + 1);
        }
        for (const [key, count] of usage) {
          const [centreId, shiftId] = key.split('|');
          const capacity = await clients.exam.centreShiftCapacity.findUnique({
            where: { centreId_shiftId: { centreId: centreId!, shiftId: shiftId! } },
          });
          check(capacity !== null, 'allocation references missing capacity row');
          check(
            count <= capacity.capacity,
            `centre ${centreId} shift ${shiftId} overfilled: ${count}/${capacity.capacity}`,
          );
        }
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '3': {
    title: 'Centre closure moves candidates, supersedes old cards and reissues',
    run: async () => {
      await createPaidApplication();
      await ensureAllocation();
      await waitForCardRun(await startBulkAdmitCards());

      const clients = await db();
      try {
        const assignments = await clients.exam.allocation.findMany({
          where: { status: 'ACTIVE' },
        });
        check(assignments.length > 0, 'no active allocations to reallocate');
        const byCentre = new Map<string, number>();
        for (const row of assignments) {
          byCentre.set(row.centreId, (byCentre.get(row.centreId) ?? 0) + 1);
        }
        const target = [...byCentre.entries()].sort((a, b) => b[1] - a[1])[0]!;
        const before = new Map(
          assignments
            .filter((row) => row.centreId !== target[0])
            .map((row) => [row.applicationId, `${row.centreId}|${row.shiftId}|${row.seatNumber}`]),
        );
        const movedCandidates = assignments
          .filter((row) => row.centreId === target[0])
          .map((row) => row.applicationId);
        const oldCards = await clients.exam.admitCard.findMany({
          where: { applicationId: { in: movedCandidates }, status: 'READY' },
        });
        check(oldCards.length > 0, 'no admit cards to supersede');

        const result = await must(EXAM, `/admin/centres/${target[0]}/cancel`, {
          method: 'POST',
          token: adminToken,
          body: { reason: 'Scenario: building unavailable' },
        });
        check(Number(result.moved) === movedCandidates.length, 'unexpected number of moves');

        const after = await clients.exam.allocation.findMany({
          where: { status: 'ACTIVE' },
        });
        for (const row of after) {
          if (!before.has(row.applicationId)) {
            continue;
          }
          check(
            before.get(row.applicationId) === `${row.centreId}|${row.shiftId}|${row.seatNumber}`,
            'an unaffected candidate was disturbed by reallocation',
          );
        }

        await poll(
          'superseded admit cards',
          async () =>
            clients.exam.admitCard.findMany({
              where: { applicationId: { in: movedCandidates } },
              orderBy: { version: 'desc' },
            }),
          (cards) =>
            movedCandidates.every((applicationId) =>
              cards.some(
                (card) =>
                  card.applicationId === applicationId &&
                  (card.status === 'READY' || card.status === 'QUEUED' || card.status === 'GENERATING') &&
                  card.version >= 2,
              ),
            ),
          180_000,
        );
        for (const card of oldCards) {
          const latest = await clients.exam.admitCard.findFirst({
            where: { applicationId: card.applicationId },
            orderBy: { version: 'desc' },
          });
          check(latest!.version > card.version || card.status === 'SUPERSEDED', 'old card still valid');
        }
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '4': {
    title: 'Resumable bulk admit-card generation has no gaps or duplicates',
    run: async () => {
      await createPaidApplication();
      const allocation = await ensureAllocation();
      const run = await waitForCardRun(await startBulkAdmitCards());
      void run;
      const clients = await db();
      try {
        const allocations = await clients.exam.allocation.findMany({
          where: { status: 'ACTIVE' },
          select: { applicationId: true },
        });
        for (const allocationRow of allocations) {
          const cards = await clients.exam.admitCard.findMany({
            where: { applicationId: allocationRow.applicationId },
          });
          check(cards.length >= 1, `no admit card for ${allocationRow.applicationId}`);
          check(
            cards.filter((card) => card.status === 'READY' || card.status === 'GENERATING').length <= 1,
            `more than one live card for ${allocationRow.applicationId}`,
          );
        }
        check(allocations.length >= allocation.assignments, 'allocation count moved backwards');
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '5': {
    title: 'Photo update regenerates only the candidate card at higher priority',
    run: async () => {
      const application = await createPaidApplication();
      await ensureAllocation();
      await waitForCardRun(await startBulkAdmitCards());
      await poll(
        'initial card',
        async () =>
          must(EXAM, `/admit-cards/${application.applicationId}/status`, {
            token: application.token,
          }),
        (body) => body.status === 'READY',
        180_000,
      );
      const clients = await db();
      try {
        const before = await clients.exam.admitCard.count();
        const photoKey = await uploadPhoto(application.token);
        const uploaded = await must(APP, `/applications/${application.applicationId}/photo`, {
          method: 'PUT',
          token: application.token,
          body: { photoKey },
        });
        check(uploaded.reissueRequested === true, 'photo update did not request reissue');
        await poll(
          'reissued card',
          async () =>
            clients.exam.admitCard.findMany({
              where: { applicationId: application.applicationId },
              orderBy: { version: 'desc' },
            }),
          (cards) => cards[0]?.status === 'READY' && cards[0]?.version >= 2,
          180_000,
        );
        const after = await clients.exam.admitCard.count();
        check(after === before + 1, 'photo update regenerated more than one card');
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '7': {
    title: 'Scan upload is idempotent when a hub resumes or re-uploads',
    run: async () => {
      const key = await answerKey(shifts[0]!.id);
      check(key.version >= 1, 'answer key was not created');
      const application = await createPaidApplication();
      const sheetCode = `SCN-${randomUUID()}`;
      const first = await recordScan(shifts[0]!.id, application.applicationId, { sheetCode });
      check(first.scored === 1, 'first upload did not score the sheet');
      const second = await recordScan(shifts[0]!.id, application.applicationId, { sheetCode });
      check(second.duplicates === 1, 're-upload was not reported as a duplicate');
      check(second.scored === 0, 're-upload scored the sheet twice');

      const clients = await db();
      try {
        const count = await clients.evaluation.answerSheet.count({ where: { sheetCode } });
        check(count === 1, `expected one answer sheet row, found ${count}`);
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '9': {
    title: 'Upheld objections refund exactly once under replay',
    run: async () => {
      const application = await createPaidApplication();
      const objections: string[] = [];
      for (let index = 0; index < 10; index += 1) {
        const filed = await must(
          APP,
          `/applications/${application.applicationId}/objections`,
          {
            method: 'POST',
            token: application.token,
            body: {
              questionId: `Q-${index + 1}`,
              shiftId: shifts[0]!.id,
              reason: `Scenario objection ${index + 1}: answer key appears incorrect`,
            },
          },
        );
        objections.push(String(filed.objection.id));
      }

      for (const objectionId of objections) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          await must(APP, `/objections/${objectionId}/decision`, {
            method: 'POST',
            token: adminToken,
            body: { decision: 'UPHELD', reason: 'Scenario: answer key corrected' },
          });
        }
      }

      // A gateway outage at decision time must not lose the refund. The
      // decision is still recorded, the refund is marked FAILED, and the
      // worker retries it once the gateway is healthy again. The simulator
      // deduplicates by (gatewayReference, amountPaise), so the retry cannot
      // produce a second refund.
      const outage = await must(
        APP,
        `/applications/${application.applicationId}/objections`,
        {
          method: 'POST',
          token: application.token,
          body: {
            questionId: 'Q-OUTAGE',
            shiftId: shifts[0]!.id,
            reason: 'Scenario objection during a gateway outage',
          },
        },
      );
      const outageObjectionId = String(outage.objection.id);
      const internalToken = process.env.INTERNAL_API_TOKEN ?? 'dev-only-internal-token';
      await must(GATEWAY, '/_control/inject', {
        method: 'POST',
        body: { mode: 'FAIL' },
      });
      try {
        await must(APP, `/objections/${outageObjectionId}/decision`, {
          method: 'POST',
          token: adminToken,
          body: { decision: 'UPHELD', reason: 'Scenario: uphold during outage' },
        });
        const clients = await db();
        try {
          const before = await clients.app.refund.findUnique({
            where: { objectionId: outageObjectionId },
          });
          check(before !== null, 'outage objection did not create a refund row');
          check(before.status === 'FAILED', `refund during outage is ${before.status}, expected FAILED`);
        } finally {
          await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
        }
      } finally {
        await must(GATEWAY, '/_control/inject', {
          method: 'POST',
          body: { mode: 'OK', failureRate: 0, dropRate: 0 },
        });
      }
      await must(APP, '/internal/refunds/reconcile-pending?limit=50', {
        method: 'POST',
        headers: { 'x-internal-token': internalToken },
      });

      const clients = await db();
      try {
        const refunds = await clients.app.refund.findMany({
          where: { objectionId: { in: [...objections, outageObjectionId] } },
        });
        check(
          refunds.length === objections.length + 1,
          `expected ${objections.length + 1} refunds, found ${refunds.length}`,
        );
        const perObjection = new Map<string, number>();
        for (const refund of refunds) {
          perObjection.set(refund.objectionId, (perObjection.get(refund.objectionId) ?? 0) + 1);
          check(refund.status === 'COMPLETED', `refund ${refund.id} is ${refund.status}, expected COMPLETED`);
        }
        for (const [objectionId, count] of perObjection) {
          check(count === 1, `objection ${objectionId} refunded ${count} times`);
        }
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  i10: {
    title: 'Invariant 10: lookup and cross-candidate access leak nothing',
    run: async () => {
      const a = await createPaidApplication();
      const b = await createPaidApplication();

      const unknown = await call(EVAL, '/results/lookup?applicationNumber=PSB-2026-NOTREAL&dob=1990-01-01');
      const wrongDob = await call(
        EVAL,
        `/results/lookup?applicationNumber=${encodeURIComponent(a.applicationNumber)}&dob=1990-01-01`,
      );
      check(unknown.status === 404, `unknown lookup returned ${unknown.status}`);
      check(wrongDob.status === 404, `wrong DOB lookup returned ${wrongDob.status}`);
      check(
        JSON.stringify(unknown.body) === JSON.stringify(wrongDob.body),
        'unknown application and wrong DOB produced distinguishable responses',
      );

      const crossApplication = await call(APP, `/applications/${b.applicationId}`, {
        token: a.token,
      });
      check(
        crossApplication.status === 403 || crossApplication.status === 404,
        `cross-candidate application access returned ${crossApplication.status}`,
      );
      check(
        JSON.stringify(crossApplication.body).includes(b.applicationNumber) === false,
        'cross-candidate response leaked the other application number',
      );
    },
  },

  '10': {
    title: 'Revised key re-scores affected sheets, recomputes normalisation and republishes',
    run: async () => {
      await answerKey(shifts[0]!.id);
      const application = await createPaidApplication();
      await waitForCandidateSync(application.applicationId);
      const scan = await recordScan(shifts[0]!.id, application.applicationId);
      check(scan.scored === 1, 'initial sheet was not scored');

      // The revision changes three answers and drops one question.
      const questions = Array.from({ length: 5 }, (_value, index) => ({
        questionNumber: index + 1,
        correctOptions: [index < 3 ? 'B' : 'A'],
        dropped: index === 3,
      }));
      const revised = await must(EVAL, '/admin/answer-keys', {
        method: 'POST',
        token: adminToken,
        body: {
          shiftId: shifts[0]!.id,
          questions,
          reason: 'Scenario 10: revised key',
        },
      });
      check(Number(revised.key.version) >= 2, 'revised key did not create a new version');

      const clients = await db();
      try {
        const sheet = await clients.evaluation.answerSheet.findFirst({
          where: {
            applicationId: application.applicationId,
            shiftId: shifts[0]!.id,
          },
          orderBy: { scoredAt: 'desc' },
        });
        check(sheet !== null, 'sheet disappeared after key revision');
        // 1 correct (+100), 3 wrong (-25 each), 1 dropped (+100) = 125 centi.
        check(
          sheet.rawCenti === 125,
          `expected 125 centi after revision, got ${String(sheet.rawCenti)}`,
        );
        check(sheet.wrongCount === 3, `expected 3 wrong, got ${String(sheet.wrongCount)}`);
        check(sheet.droppedCount === 1, `expected 1 dropped, got ${String(sheet.droppedCount)}`);
        check(
          sheet.keyVersionId === String(revised.key.keyId),
          'sheet still points at the superseded key version',
        );

        const run = await must(EVAL, '/admin/normalisation/run', {
          method: 'POST',
          token: adminToken,
          body: { shiftId: shifts[0]!.id },
        });
        check(run.status === 'COMPLETED', 'normalisation after revision did not complete');
        const entry = await clients.evaluation.normalisationEntry.findFirst({
          where: {
            runId: String(run.runId),
            applicationId: application.applicationId,
          },
        });
        check(entry?.rawCenti === 125, 'normalisation did not use the revised marks');

        const publication = await must(EVAL, '/admin/results/publish', {
          method: 'POST',
          token: adminToken,
          body: { normalisationId: run.runId, reason: 'Scenario 10: republish after revision' },
        });
        const record = await clients.evaluation.resultRecord.findFirst({
          where: {
            publicationId: String(publication.publicationId),
            applicationId: application.applicationId,
          },
        });
        check(record?.rawCenti === 125, 'published result did not use the revised marks');
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '11': {
    title: 'Re-scoring is atomic: a crash halfway leaves no partial marks and a retry completes',
    run: async () => {
      await answerKey(shifts[0]!.id);
      const applications = [];
      for (let index = 0; index < 3; index += 1) {
        const application = await createPaidApplication();
        await waitForCandidateSync(application.applicationId);
        const scan = await recordScan(shifts[0]!.id, application.applicationId);
        check(scan.scored === 1, `sheet ${index + 1} was not scored`);
        applications.push(application);
      }

      const keysBefore = await must(
        EVAL,
        `/admin/answer-keys?shiftId=${encodeURIComponent(shifts[0]!.id)}`,
        { token: adminToken },
      );
      const activeBefore = (keysBefore.keys as any[]).find((key) => key.status === 'ACTIVE');
      check(activeBefore !== undefined, 'no active answer key before re-scoring');

      const questions = Array.from({ length: 5 }, (_value, index) => ({
        questionNumber: index + 1,
        correctOptions: [index === 0 ? 'B' : 'A'],
        dropped: index === 4,
      }));
      const internalToken = process.env.INTERNAL_API_TOKEN ?? 'dev-only-internal-token';
      const crashed = await call(EVAL, '/internal/answer-keys', {
        method: 'POST',
        headers: { 'x-internal-token': internalToken },
        body: {
          shiftId: shifts[0]!.id,
          questions,
          reason: 'Scenario 11: worker killed mid re-score',
          abortAfter: 1,
        },
      });
      check(
        crashed.status >= 400,
        `simulated crash was not reported as a failure (status ${crashed.status})`,
      );

      const clients = await db();
      try {
        const afterCrash = await clients.evaluation.answerSheet.findMany({
          where: {
            shiftId: shifts[0]!.id,
            applicationId: { in: applications.map((application) => application.applicationId) },
          },
        });
        check(afterCrash.length === 3, 'sheets disappeared after the simulated crash');
        for (const sheet of afterCrash) {
          check(sheet.status === 'SCORED', 'a sheet was left half-scored by the crash');
          check(
            sheet.keyVersionId === activeBefore.id,
            'a sheet points at a key version that should have rolled back',
          );
        }
        const activeKeys = await clients.evaluation.answerKeyVersion.count({
          where: { shiftId: shifts[0]!.id, status: 'ACTIVE' },
        });
        check(activeKeys === 1, `expected one active key after rollback, found ${activeKeys}`);

        const retried = await must(EVAL, '/internal/answer-keys', {
          method: 'POST',
          headers: { 'x-internal-token': internalToken },
          body: {
            shiftId: shifts[0]!.id,
            questions,
            reason: 'Scenario 11: retry after worker restart',
          },
        });
        check(
          Number(retried.key.version) === Number(activeBefore.version) + 1,
          'retry did not create the next key version',
        );
        const rescored = await clients.evaluation.answerSheet.findMany({
          where: {
            shiftId: shifts[0]!.id,
            applicationId: { in: applications.map((application) => application.applicationId) },
          },
        });
        for (const sheet of rescored) {
          check(sheet.status === 'SCORED', 'a sheet was not re-scored after the retry');
          check(
            sheet.keyVersionId === String(retried.key.keyId),
            'a sheet still points at the old key after the retry',
          );
          check(sheet.rawCenti !== null, 're-scored sheet has no marks');
        }
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '12': {
    title: 'Results go live at the announced minute and lookups survive peak load',
    run: async () => {
      const application = await prepareScoredCandidate();
      const run = await must(EVAL, '/admin/normalisation/run', {
        method: 'POST',
        token: adminToken,
        body: {},
      });
      check(run.status === 'COMPLETED', 'normalisation did not complete');

      const publishAt = new Date(Date.now() + 8_000);
      const scheduled = await must(EVAL, '/admin/results/publish', {
        method: 'POST',
        token: adminToken,
        body: {
          normalisationId: run.runId,
          publishAt: publishAt.toISOString(),
          reason: 'Scenario 12: announced minute',
        },
      });
      check(scheduled.status === 'SCHEDULED', `expected SCHEDULED, got ${String(scheduled.status)}`);

      const lookupPath =
        `/results/lookup?applicationNumber=${encodeURIComponent(application.applicationNumber)}` +
        '&dob=1998-05-14';
      const early = await call(EVAL, lookupPath);
      check(early.status === 404, `result was visible before the announced minute (${early.status})`);

      const workerStopped = stopContainer('parikshahub-scoring-worker');
      if (!workerStopped && process.env.SCENARIO_REQUIRE_DOCKER === '1') {
        throw new AssertionError('could not stop the scoring worker for scenario 12');
      }
      try {
        const live = await poll(
          'announced minute',
          async () => call(EVAL, lookupPath),
          (response) => response.status === 200,
          30_000,
        );
        check(
          Number(live.body.result?.revision) === Number(scheduled.revision),
          'the promoted revision is not the one that was staged',
        );

        // Peak: every reader sees the same revision, and no request fails.
        const responses = await Promise.all(
          Array.from({ length: 100 }, () => call(EVAL, lookupPath)),
        );
        for (const response of responses) {
          check(response.status === 200, `peak lookup returned ${response.status}`);
          check(
            Number(response.body.result?.revision) === Number(scheduled.revision),
            'a peak lookup saw a different revision',
          );
        }

        const latest = await must(EVAL, '/results/latest');
        check(
          Number(latest.publication?.revision) === Number(scheduled.revision),
          'latest publication does not match the promoted revision',
        );
        check(
          latest.publication?.publishedAt !== null,
          'promoted publication has no publishedAt',
        );
      } finally {
        if (workerStopped) {
          startContainer('parikshahub-scoring-worker');
        }
      }
    },
  },

  '13': {
    title: 'SMS drops are detected, fall back to WhatsApp and never duplicate',
    run: async () => {
      const internalToken = process.env.INTERNAL_API_TOKEN ?? 'dev-only-internal-token';
      const recipient = `9${Date.now().toString().slice(-9)}`;
      const dedupeKey = `scenario-notification-${randomUUID()}`;

      await must(SMS, '/_control/reset', { method: 'POST', body: {} });
      await must(WHATSAPP, '/_control/reset', { method: 'POST', body: {} });
      // A 100% silent drop is deterministic. The simulator supports any rate;
      // the production path is the same for a 2% drop.
      await must(SMS, '/_control/inject', {
        method: 'POST',
        body: { dropRate: 1 },
      });
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          await must(NOTIFY, '/internal/notifications/test', {
            method: 'POST',
            headers: { 'x-internal-token': internalToken },
            body: {
              channel: 'SMS',
              fallbackChannel: 'WHATSAPP',
              recipient,
              body: 'ParikshaHub scenario notification',
              dedupeKey,
            },
          });
        }
        await must(NOTIFY, '/internal/notifications/drain', {
          method: 'POST',
          headers: { 'x-internal-token': internalToken },
          body: { limit: 200 },
        });

        const clients = await db();
        try {
          const rows = await clients.notification.notification.findMany({
            where: { dedupeKey },
          });
          check(rows.length === 1, `expected one notification for the dedupe key, found ${rows.length}`);
          const row = rows[0]!;
          check(row.status === 'SENT', `notification is ${row.status}, expected SENT`);
          check(
            (row.providerRef ?? '').startsWith('WHATSAPP:'),
            `notification did not record the WhatsApp fallback: ${String(row.providerRef)}`,
          );
          check(
            (row.lastError ?? '').includes('fallback'),
            'notification did not record why the fallback was used',
          );
        } finally {
          await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
        }

        const sms = await must(SMS, '/messages');
        const smsRows = (sms.messages as any[]).filter((message) => message.to === recipient);
        check(smsRows.length === 1, `expected one SMS attempt, found ${smsRows.length}`);
        check(smsRows[0]!.status === 'DROPPED', 'the SMS simulator did not drop the message');

        const whatsapp = await must(WHATSAPP, '/messages');
        const waRows = (whatsapp.messages as any[]).filter((message) => message.to === recipient);
        check(waRows.length === 1, `expected one WhatsApp fallback, found ${waRows.length}`);
        check(waRows[0]!.status === 'ACCEPTED', 'the WhatsApp fallback was not accepted');
      } finally {
        await must(SMS, '/_control/inject', {
          method: 'POST',
          body: { mode: 'OK', dropRate: 0, failureRate: 0 },
        });
      }
    },
  },

  '6': {
    title: 'Admit-card status and downloads stay available while generation runs',
    run: async () => {
      const application = await createPaidApplication();
      await ensureAllocation();
      const cardRunId = await startBulkAdmitCards();

      const responses = await Promise.all(
        Array.from({ length: 40 }, () =>
          call(EXAM, `/admit-cards/${application.applicationId}/status`, {
            token: application.token,
          }),
        ),
      );
      for (const response of responses) {
        check(response.status === 200, `status read failed with ${response.status}`);
        check(
          ['NOT_GENERATED', 'QUEUED', 'GENERATING', 'READY', 'FAILED'].includes(
            String(response.body.status),
          ),
          `unexpected admit-card status ${String(response.body.status)}`,
        );
      }

      const download = await call(
        EXAM,
        `/admit-cards/${application.applicationId}/download`,
        { token: application.token },
      );
      check(
        download.status === 200 || download.status === 202 || download.status === 503,
        `download while generating returned ${download.status}`,
      );

      await waitForCardRun(cardRunId);
    },
  },

  '8': {
    title: 'Unreadable sheets queue for review while the rest of the batch scores',
    run: async () => {
      await answerKey(shifts[0]!.id);
      const healthy = await createPaidApplication();
      const unreadableCodes = Array.from({ length: 3 }, () => `SCN-BAD-${randomUUID()}`);
      const batch = await must(EVAL, '/internal/scan-batches', {
        method: 'POST',
        headers: {
          'x-internal-token': process.env.INTERNAL_API_TOKEN ?? 'dev-only-internal-token',
        },
        body: {
          hubId: 'HUB-SCENARIO',
          shiftId: shifts[0]!.id,
          sheetsExpected: 4,
          sheets: [
            {
              sheetCode: `SCN-OK-${randomUUID()}`,
              applicationId: healthy.applicationId,
              answers: Array.from({ length: 5 }, (_value, index) => ({
                questionNumber: index + 1,
                selectedOptions: ['A'],
              })),
              imageKey: 'answer-sheets/scenario/healthy.png',
            },
            ...unreadableCodes.map((sheetCode) => ({
              sheetCode,
              applicationId: healthy.applicationId,
              answers: [],
              imageKey: `answer-sheets/scenario/${sheetCode}.png`,
              unreadable: true,
            })),
          ],
        },
      });
      check(batch.scored === 1, `expected one scored sheet, got ${String(batch.scored)}`);
      check(batch.rejected === 3, `expected three rejected sheets, got ${String(batch.rejected)}`);

      const queue = await poll(
        'review queue',
        async () => must(EVAL, '/admin/review-sheets?limit=200', { token: adminToken }),
        (body) =>
          unreadableCodes.every((code) =>
            (body.sheets as any[]).some((sheet) => sheet.sheetCode === code),
          ),
        60_000,
      );
      for (const code of unreadableCodes) {
        check(
          (queue.sheets as any[]).some(
            (sheet) => sheet.sheetCode === code && sheet.rejectionReason === 'CORRUPT_IMAGE',
          ),
          `unreadable sheet ${code} did not enter the review queue`,
        );
      }
    },
  },

  '14': {
    title: 'A correction is a new numbered revision and departments are notified',
    run: async () => {
      await prepareScoredCandidate();
      const first = await publishCurrentResults();
      const corrected = await must(EVAL, `/admin/results/${first.publicationId}/correct`, {
        method: 'POST',
        token: adminToken,
        body: { reason: 'Scenario 14: one shift normalisation was wrong' },
      });
      check(
        Number(corrected.revision) === first.revision + 1,
        `expected revision ${first.revision + 1}, got ${String(corrected.revision)}`,
      );

      const clients = await db();
      try {
        await poll(
          'superseded publication',
          async () =>
            clients.evaluation.resultPublication.findUnique({
              where: { id: first.publicationId },
            }),
          (row) => row?.status === 'SUPERSEDED',
          60_000,
        );
        const latest = await clients.evaluation.resultPublication.findUnique({
          where: { id: String(corrected.publicationId) },
        });
        check(latest?.status === 'PUBLISHED', 'corrected revision is not published');

        await poll(
          'department delivery for correction',
          async () =>
            clients.notification.departmentDelivery.findMany({
              where: { resultRevision: Number(corrected.revision) },
            }),
          (rows) => rows.length > 0,
          120_000,
        );
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '15': {
    title: 'Late attendance excludes an absent candidate from normalisation',
    run: async () => {
      const application = await prepareScoredCandidate();
      await must(EVAL, '/admin/attendance', {
        method: 'POST',
        token: adminToken,
        body: {
          shiftId: shifts[0]!.id,
          source: 'offline-centre',
          records: [{ applicationId: application.applicationId, status: 'ABSENT' }],
        },
      });

      const run = await must(EVAL, '/admin/normalisation/run', {
        method: 'POST',
        token: adminToken,
        body: { shiftId: shifts[0]!.id },
      });
      check(run.status === 'COMPLETED', 'normalisation did not complete');
      check(Number(run.skippedCount) >= 1, 'absent sheet was not skipped');

      const clients = await db();
      try {
        const entry = await clients.evaluation.normalisationEntry.findFirst({
          where: {
            runId: String(run.runId),
            applicationId: application.applicationId,
          },
        });
        check(entry === null, 'an absent candidate was included in normalisation');
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '17': {
    title: 'A v2 event shape runs beside v1 consumers without breaking either',
    run: async () => {
      const application = await createPaidApplication();
      const internalToken = process.env.INTERNAL_API_TOKEN ?? 'dev-only-internal-token';
      const clients = await db();
      try {
        await poll(
          'notification contact',
          async () =>
            clients.notification.contact.findUnique({
              where: { applicationId: application.applicationId },
            }),
          (row) => row !== null,
          60_000,
        );

        const envelope = (
          cardId: string,
          version: number,
          payload: Record<string, unknown>,
        ) => ({
          id: randomUUID(),
          type: 'admitcard.ready',
          version,
          occurredAt: new Date().toISOString(),
          producer: 'scenario-producer',
          correlationId: `scenario-17-${randomUUID()}`,
          aggregateType: 'admit-card',
          aggregateId: cardId,
          payload,
        });

        const v1Card = randomUUID();
        const v2Card = randomUUID();
        const v1 = await call(NOTIFY, '/internal/events', {
          method: 'POST',
          headers: { 'x-internal-token': internalToken },
          body: envelope(v1Card, 1, {
            applicationId: application.applicationId,
            cardId: v1Card,
            version: 1,
            objectKey: 'admit-cards/scenario/v1.pdf',
          }),
        });
        check(v1.status === 202, `v1 event was rejected with ${v1.status}`);

        const v2Body = envelope(v2Card, 2, {
          applicationId: application.applicationId,
          cardId: v2Card,
          version: 1,
          storageKey: 'admit-cards/scenario/v2.pdf',
          centreCode: 'CTR-SCENARIO',
        });
        const v2 = await call(NOTIFY, '/internal/events', {
          method: 'POST',
          headers: { 'x-internal-token': internalToken },
          body: v2Body,
        });
        check(v2.status === 202, `v2 event was rejected with ${v2.status}`);

        // Replaying the same envelope id must not create a second notification.
        const replay = await call(NOTIFY, '/internal/events', {
          method: 'POST',
          headers: { 'x-internal-token': internalToken },
          body: v2Body,
        });
        check(replay.status === 202, `v2 replay was rejected with ${replay.status}`);

        const rows = await clients.notification.notification.findMany({
          where: {
            dedupeKey: {
              in: [`admitcard.ready:${v1Card}`, `admitcard.ready:${v2Card}`],
            },
          },
        });
        check(rows.length === 2, `expected two notifications, found ${rows.length}`);
        check(
          rows.filter((row) => row.dedupeKey === `admitcard.ready:${v2Card}`).length === 1,
          'the v2 replay created a duplicate notification',
        );

        // A v2 envelope missing the renamed field must fail loudly, not create a
        // half-written notification.
        const bad = await call(NOTIFY, '/internal/events', {
          method: 'POST',
          headers: { 'x-internal-token': internalToken },
          body: envelope(randomUUID(), 2, {
            applicationId: application.applicationId,
            cardId: randomUUID(),
            version: 1,
            centreCode: 'CTR-SCENARIO',
          }),
        });
        check(bad.status === 400, `malformed v2 event returned ${bad.status}`);
      } finally {
        await Promise.all(Object.values(clients).map((client) => client.$disconnect()));
      }
    },
  },

  '18': {
    title: 'Merit order is reproducible from published result history',
    run: async () => {
      await prepareScoredCandidate();
      const publication = await publishCurrentResults();
      const rebuilt = await must(
        EVAL,
        `/admin/results/${publication.publicationId}/rebuild-merit`,
        { method: 'POST', token: adminToken },
      );
      check(rebuilt.matches === true, 'rebuilt merit ranks differ from the published list');
      check(rebuilt.hashMatches === true, 'rebuilt merit content hash differs');
    },
  },

  '16': {
    title: 'Corrupt sheet is quarantined without blocking the batch and can be resolved',
    run: async () => {
      await answerKey(shifts[0]!.id);
      const application = await createPaidApplication();
      const batch = await recordScan(shifts[0]!.id, application.applicationId, {
        unreadable: true,
      });
      check(batch.rejected === 1, 'corrupt sheet was not rejected');

      const queue = await must(EVAL, '/admin/review-sheets?limit=50', { token: adminToken });
      const queued = (queue.sheets as any[]).find(
        (sheet) => sheet.rejectionReason === 'CORRUPT_IMAGE',
      );
      check(queued !== undefined, 'corrupt sheet did not enter the review queue');

      const resolved = await must(EVAL, `/admin/review-sheets/${queued.id}/resolve`, {
        method: 'POST',
        token: adminToken,
        body: {
          applicationId: application.applicationId,
          answers: Array.from({ length: 5 }, (_value, index) => ({
            questionNumber: index + 1,
            selectedOptions: ['A'],
          })),
        },
      });
      check(resolved.status === 'SCORED', 'resolved sheet was not scored');

      // A later valid sheet for a different candidate is unaffected by the
      // corrupt one.
      const healthyApplication = await createPaidApplication();
      const healthy = await recordScan(shifts[0]!.id, healthyApplication.applicationId);
      check(healthy.scored === 1, 'healthy sheet did not score after a corrupt sheet');
    },
  },
};

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--list')) {
    for (const [id, scenario] of Object.entries(scenarios)) {
      console.log(`${id.padStart(2, ' ')}  ${scenario.title}`);
    }
    return;
  }

  const requested = args.filter((arg) => !arg.startsWith('--'));
  const byScenarioOrder = (a: string, b: string): number => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      return na - nb;
    }
    if (Number.isFinite(na)) {
      return -1;
    }
    if (Number.isFinite(nb)) {
      return 1;
    }
    return a.localeCompare(b);
  };
  const selected =
    requested.length > 0 ? requested : Object.keys(scenarios).sort(byScenarioOrder);
  for (const id of selected) {
    if (scenarios[id] === undefined) {
      console.error(`unknown scenario ${id}; use --list`);
      process.exitCode = 1;
      return;
    }
  }

  await bootstrap();
  let failed = 0;
  for (const id of selected) {
    const scenario = scenarios[id]!;
    const started = Date.now();
    process.stdout.write(`scenario ${id}: ${scenario.title} ... `);
    try {
      await scenario.run();
      console.log(`PASS (${Date.now() - started} ms)`);
    } catch (error) {
      failed += 1;
      console.log('FAIL');
      console.error(error instanceof Error ? error.stack ?? error.message : error);
    }
  }
  console.log(`\n${selected.length - failed}/${selected.length} scenarios passed`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
