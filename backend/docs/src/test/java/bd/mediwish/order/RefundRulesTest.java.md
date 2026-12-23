# `RefundRulesTest.java`

Source: [`src/test/java/bd/mediwish/order/RefundRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundRulesTest.java)

Ticket 35 and Ticket 36 U-B1 over `RefundRules`; the class pins the JVM default zone to UTC for its run (restored afterwards) so a default-zone date bug fails. One balance table (section 5.2 with R from recorded Refunds: none collected, pending, approved, voided, R = 200, 450 and all, with the cap deciding what can be approved); approval bounds (0.01, cap ± 0.01); the [OD23] floor per source and excess (excess-opened as a supplier) and the excess not yet handed back (D12); `voidAllowed`; the three submit outcomes (C − R is requested, R = C is `NOTHING`); `recordable` at 0, 0.01, the floor, approved and approved + 0.01, with and without a note; `dateAllowed` on the Dhaka calendar around the collection day, midnight, today and tomorrow. 7 tests.
