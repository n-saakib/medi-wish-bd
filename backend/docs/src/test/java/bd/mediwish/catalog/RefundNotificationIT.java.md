# `RefundNotificationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundNotificationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundNotificationIT.java)

Ticket 35 IT-35-06 rows a to e (tag `contract`, written test-first): one `REFUND_REQUESTED`, `REFUND_APPROVED` or `REFUND_REJECTED` outbox row per accepted step keyed to its request, sent on the `ORDER_PLACED` channels with the section 9 texts; no row for repeats, refusals, excess creation, deferred excess or withdrawal; a second cycle numbered as occurrence 2; a failed send listed and followed up through Ticket 52.
