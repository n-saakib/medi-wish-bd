# `tests/browser/dispatchSupport.ts`

Source: [`../../../tests/browser/dispatchSupport.ts`](../../../tests/browser/dispatchSupport.ts)

Shared helpers of the Ticket 40 dispatch specs ([`ticket-40-e2e.md`](../../ticket-40-e2e.md)); not a spec. Independent of production code, so a contract drift fails here. Builds on `staffOrdersSupport.ts`, `manualReviewSupport.ts`, `checkoutSupport.ts`, `apiSession.ts`, `support.ts` and `testApi.ts`.

- **Contract:** `dispatchRoutes` (delivery people, ready, assignment, delivery list by status and page, pickup, `/delivery`), `dispatchCopy` (staff detail strings of implementation plan §10.1, the change dialog's pinned **Change** submit and the History lines) and `deliveryCopy` (`/delivery` strings of §8), `cashPattern(amount)` and `deliveryItemKeys` (the delivery item's sorted keys).
- **Checks (pure):** `expectDeliveryItem(body, {stored, id, status, pickupAllowed, version})` (exact keys, no review, assignee, customer or price key at any depth, no pickup once out, the stored recipient, lines and `cashToCollect` = Order total); `expectDeliveryPage` (size 20, this page's count, the tab's status, no Order twice; order not checkable, IT-40-03 owns it); response wrappers over `expectStaffJson`; `expectDeliveryQuery`.
- **API and fixtures:** `dispatchApi(session)` (`deliveryPeople`, `ready`, `assignment`, `deliveryOrders`, `pickup`, `raw`); `deliveryItems`; `userIdOf`, `deliveryPerson(request)` (the username `aa.dp.<8 base-36 time digits><4 hex>` sorts before the other fixtures; the time counts down, so the newest person comes first and stays within the picker's 200 however many the run has made; register, grant `DELIVERY_PERSON` in SQL, sign in); `userContext(browser, user)` (a signed-in browser context); `confirmOrder`, `readyOrder(staff, order, assignee, {approve?})`.
- **Database:** `assignmentRows(tn)` (usernames, oldest first; a deleted earlier person is `null`), `dispatchedRevision(tn)` (`null` before pickup). Each checks the Tracking Number and the run schema before `psql`.
- **Requests and pages:** `isReadyRequest`, `isAssignmentRequest`, `isPickupRequest`, `isDeliveryOrdersRequest`, `isDeliveryApiRequest`; `*ResponseWhere` waits that skip a `401`; `countDispatchCommands`; `settledGoto` and `openDispatchDetail` (wait for network idle first, plan §4); `dispatchUi(page)` (Mark ready dialog, Delivery person card, found as the region named by its heading, whose `assignee` never matches a picker option or dialog text, Change dialog, ineligible warning, notices, `optionLabels`), `markReadyInPage` and `changeDeliveryPersonInPage` (wait until the picker offers the person; no delivery-people request is assumed); `deliveryUi(page)` (heading, tabs, cards, pickup dialog, polite outcomes, empty states, alert, Try again; `load`, `open`, `openFromAccount`, `reload`, `selectTab` resolve with the checked list answer), `pickUpInPage` (returns the pickup answer after the list reload that follows every pickup outcome, so a later reload or tab press cannot race it).

Unit checks: [`tests/deliveryHelpers.test.ts`](../deliveryHelpers.test.ts.md). Written test-first on 2026-12-09.

Ticket 41 (written test-first on 2026-12-10): `deliveryItemStatuses` (Delivered and Failed delivery answers); `deliveryCopy.tabs.OUT_FOR_DELIVERY` ("To deliver") and `empty.OUT_FOR_DELIVERY` ("Nothing to deliver."); `dispatchCopy.wentThrough`; `deliveryItemKeys` includes `previousAttempt` (`null` or `{at, note}`); `expectDeliveryItem(body, expected, statuses)` checks it and takes the status set; `answeredWhere` is exported; `countDispatchCommands` accepts extra request kinds; `deliveryUi.settle(response)` checks an answered list read against the page (query, pressed tab and cards) and `load` uses it.

Ticket 39 (written test-first on 2026-12-13): `DeliveryExpectation.revised` makes `expectDeliveryItem` compute cash and lines from the revision; `openDispatchDetail`'s `expected` is `{ review?; revised?: {revisions; quantities} }`.

## Ticket 43

Written test-first on 2026-12-14 ([`ticket-43-e2e.md`](../../ticket-43-e2e.md)). `deliveryItemKeys` gains `cancellationRequested` (last, right after `previousAttempt`); `expectDeliveryItem` requires a boolean, true only at Out, and `DeliveryExpectation.cancellationRequested` pins it.

Fix (2026-12-20): `readyOrder` takes `alreadyApproved` and `confirmOrder` takes an optional expected `review`, for a flagged Order the caller approved itself (Ticket 48 E2E-48-01).
