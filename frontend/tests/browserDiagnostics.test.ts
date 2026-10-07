import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const frontend = fileURLToPath(new URL('..', import.meta.url));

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
async function browserRun(spec: string, { setup, args = [], privateProject = false, invalidConfig = false, timeoutMs = 30000, listCheckout = false, gitIndex, privateFilename = false }: {
  setup?: string; args?: string[]; privateProject?: boolean; invalidConfig?: boolean; timeoutMs?: number; listCheckout?: boolean; gitIndex?: string; privateFilename?: boolean;
} = {}) {
  const artifactPath = join(frontend, 'playwright-output.log');
  const priorArtifact = await readFile(artifactPath).catch(() => undefined);
  const directory = await mkdtemp(join(frontend, '.browser-diagnostics-'));
  const secret = randomBytes(24).toString('hex');
  const config = join(directory, 'config.ts');
  await writeFile(join(directory, privateFilename ? secret + '.spec.ts' : 'diagnostics.spec.ts'), spec);
  if (setup) await writeFile(join(directory, 'setup.ts'), setup);
  await writeFile(config, invalidConfig ? "throw new Error(process.env.DIAGNOSTICS_TEST_SECRET);" : `export default {
    testDir: ${listCheckout ? JSON.stringify(join(frontend, 'tests/browser')) : "'.'"}, workers: 1, retries: 0, timeout: 10000,
    outputDir: './results', reporter: 'list',
    projects: [{ name: ${privateProject ? 'process.env.DIAGNOSTICS_TEST_SECRET' : "'chrome'"}, use: { channel: 'chrome' } }],
    ${setup ? "globalSetup: './setup.ts'," : ''}
  };`);
  let fixtureCanBeRemoved = true;
  try {
    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
      const npmCli = process.env.npm_execpath ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
      const child = spawn(process.execPath, [npmCli, 'run', 'test:browser', '--', '--config', config, ...args], {
        cwd: frontend, env: { ...process.env, ...(gitIndex ? { GIT_INDEX_FILE: gitIndex } : {}), DIAGNOSTICS_TEST_SECRET: secret },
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

it('keeps generated backup codes out of failed browser console and uploaded diagnostics', async () => {
  const result = await browserRun(`import { test, expect } from '@playwright/test';
const secret = process.env.DIAGNOSTICS_TEST_SECRET!;
test(secret, async ({}, testInfo) => {
  console.log(secret);
  console.error(secret);
  await testInfo.attach(secret, { body: secret, contentType: 'text/plain' });
  expect(secret).toBe('hidden');
});`);
  expect(result.code).toBe(1);
  expect(result.stdout.includes(result.secret)).toBe(false);
  expect(result.stderr.includes(result.secret)).toBe(false);
  expect(result.artifact.includes(result.secret)).toBe(false);
  expect(result.stdout).toContain('chrome test-file:3 failed');
  expect(result.artifact).toContain('chrome test-file:3 failed');
  expect(result.artifact).toContain('0 passed');
  expect(result.artifact).toContain('1 failed');
  expect(result.artifact).toContain('Failure assertion');
  expect(result.artifact).toContain('Failed expect');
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

it('stops the timed-out browser process tree before removing its fixture', async () => {
  const tracking = await mkdtemp(join(frontend, '.browser-timeout-'));
  const heartbeat = join(tracking, 'heartbeat');
  const pids = join(tracking, 'pids.json');
  try {
    const writer = `const fs = require('node:fs'); let count = 0; setInterval(() => fs.writeFileSync(${JSON.stringify(heartbeat)}, String(++count)), 50);`;
    const run = browserRun(`import { test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
test('hangs with an owned descendant', async () => {
  test.setTimeout(60000);
  const child = spawn(process.execPath, ['-e', ${JSON.stringify(writer)}], { stdio: 'ignore', windowsHide: true });
  writeFileSync(${JSON.stringify(pids)}, JSON.stringify({ runner: process.ppid, writer: child.pid }));
  await new Promise(() => {});
});`, { timeoutMs: 12000 });
    await expect(run).rejects.toThrow('Browser diagnostic fixture exceeded');
    const exited: { runner: number; writer: number } = JSON.parse(await readFile(pids, 'utf8'));
    if (process.platform === 'win32') {
      expect(() => process.kill(exited.runner, 0)).toThrow();
      expect(() => process.kill(exited.writer, 0)).toThrow();
    }
    const before = await readFile(heartbeat, 'utf8');
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(await readFile(heartbeat, 'utf8')).toBe(before);
  } finally {
    const owned: { runner: number; writer: number } | undefined = await readFile(pids, 'utf8').then(text => JSON.parse(text)).catch(() => undefined);
    for (const pid of owned ? [owned.runner, owned.writer] : []) {
      try {
        process.kill(pid, 0);
        if (process.platform === 'win32') {
          await promisify(execFile)('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
        } else process.kill(pid, 'SIGKILL');
      } catch {
        // A confirmed exited fixture process needs no further cleanup.
        expect(() => process.kill(pid, 0)).toThrow();
      }
    }
    const trackingPath = relative(frontend, tracking);
    if (trackingPath.startsWith('..') || isAbsolute(trackingPath)) throw new Error('Browser tracking fixture escaped the frontend directory.');
    await rm(tracking, { recursive: true, force: true });
  }
}, 40000);

it('distinguishes tests stopped by max-failures from explicit skips', async () => {
  const result = await browserRun(`import { test, expect } from '@playwright/test';
test('fails first', () => { expect(1).toBe(2); });
test('never starts', () => {});`, { args: ['--max-failures=1'] });
  expect(result.code).toBe(1);
  expect(result.artifact).toContain('0 passed, 1 failed, 0 skipped, 0 flaky, 1 not run');
}, 40000);


it('reports a timeout category without publishing private exception values', async () => {
  const result = await browserRun(`import { test } from '@playwright/test';
test(process.env.DIAGNOSTICS_TEST_SECRET!, async () => {
  test.setTimeout(100);
  await new Promise(() => {});
});`);
  expect(result.code).toBe(1);
  expect(result.artifact).toContain('Failure timeout');
  expect(result.artifact.includes(result.secret)).toBe(false);
  expect(result.stdout.includes(result.secret)).toBe(false);
}, 40000);

it('identifies checkout browser sources during discovery without executing application fixtures', async () => {
  const result = await browserRun('', { listCheckout: true, args: ['--list'] });
  expect(result.code).toBe(0);
  expect(result.artifact).toContain('Selected tests/browser/journey.spec.ts:');
  expect(result.artifact).toContain('Selected tests/browser/privacy.spec.ts:');
  expect(result.artifact).not.toContain('Selected test-file:');
}, 40000);

it.each(['test-running', 'setup-pending', 'module-loading'])('cancels %s browser verification after releasing setup resources and the web server', async phase => {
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
    await writeFile(join(directory, 'setup.ts'), `import { spawn } from 'node:child_process'; import { writeFileSync, existsSync } from 'node:fs'; export default async function() { const child = spawn(process.execPath, [${JSON.stringify(join(directory, 'server.cjs'))}], { stdio: 'ignore', windowsHide: true }); while (!existsSync(${JSON.stringify(serverPid)})) await new Promise(r => setTimeout(r, 20)); let cleanup: Promise<void> | undefined; const stop = () => cleanup ??= (async () => { child.kill(); await new Promise<void>(r => child.once('close', () => r())); writeFileSync(${JSON.stringify(released)}, 'released'); })(); process.on('medi-wish-browser-cancel', stop); ${phase === 'setup-pending' ? "writeFileSync(" + JSON.stringify(ready) + ", 'ready'); await new Promise(() => {});" : ''} return stop; }`);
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
    const npm = process.env.npm_execpath ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    child = spawn(process.execPath, [npm, 'run', 'test:browser', '--', '--config', join(directory, 'config.ts')], { cwd: frontend, env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(join(directory, 'signal.cjs'))}` }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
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

it('discovers a future checkout spec through an isolated Git index while hiding private temporary filenames', async () => {
  const directory = await mkdtemp(join(frontend, '.browser-inventory-'));
  const index = join(directory, 'index');
  const source = join(frontend, 'tests/browser/diagnosticDiscovery.spec.ts');
  let sourceCreated = false;
  const git = ['-c', `safe.directory=${join(frontend, '..').replaceAll('\\', '/')}`];
  const options = { cwd: frontend, env: { ...process.env, GIT_INDEX_FILE: index }, windowsHide: true };
  try {
    await writeFile(source, "import { test } from '@playwright/test'; test('discovery only', () => {});", { flag: 'wx' });
    sourceCreated = true;
    execFileSync('git', [...git, 'read-tree', 'HEAD'], options);
    execFileSync('git', [...git, 'add', '--', 'tests/browser/diagnosticDiscovery.spec.ts'], options);
    const result = await browserRun('', { listCheckout: true, gitIndex: index, args: ['--list'] });
    expect(result.code).toBe(0);
    expect(result.artifact).toContain('Selected tests/browser/diagnosticDiscovery.spec.ts:1');
    const privateRun = await browserRun(`import { test } from '@playwright/test'; test('temporary source', () => {});`, { privateFilename: true });
    expect(privateRun.code).toBe(0);
    expect(privateRun.artifact).toContain('test-file:1 passed');
    expect(privateRun.artifact.includes(privateRun.secret)).toBe(false);
    expect(privateRun.stdout.includes(privateRun.secret)).toBe(false);
  } finally {
    if (sourceCreated) await rm(source, { force: true });
    const fixturePath = relative(frontend, directory);
    if (fixturePath.startsWith('..') || isAbsolute(fixturePath)) throw new Error('Browser inventory fixture escaped the frontend directory.');
    await rm(directory, { recursive: true, force: true });
  }
}, 40000);

it.each([
  ['EADDRINUSE', 'port-in-use'],
  ['Browser test API exited before ready', 'api-startup'],
])('reports safe startup category %s while suppressing private details', async (marker, category) => {
  const result = await browserRun(`import { test } from '@playwright/test'; test('never reached', () => {});`, {
    setup: `export default async function setup() { throw new Error(${JSON.stringify(marker)} + ': ' + process.env.DIAGNOSTICS_TEST_SECRET); }`,
  });
  expect(result.code).toBe(1);
  expect(result.artifact).toContain(`Browser setup or runner error: ${category}`);
  expect(result.artifact.includes(result.secret)).toBe(false);
  expect(result.stdout.includes(result.secret)).toBe(false);
  expect(result.stderr.includes(result.secret)).toBe(false);
}, 40000);

it('counts hook-blocked tests as not run while retaining explicit skips', async () => {
  const result = await browserRun(`import { test } from '@playwright/test';
test.describe('blocked suite', () => {
  test.beforeAll(() => { throw new Error(process.env.DIAGNOSTICS_TEST_SECRET); });
  test('first blocked test', () => { throw new Error('Test body must not run.'); });
  test('second blocked test', () => { throw new Error('Test body must not run.'); });
});
test.skip('explicit skip', () => {});`);
  expect(result.code).toBe(1);
  expect(result.artifact).toContain('0 passed, 1 failed, 1 skipped, 0 flaky, 1 not run');
  expect(result.artifact.includes(result.secret)).toBe(false);
  expect(result.stdout.includes(result.secret)).toBe(false);
}, 40000);
