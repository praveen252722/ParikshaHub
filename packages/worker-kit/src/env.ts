import { z } from 'zod';
import { baseEnvSchema, loadConfig } from '@parikshahub/config';

export const workerEnvSchema = baseEnvSchema.extend({
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
  INTERNAL_API_TOKEN: z.string().min(8).default('dev-only-internal-token'),
  APPLICATION_SERVICE_URL: z.string().url().default('http://127.0.0.1:4001'),
  EXAMINATION_SERVICE_URL: z.string().url().default('http://127.0.0.1:4002'),
  EVALUATION_SERVICE_URL: z.string().url().default('http://127.0.0.1:4003'),
  NOTIFICATION_SERVICE_URL: z.string().url().default('http://127.0.0.1:4004'),
  SCANNING_HUB_URL: z.string().url().default('http://127.0.0.1:4014'),
  INTERNAL_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function loadWorkerEnv(): WorkerEnv {
  return loadConfig(workerEnvSchema);
}
