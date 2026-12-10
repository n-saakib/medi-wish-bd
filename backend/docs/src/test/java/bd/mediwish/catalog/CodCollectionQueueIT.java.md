# `CodCollectionQueueIT.java`

Source: [`src/test/java/bd/mediwish/catalog/CodCollectionQueueIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CodCollectionQueueIT.java)

Ticket 42 IT-42-03 (tags `integration`, `contract`; K10; cross-34): the Cash to record queue `GET /api/staff/orders?collection=DUE` lists Delivered Orders without an active collection, oldest first, 20 a page; a record removes an Order, a void returns it at its place; 21 due Orders span two pages in placement order with a full first page of 20; the filter is exclusive with `status` and `review`, accepts only `DUE` (empty, `PAID`, lower case, repeated, `page=-1`, `size` and unknown parameters `400`); Customers and DeliveryPeople `403`, anonymous `401` (each rule set ends with a Moderator `200` control); items keep the queue key set. Positions are compared relatively because the queue is shared by the schema.
