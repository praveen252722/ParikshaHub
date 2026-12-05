import { z } from 'zod';

/**
 * Base environment contract shared by every service, worker and simulator.
 * Services extend this schema with their own values and call `loadConfig`.
 */
export const nodeEnvSchema = z.enum(['development', 'test', 'production']);

export const logLevelSchema = z.enum([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
]);

export const baseEnvSchema = z.object({
  NODE_ENV: nodeEnvSchema.default('development'),
  LOG_LEVEL: logLevelSchema.default('info'),
  /** Set by the entrypoint of each process, e.g. "application-service". */
  SERVICE_NAME: z.string().min(1).default('parikshahub'),
  /** Request/event tracing header propagated across HTTP and AMQP. */
  CORRELATION_ID_HEADER: z.string().min(1).default('x-correlation-id'),
});

export const serviceEnvSchema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().positive().max(65535).default(4000),
});

export type BaseEnv = z.infer<typeof baseEnvSchema>;
export type ServiceEnv = z.infer<typeof serviceEnvSchema>;

export class ConfigError extends Error {
  readonly issues: readonly z.ZodIssue[];

  constructor(issues: readonly z.ZodIssue[]) {
    const detail = issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    super(`Invalid configuration: ${detail}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

/**
 * Parses and validates configuration from a source (process.env by default).
 * Fails fast with every offending key listed instead of throwing one at a time.
 */
export function loadConfig<T extends z.ZodTypeAny>(
  schema: T,
  source: NodeJS.ProcessEnv = process.env,
): z.output<T> {
  const result = schema.safeParse(source);

  if (!result.success) {
    throw new ConfigError(result.error.issues);
  }

  return result.data;
}

/** Convenience helper for the common base schema. */
export function loadBaseConfig(source: NodeJS.ProcessEnv = process.env): BaseEnv {
  return loadConfig(baseEnvSchema, source);
}

export { z };
