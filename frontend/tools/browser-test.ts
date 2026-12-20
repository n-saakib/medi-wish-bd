import { spawn, execFile } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('..', import.meta.url));
const artifact = fileURLToPath(new URL('../playwright-output.log', import.meta.url));
const reporter = fileURLToPath(new URL('./browser-reporter.ts', import.meta.url));
const runner = fileURLToPath(new URL('./browser-runner.ts', import.meta.url));
const args = process.argv.slice(2);
const header = 'Browser diagnostics (private output suppressed).\n';
writeFileSync(artifact, header);
if (args.some(argument => argument === '--reporter' || argument.startsWith('--reporter='))) {
  appendFileSync(artifact, 'Browser reporter overrides are not allowed.\n');
  process.exitCode = 1;
} else {
  const child = spawn(process.execPath, [runner, 'test', ...args, '--reporter', reporter], {
    cwd: frontend, env: { ...process.env, MEDI_WISH_BROWSER_DIAGNOSTICS: artifact },
    // A separate hidden console on Windows prevents Ctrl+C bypassing IPC-owned cleanup.
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true, detached: true,
  });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let cancelling = false;
  const cancel = () => {
    if (cancelling) return;
    cancelling = true;
    appendFileSync(artifact, 'Browser cancellation requested; waiting for teardown.\n');
    if (child.connected) child.send('cancel-browser-run', () => {});
    deadline = setTimeout(() => {
      appendFileSync(artifact, 'Browser teardown exceeded 30 seconds; stopping owned process tree. Resource cleanup needs inspection.\n');
      if (!child.pid) return;
      if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
      else { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already exited. */ } }
    }, 30000);
  };
  process.on('SIGINT', cancel);
  process.on('SIGTERM', cancel);
  const code = await new Promise<number>((resolve) => {
    child.once('error', () => resolve(1));
    child.once('close', code => resolve(code ?? 1));
  });
  clearTimeout(deadline);
  process.off('SIGINT', cancel);
  process.off('SIGTERM', cancel);
  if (readFileSync(artifact, 'utf8') === header && code !== 0) {
    appendFileSync(artifact, 'Browser startup failed before reporting. Check Playwright configuration and command options; private exception details suppressed.\n');
  }
  appendFileSync(artifact, `Browser runner exited with code ${code}.\n`);
  process.exitCode = cancelling ? (code || 130) : code;
}
process.stdout.write(readFileSync(artifact, 'utf8'));
