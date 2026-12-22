# `tools/browser-test.ts`

Source: [`../../tools/browser-test.ts`](../../tools/browser-test.ts)

## Purpose and behavior

This is the CI browser command, `node tools/browser-test.ts`; the `browser` job runs it twice (see below). It runs the installed Playwright CLI with the privacy reporter, suppresses all raw child-process output (including startup exceptions and worker stdout/stderr), and prints only the safe `playwright-output.log` after the child exits. The child's exit code remains the command's exit code; a spawn error or signal is a failure. The artifact is reset before every run, so an early configuration error cannot expose or reuse an earlier raw log.

Besides the reporter's lines, the file may hold lines that a spec or helper adds through [`recordDiagnostic`](../tests/browser/diagnostics.ts.md) (constants and numbers only, never page text):

- `Storefront not ready port= exit= <error code>=<count>`: an extra storefront failed to start ([`storefrontServer.ts`](../tests/browser/storefrontServer.ts.md)).
- `Bangla sweep problem actor= route= rule= kind= message= count=`: one line per route file and rule the Bangla sweep reports ([`banglaSweep.spec.ts`](../tests/browser/banglaSweep.spec.ts.md)).
- `Hostile locale cookie case= rule=`: the cookie case and check that failed ([`banglaSecurity.spec.ts`](../tests/browser/banglaSecurity.spec.ts.md)).

Ordinary Playwright selection options such as `--config`, `--project` and `--grep` pass through. `--reporter` overrides are rejected to prevent restoring raw diagnostic output. SIGINT/SIGTERM request cancellation over IPC; the CLI wrapper emits SIGINT inside Playwright so native Windows runs global setup and web server teardown. The launcher waits up to 30 seconds, then force-stops only its own child process tree and records that resource cleanup needs inspection. Repeated signals do not bypass the cleanup window. Before-reporter failures provide a fixed startup/configuration diagnostic without copying the private exception. No application or fixture data is copied from errors, attachments or output into the CI console.

CI's `browser` job runs it once with the default selection and once more with `MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S`, which `playwright.config.ts` turns into the `@t47-sweep` selection and `testApi.ts` turns into an enabled closure sweep. Each start truncates `playwright-output.log`, so the workflow copies the default run's log to `playwright-output-default.log` before the sweep run and uploads `playwright-output*.log` on failure. Local development uses plain `npm run test:browser` (list reporter, full Playwright output); a CI policy test rejects a `browser` step that calls Playwright or that script directly, because raw failure text would reach the job log. See [`browser-reporter.ts`](browser-reporter.ts.md) and [`browserDiagnostics.test.ts`](../tests/browserDiagnostics.test.ts.md) for the allowlist and subprocess regression.


The runner starts detached with a hidden Windows console (or its own POSIX process group), so console Ctrl+C reaches the launcher instead of independently interrupting Playwright before pending setup cleanup. The referenced IPC channel and awaited close keep the command responsible for the runner.
