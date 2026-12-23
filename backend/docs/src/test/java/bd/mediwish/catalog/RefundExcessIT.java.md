# `RefundExcessIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundExcessIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundExcessIT.java)

Ticket 35 IT-35-04 and the excess rows of Ticket 36 (tags `contract` and `regression`): a record above the payable total opens one pending `COLLECTION_EXCESS` request without a notice; a void withdraws it and is refused while an approved request is open; the approval cap is the money held and follows the active collection; the deferred excess request after a reject; Order-version ordering independent of the clock; the approval and record floors at an unhandled excess, counted from the revised payable total; an approved excess is recorded in full or not at all, and an excess already refunded is not asked for again; the earlier rejection reason for account and guest.
