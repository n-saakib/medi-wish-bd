# `OrderMessages.java`

Source: [`src/main/java/bd/mediwish/notification/OrderMessages.java`](../../../../../../../src/main/java/bd/mediwish/notification/OrderMessages.java)

Renders `notification.<TYPE>.sms`, `.email.subject` and `.email.body` from `messages.properties` in English. `ORDER_PLACED` passes `{0}` the Tracking Number and `{1}` the total as a 2-decimal string (`29.25`) and requires payment method `COD`, since its text says cash on delivery. `ORDER_CONFIRMED` (Ticket 34) passes only `{0}` the Tracking Number, has no payment dependency and no `.sms` key (email only), so asking for its SMS throws. A missing key, a non-COD Order or a total with more than two decimals throws; the worker records that as `LOCAL_FAILURE`. Nothing rendered is stored. Unit test: [`OrderMessagesTest`](../../../../../test/java/bd/mediwish/notification/OrderMessagesTest.java.md).

Ticket 37: `ORDER_REJECTED` formats `notification.ORDER_REJECTED.*` with the Tracking Number and the stored reason (`{0}`, `{1}`); a missing reason is an `IllegalStateException` (the worker records a local failure, nothing is sent).

Ticket 40: `ORDER_OUT_FOR_DELIVERY` takes the Tracking Number and the total as cash to collect, formatted as for `ORDER_PLACED`; a non-COD Order throws (no wording yet).

Ticket 41 adds the texts of the three outcome notices (section 9): SMS, email subject and body carry the Tracking Number only, no amount, note, assignee or refund wording. A retry's `ORDER_OUT_FOR_DELIVERY` keeps Ticket 40's pickup text with the cash amount. Covered by `OrderMessagesTest`.

Ticket 38: `ORDER_CANCELLED` renders only the Tracking Number, never a reason (plan D12; OQ1 owner-pending, default no).

Ticket 39: `ORDER_REVISED` joins the Tracking-Number-only group with `ORDER_CONFIRMED` and `ORDER_CANCELLED` (no note, no changes, no amount). Covered by `OrderMessagesTest`.

Ticket 35: `REFUND_REQUESTED` takes the Tracking Number only; `REFUND_APPROVED` also takes the approved amount as a plain scale-2 string (`1040.00`, no grouping), and a missing amount fails like a missing reason; `REFUND_REJECTED` shares the `ORDER_REJECTED` reason check and passes the reason verbatim into the body. Subjects take only the Tracking Number (`{0}`).

Ticket 36: `REFUND_COMPLETED` renders like `REFUND_APPROVED` (`{trackingNumber, amount}`, plain scale-2 string, never grouped); a missing amount is `IllegalStateException`, recorded by the worker as a local failure. The subject uses only `{0}`.
