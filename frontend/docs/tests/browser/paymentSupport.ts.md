# `tests/browser/paymentSupport.ts`

Source: [`../../../tests/browser/paymentSupport.ts`](../../../tests/browser/paymentSupport.ts)

Shared helpers of the Ticket 27 online checkout specs; not a spec. Builds on [`checkoutSupport.ts`](checkoutSupport.ts.md) and [`testApi.ts`](testApi.ts.md) and drives the [gateway stub](paymentGatewayStub.ts.md).

- **Contract:** `paymentRoutes` (guest `/api/checkout/guest-orders/payment-attempts`, account `/api/user/me/orders/payment-attempts`), `paymentCopy` (impl 7.4 strings and the online SMS template), `openAnswerKeys`, `verifyingAnswerKeys`, `merchantReferencePattern`, `isAttemptKey`.
- **Environment:** `gatewayOrigin()` and `storePassword()` read `MEDI_WISH_TEST_GATEWAY_URL` and the worker-only store password, accepting only the shapes `testApi.ts` sets.
- **Initiation:** `initiationBody` (exactly `trackingNumber`, `attemptKey` (fresh UUID v4 unless given), `expectedAmount`); `initiate(http, route, body, {csrf | bearer, headers})`; `expectAttemptAnswer`/`expectAttemptBody` (`201`/`200`, exact keys, amount, `BDT`, `replayed`, `gatewayUrl` only for `OPEN` and only on the stub origin, no reference or id); `expectPaymentError`; `initiationResponseWhere`.
- **Pages:** `paymentUi(page)` (**Pay ৳X online**, note, the verifying notice and its title, **Check again**, **Try again**, **My orders**, **Track order**, alert, `noticeHasFocus`). `notice` is the innermost element in `main` holding the title, "Please don’t pay again." and the actor's link; its `has` locators start from `page`, because a `main`-rooted inner locator is matched inside each candidate and never matches. `noticeHasFocus` accepts focus on or inside the notice, or on any element inside `main` that contains the title (T3 may focus an outer wrapper or the title); `expectGatewayPage(page, amount)`; `openGuestCheckout`, `placeFromCheckout` (method `ONLINE` by default) and `pressPay`.
- **Stub client:** `gatewayStub()` with `script`, `release`, `reset`, `calls`, `callsFor(reference)`, `callsForRecipient(recipientName)` (by `cus_name`, for the test's own Orders that have no attempt row) and `held`.
- **Database:** `paymentAttempts(trackingNumber)` (state, amount, key and time of one Order's attempts, oldest first; never the session or URL) and `reduceOrder` (lowers one unit of a quantity-2 line and every total in one transaction, for the stale-amount case). Each checks the Tracking Number and run schema before `psql`.

Assertion messages name the step, never a key, URL, reference or password; specs compare counts and booleans so a failure prints no call, row, Tracking Number or password. Unit checks: [`tests/paymentSupport.test.ts`](../paymentSupport.test.ts.md). Written test-first on 2026-12-08.
