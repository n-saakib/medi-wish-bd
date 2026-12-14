# `RefundService.java`

Source: [`src/main/java/bd/mediwish/order/RefundService.java`](../../../../../../../src/main/java/bd/mediwish/order/RefundService.java)

Ticket 35 (W9, A4): `submitAccount(userId, orderId, reason)` and `submitGuest(grant, reason)`, each one `READ_COMMITTED` transaction. Lock the Order (account `404`, guest `401`), read the open request and then the active collection in later statements: an open request is answered without a write (D13), nothing outstanding is `409 STALE_UPDATE`, otherwise insert a `CUSTOMER` request of C − R at version + 1 with the MDC request id, bump the version and write one `REFUND_REQUESTED` intent at the same instant. The answer is read in the same transaction under the lock. Nothing is logged.

Merge with Ticket 38 (2026-12-13): the constructor also takes `StoreSettingsService`; each answer is completed like the reads (lines, `cancellation` from the current cutoff, then the customer `payment`), so a refund-request answer carries the same `cancellation` as `GET`.

Ticket 36 [D11]: the customer/guest submit reads `R` (`completedSum`) only when no request is open, so an open-request answer adds no statement; the new request is C - R and `R = C` is `NOTHING` (`409`).
