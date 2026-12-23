# `tests/fakeApi.ts`

Source: [`tests/fakeApi.ts`](../../tests/fakeApi.ts)

## Purpose

Shared fakes for the unit and mounted tests, so each suite describes only the API answers it cares about. It is not a test file itself (it does not match `*.test.ts`), so Vitest loads it only through imports.

## Exports

- `signedInUser`, `adminUser` and `sessionBody(accessToken?, user?)` — the synthetic Customer (username, mobile, `null` email, role `CUSTOMER`), the same user with role `ADMIN`, and the body the API returns for a sign-in or refresh (token, `Bearer` type, lifetime and user, `signedInUser` by default). A session body with `adminUser` is a staff session.
- `restoredCustomer` and `restoredStaff` — the constant restore results `{ user: signedInUser, staff: false }` and `{ user: adminUser, staff: true }`.
- `apiRoutes(routes)` — a fake `fetch` that answers each API path from its route, builds a real `Request` for every call and records it (`requests`, and `paths()` for their pathnames). `GET /api/auth/csrf` answers `{ csrfToken: 'csrf' }` unless overridden; an unrouted path fails the request.
- `stalledRoute` — a route that never answers and rejects once the request is aborted, for the operation-timeout tests.
- `deferred()` — a promise with external `resolve`/`reject`, used to hold a request or response open mid-test.
- `flushTasks()` — waits one macrotask so every pending promise callback runs.
- `FakeCartProduct`, `cartQuoteBody(lines, catalog, pricedOn?)` and `cartQuoteRoute(catalog, pricedOn?)` (Ticket 23) — the `200` body of `POST /api/cart/quote` built from a synthetic catalog (exact paisa arithmetic, lower-case ids, UNAVAILABLE lines with explicit nulls, a summary over AVAILABLE lines), and a route that answers each request with it.
- `installFakeLocks()` — shadows `navigator.locks` (jsdom has none) with a recording exclusive lock that grants requests in order; `names`, `held()` and `restore()` let a test check the lock name, whether a request ran inside it, and put the original back.

## Use cases

Used by `session.test.ts`, `user.test.ts`, `testApi.test.ts`, `SessionProvider.test.ts`, `SignInForm.test.ts`, `RegistrationForm.test.ts`, `SiteHeader.test.ts`, `AccountSummary.test.ts`, `ProfileForm.test.tsx`, `AddressBook.test.tsx`, `StaffHome.test.ts`, `UserList.test.ts`, `UserRoleForm.test.ts`, `UserProfileCards.test.ts`, `ProfileSearch.test.ts`, `DiscountManager.test.ts`, `ProductImages.test.tsx`, `catalogPages.test.ts` and [`renderWithSession`](renderWithSession.ts.md). Mounted tests pass `apiRoutes(...).fetch` to a real `createSessionClient`, so their sessions expire and restore through the same code as the browser.

**Ticket 24.** `accountCartBody(lines, catalog, merge?, pricedOn?, accountState?)` builds the `/api/user/me/cart` answer (`accountState` defaults to `ACTIVE`); `accountCartRoutes({lines, catalog, pricedOn})` is a fake account-cart server with an `authenticatedFetch` of the session client's signature: it keeps lines, applies each merge id once (replays return the stored outcome), answers `CART_FULL`, `NOT_FOUND` and `ACCOUNT_CLOSING` (`closing`, which also makes every `200` say `CLOSURE_REQUESTED`), marks seen prices, records every request, and lets `intercept` answer first. `apiErrorResponse(status, code)` returns an API error envelope.

## Ticket 35

`unpaidCustomerPayment()` (module-local) and `refundFields(collected)` build the new payments: `orderDetailBody` carries `payment: {paid: null, canRequestRefund: false, refund: null}` and `staffOrderBody` the six A7 refund keys (nothing completed or open, `refundable` the collected amount, `minApproval` null, `ownOrder` false, no requests). The exported `StaffRefundBody` type describes one request entry.

## Verification

Exercised by those suites; on 2026-09-27 `npm run verify` passed over this file.

**Ticket 33.** `orderDetailBody(index)` builds a synthetic Order detail of the plan §4.3 contract (unique lower-case id and `MW-TEST-NNNN` Tracking Number); `orderRoutes(orders)` is a fake Order history server for `apiRoutes`: the list route answers the `page` of its request URL (20 per page, in the given order) and each Order's detail path answers its body. Used by `orders.test.ts`, `OrderHistory.test.tsx` and `OrderDetail.test.tsx`.

**Ticket 34.** `staffOrderBody(index)` builds a synthetic staff Order detail of the plan §4.3 contract (Placed, account, version 0, one line with a generic name and no review, a single Placed history entry) on top of `orderDetailBody`; `staffOrderItem(order)` is its queue item. Used by `staffOrders.test.ts`, `StaffOrderList.test.tsx` and `StaffOrderDetail.test.tsx`.

**Ticket 37.** `staffOrderBody` adds an empty `reviews` list.

## Ticket 40

`staffOrderBody` now carries `deliveryPerson: null` and `assignments: []`. `deliveryOrderBody(index)` is a Ready delivery item whose pickup is allowed.

## Ticket 41

The staff detail's Placed History entry carries `note: null`; `deliveryOrderBody` carries `previousAttempt: null`.

## Ticket 42

`staffOrderBody` returns the widened `payment` (`payable` = `summary.total`, `collected` and `excess` `0.00`, empty `collections`); the exported `StaffCollectionBody` type describes one collection entry for tests.
## Ticket 38

`orderDetailBody` carries `cancellation`; `optionFor(status)` gives the option a status has under the default cutoff; the staff History entry carries `byCustomer`.

Ticket 39 (written test-first on 2026-12-13): the staff and customer Order fixtures carry the revision fields (`revision`, `revisions`, `line`, `originalQuantity`, `originalLineTotal`, `originalTotal`). Production unit tests that use them are red until the Ticket 39 implementation lands (plan C20).

## Ticket 36

`StaffRefundBody` gains `refund` (the new `StaffRefundRecordBody` or null) and the `COMPLETED` state; `unpaidCustomerPayment` returns `refunded: '0.00'` and a `refund` that may be `REFUNDED` with `refundedOn`.

## Ticket 43

`staffOrderBody` gains `cancellationRequest: null`, and the queue items and delivery items carry `cancellationRequested: false`.

## Ticket 46

`closureBody(overrides)` returns the three-key `200` body of `GET` and `POST /api/user/me/closure` (`ACTIVE`, no request time, two open items by default). Ticket 47: `state` may also be `CLOSED`, the answer of an immediate completion (`openItems: 0`).
