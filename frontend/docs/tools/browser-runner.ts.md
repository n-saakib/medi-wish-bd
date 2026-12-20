# `tools/browser-runner.ts`

Source: [`../../tools/browser-runner.ts`](../../tools/browser-runner.ts)

Runs the installed public Playwright CLI behind the browser command's IPC channel. A cancellation message or parent disconnect emits SIGINT inside this process after Playwright installs its handler, so Windows executes the runner's global setup and web server teardown instead of terminating its Node process immediately. No private runner API or raw exception/output forwarding is used.

Before delivering SIGINT, the wrapper awaits the API setup's registered cancellation hook, which protects resources allocated before global setup returns its teardown. Cleanup errors yield a fixed inspection notice without copying exception data. The launcher bounds this wait and reports forced termination.

This runner is started only by [`browser-test.ts`](browser-test.ts.md), the CI browser command. The `medi-wish-browser-cancel` process event it emits has no listener in `tests/browser/testApi.ts`; only a setup that registers one (the cancellation fixtures in [`browserDiagnostics.test.ts`](../tests/browserDiagnostics.test.ts.md)) uses it.

The wrapper immediately persists the fixed MEDI_WISH_BROWSER_CANCELLED=1 cancellation marker on IPC cancellation or disconnect, before waiting for Playwright's signal handler. Setup loaded later can refuse allocation even if no cleanup hook existed when cancellation was requested.
