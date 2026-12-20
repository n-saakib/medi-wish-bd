# `tests/browserDiagnostics.test.ts`

Source: [`../../tests/browserDiagnostics.test.ts`](../../tests/browserDiagnostics.test.ts)

## Purpose and seam

These tests launch the actual CI browser command, `node tools/browser-test.ts` ([page](../tools/browser-test.ts.md)), with a temporary independent Playwright configuration. They inspect its exit status, stdout/stderr and `playwright-output.log` boundary; they do not call or mock reporter internals. No application, backend or database is needed, but the Chrome channel must be installed (the `frontend` CI job relies on the runner's preinstalled Chrome; this is confirmed only by a real GitHub run). Plain `npm run test:browser` is raw Playwright and is not covered; a CI policy test keeps the `browser` job on the wrapper.

A runtime-generated synthetic value appears in a failing assertion, a dynamic test title, stdout/stderr and an attachment. Boolean containment checks verify it is absent from both console streams and the nonempty safe artifact while failure, project, source location and counts remain visible. Separate cases cover private global-setup exceptions, configuration-load failures before the reporter is built, successful and skipped counts with a private dynamic project name, rejection of reporter overrides, a timeout category, and bounded `port-in-use` and `api-startup` categories.

Count cases distinguish explicit skips from tests that never ran: `--max-failures=1` reports `1 not run`, and a failing `beforeAll` reports its blocked tests as not run beside an explicit skip. Discovery cases (`--list`) identify checkout browser sources, including a future spec staged only in an isolated `GIT_INDEX_FILE`, while private temporary filenames stay `test-file`. Cancellation cases send SIGINT during a running test, during pending global setup and during module loading; the command must exit nonzero with `interrupted` after the fixture's setup hook releases its HTTP server and the configured web server exits.

Fixtures are removed only after the owned process tree is confirmed stopped (`taskkill /PID /T /F` on Windows, a private process group on POSIX, with a 10-second bound); otherwise the helper fails and retains them. A hanging worker with an owned descendant proves the runner and descendant exit and the descendant's heartbeat stops. Each fixture restores the exact pre-existing diagnostic log, so a real journey artifact is never overwritten.

Run from `frontend/`: `npx vitest run --project unit tests/browserDiagnostics.test.ts`; `npm run verify` includes these tests.
