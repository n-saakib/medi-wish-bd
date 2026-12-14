# `CodCollectionPathIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionPathIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionPathIT.java)

Ticket 42 IT-42-02 (tags `integration`, `contract`, `regression`; cross-37/40/41): the path matrix from Delivered to each collection end state, with the staff detail `payment` and the C8 seam checked after every step: success, a second attempt (out, failed, retry, Delivered; a retry keeps `dispatched_at`, so the first pickup minute is accepted as the collection time and the record leaves the status history unchanged), a Returned and a Cancelled Order refused with C8 zero, an approved-review Order collected at its approved total with review rows unchanged, a guest Order, a Delivered Order never collected reading zero, and a correction (record, void, record again) that changes the figure only through the one active entry.

Ticket 35 (W21): in path h each record above the total opens a pending excess request of its excess, the void withdraws it, and the staff `openRefund` and `refundable` figures follow.
