# `AlertMessagesTest.java`

Source: [`src/test/java/bd/mediwish/monitoring/AlertMessagesTest.java`](../../../../../../../src/test/java/bd/mediwish/monitoring/AlertMessagesTest.java)

`AlertMessages` (Ticket 53 U-53-03, Ticket 54 E5): the exact subject `Medi Wish {production|testing}: {title} {state}` and the exact five body lines. A resolved email shows no measured value: `n/a`, or the exhausted window for `NOTIFICATIONS_EXHAUSTED`. Under a `bn-BD` JVM default, with fallback on or off, every alert renders the same English text with its root-bundle title and value (Ticket 65 U-B5).
