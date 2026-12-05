import { env } from './env.js';

/**
 * Payment gateway client. Every call is bounded and failures are surfaced as
 * `null`/non-success so callers can persist an unknown state instead of
 * pretending a payment happened.
 */

export type GatewayStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

export interface GatewayPaymentResult {
  gatewayReference: string;
  status: GatewayStatus;
}

export interface CreateGatewayPaymentInput {
  paymentId: string;
  applicationId: string;
  amountPaise: number;
  purpose: string;
  callbackUrl: string;
}

async function request<T>(path: string, init: RequestInit, timeoutMs = 4_000): Promise<T | null> {
  try {
    const response = await fetch(`${env.PAYMENT_GATEWAY_URL}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export async function createGatewayPayment(
  input: CreateGatewayPaymentInput,
): Promise<GatewayPaymentResult | null> {
  return request<GatewayPaymentResult>('/payments', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function queryGatewayStatus(
  gatewayReference: string,
): Promise<GatewayPaymentResult | null> {
  return request<GatewayPaymentResult>(
    `/payments/${encodeURIComponent(gatewayReference)}/status`,
    { method: 'GET' },
  );
}

export interface RefundResult {
  refundReference: string;
  status: 'REFUNDED' | 'FAILED';
}

export async function refundGateway(input: {
  gatewayReference: string;
  amountPaise: number;
  reason: string;
}): Promise<RefundResult | null> {
  return request<RefundResult>('/refunds', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
