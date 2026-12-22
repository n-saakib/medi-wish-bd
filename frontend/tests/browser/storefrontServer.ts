import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';
import { expect } from '@playwright/test';
import { recordDiagnostic } from './diagnostics';
import { apiUrl } from './testApi';

/** Whether something accepts TCP connections on 127.0.0.1:`port`. */
function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(2_000);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
    socket.once('error', () => { socket.destroy(); resolve(false); });
  });
}

/**
 * The environment of an extra storefront: the run's environment, pinned to English (Ticket 65) and pointed at the API and
 * the site origin, then `extraEnv`, where an `undefined` value deletes the key (the production default, Bangla). The
 * public API URL is the build's: `next start` reads it for the image rule and answers every Product image `400` without it.
 */
export function storefrontEnvironment(
  apiOrigin: string, siteOrigin: string, extraEnv: Record<string, string | undefined> = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env, MEDI_WISH_DEFAULT_LOCALE: 'en', MEDI_WISH_SERVER_API_URL: apiOrigin, MEDI_WISH_SITE_URL: siteOrigin,
    NEXT_PUBLIC_MEDI_WISH_API_URL: apiUrl,
  };
  for (const [name, value] of Object.entries(extraEnv)) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  return env;
}

/**
 * Adds one line to the protected browser diagnostics (`tools/browser-test.ts`, the only record CI keeps of a run) when a
 * storefront is not ready: the port, the exit code and counts of probe error codes, never server output or page text.
 */
function recordNotReady(port: number, exitCode: number | null, probeFailures: Map<string, number>): void {
  recordDiagnostic('Storefront not ready', { port, exit: exitCode ?? 'none', ...Object.fromEntries(probeFailures) });
}

/** Starts in this worker process, numbering its log files (`storefront-<port>-<worker pid>-<n>.log`). */
let startCount = 0;

/**
 * A second `next start` from the main run's production build on `port`, reading the API at `apiOrigin` (outage and
 * controlled-adapter cases). Refuses a busy port; `stop` ends the process tree and waits until the port is free. If the
 * server never answers, the tree is ended before the error is rethrown, so no `next start` is left holding the port.
 */
export async function startStorefront(port: number, apiOrigin: string, extraEnv: Record<string, string | undefined> = {}) {
  const origin = `http://127.0.0.1:${port}`;
  if (await listening(port)) throw new Error(`Port ${port} is already in use; another run or process holds it`);
  let output = '';
  // Everything this server wrote, kept for its lifetime for `outputMark`/`outputSince`; also copied to a run log file
  // (git-ignored `test-results/`), one new file per start so a restart (E2E-20-18) never overwrites earlier evidence.
  let fullOutput = '';
  const logDirectory = path.join(import.meta.dirname, '../../test-results');
  mkdirSync(logDirectory, { recursive: true });
  startCount += 1;
  const logFile = path.join(logDirectory, `storefront-${port}-${process.pid}-${startCount}.log`);
  writeFileSync(logFile, '');
  const child = spawn(process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: path.join(import.meta.dirname, '../..'),
      env: storefrontEnvironment(apiOrigin, origin, extraEnv),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  const collect = (text: string) => {
    output = (output + text).slice(-8_192);
    fullOutput += text;
    try {
      appendFileSync(logFile, text);
    } catch {
      // The evidence copy is best effort; the in-memory output stays authoritative.
    }
  };
  // A decoding stream keeps a multi-byte character split across chunks whole.
  child.stdout?.setEncoding('utf8').on('data', collect);
  child.stderr?.setEncoding('utf8').on('data', collect);
  const exited = once(child, 'exit').then(([code]) => {
    throw new Error(`The storefront on ${origin} exited early (code ${String(code)}): ${output}`);
  });
  exited.catch(() => undefined);
  // How the readiness probes failed, by error code or name (`ECONNREFUSED`: never listened; `TimeoutError`: slow page).
  const probeFailures = new Map<string, number>();
  const answers = async () => {
    try {
      await fetch(`${origin}/`, { redirect: 'manual', signal: AbortSignal.timeout(5_000) });
      return true;
    } catch (error) {
      const { name, cause } = error as Error & { cause?: { code?: string } };
      const kind = cause?.code ?? name;
      probeFailures.set(kind, (probeFailures.get(kind) ?? 0) + 1);
      return false;
    }
  };
  const stop = async () => {
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(child.pid, 'SIGTERM');
      await stopped;
    }
    await expect.poll(() => listening(port), { message: `port ${port} is free again`, timeout: 15_000 }).toBe(false);
  };
  try {
    await Promise.race([
      expect.poll(answers, { message: `the storefront answers on ${origin}`, timeout: 60_000, intervals: [250, 500, 1_000] })
        .toBe(true),
      exited,
    ]);
  } catch (error) {
    recordNotReady(port, child.exitCode, probeFailures);
    await stop();
    throw error;
  }
  return {
    origin,
    stop,
    /** The process id of the spawned `next start`. */
    pid: child.pid,
    /** A position in the server's full output (total characters written so far). */
    outputMark: () => fullOutput.length,
    /** Everything the server wrote since `mark`, untrimmed. */
    outputSince: (mark: number) => fullOutput.slice(mark),
  };
}
