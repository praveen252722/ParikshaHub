import { createHash } from 'node:crypto';
import { Redis } from 'ioredis';
import type { Logger } from '@parikshahub/service-kit';
import { env } from './env.js';

let client: Redis | null = null;

function redis(): Redis {
  if (client === null) {
    client = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: () => 2_000,
    });
    client.on('error', () => {
      // Cache failures must never fail a result lookup.
    });
  }
  return client;
}

export function cacheKey(applicationNumber: string, dob: string): string {
  const digest = createHash('sha256').update(`${applicationNumber}|${dob}`).digest('hex');
  return `evaluation:result:${digest}`;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    if (redis().status === 'wait') {
      await redis().connect();
    }
    const raw = await redis().get(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  try {
    if (redis().status === 'wait') {
      await redis().connect();
    }
    await redis().set(key, JSON.stringify(value), 'EX', ttlSeconds);
  } catch {
    // best-effort cache
  }
}

/** Called when a new revision is published so stale ranks disappear quickly. */
export async function invalidateResultCache(logger: Logger): Promise<void> {
  try {
    if (redis().status === 'wait') {
      await redis().connect();
    }
    let cursor = '0';
    do {
      const [next, keys] = await redis().scan(cursor, 'MATCH', 'evaluation:result:*', 'COUNT', 500);
      cursor = next;
      if (keys.length > 0) {
        await redis().del(...keys);
      }
    } while (cursor !== '0');
  } catch (error) {
    logger.warn({ err: error }, 'result cache invalidation failed');
  }
}

export async function closeCache(): Promise<void> {
  try {
    await client?.quit();
  } catch {
    // ignore
  }
  client = null;
}
