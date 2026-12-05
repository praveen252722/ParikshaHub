import pino, { type Logger } from 'pino';

export type { Logger };

export interface CreateLoggerOptions {
  /** Logical process name, e.g. "application-service" or "payment-worker". */
  service: string;
  /** One of pino's levels. Defaults to "info". */
  level?: string;
}

/**
 * Fields that must never reach logs. Candidate PII and credentials are
 * redacted centrally so individual call sites cannot forget.
 */
const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'authorization',
  'cookie',
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'secret',
  'aadhaarNumber',
  'panNumber',
  'mobile',
  'email',
  'photoUrl',
] as const;

export function createLogger(options: CreateLoggerOptions): Logger {
  return pino({
    name: options.service,
    level: options.level ?? 'info',
    base: { service: options.service, pid: process.pid },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: {
      paths: [...REDACTED_PATHS],
      censor: '[redacted]',
    },
    serializers: {
      err: pino.stdSerializers.err,
    },
  });
}

/**
 * Returns a child logger carrying the request or event correlation ID.
 * Every log line emitted from this logger is joinable to its originating
 * HTTP request or AMQP message.
 */
export function withCorrelation(
  logger: Logger,
  correlationId: string,
  extra: Record<string, unknown> = {},
): Logger {
  return logger.child({ correlationId, ...extra });
}

export interface SerializedError {
  name: string;
  message: string;
  stack?: string;
  code?: string;
}

export function serializeError(error: unknown): SerializedError {
  if (error instanceof Error) {
    const serialized: SerializedError = {
      name: error.name,
      message: error.message,
    };
    if (error.stack !== undefined) {
      serialized.stack = error.stack;
    }
    const code = (error as Error & { code?: unknown }).code;
    if (typeof code === 'string') {
      serialized.code = code;
    }
    return serialized;
  }

  return { name: 'UnknownError', message: String(error) };
}
