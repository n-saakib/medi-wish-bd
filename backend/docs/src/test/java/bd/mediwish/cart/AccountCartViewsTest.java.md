# `AccountCartViewsTest.java`

Source: [`src/test/java/bd/mediwish/cart/AccountCartViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/cart/AccountCartViewsTest.java)

The stored merge outcome (Ticket 24 U-B25): exactly `{merged, capped, notMerged}` with lower-case ids in guest order and no merge id, round-tripping through `replay` with `replayed: true` and both reasons. The response shape is proven by `AccountCartControllerTest`, two-decimal seen prices by `AccountCartServiceTest`.
