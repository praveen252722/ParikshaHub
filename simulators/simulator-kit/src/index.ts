import express, { type Express, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';

export type InjectionMode = 'OK' | 'FAIL' | 'SLOW';

export interface Injection {
  mode: InjectionMode;
  delayMs: number;
  fail: boolean;
  /** Vendor accepted the request but silently dropped the message. */
  drop: boolean;
}

interface GlobalInjection {
  mode?: InjectionMode;
  delayMs?: number;
  failureRate?: number;
  dropRate?: number;
}

let globalInjection: GlobalInjection | null = null;

export function setGlobalInjection(value: GlobalInjection | null): void {
  globalInjection = value;
}

export function getGlobalInjection(): GlobalInjection | null {
  return globalInjection;
}

/**
 * Failure injection is available three ways:
 *  - per request header `x-simulate: OK | FAIL | SLOW`
 *  - a process-wide switch via `POST /_control/inject`, which is what the
 *    scenario runner uses to model a vendor that is down or dropping messages
 *  - `SIMULATOR_FAILURE_RATE` (0..1) for random failures in load tests
 * Every simulator also exposes `_control/state` and `_control/reset`.
 */
export function injectionFor(req: Request): Injection {
  const header = (req.header('x-simulate') ?? '').toUpperCase();
  const mode =
    header === 'FAIL' || header === 'SLOW'
      ? (header as InjectionMode)
      : (globalInjection?.mode ?? 'OK');
  if (mode === 'FAIL') {
    return { mode, delayMs: 0, fail: true, drop: false };
  }
  if (mode === 'SLOW') {
    const headerDelay = Number(req.header('x-simulate-delay-ms') ?? 0);
    return {
      mode,
      delayMs:
        headerDelay > 0
          ? headerDelay
          : (globalInjection?.delayMs ?? 6_000),
      fail: false,
      drop: false,
    };
  }
  const failureRate =
    globalInjection?.failureRate ?? Number(process.env.SIMULATOR_FAILURE_RATE ?? 0);
  if (Number.isFinite(failureRate) && failureRate > 0 && Math.random() < failureRate) {
    return { mode: 'FAIL', delayMs: 0, fail: true, drop: false };
  }
  const dropRate = globalInjection?.dropRate ?? 0;
  return {
    mode: 'OK',
    delayMs: 0,
    fail: false,
    drop: Number.isFinite(dropRate) && dropRate > 0 && Math.random() < dropRate,
  };
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function applyInjection(
  req: Request,
  res: Response,
): Promise<boolean> {
  const injection = injectionFor(req);
  if (injection.delayMs > 0) {
    await delay(injection.delayMs);
  }
  if (injection.fail) {
    res.status(503).json({ ok: false, error: 'simulated upstream failure' });
    return true;
  }
  return false;
}

export function reference(prefix: string): string {
  return `${prefix}-${randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase()}`;
}

export function createSimulatorApp(name: string): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));
  app.get('/health/live', (_req, res) => {
    res.json({ status: 'ok', simulator: name });
  });
  app.get('/_control/state', (_req, res) => {
    res.json({ simulator: name, injection: getGlobalInjection() });
  });
  app.post('/_control/inject', (req, res) => {
    const body = req.body ?? {};
    const mode = body.mode;
    if (mode !== undefined && mode !== 'OK' && mode !== 'FAIL' && mode !== 'SLOW') {
      res.status(400).json({ ok: false, error: 'mode must be OK, FAIL or SLOW' });
      return;
    }
    const delayMs = body.delayMs === undefined ? undefined : Number(body.delayMs);
    const failureRate = body.failureRate === undefined ? undefined : Number(body.failureRate);
    const dropRate = body.dropRate === undefined ? undefined : Number(body.dropRate);
    for (const value of [delayMs, failureRate, dropRate]) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
        res.status(400).json({ ok: false, error: 'rates and delay must be non-negative numbers' });
        return;
      }
    }
    setGlobalInjection({ mode, delayMs, failureRate, dropRate });
    res.json({ ok: true, injection: getGlobalInjection() });
  });
  app.use((req, _res, next) => {
    if (process.env.SIMULATOR_LOG_REQUESTS === '1') {
      console.log(`${name} ${req.method} ${req.originalUrl}`);
    }
    next();
  });
  return app;
}

export function startSimulator(app: Express, name: string, port: number): void {
  app.listen(port, () => {
    console.log(`${name} simulator listening on ${port}`);
  });
}
