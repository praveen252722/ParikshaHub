import { z } from 'zod';
import { baseEnvSchema, loadConfig } from '@parikshahub/config';

const envSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().positive().default(4001),
  APPLICATION_DATABASE_URL: z
    .string()
    .min(1)
    .default(
      'postgresql://pariksha:pariksha_dev_password@127.0.0.1:5432/pariksha_application?schema=public',
    ),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
  RABBITMQ_URL: z.string().min(1).default('amqp://pariksha:pariksha_dev_password@127.0.0.1:5672'),
  JWT_SECRET: z.string().min(16).default('dev-only-jwt-secret-change-me-32chars'),
  INTERNAL_API_TOKEN: z.string().min(8).default('dev-only-internal-token'),
  // Must match the payment simulator and .env.example. The shorter legacy
  // default made a direct `tsx src/index.ts` run reject simulator callbacks.
  GATEWAY_WEBHOOK_SECRET: z.string().min(8).default('dev-only-gateway-webhook-secret-32'),
  PAYMENT_GATEWAY_URL: z.string().url().default('http://127.0.0.1:4010'),
  SELF_BASE_URL: z.string().url().default('http://127.0.0.1:4001'),
  PUBLIC_WEB_URL: z.string().url().default('http://localhost:5173'),
  MINIO_ENDPOINT: z.string().min(1).default('127.0.0.1'),
  MINIO_PORT: z.coerce.number().int().positive().default(9000),
  /** Host/port embedded in presigned URLs, reachable by the candidate's browser. */
  MINIO_PUBLIC_ENDPOINT: z.string().min(1).default('127.0.0.1'),
  MINIO_PUBLIC_PORT: z.coerce.number().int().positive().default(9000),
  MINIO_ACCESS_KEY: z.string().min(1).default('pariksha'),
  MINIO_SECRET_KEY: z.string().min(1).default('pariksha_dev_password'),
  MINIO_BUCKET: z.string().min(1).default('parikshahub-documents'),
  CLOCK_NOW: z.string().datetime().optional(),
});

export const env = loadConfig(envSchema);
