# `AccountCartRequestsTest.java`

Source: [`src/test/java/bd/mediwish/cart/AccountCartRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/cart/AccountCartRequestsTest.java)

Unit tests of `AccountCartRequests` (Ticket 24 U-B13, U-B14): the PUT body allows only `quantity` as an integral number 1-99; the merge body allows only `mergeId` (a UUID string in either case) and 1-50 guest quote lines, refusing an empty list, duplicates in any case, client prices and user ids; path ids are UUIDs in either case; no failure carries the input. 4 tests. Red run: compilation failure (`AccountCartRequests` did not exist).
