# `ConcurrentCheckoutIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ConcurrentCheckoutIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ConcurrentCheckoutIT.java)

Ticket 25 IT-2: eight parallel placements with one placement id, released together by a latch. Guest: one `201` with the password, seven `200` replays without it, one Order and one outbox row. Account: one Order, the cart emptied once, every answer the same Tracking Number. 2 tests.
