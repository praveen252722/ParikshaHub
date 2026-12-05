import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { z } from 'zod';
import { QUEUES } from '@parikshahub/event-contracts';
import {
  applyInjection,
  createSimulatorApp,
  startSimulator,
} from '@parikshahub/simulator-kit';

const PORT = Number(process.env.PORT ?? 4014);
const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
const EVALUATION_URL = process.env.EVALUATION_SERVICE_URL ?? 'http://127.0.0.1:4003';
const INTERNAL_TOKEN = process.env.INTERNAL_API_TOKEN ?? 'dev-only-internal-token';

function redisConnection(url: string) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: parsed.port === '' ? 6379 : Number(parsed.port),
    db: parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : 0,
    ...(parsed.password === '' ? {} : { password: decodeURIComponent(parsed.password) }),
    ...(parsed.username === '' ? {} : { username: decodeURIComponent(parsed.username) }),
  };
}

const queue = new Queue(QUEUES.scanIngest, {
  connection: redisConnection(REDIS_URL),
  defaultJobOptions: { attempts: 8, backoff: { type: 'exponential', delay: 2_000 } },
});

const batchSchema = z.object({
  hubId: z.string().min(1).max(80),
  shiftId: z.string().min(1).max(80),
  sheetsExpected: z.number().int().nonnegative().optional(),
  sync: z.boolean().default(false),
  sheets: z
    .array(
      z.object({
        sheetCode: z.string().min(1),
        applicationId: z.string().uuid().optional(),
        answers: z.array(
          z.object({
            questionNumber: z.number().int().positive(),
            selectedOptions: z.array(z.string().min(1)).default([]),
          }),
        ),
        imageKey: z.string().optional(),
        unreadable: z.boolean().default(false),
      }),
    )
    .min(1),
});

interface Submission {
  batchId: string;
  hubId: string;
  shiftId: string;
  sheets: number;
  status: 'QUEUED' | 'SYNCED' | 'FAILED';
  result?: unknown;
  createdAt: string;
}

const submissions = new Map<string, Submission>();

const app = createSimulatorApp('scanning-hub');

app.post('/hub/batches', async (req, res) => {
  if (await applyInjection(req, res)) {
    return;
  }
  const body = batchSchema.parse(req.body);
  const batchId = randomUUID();

  // Drop-sheet injection simulates a hub that lost pages before upload.
  const drop = Math.max(0, Number(req.header('x-drop-sheets') ?? 0));
  const sheets = drop > 0 ? body.sheets.slice(drop) : body.sheets;

  const jobPayload = {
    hubId: body.hubId,
    shiftId: body.shiftId,
    sheetsExpected: body.sheetsExpected ?? body.sheets.length,
    sheets,
    correlationId: batchId,
  };

  if (body.sync) {
    try {
      const response = await fetch(`${EVALUATION_URL}/internal/scan-batches`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-internal-token': INTERNAL_TOKEN,
          'x-correlation-id': batchId,
        },
        body: JSON.stringify(jobPayload),
        signal: AbortSignal.timeout(120_000),
      });
      const result = (await response.json()) as unknown;
      submissions.set(batchId, {
        batchId,
        hubId: body.hubId,
        shiftId: body.shiftId,
        sheets: sheets.length,
        status: response.ok ? 'SYNCED' : 'FAILED',
        result,
        createdAt: new Date().toISOString(),
      });
      res.status(response.status).json({ batchId, result });
      return;
    } catch (error) {
      submissions.set(batchId, {
        batchId,
        hubId: body.hubId,
        shiftId: body.shiftId,
        sheets: sheets.length,
        status: 'FAILED',
        result: { error: error instanceof Error ? error.message : String(error) },
        createdAt: new Date().toISOString(),
      });
      res.status(502).json({
        batchId,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
  }

  const job = await queue.add('ingest', jobPayload, {
    jobId: `scan:${batchId}`,
  });
  submissions.set(batchId, {
    batchId,
    hubId: body.hubId,
    shiftId: body.shiftId,
    sheets: sheets.length,
    status: 'QUEUED',
    result: { jobId: job.id },
    createdAt: new Date().toISOString(),
  });
  res.status(202).json({ batchId, queued: true, jobId: job.id, sheets: sheets.length });
});

app.get('/hub/batches', (_req, res) => {
  res.json({ batches: [...submissions.values()] });
});

app.get('/hub/batches/:batchId', (req, res) => {
  const submission = submissions.get(req.params.batchId ?? '');
  if (submission === undefined) {
    res.status(404).json({ ok: false, error: 'batch not found' });
    return;
  }
  res.json(submission);
});

app.post('/_control/reset', async (_req, res) => {
  submissions.clear();
  await queue.obliterate({ force: true }).catch(() => undefined);
  res.json({ ok: true });
});

startSimulator(app, 'scanning-hub', PORT);
