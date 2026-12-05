/**
 * Seeds the evaluation/scanning/workflow demo used by the admin operations
 * dashboard, and deliberately replays a scan batch to prove duplicate sheets do
 * not create duplicate scores.
 *
 * Run after the stack is up:
 *   npm run seed:admin-demo
 */
const APP = process.env.APP_URL ?? 'http://127.0.0.1:4001';
const EXAM = process.env.EXAM_URL ?? 'http://127.0.0.1:4002';
const EVALUATION = process.env.EVALUATION_URL ?? 'http://127.0.0.1:4003';
const NOTIFICATION = process.env.NOTIFICATION_URL ?? 'http://127.0.0.1:4004';

interface RequestOptions {
  method?: string;
  token?: string;
  body?: unknown;
}

async function call<T>(url: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token !== undefined) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${options.method ?? 'GET'} ${url} failed (${response.status}): ${text}`);
  }
  return (text.length === 0 ? {} : JSON.parse(text)) as T;
}

async function loginAdmin(): Promise<string> {
  try {
    const login = await call<{ token: string }>(`${APP}/auth/login`, {
      method: 'POST',
      body: { email: 'admin', password: 'admin' },
    });
    return login.token;
  } catch {
    const login = await call<{ token: string }>(`${APP}/auth/login`, {
      method: 'POST',
      body: { email: 'admin@pariksha.gov.in', password: 'Admin@12345' },
    });
    return login.token;
  }
}

async function main(): Promise<void> {
  const token = await loginAdmin();
  const auth = { token };

  const shiftsResponse = await call<{ shifts: Array<{ id: string; code: string }> }>(
    `${EXAM}/shifts`,
  );
  const shift =
    shiftsResponse.shifts.find((item) => item.code === 'D1-S1') ?? shiftsResponse.shifts[0];
  if (shift === undefined) throw new Error('No examination shift configured');

  const applicationResponse = await call<{
    items: Array<{
      id: string;
      applicationNumber: string;
      status: string;
      submittedAt: string | null;
    }>;
  }>(`${APP}/admin/applications?pageSize=100`, auth);
  const applications = applicationResponse.items.filter(
    (application) =>
      (application.status === 'FEE_PAID' || application.status === 'FEE_WAIVED') &&
      application.submittedAt !== null,
  );
  if (applications.length === 0) throw new Error('No submitted applications available');
  console.log(
    `Using ${applications.length} submitted application(s) on shift ${shift.code}`,
  );

  const questions = [
    { questionNumber: 1, correctOptions: ['A'], dropped: false },
    { questionNumber: 2, correctOptions: ['B'], dropped: false },
    { questionNumber: 3, correctOptions: ['C'], dropped: false },
    { questionNumber: 4, correctOptions: ['A', 'C'], dropped: false },
    { questionNumber: 5, correctOptions: ['A'], dropped: true },
  ];

  const existingKeys = await call<{ keys: Array<{ version: number }> }>(
    `${EVALUATION}/admin/answer-keys?shiftId=${encodeURIComponent(shift.id)}`,
    auth,
  );
  if (existingKeys.keys.length === 0) {
    const key = await call<{ key: { version: number; questions: number } }>(
      `${EVALUATION}/admin/answer-keys`,
      {
        ...auth,
        method: 'POST',
        body: {
          shiftId: shift.id,
          questions,
          reason: 'Demo provisional answer key',
        },
      },
    );
    console.log(`Published answer key v${key.key.version} with ${key.key.questions} questions`);
  } else {
    console.log(`Answer key already present (v${existingKeys.keys[0]?.version})`);
  }

  const variants = [
    [
      { questionNumber: 1, selectedOptions: ['A'] },
      { questionNumber: 2, selectedOptions: ['B'] },
      { questionNumber: 3, selectedOptions: ['C'] },
      { questionNumber: 4, selectedOptions: ['A', 'C'] },
      { questionNumber: 5, selectedOptions: [] },
    ],
    [
      { questionNumber: 1, selectedOptions: ['A'] },
      { questionNumber: 2, selectedOptions: ['D'] },
      { questionNumber: 3, selectedOptions: ['C'] },
      { questionNumber: 4, selectedOptions: ['A'] },
      { questionNumber: 5, selectedOptions: ['B'] },
    ],
    [
      { questionNumber: 1, selectedOptions: ['B'] },
      { questionNumber: 2, selectedOptions: ['B'] },
      { questionNumber: 3, selectedOptions: ['A'] },
      { questionNumber: 4, selectedOptions: ['C'] },
      { questionNumber: 5, selectedOptions: [] },
    ],
    [
      { questionNumber: 1, selectedOptions: ['A'] },
      { questionNumber: 2, selectedOptions: ['B'] },
      { questionNumber: 3, selectedOptions: ['D'] },
      { questionNumber: 4, selectedOptions: ['A', 'C'] },
      { questionNumber: 5, selectedOptions: ['A'] },
    ],
    [
      { questionNumber: 1, selectedOptions: ['C'] },
      { questionNumber: 2, selectedOptions: ['A'] },
      { questionNumber: 3, selectedOptions: ['B'] },
      { questionNumber: 4, selectedOptions: ['B'] },
      { questionNumber: 5, selectedOptions: ['D'] },
    ],
  ];

  const sheets = applications.map((application, index) => ({
    sheetCode: `DEMO-${application.applicationNumber}`,
    applicationId: application.id,
    imageKey: `demo-scans/${application.applicationNumber}.png`,
    answers: variants[index % variants.length],
  }));
  const batchBody = {
    hubId: 'HUB-DEMO-01',
    shiftId: shift.id,
    sheetsExpected: sheets.length,
    sheets,
  };

  const batchesResponse = await call<{
    batches: Array<{ id: string; hubId: string; sheetsReceived: number; sheetsScored: number }>;
  }>(`${EVALUATION}/admin/scan-batches`, auth);
  const existingBatch = batchesResponse.batches.find((batch) => batch.hubId === 'HUB-DEMO-01');
  if (existingBatch === undefined) {
    const batch = await call<{
      batchId: string;
      received: number;
      scored: number;
      rejected: number;
      duplicates: number;
    }>(`${EVALUATION}/admin/scan-batches`, {
      ...auth,
      method: 'POST',
      body: batchBody,
    });
    console.log(
      `Ingested demo scan batch ${batch.batchId}: received=${batch.received} scored=${batch.scored} rejected=${batch.rejected}`,
    );
  } else {
    console.log(`Demo scan batch already present (${existingBatch.id.slice(0, 8)})`);
  }

  // Duplicate check: replaying the same sheet codes must not score twice.
  const existingReplay = batchesResponse.batches.find(
    (batch) => batch.hubId === 'HUB-DEMO-01-REPLAY',
  );
  if (existingReplay === undefined) {
    const replay = await call<{
      batchId: string;
      received: number;
      scored: number;
      rejected: number;
      duplicates: number;
    }>(`${EVALUATION}/admin/scan-batches`, {
      ...auth,
      method: 'POST',
      body: { ...batchBody, hubId: 'HUB-DEMO-01-REPLAY' },
    });
    console.log(
      `Duplicate replay: received=${replay.received} scored=${replay.scored} duplicates=${replay.duplicates}`,
    );
    console.log(
      replay.duplicates === sheets.length
        ? 'Duplicate check PASS: every replayed sheet was deduplicated'
        : 'Duplicate check FAIL: expected all replayed sheets to be duplicates',
    );
  } else {
    console.log('Duplicate replay batch already present');
  }

  // Attendance is required before normalisation.
  await call(`${EVALUATION}/admin/attendance`, {
    ...auth,
    method: 'POST',
    body: {
      shiftId: shift.id,
      source: 'admin-demo-seed',
      records: applications.map((application) => ({
        applicationId: application.id,
        status: 'PRESENT',
      })),
    },
  });
  console.log(`Marked ${applications.length} candidate(s) present`);

  const publicationsResponse = await call<{ publications: Array<{ id: string; revision: number }> }>(
    `${EVALUATION}/admin/results`,
    auth,
  );
  if (publicationsResponse.publications.length === 0) {
    try {
      const run = await call<{
        runId: string;
        status: string;
        candidateCount: number;
      }>(`${EVALUATION}/admin/normalisation/run`, {
        ...auth,
        method: 'POST',
        body: {},
      });
      console.log(
        `Normalisation ${run.status}: ${run.candidateCount} candidate(s), run ${run.runId.slice(0, 8)}`,
      );
      const publication = await call<{ revision: number; resultCount: number }>(
        `${EVALUATION}/admin/results/publish`,
        {
          ...auth,
          method: 'POST',
          body: {
            normalisationId: run.runId,
            reason: 'Admin demo result publication',
          },
        },
      );
      console.log(
        `Published result revision ${publication.revision} with ${publication.resultCount} record(s)`,
      );
    } catch (error) {
      console.warn(
        `Normalisation/publication seed skipped: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  } else {
    console.log(`Result already published (revision ${publicationsResponse.publications[0]?.revision})`);
  }

  // Give the notification worker a moment to fan out result notifications and
  // department deliveries before summarising the admin workflow data.
  await new Promise((resolve) => setTimeout(resolve, 4_000));
  try {
    const stats = await call<Record<string, any>>(
      `${NOTIFICATION}/admin/notifications/stats`,
      auth,
    );
    const deliveries = await call<{ deliveries: Array<{ status: string }> }>(
      `${NOTIFICATION}/admin/departments/deliveries`,
      auth,
    );
    const fanouts = await call<{ fanouts: Array<{ status: string }> }>(
      `${NOTIFICATION}/admin/fanouts`,
      auth,
    );
    console.log('Demo workflow summary:', {
      notifications: stats.notifications ?? {},
      contacts: stats.contacts ?? 0,
      fanouts: fanouts.fanouts.length,
      departmentDeliveries: deliveries.deliveries.length,
    });
  } catch (error) {
    console.warn(
      `Notification summary unavailable: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

main().catch((error) => {
  console.error('admin demo seed failed', error);
  process.exitCode = 1;
});
