# `OpenOrderWorkTest.java`

Source: [`src/test/java/bd/mediwish/order/OpenOrderWorkTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OpenOrderWorkTest.java)

Pure unit tests of the open-work table (Ticket 46 U-B2): the constant lists equal the expected sets (a missing status is detected), and `isOpen` is checked for every Order status, with and without an active collection, and every refund state (none, `PENDING_REVIEW`, `APPROVED`, `REJECTED`, `WITHDRAWN`, `COMPLETED`), plus the named edge cases (a delivered, collected Order without an open refund is not open; a cancelled or returned Order is open only with an open refund). 3 tests.
