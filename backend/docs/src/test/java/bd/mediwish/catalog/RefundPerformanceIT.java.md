# `RefundPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundPerformanceIT.java)

Ticket 35 IT-35-09 and Ticket 36 IT-36-08 (tag `performance`, no SLA): prepared-statement counts, with the fixtures seeded by SQL. The Refunds tab and the Refunds to send queue cost the same for 1, 20 and 1,000 Orders, on the first and the last page. The staff, account and guest details cost the same for 1 and 50 completed cycles; the 50-cycle staff body, with 100-unit references and 500-unit 3-byte reasons and notes, is above 147,000 bytes and under the 512 KiB frontend bound (W19). Submit, approval and record cost the same after 0 and 3 completed cycles and a rejection after 0 and 3 earlier requests; the record costs the staff detail plus nine. An unhandled excess (C31) adds one statement to the staff detail and the approval and three to the rejection; `ownOrder` and `earlierRejectionReason` add none.
