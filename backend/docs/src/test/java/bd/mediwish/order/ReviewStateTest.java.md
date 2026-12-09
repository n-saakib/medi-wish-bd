# `ReviewStateTest.java`

Source: [`src/test/java/bd/mediwish/order/ReviewStateTest.java`](../../../../../../../src/test/java/bd/mediwish/order/ReviewStateTest.java)

Ticket 37 U-B1: the full truth table of `ReviewState.of(flagged, rejected, approvedCurrent)` (unflagged is always `NOT_REQUIRED`; a rejection wins over an approval; only an approval of the current revision approves), and `permitsDispatch()` true only for `NOT_REQUIRED` and `APPROVED`.
