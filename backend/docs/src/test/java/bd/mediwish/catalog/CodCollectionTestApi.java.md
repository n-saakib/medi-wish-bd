# `CodCollectionTestApi.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionTestApi.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionTestApi.java)

Ticket 42 shared IT helper (e2e plan section 5; no production type is used, everything goes through the real HTTP API and SQL). Commands: `recordCollection` (body or version, amount, time, note), `voidCollection`, `due` (the `collection=DUE` queue) and `raw` (explicit media type, no Bearer when the actor is null). Bodies in contract key order: `recordBody` (`version`, `amount`, `collectedAt`, `note`), `voidBody` (`version`, `reason`); `text` (amount at scale 2) and `minuteText` (instant floored to the minute, UTC `Z`). Builders with their end states asserted: `deliveredOrder`, `deliveredOrderOfTotal` (item priced at total minus the delivery fee), `collectedOrder`, `recorded` and `ordersByStatus` (one Order in every status but Delivered). Reads: `detail` and `expectPayment` (the C4 widened `payment` with the D12 rules: exact keys and order, entries with non-decreasing `recordedAt` as the observable proxy for the `order_version` order the wire omits, `payable` equals `summary.total`, money at scale 2, at most one active entry, `state`, `collected` and `excess` derived from it, void columns consistent), `entries`, `status`, `payable`, `deliveredMinute` and `pickupMinute` (the accepted time bounds). SQL readers: `collectionRows` (voided rows included), `activeRows`, `collectionTotal` (R1 inflation checks), `collectionText`, `written` (everything a command may write, with Ticket 41's), `totals` (Order totals and lines without the table counts a record raises) and `collectedForUpdate` (the C8 seam: `COALESCE` read after `SELECT ... FOR UPDATE`). Blockers: `lockOrder` (`FOR UPDATE` in an open transaction) and `pid` (for `awaitBlocked`), shared by the concurrency and recovery ITs. `COLLECTION_WORDS` lists the words no customer, guest, delivery or queue projection may carry.

Ticket 39 (tests first): `payable(orderId)` reads the current payable, `COALESCE(revision.total, orders.original_total)` for the latest revision, so the helper follows a revised Order (Ticket 42 tests that read it need the `039-order-revisions` schema).

Ticket 39: `DETAIL_KEYS` gains `revision` and `revisions`.

Ticket 35 (W21, test-first): `PAYMENT_KEYS` gains the A7 keys `refunded`, `openRefund`, `refundable`, `minApproval`, `ownOrder` and `refunds` after `collections`, so `expectPayment` and `detail` require them; their values are checked by `RefundTestApi`. Until the Ticket 35 implementation lands, the Ticket 42 ITs and every IT that builds through these helpers fail at this key check.

Ticket 35 (W21): `written(orderId)` also carries the Order's `refund_requests` rows (prefixed `refund_requests|`), since a record above the total opens an excess request.

Ticket 43 (test-first): `DETAIL_KEYS` now has `cancellationRequest` before `guestAccess`.
