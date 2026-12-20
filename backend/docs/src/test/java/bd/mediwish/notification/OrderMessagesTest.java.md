# `OrderMessagesTest.java`

Source: [`src/test/java/bd/mediwish/notification/OrderMessagesTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/OrderMessagesTest.java)

Ticket 26 U-N8 to U-N11 for [`OrderMessages`](../../../../../main/java/bd/mediwish/notification/OrderMessages.java.md) over the production `messages` bundle: the pinned E13 SMS, GSM-7 basic characters only and at most 160 characters at `99999999999.99`; email subject and body carry the Tracking Number, total and cash on delivery, no recipient, password or unresolved placeholder; every event type has the keys of its channels (`ORDER_PLACED` three, `ORDER_CONFIRMED` the two email keys, `ORDER_REJECTED` three from Ticket 37) and a missing key throws; a non-COD Order or a three-decimal total throws (recorded as `LOCAL_FAILURE`); `OrderMessage` has a redacted `toString` (five components in Ticket 26, six since Ticket 37). Ticket 34: the confirmation email is exactly the owner's subject and body with only the Tracking Number (no total, recipient, mobile or link), renders for a non-COD payment, and has no SMS (`NoSuchMessageException`).

Ticket 37 (U-B5): the rejection SMS, subject and body verbatim (apostrophes, braces, a line feed and Bangla kept); a missing reason throws; the record has six components. 8 tests in all.

Ticket 40: the out-for-delivery SMS, subject and body texts exactly, GSM-7 and within 160 characters for the largest total, a non-COD Order refused; the exhaustive key check covers the type's three keys.

Ticket 41: `theOutcomeNoticesCarryOnlyTheTrackingNumber` pins the exact SMS, subject and body of the three outcome notices (no amount, `Tk` or refund wording) and that the email card renders (U-B8).

Ticket 38 U-B6: the cancellation notice holds only the Tracking Number (no reason, amount, contact or password) in SMS, subject and body, within 160 GSM-7 characters; its keys exist.

Ticket 39 (U-B9): the revision notice text is exact, holds only the Tracking Number (no note, amount, contact or refund wording), fits one GSM-7 SMS, and has the keys of all three channel parts.

Ticket 35 U-B8: the refund request carries only the Tracking Number; the approval carries the plain approved amount (`1040.00`, `200` → `200.00`) and a missing amount throws; the rejection reason is verbatim in the body and absent from the subject; the record has seven components.

Ticket 36 U-B8: every type still has the keys of its channels (`REFUND_COMPLETED` has sms, subject and body); `theRefundCompletedNoticeCarriesThePlainRefundedAmount` pins the text with `1040.00`, `200` -> `200.00`, the 14-digit maximum within 160 characters in GSM-7, the subject with the Tracking Number only, and that a missing amount fails with `IllegalStateException`.

Merge of Ticket 39 into Ticket 36 (2026-12-14): the key-coverage switch lists both `ORDER_REVISED` and `REFUND_COMPLETED` with the SMS-and-email types.

## Ticket 65 (Bangla default)

Ticket 65 U-B5: every event and part renders identically under a `bn-BD` and a `en-US` JVM default (with system-locale fallback on and off) and holds no Bengali text; golden English for the placed-order SMS, email subject and body; the root bundle still holds a template for every event. Regression guards that pass today.
