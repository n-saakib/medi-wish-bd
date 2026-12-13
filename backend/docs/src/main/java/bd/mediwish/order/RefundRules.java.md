# `RefundRules.java`

Source: [`src/main/java/bd/mediwish/order/RefundRules.java`](../../../../../../../src/main/java/bd/mediwish/order/RefundRules.java)

Ticket 35 (W3, section 5): pure rules. `balance(C, R, openState, openAmount)` gives refunded, open obligation (a pending request counts at most C − R), refundable and the cap; `submit` answers `EXISTING`, `CREATE` or `NOTHING`; `outstanding` is C − R, never below zero; `floor` [OD23] is the excess for a `CUSTOMER` request when no excess request was opened for the active collection, otherwise `MIN_APPROVAL` (0.01); `approvable` checks `floor <= amount <= cap`; `voidAllowed` needs no approved amount and no completed refund. `NO_COMPLETED_REFUNDS` is 0.00 until Ticket 36.
