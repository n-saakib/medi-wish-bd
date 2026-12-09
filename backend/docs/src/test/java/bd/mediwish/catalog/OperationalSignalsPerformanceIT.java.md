# `OperationalSignalsPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OperationalSignalsPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OperationalSignalsPerformanceIT.java)

Ticket 53 IT-53-12 (record only; Ticket 59 owns acceptance): with one queued Order, then 5,000 seeded Orders with 10,000 `SENT` deliveries, one monitor `runOnce` issues the same Hibernate statement count, exactly one (the backlog statement), and the Admin health and metric reads issue the same count for both sizes. Timings are printed. 1 test.
