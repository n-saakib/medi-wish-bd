# `OwnOrderRefundReviewException.java`

Source: [`src/main/java/bd/mediwish/order/OwnOrderRefundReviewException.java`](../../../../../../../src/main/java/bd/mediwish/order/OwnOrderRefundReviewException.java)

Ticket 35 [OD13]: thrown when a staff member reviews a refund on an Order they placed; `ApiExceptionHandler` answers `403 ACCESS_DENIED` with the wrong-role body. Carries no message or Order data.

Ticket 36 [D9]: the same refusal now covers recording a Refund on an Order the actor placed (`StaffOrderService.recordRefund`), checked right after the Order lock and before the version check, so the own-Order answer is the wrong-role body even at a stale version.
