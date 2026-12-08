# `OrderMessagesTest.java`

Source: [`src/test/java/bd/mediwish/notification/OrderMessagesTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/OrderMessagesTest.java)

Ticket 26 U-N8 to U-N11 for [`OrderMessages`](../../../../../main/java/bd/mediwish/notification/OrderMessages.java.md) over the production `messages` bundle: the pinned E13 SMS, GSM-7 basic characters only and at most 160 characters at `99999999999.99`; email subject and body carry the Tracking Number, total and cash on delivery, no recipient, password or unresolved placeholder; every event type has the keys of its channels (`ORDER_PLACED` three, `ORDER_CONFIRMED` the two email keys) and a missing key throws; a non-COD Order or a three-decimal total throws (recorded as `LOCAL_FAILURE`); `OrderMessage` has exactly five components and a redacted `toString`. Ticket 34: the confirmation email is exactly the owner's subject and body with only the Tracking Number (no total, recipient, mobile or link), renders for a non-COD payment, and has no SMS (`NoSuchMessageException`). 6 tests.

## Ticket 27 online payment start

U-B10: an `ONLINE` Order's SMS is the pinned "to be paid online" text in GSM-7 within 160 characters (also at the largest total); its email carries the same facts with `Payment: online` and no contact data; COD keeps "cash on delivery".
