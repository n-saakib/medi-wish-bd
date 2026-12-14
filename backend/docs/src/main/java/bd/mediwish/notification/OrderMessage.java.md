# `OrderMessage.java`

Source: [`src/main/java/bd/mediwish/notification/OrderMessage.java`](../../../../../../../src/main/java/bd/mediwish/notification/OrderMessage.java)

Record `(trackingNumber, total, paymentMethod, mobile, email)`: the facts a message is rendered from, read at send time from the Order snapshot plus the owner's current email. No password field exists, so the Guest Access Password cannot reach a message. `toString` is `OrderMessage[]`.

Ticket 37 adds the component `rejectionReason` (null for every other event type). It is message content: never logged.

Ticket 35: a seventh component, `refundAmount` (`BigDecimal`, the approved amount of the linked refund request; null for every other event). `rejectionReason` also carries a refund rejection's decision reason. The text form still holds no fact.

Ticket 36: for `REFUND_COMPLETED` the existing `refundAmount` component carries the recorded Refund's amount (not the approval). The text form still prints nothing.
