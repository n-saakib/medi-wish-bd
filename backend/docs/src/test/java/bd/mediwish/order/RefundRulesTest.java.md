# `RefundRulesTest.java`

Source: [`src/test/java/bd/mediwish/order/RefundRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/order/RefundRulesTest.java)

Ticket 35 U-B1: the section 5.2 balance table, bounds (0.01, cap ± 0.01), the [OD23] floor per source and excess (excess-opened as a supplier), `voidAllowed` and the three submit outcomes.

Ticket 36 U-B1: `NO_COMPLETED_REFUNDS` is replaced by `ZERO`; the class pins the JVM default zone to UTC for its run (restored afterwards) so a default-zone date bug fails. New rows: R from recorded Refunds in balance, cap and submit (R = C is `NOTHING`); `unreturnedExcess` and the OD23 floor with R (D12); `recordFloor`; `recordable` at 0, 0.01, approved, approved + 0.01, negative and with and without a note, with an excess floor and an approval below the excess; `dateAllowed` on the Dhaka calendar around the collection day, midnight in Dhaka, today and tomorrow.
