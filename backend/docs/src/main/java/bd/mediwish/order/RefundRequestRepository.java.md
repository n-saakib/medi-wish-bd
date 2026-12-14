# `RefundRequestRepository.java`

Source: [`src/main/java/bd/mediwish/order/RefundRequestRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/RefundRequestRepository.java)

Ticket 35 (W4): SQL for refund requests.

- Locks: `lockAccount(orderId, userId)` and `lockGuest(orderId, credentialVersion)` lock the Order row (`FOR UPDATE`) and return its version, or empty when the Order is not the User's or not the granted guest Order.
- Reads after the lock: `open(orderId)` (the one pending or approved request), `excessOpenedForActive(orderId)` (whether an excess request was opened at or after the active collection's version), `list(orderId)` (staff entries oldest first with the decider's username) and `latestVisible(orderId)` (the customer's latest request other than `WITHDRAWN`, with the [OD22] earlier rejection reason for a pending excess request).
- Writes: `insertCustomer`, `insertExcess`, `approve`, `reject`, `withdrawPending` (a pending `COLLECTION_EXCESS` request only) and `insertOutbox`; each checks that exactly one row changed.
- `OpenRequest`'s text form holds only source and state.

Ticket 36: reads and writes for the manual Refund. `completedSum(orderId)` is `R` (scale 2). `LIST` joins `refunds` and the recording user to give each completed entry its Refund (amount, money date, reference, note, recorder, entry time); `LATEST_VISIBLE` joins the Refund and adds `R` as a scalar sub-select, returned as `Visible(refund, refunded)`; both keep their statement counts. `insertRefund` (one row, row count 1 checked) and `complete` (`UPDATE ... SET state = 'COMPLETED' WHERE state = 'APPROVED'`, row count 1 checked, so a lost race is a fault, never a second Refund) run in the record transaction. `OpenRequest.approved()` tells the record command its target. New records override `toString` so no amount, date, reference or note is ever printed.
