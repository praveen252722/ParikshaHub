import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { Redis } from 'ioredis';
import amqp from 'amqplib';
import { Client as MinioClient } from 'minio';

/**
 * Real infrastructure smoke test. Connects to every dependency started by
 * docker-compose.yml and fails non-zero if one is unreachable or misconfigured.
 *
 * Defaults mirror docker-compose.yml, so this runs with no .env file.
 */

const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const DATABASES = [
  'pariksha_application',
  'pariksha_examination',
  'pariksha_evaluation',
  'pariksha_notification',
] as const;

const postgres = {
  host: process.env.POSTGRES_HOST ?? '127.0.0.1',
  port: Number(process.env.POSTGRES_PORT ?? 5432),
  user: process.env.POSTGRES_USER ?? 'pariksha',
  password: process.env.POSTGRES_PASSWORD ?? 'pariksha_dev_password',
};

const redis = {
  host: process.env.REDIS_HOST ?? '127.0.0.1',
  port: Number(process.env.REDIS_PORT ?? 6379),
};

const rabbit = {
  host: process.env.RABBITMQ_HOST ?? '127.0.0.1',
  port: Number(process.env.RABBITMQ_PORT ?? 5672),
  user: process.env.RABBITMQ_USER ?? 'pariksha',
  password: process.env.RABBITMQ_PASSWORD ?? 'pariksha_dev_password',
};

const minio = {
  endPoint: process.env.MINIO_HOST ?? '127.0.0.1',
  port: Number(process.env.MINIO_PORT ?? 9000),
  accessKey: process.env.MINIO_ROOT_USER ?? 'pariksha',
  secretKey: process.env.MINIO_ROOT_PASSWORD ?? 'pariksha_dev_password',
  bucket: process.env.MINIO_BUCKET ?? 'parikshahub-documents',
};

const TIMEOUT_MS = 4000;

async function checkPostgres(): Promise<string> {
  const reachable: string[] = [];

  for (const database of DATABASES) {
    const client = new pg.Client({
      ...postgres,
      database,
      connectionTimeoutMillis: TIMEOUT_MS,
    });
    await client.connect();
    try {
      const result = await client.query<{ db: string }>('SELECT current_database() AS db');
      reachable.push(result.rows[0]?.db ?? database);
    } finally {
      await client.end();
    }
  }

  return `${reachable.length}/${DATABASES.length} databases (${reachable.join(', ')})`;
}

async function checkRedis(): Promise<string> {
  const client = new Redis({
    ...redis,
    lazyConnect: true,
    connectTimeout: TIMEOUT_MS,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
    enableOfflineQueue: false,
  });

  try {
    // ioredis emits 'error' on connection failure; swallow it here because the
    // rejected connect/ping promise below is the authoritative result.
    client.on('error', () => undefined);
    await client.connect();
    const pong = await client.ping();
    const server = await client.info('server');
    const version = server.match(/redis_version:([^\r\n]+)/)?.[1] ?? 'unknown';
    return `${pong}, version ${version}`;
  } finally {
    client.disconnect();
  }
}

async function checkRabbitMq(): Promise<string> {
  const url = `amqp://${encodeURIComponent(rabbit.user)}:${encodeURIComponent(
    rabbit.password,
  )}@${rabbit.host}:${rabbit.port}`;
  const connection = await amqp.connect(url, { timeout: TIMEOUT_MS });

  try {
    const channel = await connection.createChannel();
    const queue = `parikshahub.infra-check.${Date.now()}`;
    await channel.assertQueue(queue, { durable: false, autoDelete: true });
    await channel.deleteQueue(queue);
    await channel.close();
    return 'connected, queue declare/delete round-trip ok';
  } finally {
    await connection.close();
  }
}

async function checkMinio(): Promise<string> {
  const client = new MinioClient({
    endPoint: minio.endPoint,
    port: minio.port,
    useSSL: false,
    accessKey: minio.accessKey,
    secretKey: minio.secretKey,
  });

  const exists = await client.bucketExists(minio.bucket);
  if (!exists) {
    throw new Error(
      `bucket "${minio.bucket}" not found — run "docker compose up minio-init"`,
    );
  }
  return `bucket "${minio.bucket}" exists`;
}

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
  durationMs: number;
}

async function runCheck(
  name: string,
  check: () => Promise<string>,
): Promise<CheckResult> {
  const startedAt = performance.now();
  try {
    const detail = await check();
    return { name, ok: true, detail, durationMs: performance.now() - startedAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      name,
      ok: false,
      detail: message,
      durationMs: performance.now() - startedAt,
    };
  }
}

const targets = [
  `postgres ${postgres.host}:${postgres.port}`,
  `redis ${redis.host}:${redis.port}`,
  `rabbitmq ${rabbit.host}:${rabbit.port}`,
  `minio ${minio.endPoint}:${minio.port}`,
];

console.log(`Infrastructure check against: ${targets.join(' | ')}`);

const results = await Promise.all([
  runCheck('postgres', checkPostgres),
  runCheck('redis', checkRedis),
  runCheck('rabbitmq', checkRabbitMq),
  runCheck('minio', checkMinio),
]);

for (const result of results) {
  const status = result.ok ? 'PASS' : 'FAIL';
  const elapsed = result.durationMs.toFixed(0).padStart(4);
  console.log(`  [${status}] ${result.name.padEnd(8)} ${elapsed}ms  ${result.detail}`);
}

const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(
    `\n${failed.length} of ${results.length} dependencies are unavailable. ` +
      'Start them with: docker compose up -d',
  );
  process.exitCode = 1;
} else {
  console.log(`\nAll ${results.length} dependencies are healthy.`);
}
