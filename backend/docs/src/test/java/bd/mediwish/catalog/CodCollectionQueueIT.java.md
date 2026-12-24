# `CodCollectionQueueIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionQueueIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionQueueIT.java)

Ticket 42 IT-42-03 and IT-42-09 over HTTP on real PostgreSQL (tag `integration`; methods also `contract` or `performance`). 3 tests:

- **Paging and cost** (runs first, on an empty queue): 21 due Orders give pages of 20 and 1 in SQL placement order, `totalItems` 21; each page costs exactly the statements of a page of one.
- **Membership**: Delivered Orders without an active collection, oldest first; a record removes one, a void returns it at its place; items are `DELIVERED` and `COD`; `collection=DUE` with `status` is `400`.
- **Staff detail cost**: the same for no, one and three collection entries; a missing Order prepares exactly eight statements fewer.

Other refused queries are in `StaffOrderRequestsTest`, route-level access in `RouteAccessIT`.
