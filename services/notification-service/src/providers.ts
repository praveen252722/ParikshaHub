import { createHmac } from 'node:crypto';
import { env } from './env.js';

export type NotificationChannel = 'SMS' | 'WHATSAPP';

export interface ProviderResult {
  ok: boolean;
  providerRef?: string;
  error?: string;
}

async function post(
  url: string,
  body: unknown,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<ProviderResult> {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { ok: false, error: `provider responded ${response.status}` };
    }
    const payload = (await response.json().catch(() => ({}))) as {
      messageId?: unknown;
      ok?: unknown;
      status?: unknown;
      delivered?: unknown;
    };
    if (
      payload.ok === false ||
      payload.status === 'DROPPED' ||
      payload.delivered === false
    ) {
      return {
        ok: false,
        error:
          payload.status === 'DROPPED' || payload.delivered === false
            ? 'vendor accepted but silently dropped the message'
            : 'provider rejected the message',
      };
    }
    return {
      ok: true,
      providerRef:
        typeof payload.messageId === 'string' ? payload.messageId : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function sendSms(recipient: string, body: string): Promise<ProviderResult> {
  return post(
    `${env.SMS_SIMULATOR_URL}/messages`,
    { to: recipient, body, channel: 'SMS' },
    env.PROVIDER_TIMEOUT_MS,
  );
}

export async function sendWhatsApp(recipient: string, body: string): Promise<ProviderResult> {
  return post(
    `${env.WHATSAPP_SIMULATOR_URL}/messages`,
    { to: recipient, body, channel: 'WHATSAPP' },
    env.PROVIDER_TIMEOUT_MS,
  );
}

export async function sendToChannel(
  channel: NotificationChannel,
  recipient: string,
  body: string,
): Promise<ProviderResult> {
  return channel === 'SMS' ? sendSms(recipient, body) : sendWhatsApp(recipient, body);
}

export async function sendDepartment(
  departmentId: string,
  payload: unknown,
): Promise<ProviderResult> {
  const body = { departmentId, payload };
  const signature = createHmac('sha256', env.DEPARTMENT_WEBHOOK_SECRET)
    .update(JSON.stringify(body))
    .digest('hex');
  return post(
    `${env.DEPARTMENT_ENDPOINT_URL}/deliveries`,
    body,
    env.PROVIDER_TIMEOUT_MS,
    { 'x-department-signature': signature },
  );
}
