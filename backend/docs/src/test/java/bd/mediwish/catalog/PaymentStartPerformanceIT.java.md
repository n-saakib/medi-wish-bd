# `PaymentStartPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/PaymentStartPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/PaymentStartPerformanceIT.java)

Ticket 27 IT-27-08 (performance, recorded, no SLA; Hibernate `Statistics`), 3 tests. Initiation for a 1-line and a 10-line Order runs equal, positive statement counts. A second process with `provider-timeout` `PT30S` holds six gateway calls on a pool of four (stub hold bound 90 s), sent by `heldInitiation` on a client with a 40 s request timeout so a slow start is not a client timeout; once the stub latch shows all six received, readiness and a public catalog read each answer `200` within 2 s, and after release all six are `201 OPEN`. An `ONLINE` placement runs the same statements as a `COD` one (V10). Counts and timings are printed.
