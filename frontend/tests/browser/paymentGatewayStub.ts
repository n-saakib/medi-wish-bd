import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';

/**
 * Ticket 27's controlled SSLCommerz stand-in for the browser layers (E2E plan section 4): a Node `http` server that the
 * test API (`testApi.ts`) starts as a child process on port 3119 (shifted with the other browser-test ports) and that
 * the jar is configured to call instead of SSLCommerz. No real gateway is ever contacted.
 *
 * - `POST /gwprocess/v4/api.php` (the session-init endpoint) records the decoded form and answers by the script:
 *   `SESSION` (default) gives `{status: "SUCCESS", sessionkey, GatewayPageURL}` on this origin, `FAILED` gives
 *   `{status: "FAILED", failedreason}`, `HOLD` records, waits for `/__stub/release` (bounded), then answers `SESSION`.
 * - `GET /gateway/<sessionkey>` is a static page titled "Test payment gateway" showing the received amount and
 *   currency; it has no buttons.
 * - Control: `POST /__stub/script` (`{steps: [...]}` replaces the queue), `POST /__stub/release`, `POST /__stub/reset`,
 *   `GET /__stub/calls`.
 *
 * Privacy: the store password is never recorded, only whether it matched (`credentialMatches`); the expected one comes
 * from `MEDI_WISH_STUB_STORE_PASSWORD`. Nothing is logged. Only Node built-ins are imported, so Node runs this file
 * directly (type stripping): `node tests/browser/paymentGatewayStub.ts <port>`.
 */

export const gatewaySessionPath = '/gwprocess/v4/api.php';
export const gatewayPagePrefix = '/gateway/';
export const gatewayPageTitle = 'Test payment gateway';
export const stubControlPaths = {
  script: '/__stub/script',
  release: '/__stub/release',
  reset: '/__stub/reset',
  calls: '/__stub/calls',
} as const;
export const stubSteps = ['SESSION', 'FAILED', 'HOLD'] as const;
export type StubStep = typeof stubSteps[number];
/** The variable the spawner puts the expected store password in (never an argument, so no process list shows it). */
export const storePasswordVariable = 'MEDI_WISH_STUB_STORE_PASSWORD';
/** A held call answers `SESSION` at the latest after this long, so a forgotten release never wedges a run. */
export const defaultHoldLimitMs = 30_000;
const bodyLimitBytes = 64 * 1024;

/** One session-init call as received: every form field except `store_passwd`, and whether that matched. */
export type RecordedCall = {
  step: StubStep;
  fields: Record<string, string>;
  credentialMatches: boolean;
  /** The session key this call was (or, while held, will be) answered with; `null` for `FAILED`. */
  sessionKey: string | null;
};
/** The `GET /__stub/calls` answer: every call since the last reset, and how many are held now. */
export type StubCalls = { calls: RecordedCall[]; held: number };

export type GatewayStub = { origin: string; port: number; close: () => Promise<void> };

type Session = { amount: string; currency: string };

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > bodyLimitBytes) {
        reject(new Error('body too large'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, body = '', type = 'application/json'): void {
  if (response.writableEnded || response.destroyed) return;
  response.writeHead(status, body === '' ? {} : { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
  response.end(body);
}

/**
 * Starts the stub on `127.0.0.1:port` (0 picks a free port, as the unit test does) and resolves once it listens.
 * `storePassword` is the value a call's `store_passwd` must equal for `credentialMatches`.
 */
export function startGatewayStub(port: number, storePassword: string,
  options: { holdLimitMs?: number } = {}): Promise<GatewayStub> {
  const holdLimitMs = options.holdLimitMs ?? defaultHoldLimitMs;
  let script: StubStep[] = [];
  let calls: RecordedCall[] = [];
  const sessions = new Map<string, Session>();
  let held = 0;
  let releaseHeld: () => void = () => undefined;
  let released = new Promise<void>((resolve) => { releaseHeld = resolve; });
  const releaseAll = () => {
    releaseHeld();
    released = new Promise<void>((resolve) => { releaseHeld = resolve; });
  };
  let origin = '';

  const openSession = (fields: Record<string, string>, sessionKey: string) => {
    sessions.set(sessionKey, { amount: fields.total_amount ?? '', currency: fields.currency ?? '' });
    return JSON.stringify({ status: 'SUCCESS', sessionkey: sessionKey, GatewayPageURL: `${origin}${gatewayPagePrefix}${sessionKey}` });
  };

  const initiate = async (request: IncomingMessage, response: ServerResponse) => {
    const form = new URLSearchParams(await readBody(request));
    const fields: Record<string, string> = {};
    for (const [name, value] of form) if (name !== 'store_passwd') fields[name] = value;
    const step = script.shift() ?? 'SESSION';
    const sessionKey = step === 'FAILED' ? null : randomBytes(16).toString('hex');
    calls.push({ step, fields, credentialMatches: form.get('store_passwd') === storePassword, sessionKey });
    if (step === 'FAILED') {
      send(response, 200, JSON.stringify({ status: 'FAILED', failedreason: 'Synthetic refusal from the test gateway' }));
      return;
    }
    if (step === 'HOLD') {
      held += 1;
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([released, new Promise<void>((resolve) => { timer = setTimeout(resolve, holdLimitMs); })]);
      clearTimeout(timer);
      held -= 1;
    }
    // A late answer to a caller that already gave up is dropped by `send`.
    send(response, 200, openSession(fields, sessionKey!));
  };

  const gatewayPage = (response: ServerResponse, sessionKey: string) => {
    const session = sessions.get(sessionKey);
    if (!session) {
      send(response, 404, '<!doctype html><title>Not found</title>', 'text/html');
      return;
    }
    send(response, 200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${gatewayPageTitle}</title></head>`
      + `<body><main><h1>${gatewayPageTitle}</h1><p>Amount <span id="amount">${escapeHtml(session.amount)}</span>`
      + ` <span id="currency">${escapeHtml(session.currency)}</span></p></main></body></html>`, 'text/html');
  };

  const control = async (request: IncomingMessage, response: ServerResponse, pathname: string) => {
    if (pathname === stubControlPaths.calls && request.method === 'GET') {
      send(response, 200, JSON.stringify({ calls, held } satisfies StubCalls));
      return;
    }
    if (request.method !== 'POST') {
      send(response, 405);
      return;
    }
    if (pathname === stubControlPaths.script) {
      const body = JSON.parse(await readBody(request) || '{}') as { steps?: unknown };
      const steps = body.steps;
      if (!Array.isArray(steps) || !steps.every((step) => (stubSteps as readonly unknown[]).includes(step))) {
        send(response, 400, JSON.stringify({ error: 'steps must be SESSION, FAILED or HOLD' }));
        return;
      }
      script = [...steps] as StubStep[];
      send(response, 204);
      return;
    }
    if (pathname === stubControlPaths.release) {
      releaseAll();
      send(response, 204);
      return;
    }
    if (pathname === stubControlPaths.reset) {
      script = [];
      calls = [];
      sessions.clear();
      releaseAll();
      send(response, 204);
      return;
    }
    send(response, 404);
  };

  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://stub.invalid').pathname;
    const handled = (async () => {
      if (pathname === gatewaySessionPath && request.method === 'POST') return initiate(request, response);
      if (pathname.startsWith(gatewayPagePrefix) && request.method === 'GET') {
        return gatewayPage(response, pathname.slice(gatewayPagePrefix.length));
      }
      if (pathname.startsWith('/__stub/')) return control(request, response, pathname);
      send(response, 404);
    })();
    handled.catch(() => send(response, 400));
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const bound = typeof address === 'object' && address !== null ? address.port : port;
      origin = `http://127.0.0.1:${bound}`;
      resolve({
        origin,
        port: bound,
        close: () => new Promise<void>((closed) => {
          releaseAll();
          server.closeAllConnections();
          server.close(() => closed());
        }),
      });
    });
  });
}

// Run as a child process by `testApi.ts`: `node tests/browser/paymentGatewayStub.ts <port>`.
if (path.basename(process.argv[1] ?? '') === 'paymentGatewayStub.ts') {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    process.exitCode = 2;
  } else {
    const stub = await startGatewayStub(port, process.env[storePasswordVariable] ?? '');
    const stop = () => { void stub.close().then(() => process.exit(0)); };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  }
}
