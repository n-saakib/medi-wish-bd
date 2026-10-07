# `tools/browser-test.ts`

Source: [`../../tools/browser-test.ts`](../../tools/browser-test.ts)

## Purpose and behavior

This is the `npm run test:browser` command boundary. It runs the installed Playwright CLI with the privacy reporter, suppresses all raw child-process output (including startup exceptions and worker stdout/stderr), and prints only the safe `playwright-output.log` after the child exits. The child's exit code remains the command's exit code; a spawn error or signal is a failure. The artifact is reset before every run, so an early configuration error cannot expose or reuse an earlier raw log.

Ordinary Playwright selection options such as `--config`, `--project` and `--grep` pass through. `--reporter` overrides are rejected to prevent restoring raw diagnostic output. SIGINT/SIGTERM request cancellation over IPC; the CLI wrapper emits SIGINT inside Playwright so native Windows runs global setup and web server teardown. The launcher waits up to 30 seconds, then force-stops only its own child process tree and records that resource cleanup needs inspection. Repeated signals do not bypass the cleanup window. Before-reporter failures provide a fixed startup/configuration diagnostic without copying the private exception. No application or fixture data is copied from errors, attachments or output into the CI console.

Use this command for CI and local browser verification. Calling Playwright directly bypasses the process-output boundary. See [`browser-reporter.ts`](browser-reporter.ts.md) and [`browserDiagnostics.test.ts`](../tests/browserDiagnostics.test.ts.md) for the allowlist and subprocess regression.


The runner starts detached with a hidden Windows console (or its own POSIX process group), so console Ctrl+C reaches the launcher instead of independently interrupting Playwright before pending setup cleanup. The referenced IPC channel and awaited close keep the command responsible for the runner.
