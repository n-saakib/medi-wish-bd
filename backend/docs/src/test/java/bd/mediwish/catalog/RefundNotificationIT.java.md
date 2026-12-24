# `RefundNotificationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundNotificationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundNotificationIT.java)

Ticket 35 IT-35-06 and Ticket 36 IT-36-05 on real PostgreSQL with controlled providers: each of the four refund notices (requested, approved, rejected, completed) is one outbox row keyed to its request, sent once with its exact SMS and email text and without the reason, reference, note or staff name, for an account Order with email and for a guest by SMS only; a second cycle writes a second intent numbered 2 with its own recorded amount; a failed send keeps the decision, is listed and is followed up through Ticket 52; a failed completed notice leaves the Customer's payment view unchanged. The unique key that refuses a duplicate row is in [`OrderMigrationIT`](../order/OrderMigrationIT.java.md).
