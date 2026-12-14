# `RefundRecoveryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRecoveryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRecoveryIT.java)

Ticket 35 IT-35-07 rows a to g (tag `recovery`, written test-first): commit failures on `refund_requests` or `outbox_events` roll back the submit, decision, excess record or withdrawing void and the retry succeeds once; a connection lost during the submit's lock wait writes nothing; requests, decisions and their notices survive a restart and are delivered once.

Row g's decision half is an approval, as the plan's "submit and approve".
