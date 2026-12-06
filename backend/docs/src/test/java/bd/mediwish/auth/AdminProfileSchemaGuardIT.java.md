# `AdminProfileSchemaGuardIT.java`

Source: [`src/test/java/bd/mediwish/auth/AdminProfileSchemaGuardIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfileSchemaGuardIT.java)

## Purpose

Captures actual Hibernate statements through a thread-safe StatementInspector. Removes the same Admin staff-request authentication table baseline, then checks search and detail touch only the accepted profile tables. Each inserts exactly one access-audit row and makes no other business write.

SQL table extraction distinguishes order-by syntax from table names. No extracted order/guest table is allowed. Ticket 25 removed the assertion that the schema contains no order or guest table, since `orders` now exists; the extracted-table check still keeps Admin profile reads off the Order tables. Future Tickets 33/44 must extend this guard when their tables exist. Requests still run through HTTP and real PostgreSQL; captured-output privacy checks run after each test.
