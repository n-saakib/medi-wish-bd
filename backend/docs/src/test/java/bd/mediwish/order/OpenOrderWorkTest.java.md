# `OpenOrderWorkTest.java`

Source: [`src/test/java/bd/mediwish/order/OpenOrderWorkTest.java`](../../../../../../../src/test/java/bd/mediwish/order/OpenOrderWorkTest.java)

Ticket 46 U-B2 and Ticket 47 (R1): one literal table of `OpenOrderWork.isOpen` over every Order status, with and without an active collection, and every refund state (none, `PENDING_REVIEW`, `APPROVED`, `REJECTED`, `WITHDRAWN`, `COMPLETED`), which account-closure completion relies on. A `DELIVERED` Order stays open while uncollected (none or voided) or with a pending or approved refund; `CANCELLED` and `RETURNED` are open only then. 1 test.
