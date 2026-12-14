# `tests/browser/orderHistorySupport.ts`

Source: [`../../../tests/browser/orderHistorySupport.ts`](../../../tests/browser/orderHistorySupport.ts)

Shared helpers of the Ticket 33 signed-in Order history and Order details browser specs; not a spec. It is independent of production code, so a contract drift fails here. It builds on `checkoutSupport.ts` (`storedOrders`, `placeAccountOrderThroughApi`, `trackingNumberPattern`, `moneyPattern`), `profileSupport.ts` (`ProfileApi`, `expectError`), `accountRecoverySupport.ts` (`RequestMatch`) and `storefrontSupport.ts` (`lowerUuid`, `copyPattern`).

- **Contract:** `orderHistoryRoutes` (API list and detail by Order UUID, pages `/account/orders` and `/account/orders/{id}`), `historyPageSize` (20), `orderHistoryCopy` (the plan §7.5 `orders` strings and the `pageStatus`, `placedLine` and `lineMeta` templates, plus the `account.orders` and `checkout.myOrders` link, and `statusConfirmed` since Ticket 34), `customerOrderStatuses` (`PLACED`, and `CONFIRMED` since Ticket 34), the sorted key lists `historyPageKeys`, `historyItemKeys`, `orderDetailKeys`, `detailLineKeys`, `detailSummaryKeys`, `detailDeliveryKeys` and `forbiddenOrderKeys`.
- **Checks:** `expectHistoryPage(body, { page })` (pure): exact keys at every level, `size: 20`, at most 20 items, lower-case UUID, Tracking Number, `PLACED` or `CONFIRMED` (Ticket 34, after a staff confirmation), instant, money; `Date.parse(placedAt)` never increases and ids descend only where the raw `placedAt` strings are equal (`Instant.toString` prints 0, 3 or 6 fraction digits); no forbidden key at any depth. `expectOrderDetail(body, stored, { id, placedAt })` (pure) compares the detail with the database snapshot, taking the id and `placedAt` from the list or placement answer. `expectHistoryResponse` and `expectDetailResponse` add `200`, `no-store`, `X-Request-ID` and no `Set-Cookie`. `expectSameNotFound(responses, absent)` asserts bounded `404 NOT_FOUND` envelopes equal apart from `requestId`, holding none of `absent`.
- **Database:** `orderSnapshot(trackingNumbers)` is `storedOrders` without the outbox count (Ticket 26 processes outbox rows), used for Order immutability.
- **API:** `historyApi(auth: ProfileApi)` with `list(query?)`, `detail(orderId)` and `raw(pathAndQuery, headers?)` over the given client's Bearer headers (a contact change revokes other sessions, so a spec passes the `ProfileApi` that saved); `rawAccountPlacement` posts one account placement with no cart seed or status check (for `409 ACCOUNT_CLOSING`); `seedAccountOrders(http, customer, count, product)` returns Tracking Numbers newest first (two sign-ins per Order).
- **Requests:** `isHistoryRequest` and `isDetailRequest` (`RequestMatch` for `holdNext`: GET on the API origin, exact paths); `historyResponseWhere(page)` and `detailResponseWhere(page)` wait for the next answered (not `401`) response.
- **Pages:** `accountOrdersLink` and `openOrdersFromAccount` (from `/account`, returning the list response); `historyUi(page)` (heading, table, caption, column headers, rows, `row`/`rowLink` by Tracking Number, chips, pager, Previous/Next, page status, empty state, Start shopping, alert, Try again, `trackingNumbers()`); `detailUi(page)` (heading, date line, chip, `.line-item` lines, `.totals`, the `details.order-more` disclosure and its `time`, the **My orders** back link, the not-found view, alert, Try again); `holdsAny(text, values)`.

Assertion messages name the step or key, never the value. `expectSame(actual, expected, what)` asserts deep equality as a boolean, so Order ids, recipients, contacts, lines, stored snapshots and response bodies are never printed on failure; `expectSameNotFound` checks each status with a fixed message before `expectError` (which prints the body on a wrong status). Playwright locator and URL failures and Tracking Number list diffs may still show synthetic values. Unit checks: [`tests/orderHistorySupport.test.ts`](../orderHistorySupport.test.ts.md). Written test-first on 2026-12-07.

Ticket 37 (written test-first on 2026-12-09): `customerOrderStatuses` is `PLACED`, `CONFIRMED`, `CANCELLED`; `orderHistoryCopy.statusCancelled` is "Cancelled" and `customerStatusText(status)` maps a status to its chip text. The item and detail checks therefore accept a Cancelled Order, still with Ticket 33's exact keys and no review field.

Ticket 40 (written test-first on 2026-12-09): `customerOrderStatuses` is `PLACED`, `CONFIRMED`, `READY_FOR_DELIVERY`, `OUT_FOR_DELIVERY`, `CANCELLED`; `orderHistoryCopy.statusReady` ("Ready for delivery") and `statusOut` ("Out for delivery") are mapped by `customerStatusText`. The Customer projection's keys are unchanged (no delivery-person field).

Ticket 41 (written test-first on 2026-12-10): `customerOrderStatuses` has eight entries (type `CustomerOrderStatus`) adding `DELIVERED`, `FAILED_DELIVERY` and `RETURNED`; `orderHistoryCopy.statusDelivered` ("Delivered"), `statusFailed` ("Delivery attempt failed") and `statusReturned` ("Returned") are mapped by `customerStatusText`. The Customer projection keys are unchanged (no note, assignee or collection).

Ticket 38 (written test-first on 2026-12-13): `orderDetailKeys` adds `cancellation`; `cancellationOptions` (`SELF_SERVICE`, `SUPPORT`, `NONE`) and `cancellationOptionsFor(status)` give the options a status admits; `expectOrderDetail` and `expectDetailResponse` check that the option fits the status and, when `options.cancellation` is given, equals it. The projection still has no `version`.

Ticket 39 (written test-first on 2026-12-13): `revisedFigures` and `RevisedFigures` compute the current lines and totals from the accepted snapshot; the customer line gains `originalQuantity` and the summary `originalTotal`; `expectOrderDetail` and `expectDetailResponse` accept `quantities` (removed lines stay at 0 with `0.00`).

## Ticket 35

`orderDetailKeys` gains `payment`, which `trackedOrderKeys` inherits.

`detailUi(page).chip` is the Order's status chip beside the h1 (`.row-between:has(h1) .chip`, which also finds it inside Ticket 38's chip-and-action row), so the refund block's chip never makes the strict status check match two chips; the check stays strict, so a missing or duplicated status chip still fails.

## Ticket 43

Written test-first on 2026-12-14 ([`ticket-43-e2e.md`](../../ticket-43-e2e.md)). `cancellationOptions` gains `REQUESTED`; `cancellationOptionsFor` answers `['SUPPORT','REQUESTED']` for Out and Failed (the page shows one of them, by whether a request is open).
