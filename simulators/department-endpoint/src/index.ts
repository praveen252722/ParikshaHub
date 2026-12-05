import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  applyInjection,
  createSimulatorApp,
  reference,
  startSimulator,
} from '@parikshahub/simulator-kit';

const PORT = Number(process.env.PORT ?? 4013);

interface Delivery {
  deliveryId: string;
  departmentId: string;
  payload: unknown;
  receivedAt: string;
}

const deliveries: Delivery[] = [];

const app = createSimulatorApp('department-endpoint');

app.post('/deliveries', async (req, res) => {
  if (await applyInjection(req, res)) {
    return;
  }
  const departmentId =
    typeof req.body?.departmentId === 'string' ? req.body.departmentId : '';
  if (departmentId.length === 0) {
    res.status(400).json({ ok: false, error: 'departmentId is required' });
    return;
  }

  // Departments verify that a delivery really came from ParikshaHub: the
  // signature is HMAC-SHA256 over the canonical JSON body.
  const secret = process.env.DEPARTMENT_WEBHOOK_SECRET ?? 'dev-only-department-secret-32';
  const canonical = JSON.stringify({ departmentId, payload: req.body?.payload ?? null });
  const expected = createHmac('sha256', secret).update(canonical).digest('hex');
  const provided = req.header('x-department-signature') ?? '';
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    res.status(401).json({ ok: false, error: 'invalid department signature' });
    return;
  }

  const delivery: Delivery = {
    deliveryId: reference('DEPT'),
    departmentId,
    payload: req.body?.payload ?? null,
    receivedAt: new Date().toISOString(),
  };
  deliveries.push(delivery);
  res.status(201).json({ ok: true, deliveryId: delivery.deliveryId });
});

app.get('/deliveries', (req, res) => {
  const departmentId =
    typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined;
  res.json({
    deliveries:
      departmentId === undefined
        ? deliveries
        : deliveries.filter((delivery) => delivery.departmentId === departmentId),
  });
});

app.post('/_control/reset', (_req, res) => {
  deliveries.length = 0;
  res.json({ ok: true });
});

startSimulator(app, 'department-endpoint', PORT);
