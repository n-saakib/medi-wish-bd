# `MostSoldRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldRegressionIT.java)

Ticket 49 E2E-49-13 and E2E-49-14 (tag `regression`), written test-first: Refund requests and Refunds of every shape, a reduction, duplicate collection and Refund commands, and a void then re-record leave a paid Delivered Order at its kept units; Returned, Failed and Out Orders count 0 and write no Refund request; an Order Delivered despite a Cancellation Request counts; no path moves a Delivered Order to Returned (the recorded OQ2 limitation); an Order that loses its collection leaves at the next run; and the Reports, work-queue, collection and Refund paths never run the job (the last case restarts with `run-at=00:00`, worker off, ends with a positive control that the job does run when called, and restores `run-at=03:00` in a `finally`).
