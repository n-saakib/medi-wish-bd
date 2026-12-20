# `CheckoutConflictIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CheckoutConflictIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CheckoutConflictIT.java)

Ticket 25 IT-4: a guest or account placement id reused with other details is `409 PLACEMENT_CONFLICT` carrying the first Order's Tracking Number, with no row written; the same id under another binding or another User is its own scope and creates its own Order. 2 tests.

Ticket 65: reads the `PLACEMENT_CONFLICT` message with `ResourceBundle.getBundle("messages", Locale.ROOT)`, the English root bundle, so the result does not depend on the JVM's default language (a `bn` host would otherwise read `messages_bn`). No assertion changed.
