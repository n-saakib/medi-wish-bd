# `tests/browser/bodyReads.ts`

Source: [`../../../tests/browser/bodyReads.ts`](../../../tests/browser/bodyReads.ts)

Shared browser-test helper, not a spec. `bodyReads(page)` collects the response-body reads a recorder starts (`add`, which fills one property of the recorded entry), and `settled()` waits for them before a test asserts on the bodies.

- A read on the current page is awaited in full, so a body that never arrives fails the test by its timeout.
- A read that began before the main frame last navigated is awaited for at most five seconds (`graceMs`). Chrome may never finish the body of a request the navigation cancelled; before this limit such a read held E2E-43-01 until its 360-second timeout. A complete body arrives at once.
- A body that was given up on, or whose read failed, is **unread**. The run output and the test's annotations name it as `Response body not read: GET /api/orders/{…}`: method and path only, with ids and tracking numbers masked, no query and no content.
- Reading an unread body throws. A scan for private data therefore fails instead of passing over an answer nobody looked at. The fix in a test is to call `settled()` before it leaves the page.

Used by `recordPage` in [`accountRecoverySupport.ts`](accountRecoverySupport.ts.md), `captureWorkQueues` in [`dashboardSupport.ts`](dashboardSupport.ts.md) and `captureReports` in [`reportsSupport.ts`](reportsSupport.ts.md). Covered by `tests/accountHelpers.test.ts`.
