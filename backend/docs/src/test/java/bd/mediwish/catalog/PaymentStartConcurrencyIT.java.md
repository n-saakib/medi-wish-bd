# `PaymentStartConcurrencyIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PaymentStartConcurrencyIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PaymentStartConcurrencyIT.java)

Ticket 27 IT-27-03 (concurrency; C8, C9), 5 tests, JDBC socket timeout 10 s. Races start from one latch on virtual threads and release the held stub after a set number of answers (no sleeps): eight identical initiations make one call and one row; eight different keys plus a ninth make one call and one live row, the others `409 PAYMENT_IN_PROGRESS`; different keys across two processes make one call; eight identical `ONLINE` placements make one Order and no attempt; two Orders initiated together are both held at the gateway and open independently.
