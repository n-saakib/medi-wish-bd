# Order history browser-helper unit tests

Source: [`../../tests/orderHistorySupport.test.ts`](../../tests/orderHistorySupport.test.ts)

`tests/orderHistorySupport.test.ts` checks the Ticket 33 browser helpers whose failure would let a defect or a leak pass, without a running application or PostgreSQL (`node:child_process` is mocked):

- The key lists are sorted and share no key with `forbiddenOrderKeys`; the routes name the Order id; the copy templates fill as plan §7.5 states.
- `expectHistoryPage` orders `…30.123Z` before `…30Z` (time, not string order), breaks equal `placedAt` strings by descending id only, and refuses a wrong page or size, an extra key, more than 20 items, an upper-case id, a bad Tracking Number, status or money, an unparsable instant and a nested `actions` key.
- Ticket 34: a history item may be `CONFIRMED` (other statuses and a lower-case value are refused), and a `CONFIRMED` detail passes only when the database holds `CONFIRMED`.
- `expectOrderDetail` accepts the stored snapshot and refuses a wrong id or `placedAt`, a renamed line, a changed saving or city, an `actions` key and a nested `mrp`.
- `expectSameNotFound` accepts equal envelopes apart from `requestId` and refuses a different message, a `200` and a private value in the text.
- `orderSnapshot` drops the outbox count and scopes the SQL by Tracking Number; `historyApi` sends the list, page and detail paths with the client's headers and lets `raw` override one; `rawAccountPlacement` posts the exact placement body without a status check.
- `isHistoryRequest` and `isDetailRequest` tell the list from the detail route (GET, API origin, exact path); the response waiters skip a `401`; `holdsAny` finds any value.

18 tests; run with `npx vitest run --project unit tests/orderHistorySupport.test.ts`. Written test-first on 2026-12-07.

Ticket 37 (written test-first on 2026-12-09) brings the file to 20 tests: a "Cancelled Orders in the Customer projection" block accepts a `CANCELLED` item and detail and maps each status to its chip text; negative status cases use `SHIPPED`.

Ticket 40 (written test-first on 2026-12-09): the status list and chip texts are asserted for all five customer statuses.

Ticket 41 (written test-first on 2026-12-10): the status list and chip texts are asserted for all eight customer statuses (22 tests).

Ticket 38 (written test-first on 2026-12-13): fixtures carry `cancellation`; a new block checks `cancellationOptionsFor` and that `expectOrderDetail` refuses an option the status does not admit or a different expected option.

Ticket 39 (written test-first on 2026-12-13): cases for `revisedFigures`, `quantities` and the new keys.

## Ticket 35

The sample detail body gains `payment`.

## Ticket 36

The fixture's payment carries `refunded: '0.00'`.

Ticket 43 (written test-first on 2026-12-14): `cancellationOptionsFor` Out and Failed expect `['SUPPORT','REQUESTED']`.
