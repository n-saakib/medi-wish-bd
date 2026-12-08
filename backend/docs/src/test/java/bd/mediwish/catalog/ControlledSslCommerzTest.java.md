# `ControlledSslCommerzTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ControlledSslCommerzTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ControlledSslCommerzTest.java)

Unit test of the Ticket 27 stub (8 tests): a `SESSION` call is recorded with the matching credential and its page serves the amount; a wrong store password is recorded as not matching; scripted steps answer in order; `RESET_AFTER_RECEIPT` records and then closes the connection (the client sees an `IOException`); `runAfterReceipt` records before its callback; two `HOLD` calls are both recorded before `release()` and a later unheld call is not blocked; a `HOLD` ends at its bound; and the form decoder handles encoded values.
