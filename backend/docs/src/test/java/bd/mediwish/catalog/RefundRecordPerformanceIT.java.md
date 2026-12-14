# `RefundRecordPerformanceIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRecordPerformanceIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRecordPerformanceIT.java)

Ticket 36 IT-36-08 (tag `performance`, written test-first, no SLA): whole-request prepared-statement counts as `RefundPerformanceIT`. The Refunds to send queue costs the same for 1, 20 and 1,000 approved Orders; the staff, account and guest details cost the same for 1 and 50 completed cycles on one Order (the staff body stays under 512 KiB with 100-unit references and 500-unit notes); the record, approve and submit cost the same after 0 and 3 earlier completed cycles, and the record costs exactly its staff detail plus 8 statements (lock, open request, active collection, Refund sum, Refund insert, request completion, Order bump, outbox row; R3-B01). Counts are printed for the W20 pins. Bulk fixtures are seeded by SQL and satisfy the CHECKs.

Merge of Ticket 39 into Ticket 36 (2026-12-14): the record's own cost is the staff detail plus nine statements (was eight): Ticket 39's payable read after the lock joins the lock, open request, active collection, Refund sum, Refund insert, request completion, Order bump and outbox row. The detail itself also carries Ticket 39's two revision reads, which the relative pin absorbs.
