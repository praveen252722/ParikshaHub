import { createHmac } from 'node:crypto';
import { z } from 'zod';
import {
  applyInjection,
  createSimulatorApp,
  injectionFor,
  reference,
  startSimulator,
} from '@parikshahub/simulator-kit';

const PORT = Number(process.env.PORT ?? 4010);
const CALLBACK_SECRET =
  process.env.GATEWAY_WEBHOOK_SECRET ?? 'dev-only-gateway-webhook-secret-32';

type GatewayStatus = 'PENDING' | 'SUCCESS' | 'FAILED';

interface Payment {
  gatewayReference: string;
  paymentId: string;
  applicationId: string;
  amountPaise: number;
  purpose: string;
  status: GatewayStatus;
  callbackUrl: string | null;
  createdAt: string;
}

interface Refund {
  refundReference: string;
  gatewayReference: string;
  amountPaise: number;
  status: 'REFUNDED' | 'FAILED';
  reason: string;
  createdAt: string;
}

const paymentsByRef = new Map<string, Payment>();
const paymentsByPaymentId = new Map<string, Payment>();
const refundsByKey = new Map<string, Refund>();

const createSchema = z.object({
  paymentId: z.string().min(1),
  applicationId: z.string().min(1),
  amountPaise: z.number().int().positive(),
  purpose: z.string().min(1),
  callbackUrl: z.string().url().optional(),
});

const refundSchema = z.object({
  gatewayReference: z.string().min(1),
  amountPaise: z.number().int().positive(),
  reason: z.string().max(500).optional(),
});

function signature(gatewayReference: string, status: string, amountPaise: number): string {
  return createHmac('sha256', CALLBACK_SECRET)
    .update(`${gatewayReference}:${status}:${amountPaise}`)
    .digest('hex');
}

async function deliverCallback(payment: Payment): Promise<void> {
  if (payment.callbackUrl === null) {
    return;
  }
  const status = payment.status === 'SUCCESS' ? 'SUCCESS' : 'FAILED';
  try {
    await fetch(payment.callbackUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-gateway-signature': signature(payment.gatewayReference, status, payment.amountPaise),
      },
      body: JSON.stringify({
        paymentId: payment.paymentId,
        gatewayReference: payment.gatewayReference,
        status,
        amountPaise: payment.amountPaise,
        reason: status === 'FAILED' ? 'simulated-decline' : undefined,
      }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    // The reconciliation worker is responsible for unresolved callbacks.
  }
}

const app = createSimulatorApp('payment-gateway');

app.post('/payments', async (req, res) => {
  const body = createSchema.parse(req.body);
  const existing = paymentsByPaymentId.get(body.paymentId);
  if (existing !== undefined) {
    res.json({ gatewayReference: existing.gatewayReference, status: existing.status });
    return;
  }

  const injection = injectionFor(req);
  const gatewayReference = reference('PG');
  const status: GatewayStatus = injection.fail ? 'FAILED' : 'SUCCESS';
  const payment: Payment = {
    gatewayReference,
    paymentId: body.paymentId,
    applicationId: body.applicationId,
    amountPaise: body.amountPaise,
    purpose: body.purpose,
    status,
    callbackUrl: body.callbackUrl ?? null,
    createdAt: new Date().toISOString(),
  };
  paymentsByRef.set(gatewayReference, payment);
  paymentsByPaymentId.set(body.paymentId, payment);

  if (injection.delayMs > 0) {
    // Simulates a gateway that accepted the payment but answered too slowly for
    // the caller's timeout; the callback still fires later.
    setTimeout(() => void deliverCallback(payment), injection.delayMs);
    res.status(202).json({ gatewayReference, status: 'PENDING' });
    return;
  }

  res.status(201).json({ gatewayReference, status });
  void deliverCallback(payment);
});

app.get('/payments/:gatewayReference/status', (req, res) => {
  const payment = paymentsByRef.get(req.params.gatewayReference ?? '');
  if (payment === undefined) {
    res.status(404).json({ ok: false, error: 'payment not found' });
    return;
  }
  res.json({
    gatewayReference: payment.gatewayReference,
    status: payment.status,
    amountPaise: payment.amountPaise,
  });
});

app.post('/refunds', async (req, res) => {
  const body = refundSchema.parse(req.body);
  if (await applyInjection(req, res)) {
    return;
  }
  const key = `${body.gatewayReference}:${body.amountPaise}`;
  const existing = refundsByKey.get(key);
  if (existing !== undefined) {
    res.json(existing);
    return;
  }
  const refund: Refund = {
    refundReference: reference('RF'),
    gatewayReference: body.gatewayReference,
    amountPaise: body.amountPaise,
    status: 'REFUNDED',
    reason: body.reason ?? 'refund',
    createdAt: new Date().toISOString(),
  };
  refundsByKey.set(key, refund);
  res.status(201).json(refund);
});

app.get('/_control/payments', (_req, res) => {
  res.json({ payments: [...paymentsByRef.values()], refunds: [...refundsByKey.values()] });
});

app.post('/_control/reset', (_req, res) => {
  paymentsByRef.clear();
  paymentsByPaymentId.clear();
  refundsByKey.clear();
  res.json({ ok: true });
});

startSimulator(app, 'payment-gateway', PORT);
