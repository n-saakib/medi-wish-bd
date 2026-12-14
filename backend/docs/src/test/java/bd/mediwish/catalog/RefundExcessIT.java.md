# `RefundExcessIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundExcessIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundExcessIT.java)

Ticket 35 IT-35-04 rows a to m (tags `contract` and `regression`, written test-first): a record above the payable total opens one pending `COLLECTION_EXCESS` request without a notice; a void withdraws it and is refused while an approved request is open; the cap follows the active collection; the deferred excess request after a reject; Order-version ordering independent of the clock; the Q23 approval floor; the earlier rejection reason for account and guest; captured logs hold no reason, amount, Tracking Number or contact.

Ticket 36 W20: `minApproval` after the 4.00 approval of a 4.00 excess is "4.00" (the record floor, min(unreturned excess, approval)), no longer null.
