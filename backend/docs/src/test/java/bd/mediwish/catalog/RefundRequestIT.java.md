# `RefundRequestIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundRequestIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundRequestIT.java)

Ticket 35 IT-35-01 rows a to o (tag `contract`, written test-first): account and guest submit, repeats, nothing refundable, bounds and partial approvals, rejection then a new request, the Refunds tab ordering and refused filter combinations, and self-review refused with the wrong-role body.

The lone-surrogate customer reason is sent as raw JSON text (`\uD800` escape), since a Java string would reach the server as `?`. The plan sets no rule for `request_id` on a submit, so the row's request id is not asserted.

Ticket 36 W20: `minApproval` after an approval is "0.01" (the record floor with no unreturned excess), no longer null; `?refund=APPROVED` is now a valid queue filter, so the refused-filter list uses `?refund=COMPLETED` instead.
