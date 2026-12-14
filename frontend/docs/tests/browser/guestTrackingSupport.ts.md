# `tests/browser/guestTrackingSupport.ts`

Source: [`../../../tests/browser/guestTrackingSupport.ts`](../../../tests/browser/guestTrackingSupport.ts)

Shared helpers of the Ticket 30 guest Order tracking specs; not a spec. It is independent of production code, so a contract drift fails here. It builds on `checkoutSupport.ts` (`csrfToken`, `placeGuestOrderThroughApi`, `storedOrders`), `orderHistorySupport.ts` (`detailUi`, `expectOrderDetail`, `orderDetailKeys`, `orderHistoryCopy`), `cartSupport.ts`, `accountRecoverySupport.ts`, `profileSupport.ts`, `storefrontSupport.ts` and `testApi.ts`.

- **Contract:** `guestTrackingRoutes`, `guestAccessCookieName`/`guestAccessCookiePath`, `guestTokenAudience`, `guestTokenType`, `guestTokenClaimKeys`, `guestAccessLifetimeSeconds`, `trackedOrderKeys`, `lookupAttemptLimit` (5) and `guestTrackingCopy` (plan §7.5 strings).
- **Checks (pure):** `expectTrackedOrder(body, stored, placedAt)` reuses `expectOrderDetail` with a placeholder id and requires the exact keys without `id`; `setCookies`, `accessCookiesSet`, `expectOpened` (`204`, empty body, one cookie with the planned attributes), `expectSameRefusal(responses, {status, code}, absent)` and `tokenPayload` (decodes the signed token's claims for the key check).
- **API:** `trackingApi(http)` with `lookup(body, {csrf, contentType})`, `current(query)`, `end({csrf})` and `raw`; `accessCookie(context)`.
- **Database:** `unknownTrackingNumber`, `credentialVersion`, `bumpCredentialVersion`, `rotateGuestCredential` and `userCount`, scoped by the run's schema and a checked Tracking Number.
- **Requests and pages:** `isLookupRequest`, `isCurrentRequest`, `isEndRequest`, `trackingResponseWhere`; `browserStoreText`, `trackingUi` (the Order h1 is the generic `heading`, never a locator named by the Tracking Number), `mainTrackingLinks`, `guestPromptLink`, `trackOrder` (`TrackAnswer`; waits for **Track** to be idle before filling and again after a refusal, so a mismatch's password clear cannot race the next fill), `expectTracked`, `expectRefusedTrack`, `expectTrackedView`, `expectEmptyForm`, `expectAccessNotice`, `endTracking` and `placeGuestOrderInBrowser` (`BrowserPlacement`, a guest checkout through the UI returning the Tracking Number, password, placement request and its required non-empty `X-Request-ID`).
- **Boolean waits:** `expectEmptyValue(field, what)`, `expectTextHolds(locator, text, what, holds)` and `expectTrackingHeading(page, trackingNumber)` poll a boolean, so a failure prints only the step, never a password, Tracking Number or recipient value.

Assertion messages name the step or key, never the value; comparisons of passwords, cookies and bodies are booleans. Unit checks: [`tests/guestTrackingSupport.test.ts`](../guestTrackingSupport.test.ts.md). Written test-first on 2026-12-08.

Ticket 37 (written test-first on 2026-12-09): `expectTrackedView` checks the status chip with `customerStatusText(stored.status)` instead of a fixed "Placed", so a rejected guest Order is shown as "Cancelled".

Ticket 38 (written test-first on 2026-12-13): the tracked view inherits `cancellation` through `orderDetailKeys`; `expectTrackedOrder(body, stored, {placedAt, cancellation?})` passes the expected option on.

Ticket 39 (written test-first on 2026-12-13): `expectTrackedOrder` accepts `quantities` for a revised guest Order.

Ticket 35: `trackingUi(page).chip` reuses the scoped `detailUi` status chip, so `expectTrackedView` and `expectGuestView` ignore the refund chip.
