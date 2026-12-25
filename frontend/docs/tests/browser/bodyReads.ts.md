# `tests/browser/bodyReads.ts`

Source: [`../../../tests/browser/bodyReads.ts`](../../../tests/browser/bodyReads.ts)

Shared browser-test helper, not a spec. `bodyReads(page)` collects the response-body reads a recorder starts (`add`, which fills one property of the recorded entry), and `settled()` waits for them before a test asserts on the bodies.

- A read on the current page is awaited in full, so a body that never arrives fails the test by its timeout.
- A read that began before the main frame last navigated is awaited for at most five seconds (`graceMs`). Chrome may never finish the body of a request the navigation cancelled. A complete body arrives at once.
- `goto`, `reload`, `goBack` and `goForward` of a recorded page first wait until no API request or body read has been under way for 250 ms, since a page starts its reads one after another (session, then cart), and then for the body reads under way. The first wait ends after two seconds, because a test may hold an answer back on purpose. The answers are therefore read before the page that received them is gone.
- Every document opened after `bodyReads(page)` runs `readAnswerCopies` (an already open one keeps the browser's own `fetch`, so `signIn` and `register` in [`support.ts`](support.ts.md) install it as well), which wraps `fetch` and reads a copy of each `/api/` answer to its end. Chrome and Edge finish an answer only once the page has read its body, so Playwright waited for ever for an answer the app ignores: a `401` it refreshes and retries, which held E2E-43-01 until its time limit, and the registration answer (the app now closes both itself). The app gets the real answer from the real server; no route handler is involved.
- A body that was given up on, or whose read failed, is **unread**. The run output and the test's annotations name it as `Response body not read: GET /api/orders/{…} (200)`: method, path and status only, with ids and tracking numbers masked, no query and no content.
- A request a recorder announces with `sent` has no readable text until the body of its answer has been read: reading it throws `POST /api/orders/{…} was not answered, or its body is not read yet`. `settled()` gives the requests under way two seconds and names those still without an answer, a lost or cancelled one included, as `Request not answered: POST /api/orders/{…}` in the run output and the annotations. A test that leaves a request unanswered on purpose says so afterwards with `unanswered('POST /api/orders/{…}')`, which fails unless exactly one such request (or the given count) has no answer.
- Reading an unread body throws. A scan for private data therefore fails instead of passing over an answer nobody looked at.

Used by `recordPage` in [`accountRecoverySupport.ts`](accountRecoverySupport.ts.md), `captureWorkQueues` in [`dashboardSupport.ts`](dashboardSupport.ts.md) and `captureReports` in [`reportsSupport.ts`](reportsSupport.ts.md). Covered by `tests/accountHelpers.test.ts`.
