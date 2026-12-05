import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * QR payloads are signed, not encrypted: the QR contains no personal data, only
 * IDs, a version and an HMAC. Verification re-checks the live card state in the
 * database, so a superseded card fails even if its signature is valid.
 */

export interface AdmitCardQrPayload {
  cardId: string;
  applicationId: string;
  version: number;
}

export function signAdmitCardQr(
  payload: AdmitCardQrPayload,
  secret: string,
): string {
  const body = Buffer.from(
    JSON.stringify({
      c: payload.cardId,
      a: payload.applicationId,
      v: payload.version,
    }),
  ).toString('base64url');
  const signature = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyAdmitCardQr(
  token: string,
  secret: string,
): AdmitCardQrPayload | null {
  const dot = token.lastIndexOf('.');
  if (dot <= 0) {
    return null;
  }
  const body = token.slice(0, dot);
  const provided = token.slice(dot + 1);
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      c?: unknown;
      a?: unknown;
      v?: unknown;
    };
    if (
      typeof parsed.c !== 'string' ||
      typeof parsed.a !== 'string' ||
      typeof parsed.v !== 'number'
    ) {
      return null;
    }
    return { cardId: parsed.c, applicationId: parsed.a, version: parsed.v };
  } catch {
    return null;
  }
}

export function admitCardObjectKey(applicationId: string, version: number): string {
  return `admit-cards/${applicationId}/v${version}.pdf`;
}

export function answerSheetObjectKey(batchId: string, sheetCode: string): string {
  return `answer-sheets/${batchId}/${sheetCode}.png`;
}
