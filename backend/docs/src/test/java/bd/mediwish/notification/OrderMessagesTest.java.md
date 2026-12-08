# `OrderMessagesTest.java`

Source: [`src/test/java/bd/mediwish/notification/OrderMessagesTest.java`](../../../../../../../src/test/java/bd/mediwish/notification/OrderMessagesTest.java)

Ticket 26 U-N8 to U-N11 for [`OrderMessages`](../../../../../main/java/bd/mediwish/notification/OrderMessages.java.md) over the production `messages` bundle: the pinned E13 SMS, GSM-7 basic characters only and at most 160 characters at `99999999999.99`; email subject and body carry the Tracking Number, total and cash on delivery, no recipient, password or unresolved placeholder; every event type has its three keys and a missing key throws; a non-COD Order or a three-decimal total throws (recorded as `LOCAL_FAILURE`); `OrderMessage` has exactly five components and a redacted `toString`. 5 tests.
