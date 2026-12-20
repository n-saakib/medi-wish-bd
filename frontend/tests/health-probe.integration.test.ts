import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

type HealthGroup = 'liveness' | 'readiness';
type HealthResponse = { status: string; httpStatus: number };
type HealthResponses = Record<HealthGroup, HealthResponse>;

const frontendDirectory = fileURLToPath(new URL('..', import.meta.url));
const probeScriptPath = fileURLToPath(new URL('../tools/health-probe.ts', import.meta.url));

async function runProbeWithFixture(responses: HealthResponses, args: string[] = []) {
  const requestedPaths: string[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? '';
    let group: HealthGroup | undefined;
    if (path === '/actuator/health/liveness') group = 'liveness';
    else if (path === '/actuator/health/readiness') group = 'readiness';

    if (!group) {
      response.writeHead(404).end();
      return;
    }

    requestedPaths.push(path);
    const health = responses[group];
    response.writeHead(health.httpStatus, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: health.status }));
  });

  try {
    const baseUrl = await listen(server);
    const result = await launchProbe(baseUrl, args);
    return { ...result, requestedPaths };
  } finally {
    if (server.listening) await close(server);
  }
}

function listen(server: Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('The health fixture did not receive a TCP address.'));
        return;
      }
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

function launchProbe(baseUrl: string, args: string[] = []): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [probeScriptPath, ...args], {
      cwd: frontendDirectory,
      env: { ...process.env, MEDI_WISH_API_URL: baseUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 10_000);

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { stderr += chunk; });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout += chunk; });
    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('close', (exitCode) => {
      clearTimeout(timeout);
      if (timedOut) {
        reject(new Error('The health-probe child process exceeded 10 seconds.'));
        return;
      }
      resolve({ exitCode, stdout, stderr });
    });
  });
}

it('runs the real health probe and prints normalized UP states with exit code 0', async () => {
  const result = await runProbeWithFixture({
    liveness: { status: 'UP', httpStatus: 200 },
    readiness: { status: 'UP', httpStatus: 200 },
  });

  expect(result.requestedPaths.sort()).toEqual([
    '/actuator/health/liveness',
    '/actuator/health/readiness',
  ]);
  expect(result.exitCode).toBe(0);
  expect(result.stdout.trim()).toBe('{"liveness":"up","readiness":"up"}');
}, 15_000);

it('runs the real health probe and normalizes OUT_OF_SERVICE readiness with exit code 1', async () => {
  const result = await runProbeWithFixture({
    liveness: { status: 'UP', httpStatus: 200 },
    readiness: { status: 'OUT_OF_SERVICE', httpStatus: 503 },
  });

  expect(result.requestedPaths.sort()).toEqual([
    '/actuator/health/liveness',
    '/actuator/health/readiness',
  ]);
  expect(result.exitCode).toBe(1);
  expect(result.stdout.trim()).toBe('{"liveness":"up","readiness":"down"}');
}, 15_000);

it.each([
  ['--wait', 'abc'], ['--wait', '0'], ['--wait', '601'], ['--wait'],
  ['--wait', '1.5'], ['--wait', '1', 'extra'], ['--unknown'],
].map((args) => ({ args })))('rejects invalid probe arguments $args with safe usage and exit code 2', async ({ args }) => {
  const result = await launchProbe('http://synthetic-user:synthetic-password@127.0.0.1:1/private', args);
  expect(result.exitCode).toBe(2);
  expect(result.stdout).toBe('');
  expect(result.stderr.trim()).toBe('Usage: health-probe.ts [--wait <seconds: 1-600>]');
}, 15_000);
it.each([1, 600])('wait mode accepts the %s-second boundary and succeeds when already healthy', async (seconds) => {
  const result = await runProbeWithFixture({
    liveness: { status: 'UP', httpStatus: 200 },
    readiness: { status: 'UP', httpStatus: 200 },
  }, ['--wait', String(seconds)]);
  expect(result.exitCode).toBe(0);
  expect(result.stdout.trim()).toBe('healthy');
  expect(result.stderr).toBe('');
}, 15_000);

it('wait mode reports a readiness change and exits successfully after retries', async () => {
  let readinessRequests = 0;
  const server = createServer((request, response) => {
    const ready = request.url?.endsWith('/liveness') || ++readinessRequests >= 3;
    response.writeHead(ready ? 200 : 503, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ status: ready ? 'UP' : 'DOWN' }));
  });
  try {
    const result = await launchProbe(await listen(server), ['--wait', '5']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim().split(/\r?\n/)).toEqual(['waiting: up/down', 'healthy']);
    expect(result.stderr).toBe('');
  } finally {
    if (server.listening) await close(server);
  }
}, 15_000);

it('wait mode times out safely without printing response bodies or headers', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json', 'x-private-fixture': 'SyntheticHeaderSecret' });
    response.end(JSON.stringify({ status: 'UP', diagnostic: 'SyntheticBodySecret' }));
  });
  try {
    const started = Date.now();
    const result = await launchProbe(await listen(server), ['--wait', '2']);
    expect(result.exitCode).toBe(1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1900);
    expect(result.stdout.trim()).toBe('waiting: invalid-response/invalid-response');
    expect(result.stderr).toBe('');
  } finally {
    if (server.listening) await close(server);
  }
}, 15_000);

it('wait mode bounds an unreachable URL and keeps its credentials private', async () => {
  const started = Date.now();
  const result = await launchProbe('http://synthetic-user:synthetic-password@127.0.0.1:1/private', ['--wait', '1']);
  expect(result.exitCode).toBe(1);
  expect(Date.now() - started).toBeGreaterThanOrEqual(900);
  expect(result.stdout.trim()).toBe('waiting: unavailable/unavailable');
  expect(result.stderr).toBe('');
}, 15_000);
