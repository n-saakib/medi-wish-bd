# `AccountCartViewsTest.java`

Source: [`src/test/java/bd/mediwish/cart/AccountCartViewsTest.java`](../../../../../../../src/test/java/bd/mediwish/cart/AccountCartViewsTest.java)

Unit tests of `AccountCartViews` (Ticket 24 U-B25): the stored outcome JSON is exactly `{merged, capped, notMerged}` with lower-case ids in guest order, carries no merge id, and round-trips through `replay` (with `replayed: true`, both reasons); the response writes `cart`, `seenPrices`, `accountState` and an explicit `merge: null`, in that order; seen prices have scale 2; the merge outcome keys are `mergeId`, `replayed`, `merged`, `capped`, `notMerged` with a lower-case merge id. 2 tests.
