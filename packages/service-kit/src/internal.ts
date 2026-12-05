import {
  correlationHeader,
  internalTokenHeader,
} from '@parikshahub/shared-types';

export interface InternalCallOptions {
  baseUrl: string;
  path: string;
  token: string;
  correlationId: string;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  timeoutMs?: number;
}

export class InternalCallError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly responseBody: string,
  ) {
    super(`Internal call ${path} failed with status ${status}: ${responseBody.slice(0, 500)}`);
    this.name = 'InternalCallError';
  }
}

/**
 * Worker -> service call. Uses a shared token instead of a user JWT and always
 * forwards the correlation ID so the whole chain is traceable.
 */
export async function internalCall<T>(options: InternalCallOptions): Promise<T> {
  const headers: Record<string, string> = {
    [correlationHeader]: options.correlationId,
    [internalTokenHeader]: options.token,
  };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  const response = await fetch(`${options.baseUrl}${options.path}`, {
    method: options.method ?? 'POST',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new InternalCallError(response.status, options.path, text);
  }
  if (text === '') {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}
