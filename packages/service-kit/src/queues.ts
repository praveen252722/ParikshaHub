import { Queue, Worker, type JobsOptions } from 'bullmq';

export interface RedisConnectionOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db: number;
}

export function parseRedisUrl(url: string): RedisConnectionOptions {
  const parsed = new URL(url);
  const db = parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : 0;
  const options: RedisConnectionOptions = {
    host: parsed.hostname,
    port: parsed.port === '' ? 6379 : Number(parsed.port),
    db: Number.isInteger(db) ? db : 0,
  };
  if (parsed.username !== '') {
    options.username = decodeURIComponent(parsed.username);
  }
  if (parsed.password !== '') {
    options.password = decodeURIComponent(parsed.password);
  }
  return options;
}

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 6,
  backoff: { type: 'exponential', delay: 2_000 },
  removeOnComplete: { count: 2_000 },
  removeOnFail: { count: 5_000 },
};

export function createQueue(name: string, redisUrl: string): Queue {
  return new Queue(name, {
    connection: parseRedisUrl(redisUrl),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
}

export interface WorkerSettings {
  concurrency?: number;
  lockDurationMs?: number;
  maxStalledCount?: number;
}

export function createWorker<T>(
  name: string,
  redisUrl: string,
  processor: (job: { id?: string; name: string; data: T; attemptsMade: number }) => Promise<unknown>,
  settings: WorkerSettings = {},
): Worker<T> {
  return new Worker<T>(
    name,
    async (job) =>
      processor({
        id: job.id,
        name: job.name,
        data: job.data,
        attemptsMade: job.attemptsMade,
      }),
    {
      connection: parseRedisUrl(redisUrl),
      concurrency: settings.concurrency ?? 2,
      lockDuration: settings.lockDurationMs ?? 60_000,
      maxStalledCount: settings.maxStalledCount ?? 3,
      autorun: true,
    },
  );
}

export async function enqueue<T>(
  queue: Queue,
  name: string,
  data: T,
  options: JobsOptions = {},
): Promise<string | undefined> {
  const job = await queue.add(name, data, options);
  return job.id;
}
