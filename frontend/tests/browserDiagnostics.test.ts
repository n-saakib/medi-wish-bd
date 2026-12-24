import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import BrowserReporter from '../tools/browser-reporter';

const frontend = fileURLToPath(new URL('..', import.meta.url));
// The CI browser command; local `npm run test:browser` is plain Playwright and not covered here.
const browserCommand = fileURLToPath(new URL('../tools/browser-test.ts', import.meta.url));

async function stopFixtureTree(pid: number): Promise<void> {
  if (process.platform === 'win32') {
    await promisify(execFile)('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
    return;
  }
  const processes = async () => {
    const { stdout } = await promisify(execFile)('ps', ['-eo', 'pid=,ppid=,pgid=,stat=']);
    return stdout.trim().split('\n').map(line => {
      const [id, parent, group, state] = line.trim().split(/\s+/);
      return { id: Number(id), parent: Number(parent), group: Number(group), state };
    });
  };
  const snapshot = await processes();
  if (snapshot.find(row => row.id === pid)?.group !== pid) throw new Error('Browser fixture must own its process group.');
  const owned = new Set([pid]);
  let previous = 0;
  while (previous !== owned.size) {
    previous = owned.size;
    for (const row of snapshot) if (owned.has(row.parent)) owned.add(row.id);
  }
  const groups = new Set(snapshot.filter(row => owned.has(row.id)).map(row => row.group));
  if ([...groups].some(group => !owned.has(group))) throw new Error('Browser fixture process group ownership is unclear.');
  for (const group of groups) {
    try { process.kill(-group, 'SIGKILL'); }
    catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error; }
  }
  const deadline = Date.now() + 10000;
  while ((await processes()).some(row => groups.has(row.group) && !row.state.startsWith('Z'))) {
    if (Date.now() >= deadline) throw new Error('Browser fixture process groups did not stop.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
async function browserRun(spec: string, { setup, args = [], privateProject = false, invalidConfig = false }: {
  setup?: string; args?: string[]; privateProject?: boolean; invalidConfig?: boolean;
} = {}) {
  const timeoutMs = 30000;
  const artifactPath = join(frontend, 'playwright-output.log');
  const priorArtifact = await readFile(artifactPath).catch(() => undefined);
  const directory = await mkdtemp(join(frontend, '.browser-diagnostics-'));
  const secret = randomBytes(24).toString('hex');
  const config = join(directory, 'config.ts');
  await writeFile(join(directory, 'diagnostics.spec.ts'), spec);
  if (setup) await writeFile(join(directory, 'setup.ts'), setup);
  await writeFile(config, invalidConfig ? "throw new Error(process.env.DIAGNOSTICS_TEST_SECRET);" : `export default {
    testDir: '.', workers: 1, retries: 0, timeout: 10000,
    outputDir: './results', reporter: 'list',
    projects: [{ name: ${privateProject ? 'process.env.DIAGNOSTICS_TEST_SECRET' : "'chrome'"}, use: { channel: 'chrome' } }],
    ${setup ? "globalSetup: './setup.ts'," : ''}
  };`);
  let fixtureCanBeRemoved = true;
  try {
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [browserCommand, '--config', config, ...args], {
        cwd: frontend, env: { ...process.env, DIAGNOSTICS_TEST_SECRET: secret },
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
      });
      fixtureCanBeRemoved = false;
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let confirmClose!: () => void;
      const closed = new Promise<void>(resolve => { confirmClose = resolve; });
      const timeout = setTimeout(() => {
        timedOut = true;
        void (async () => {
          let deadline: ReturnType<typeof setTimeout> | undefined;
          try {
            if (!child.pid) throw new Error('Browser fixture process did not start.');
            const stopped = stopFixtureTree(child.pid);
            await Promise.race([
              Promise.all([stopped, closed]),
              new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('Browser fixture process did not exit.')), 10000); }),
            ]);
            fixtureCanBeRemoved = true;
            reject(new Error(`Browser diagnostic fixture exceeded ${timeoutMs / 1000} seconds.`));
          } catch {
            reject(new Error('Browser fixture process tree did not stop; fixture retained.'));
          } finally {
            clearTimeout(deadline);
          }
        })();
      }, timeoutMs);
      child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
      child.once('error', (error) => { clearTimeout(timeout); fixtureCanBeRemoved = true; reject(error); });
      child.once('close', (code) => {
        clearTimeout(timeout);
        confirmClose();
        if (!timedOut) {
          fixtureCanBeRemoved = true;
          resolve({ code, stdout, stderr });
        }
      });
    });
    const artifact = await readFile(artifactPath, 'utf8').catch(() => '');
    return { ...result, artifact, secret };
  } finally {
    if (fixtureCanBeRemoved) {
      if (priorArtifact) await writeFile(artifactPath, priorArtifact);
      else await rm(artifactPath, { force: true });
      const fixturePath = relative(frontend, directory);
      if (fixturePath.startsWith('..') || isAbsolute(fixturePath)) throw new Error('Browser fixture escaped the frontend directory.');
      await rm(directory, { recursive: true, force: true });
    }
  }
}

it('keeps secrets out of a failed run and reports where and how it failed', async () => {
  const result = await browserRun(`import { test, expect } from '@playwright/test';
const secret = process.env.DIAGNOSTICS_TEST_SECRET!;
test(secret, async ({}, testInfo) => {
  console.log(secret);
  console.error(secret);
  await testInfo.attach(secret, { body: secret, contentType: 'text/plain' });
  expect(secret).toBe('hidden');
});
test(\`\${secret} slow\`, async () => {
  test.setTimeout(100);
  await new Promise(() => {});
});`);
  expect(result.stdout.includes(result.secret), 'secret in stdout').toBe(false);
  expect(result.stderr.includes(result.secret), 'secret in stderr').toBe(false);
  expect(result.artifact.includes(result.secret), 'secret in the artifact').toBe(false);
  expect(result.code).toBe(1);
  expect(result.stdout).toContain('chrome test-file:3 failed');
  expect(result.artifact).toContain('chrome test-file:3 failed');
  expect(result.artifact).toContain('0 passed, 2 failed');
  expect(result.artifact).toContain('Failure assertion');
  expect(result.artifact).toContain('Failed expect');
  expect(result.artifact).toContain('Failure timeout');
}, 40000);

it('keeps startup exceptions and process output private while preserving failure', async () => {
  const result = await browserRun(`import { test } from '@playwright/test';
test('never reached', () => {});`, { setup: `export default async function setup() {
  const secret = process.env.DIAGNOSTICS_TEST_SECRET!;
  console.log(secret);
  console.error(secret);
  throw new Error(secret);
}` });
  expect(result.code).toBe(1);
  expect(result.stdout.includes(result.secret)).toBe(false);
  expect(result.stderr.includes(result.secret)).toBe(false);
  expect(result.artifact.includes(result.secret)).toBe(false);
  expect(result.artifact).toContain('Browser setup or runner error: exception');
  expect(result.artifact).toContain('Browser run failed.');
}, 40000);

it('retains successful and skipped counts without exposing output or dynamic project names', async () => {
  const result = await browserRun(`import { test } from '@playwright/test';
const secret = process.env.DIAGNOSTICS_TEST_SECRET!;
test(secret, () => { console.log(secret); console.error(secret); });
test.skip('skipped', () => {});`, { privateProject: true });
  expect(result.code).toBe(0);
  expect(result.stdout.includes(result.secret)).toBe(false);
  expect(result.stderr.includes(result.secret)).toBe(false);
  expect(result.artifact.includes(result.secret)).toBe(false);
  expect(result.artifact).toContain('browser test-file:3 passed');
  expect(result.artifact).toContain('1 passed, 0 failed, 1 skipped');
}, 40000);

it('refuses reporter overrides that would restore raw output', async () => {
  const result = await browserRun(`import { test } from '@playwright/test';
test('never reached', () => {});`, { args: ['--reporter=list'] });
  expect(result.code).toBe(1);
  expect(result.artifact).toContain('Browser reporter overrides are not allowed.');
}, 40000);

it('bounds configuration-load failures before the reporter starts', async () => {
  const result = await browserRun('', { invalidConfig: true });
  expect(result.code).toBe(1);
  expect(result.stdout.includes(result.secret)).toBe(false);
  expect(result.stderr.includes(result.secret)).toBe(false);
  expect(result.artifact.includes(result.secret)).toBe(false);
  expect(result.artifact).toContain('Browser startup failed before reporting.');
  expect(result.artifact).toContain('Browser runner exited with code 1.');
}, 40000);

it.each(['test-running', 'module-loading'])('cancels %s browser verification after releasing setup resources and the web server', async phase => {
  const directory = await mkdtemp(join(frontend, '.browser-cancel-'));
  const artifact = join(frontend, 'playwright-output.log');
  const prior = await readFile(artifact).catch(() => undefined);
  const ready = join(directory, 'ready');
  const released = join(directory, 'released');
  const serverPid = join(directory, 'server-pid');
  const webPid = join(directory, 'web-pid');
  let child: ReturnType<typeof spawn> | undefined;
  let closed: Promise<void> | undefined;
  try {
    await writeFile(join(directory, 'signal.cjs'), `if (process.argv[1]?.endsWith('browser-test.ts')) { const fs = require('node:fs'); const timer = setInterval(() => { if (fs.existsSync(${JSON.stringify(ready)})) { clearInterval(timer); process.emit('SIGINT'); } }, 50); timer.unref(); }`);
    await writeFile(join(directory, 'server.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(serverPid)}, String(process.pid)); require('node:http').createServer((_, res) => res.end('ready')).listen(0, '127.0.0.1', function() { require('node:fs').writeFileSync(${JSON.stringify(join(directory, 'port'))}, String(this.address().port)); });`);
    await writeFile(join(directory, 'cancel.spec.ts'), `import { test } from '@playwright/test'; import { writeFileSync } from 'node:fs'; test('pending', async () => { writeFileSync(${JSON.stringify(ready)}, 'ready'); await new Promise(() => {}); });`);
    await writeFile(join(directory, 'setup.ts'), `import { spawn } from 'node:child_process'; import { writeFileSync, existsSync } from 'node:fs'; export default async function() { const child = spawn(process.execPath, [${JSON.stringify(join(directory, 'server.cjs'))}], { stdio: 'ignore', windowsHide: true }); while (!existsSync(${JSON.stringify(serverPid)})) await new Promise(r => setTimeout(r, 20)); let cleanup: Promise<void> | undefined; const stop = () => cleanup ??= (async () => { child.kill(); await new Promise<void>(r => child.once('close', () => r())); writeFileSync(${JSON.stringify(released)}, 'released'); })(); return stop; }`);
    const setupFile = phase === 'module-loading' ? 'setup.mjs' : 'setup.ts';
    if (phase === 'module-loading') {
      await writeFile(join(directory, setupFile), `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(ready)}, 'module-loading');
while (process.env.MEDI_WISH_BROWSER_CANCELLED !== '1') await new Promise(resolve => setTimeout(resolve, 5));
writeFileSync(${JSON.stringify(released)}, 'released');
export default async function() {
  if (process.env.MEDI_WISH_BROWSER_CANCELLED === '1') return;
  writeFileSync(${JSON.stringify(serverPid)}, 'unexpected-allocation');
}`);
    }
    await writeFile(join(directory, 'web.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(webPid)}, String(process.pid)); require('node:http').createServer((_, res) => res.end('ready')).listen(0, '127.0.0.1', () => console.log('READY'));`);
    await writeFile(join(directory, 'config.ts'), `export default { testDir: '.', workers: 1, timeout: 60000, globalSetup: ${JSON.stringify('./' + setupFile)}, webServer: { command: 'node web.cjs', wait: { stdout: /READY/ }, timeout: 10000 }, reporter: 'list' };`);
    child = spawn(process.execPath, [browserCommand, '--config', join(directory, 'config.ts')], { cwd: frontend, env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(join(directory, 'signal.cjs'))}` }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    closed = new Promise(resolve => child!.once('close', () => resolve()));
    let output = '';
    child.stdout?.on('data', data => { output += data; });
    const code = await new Promise<number | null>((resolve, reject) => { const timer = setTimeout(() => reject(new Error('Cancellation command did not finish.')), 20000); child!.once('close', code => { clearTimeout(timer); resolve(code); }); child!.once('error', reject); });
    expect(code).not.toBe(0);
    expect(await readFile(released, 'utf8').catch(() => '')).toBe('released');
    if (phase === 'module-loading') {
      expect(await readFile(serverPid, 'utf8').catch(() => undefined)).toBeUndefined();
    } else {
      const pid = Number(await readFile(serverPid, 'utf8'));
      expect(() => process.kill(pid, 0)).toThrow();
    }
    const web = Number(await readFile(webPid, 'utf8'));
    expect(() => process.kill(web, 0)).toThrow();
    expect(output).toContain('interrupted');
  } finally {
    try {
      for (const pid of [child?.pid, Number(await readFile(serverPid, 'utf8').catch(() => '0')), Number(await readFile(webPid, 'utf8').catch(() => '0'))]) {
        if (!pid) continue;
        try { process.kill(pid, 0); } catch { continue; }
        if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
        else if (child?.pid === pid) await stopFixtureTree(pid);
        else process.kill(pid, 'SIGKILL');
      }
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        if (closed) await Promise.race([closed, new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('Process close timed out.')), 10000); })]);
      } finally { clearTimeout(deadline); }
    } catch {
      throw new Error('Browser cancellation fixture did not stop; fixture retained.');
    }
    if (prior) await writeFile(artifact, prior); else await rm(artifact, { force: true });
    const fixturePath = relative(frontend, directory);
    if (fixturePath.startsWith('..') || isAbsolute(fixturePath)) throw new Error('Browser cancellation fixture escaped the frontend directory.');
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

it('counts passed, failed, skipped and not-run tests exactly', async () => {
  // Two kinds of not run: the second hook-blocked test has only a skipped result, and the test after the stop at the
  // second failure has no result at all.
  const result = await browserRun(`import { test } from '@playwright/test';
test('passes', () => {});
test.skip('explicit skip', () => {});
test.describe('blocked suite', () => {
  test.beforeAll(() => { throw new Error(process.env.DIAGNOSTICS_TEST_SECRET); });
  test('first blocked test', () => { throw new Error('Test body must not run.'); });
  test('second blocked test', () => { throw new Error('Test body must not run.'); });
});
test('fails', () => { throw new Error('Second failure.'); });
test('never starts', () => {});`, { args: ['--max-failures=2'] });
  expect(result.stdout.includes(result.secret), 'secret in stdout').toBe(false);
  expect(result.artifact.includes(result.secret), 'secret in the artifact').toBe(false);
  expect(result.code).toBe(1);
  expect(result.artifact).toContain('1 passed, 2 failed, 1 skipped, 0 flaky, 2 not run');
}, 40000);

it('the reporter names only checkout sources and a bounded failure category', async () => {
  const directory = await mkdtemp(join(frontend, '.browser-inventory-'));
  const artifact = join(directory, 'diagnostics.log');
  const secret = randomBytes(24).toString('hex');
  const git = ['-c', `safe.directory=${join(frontend, '..').replaceAll('\\', '/')}`];
  try {
    // A temporary Git index holds a checkout spec that does not exist yet; the empty blob stands for its content.
    vi.stubEnv('GIT_INDEX_FILE', join(directory, 'index'));
    execFileSync('git', [...git, 'read-tree', 'HEAD'], { cwd: frontend, windowsHide: true });
    execFileSync('git', [...git, 'update-index', '--add', '--cacheinfo',
      '100644,e69de29bb2d1d6434b8b29ae775ad8c2e48c5391,frontend/tests/browser/diagnosticDiscovery.spec.ts'],
    { cwd: frontend, windowsHide: true });
    vi.stubEnv('MEDI_WISH_BROWSER_DIAGNOSTICS', artifact);
    const reporter = new BrowserReporter();
    const tests = ([['journey.spec.ts', 7], ['privacy.spec.ts', 9], ['diagnosticDiscovery.spec.ts', 1],
      [`${secret}.spec.ts`, 1]] as const)
      .map(([name, line]) => ({ location: { file: resolvePath(frontend, 'tests/browser', name), line, column: 1 } }));
    reporter.onBegin({}, { allTests: () => tests } as unknown as Parameters<BrowserReporter['onBegin']>[1]);
    for (const marker of ['EADDRINUSE', 'Browser test API exited before ready']) {
      reporter.onError({ message: `${marker}: ${secret}`, stack: `Error: ${secret}\n    at ${join(directory, secret)}.ts:2:9` });
    }
    expect((await readFile(artifact, 'utf8')).split('\n')).toEqual([
      'Running 4 browser tests',
      'Selected tests/browser/journey.spec.ts:7',
      'Selected tests/browser/privacy.spec.ts:9',
      'Selected tests/browser/diagnosticDiscovery.spec.ts:1',
      'Selected test-file:1',
      'Browser setup or runner error: port-in-use test-file:0.',
      'Browser setup or runner error: api-startup test-file:0.',
      '',
    ]);
  } finally {
    vi.unstubAllEnvs();
    const fixturePath = relative(frontend, directory);
    if (fixturePath.startsWith('..') || isAbsolute(fixturePath)) throw new Error('Browser inventory fixture escaped the frontend directory.');
    await rm(directory, { recursive: true, force: true });
  }
});
