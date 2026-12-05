import { randomUUID } from 'node:crypto';

export class InternalCallError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = 'InternalCallError';
  }
}

export interface InternalCallOptions {
  token: string;
  timeoutMs: number;
  method?: 'GET' | 'POST';
  body?: unknown;
  correlationId?: string;
}

/**
 * Calls a service's /internal API. Non-2xx responses are surfaced as errors so
 * BullMQ retries the job; transport timeouts are errors too. There is no silent
 * success path.
 */
export async function internalCall<T>(
  baseUrl: string,
  path: string,
  options: InternalCallOptions,
): Promise<T> {
  const correlationId = options.correlationId ?? randomUUID();
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'POST',
    headers: {
      'content-type': 'application/json',
      'x-internal-token': options.token,
      'x-correlation-id': correlationId,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    signal: AbortSignal.timeout(options.timeoutMs),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new InternalCallError(
      `internal call ${path} failed with ${response.status}`,
      response.status,
      text,
    );
  }
  return (text.length === 0 ? {} : JSON.parse(text)) as T;
}
