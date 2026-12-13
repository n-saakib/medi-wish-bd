# `RefundRequestRepository.java`

Source: [`src/main/java/bd/mediwish/order/RefundRequestRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/RefundRequestRepository.java)

Ticket 35 (W4): SQL for refund requests.

- Locks: `lockAccount(orderId, userId)` and `lockGuest(orderId, credentialVersion)` lock the Order row (`FOR UPDATE`) and return its version, or empty when the Order is not the User's or not the granted guest Order.
- Reads after the lock: `open(orderId)` (the one pending or approved request), `excessOpenedForActive(orderId)` (whether an excess request was opened at or after the active collection's version), `list(orderId)` (staff entries oldest first with the decider's username) and `latestVisible(orderId)` (the customer's latest request other than `WITHDRAWN`, with the [OD22] earlier rejection reason for a pending excess request).
- Writes: `insertCustomer`, `insertExcess`, `approve`, `reject`, `withdrawPending` (a pending `COLLECTION_EXCESS` request only) and `insertOutbox`; each checks that exactly one row changed.
- `OpenRequest`'s text form holds only source and state.
