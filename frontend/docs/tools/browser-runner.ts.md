# `tools/browser-runner.ts`

Source: [`../../tools/browser-runner.ts`](../../tools/browser-runner.ts)

Runs the installed public Playwright CLI behind the browser command's IPC channel. A cancellation message or parent disconnect emits SIGINT inside this process after Playwright installs its handler, so Windows executes the runner's global setup and web server teardown instead of terminating its Node process immediately. No private runner API or raw exception/output forwarding is used.

Cancellation emits SIGINT and nothing else: no setup cleanup hook is awaited, so setup and web server resources are released by Playwright's own global teardown. The launcher bounds the wait and reports forced termination.

This runner is started only by [`browser-test.ts`](browser-test.ts.md), the CI browser command. The wrapper immediately persists the fixed MEDI_WISH_BROWSER_CANCELLED=1 cancellation marker on IPC cancellation or disconnect, before waiting for Playwright's signal handler. Setup loaded later can refuse allocation even if it has not yet returned a teardown.