import { z } from 'zod';
import { baseEnvSchema, loadConfig } from '@parikshahub/config';

const envSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().positive().default(4004),
  NOTIFICATION_DATABASE_URL: z
    .string()
    .min(1)
    .default(
      'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_notification?schema=public',
    ),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
  RABBITMQ_URL: z.string().min(1).default('amqp://pariksha:pariksha_dev_password@127.0.0.1:5672'),
  JWT_SECRET: z.string().min(16).default('dev-only-jwt-secret-change-me-32chars'),
  INTERNAL_API_TOKEN: z.string().min(8).default('dev-only-internal-token'),
  EVALUATION_SERVICE_URL: z.string().url().default('http://127.0.0.1:4003'),
  SMS_SIMULATOR_URL: z.string().url().default('http://127.0.0.1:4011'),
  WHATSAPP_SIMULATOR_URL: z.string().url().default('http://127.0.0.1:4012'),
  DEPARTMENT_ENDPOINT_URL: z.string().url().default('http://127.0.0.1:4013'),
  /** Shared secret used to sign department deliveries (HMAC-SHA256). */
  DEPARTMENT_WEBHOOK_SECRET: z.string().min(8).default('dev-only-department-secret-32'),
  PROVIDER_TIMEOUT_MS: z.coerce.number().int().positive().default(4_000),
  MAX_DELIVERY_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(3),
  RETRY_BASE_MS: z.coerce.number().int().min(50).default(2_000),
  FANOUT_PAGE_SIZE: z.coerce.number().int().min(1).max(2_000).default(500),
  CLOCK_NOW: z.string().datetime().optional(),
});

export const env = loadConfig(envSchema);
