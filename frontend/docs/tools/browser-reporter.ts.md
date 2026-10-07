# `tools/browser-reporter.ts`

Source: [`../../tools/browser-reporter.ts`](../../tools/browser-reporter.ts)

## Purpose and behavior

`BrowserReporter` writes selected source locations, per-attempt project/status, bounded failure and failed-step categories, final counts and overall status to the safe browser diagnostic artifact. Git's checkout inventory supplies source paths under `tests/browser/`, including future specs and setup helpers; full path matching prevents an unrelated temporary file from impersonating a known source. If Git metadata is unavailable or a file is untracked, its label becomes `test-file`. Known Chrome/Edge names are retained; dynamic projects become `browser`.

Failure categories are assertion, timeout, browser-launch, port-in-use, api-startup or exception. Failed step categories are restricted to Playwright's known categories. Error source locations may come from structured locations or stack frames matching checkout source paths. Raw titles, exception values, stack text, locator descriptions, code frames, attachments and worker streams are never written. Configuration failures before reporter construction are identified by the launcher.

`onBegin`, `onStepEnd`, `onTestEnd`, `onError` and `onEnd` record this metadata. Counts distinguish explicit skips from tests with no execution results or only runner-generated skipped results despite a non-skipped expected status (`not run`), and retries do not become extra tests. The summary is one complete line: `N passed, N failed, N skipped, N flaky, N not run`. `printsToStdio` prevents an additional default reporter. The launcher supplies the artifact path; direct reporter use resets the frontend's log, but the supported launcher also suppresses raw output outside the reporter.

Use the safe source location and category to reproduce a failure locally. Private exception detail is deliberately omitted from published CI output.
