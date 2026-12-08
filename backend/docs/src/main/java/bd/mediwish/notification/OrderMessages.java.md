# `OrderMessages.java`

Source: [`src/main/java/bd/mediwish/notification/OrderMessages.java`](../../../../../../../src/main/java/bd/mediwish/notification/OrderMessages.java)

Renders `notification.<TYPE>.sms`, `.email.subject` and `.email.body` from `messages.properties` in English with `{0}` the Tracking Number and `{1}` the total as a 2-decimal string (`29.25`). `ORDER_PLACED` requires payment method `COD`, since its text says cash on delivery. A missing key, a non-COD Order or a total with more than two decimals throws; the worker records that as `LOCAL_FAILURE`. Nothing rendered is stored. Unit test: [`OrderMessagesTest`](../../../../../test/java/bd/mediwish/notification/OrderMessagesTest.java.md).
