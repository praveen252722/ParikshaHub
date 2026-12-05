import {
  createSimulatorApp,
  delay,
  injectionFor,
  reference,
  startSimulator,
} from '@parikshahub/simulator-kit';

const PORT = Number(process.env.PORT ?? 4012);

interface Message {
  messageId: string;
  to: string;
  body: string;
  acceptedAt: string;
  status: 'ACCEPTED' | 'DROPPED';
}

const messages: Message[] = [];

const app = createSimulatorApp('whatsapp');

app.post('/messages', async (req, res) => {
  const injection = injectionFor(req);
  if (injection.delayMs > 0) {
    await delay(injection.delayMs);
  }
  if (injection.fail) {
    res.status(503).json({ ok: false, error: 'simulated upstream failure' });
    return;
  }
  const to = typeof req.body?.to === 'string' ? req.body.to : '';
  const body = typeof req.body?.body === 'string' ? req.body.body : '';
  if (to.length === 0 || body.length === 0) {
    res.status(400).json({ ok: false, error: 'to and body are required' });
    return;
  }
  const message: Message = {
    messageId: reference('WA'),
    to,
    body,
    acceptedAt: new Date().toISOString(),
    status: injection.drop ? 'DROPPED' : 'ACCEPTED',
  };
  messages.push(message);
  res.status(201).json({
    ok: true,
    messageId: message.messageId,
    status: message.status,
  });
});

app.get('/messages', (_req, res) => {
  res.json({ messages });
});

app.post('/_control/reset', (_req, res) => {
  messages.length = 0;
  res.json({ ok: true });
});

startSimulator(app, 'whatsapp', PORT);
