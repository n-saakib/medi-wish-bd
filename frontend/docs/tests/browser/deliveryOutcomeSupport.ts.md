# `tests/browser/deliveryOutcomeSupport.ts`

Source: [`../../../tests/browser/deliveryOutcomeSupport.ts`](../../../tests/browser/deliveryOutcomeSupport.ts)

Shared helpers of the Ticket 41 delivery-outcome specs ([`ticket-41-e2e.md`](../../ticket-41-e2e.md)); not a spec. Independent of production code, so a contract drift fails here. Builds on `dispatchSupport.ts`, `staffOrdersSupport.ts`, `manualReviewSupport.ts`, `orderHistorySupport.ts`, `guestTrackingSupport.ts`, `apiSession.ts` and `testApi.ts`.

- **Contract:** `outcomeRoutes` (delivered, failed, retry, returned, staff failed), `outcomeCopy` (the strings of implementation plan §8 and §10: card buttons, dialogs, messages, staff dialogs, notices, warnings, `lastAttempt`, the History lines and the tracker label), `trackerSteps`, pure `trackerStates(status)` (`null` for Cancelled and Returned), `forbiddenCustomerOutcomeKeys` with pure `outcomeKeysIn(text)` (empty text gives no keys; other text that is not JSON throws), and `syntheticNote()`.
- **Checks:** `expectOutcomeItem` and `expectOutcomeResponse` check a Delivered or Failed delivery item (exact keys including `previousAttempt`, no pickup) through `expectDeliveryItem`.
- **API:** `outcomeApi(session)` (`delivered`, `failed`, `staffFailed`, `retry`, `returned`, `raw`).
- **Fixtures:** `outOrder`, `failedOrder`, `deliveredOrder` and `returnedOrder` take a placed fixture Order and a DeliveryPerson, drive the real API and assert each end state; they return the Order with its version (and the note). `outOrder` and `deliveredOrder` take `alreadyReady` (Ticket 49): the caller readied and revised the Order while Ready, so only the pickup (and Delivered) is driven.
- **Database:** `statusNotes(tn)`, `dispatchedSnapshot(tn)` (the frozen dispatch values) and `catalogFingerprint(tn)` (the Order's Product rows). Each checks the Tracking Number and the run schema before `psql`.
- **Requests and pages:** `isDeliveredRequest`, `isFailedRequest`, `isRetryRequest`, `isReturnedRequest`, `isStaffFailedRequest`, `outcomeKinds` (for `countDispatchCommands`) and the `*ResponseWhere` waits; `outcomeUi(page)` (extends `deliveryUi` with the card buttons, Retry chip, previous-attempt line, both dialogs, messages, and `deliver` and `fail`, which also wait for the list read that follows); `staffOutcomeUi(page)` (extends `dispatchUi` with Arrange retry, Record return, Record failed attempt, their dialogs, notices, the lost-answer alert and warnings), `retryInPage` (waits for the picker, then keeps the checked preselection `{ keep }` or selects `{ choose }`), `returnInPage`, `staffFailInPage`; `trackerUi(page)`, `expectTracker(page, status)`, `expectCustomerOrder` and `expectGuestView`, `reloadGuestTracking`.

Unit checks: [`tests/deliveryHelpers.test.ts`](../deliveryHelpers.test.ts.md). Written test-first on 2026-12-10.

Fix (2026-12-20): `outOrder` options gain `alreadyApproved`, passed through to `readyOrder`.
