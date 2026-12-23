# `CancellationRequestPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationRequestPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationRequestPerformanceIT.java)

Ticket 43 IT-43-09 (tags `integration`, `performance`; K14; no SLA, Ticket 59 owns load): Hibernate prepared-statement counts.

- The request command costs the same on any Out Order and on a Failed Order, the note command the same for the 1st and the 20th note, and Returned exactly one statement more from Out than from Failed.
- The staff queue page and the delivery page of 20 Out items cost the same with and without requests, and the delivery page names no note, actor or request id.
- The staff detail costs exactly one statement more with a request and the same for 1 and 20 notes; the account and guest detail cost the same with and without one and carry nothing of it; a detail with 20 notes of 500 units stays under the staff `maxDetailBytes` (512 KiB).
