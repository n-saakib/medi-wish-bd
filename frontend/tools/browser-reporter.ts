import { appendFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { FullResult, Reporter, Suite, TestCase, TestError, TestResult, TestStep } from '@playwright/test/reporter';

const frontend = fileURLToPath(new URL('..', import.meta.url));

/** Only checkout source identifiers and bounded execution states may reach CI diagnostics. */
export default class BrowserReporter implements Reporter {
  private suite?: Suite;
  private sources = new Map<string, string>();
  private artifact = process.env.MEDI_WISH_BROWSER_DIAGNOSTICS ?? fileURLToPath(new URL('../playwright-output.log', import.meta.url));

  constructor() {
    if (!process.env.MEDI_WISH_BROWSER_DIAGNOSTICS) writeFileSync(this.artifact, 'Browser diagnostics (private output suppressed).\n');
    try {
      const files = execFileSync('git', ['-c', `safe.directory=${resolve(frontend, '..').replaceAll('\\', '/')}`, 'ls-files', '-z', '--', 'tests/browser'], { cwd: frontend, encoding: 'utf8', windowsHide: true });
      for (const file of files.split('\0')) {
        if (file.endsWith('.ts') && /^tests\/browser\/[A-Za-z0-9_./-]+$/.test(file)) {
          this.sources.set(this.key(resolve(frontend, file)), file);
        }
      }
    } catch {
      // Unavailable checkout metadata must reduce detail rather than publish untrusted filenames.
    }
  }

  printsToStdio() { return true; }

  onBegin(_config: unknown, suite: Suite) {
    this.suite = suite;
    this.write(`Running ${suite.allTests().length} browser tests`);
    for (const test of suite.allTests()) this.write(`Selected ${this.location(test.location)}`);
  }

  onStepEnd(_test: TestCase, _result: TestResult, step: TestStep) {
    if (!step.error) return;
    const category = ['expect', 'pw:api', 'fixture', 'hook', 'test.step'].includes(step.category) ? step.category : 'step';
    this.write(`Failed ${category} ${this.location(step.location)}`);
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const project = test.parent.project()?.name;
    const channel = project === 'chrome' || project === 'msedge' ? project : 'browser';
    this.write(`${channel} ${this.location(test.location)} ${result.status}`);
    for (const error of result.errors) this.write(`Failure ${this.category(error)} ${this.errorLocation(error)}`);
  }

  onError(error: TestError) { this.write(`Browser setup or runner error: ${this.category(error)} ${this.errorLocation(error)}.`); }

  onEnd(result: FullResult) {
    const counts = { passed: 0, failed: 0, skipped: 0, flaky: 0, notRun: 0 };
    for (const test of this.suite?.allTests() ?? []) {
      if (test.expectedStatus === 'skipped') counts.skipped++;
      else if (test.results.length === 0) counts.notRun++;

      else if (test.results.every(run => run.status === 'skipped')) counts.notRun++;
      else if (test.outcome() === 'expected') counts.passed++;
      else if (test.outcome() === 'flaky') counts.flaky++;
      else counts.failed++;
    }
    this.write(`${counts.passed} passed, ${counts.failed} failed, ${counts.skipped} skipped, ${counts.flaky} flaky, ${counts.notRun} not run`);
    this.write(`Browser run ${result.status}.`);
  }

  private errorLocation(error: TestError) {
    if (error.location) return this.location(error.location);
    const stack = this.key(error.stack ?? '');
    for (const [path, source] of this.sources) {
      const position = stack.indexOf(`${path}:`);
      if (position < 0) continue;
      const match = stack.slice(position + path.length + 1).match(/^(\d+):(\d+)/);
      if (match) return `${source}:${Number(match[1])}`;
    }
    return 'test-file:0';
  }
  private category(error: TestError) {
    const message = error.message ?? '';
    if (/EADDRINUSE|already in use/i.test(message)) return 'port-in-use';
    if (/test API.*(?:exited|not.*ready|did not migrate|failed)/i.test(message)) return 'api-startup';
    if (/expect\(/.test(message)) return 'assertion';
    if (/timed out|Timeout .*exceeded/i.test(message)) return 'timeout';
    if (/browserType\.launch|Executable doesn't exist/.test(message)) return 'browser-launch';
    return 'exception';
  }

  private key(file: string) { return process.platform === 'win32' ? file.replaceAll('\\', '/').toLowerCase() : file; }

  private location(location?: { file: string; line: number; column?: number }) {
    const source = location ? this.sources.get(this.key(location.file)) : undefined;
    const line = location && Number.isSafeInteger(location.line) && location.line > 0 ? location.line : 0;
    return `${source ?? 'test-file'}:${line}`;
  }

  private write(line: string) { appendFileSync(this.artifact, `${line}\n`); }
}
