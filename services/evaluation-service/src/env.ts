import { z } from 'zod';
import { baseEnvSchema, loadConfig } from '@parikshahub/config';

const envSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().positive().default(4003),
  EVALUATION_DATABASE_URL: z
    .string()
    .min(1)
    .default(
      'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_evaluation?schema=public',
    ),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
  RABBITMQ_URL: z.string().min(1).default('amqp://pariksha:pariksha_dev_password@127.0.0.1:5672'),
  JWT_SECRET: z.string().min(16).default('dev-only-jwt-secret-change-me-32chars'),
  INTERNAL_API_TOKEN: z.string().min(8).default('dev-only-internal-token'),
  RESULT_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(60),
  /** Comma-separated department ids that receive every publication feed. */
  AFFECTED_DEPARTMENTS: z.string().min(1).default('dept-revenue,dept-education'),
  CLOCK_NOW: z.string().datetime().optional(),
});

export const env = loadConfig(envSchema);
