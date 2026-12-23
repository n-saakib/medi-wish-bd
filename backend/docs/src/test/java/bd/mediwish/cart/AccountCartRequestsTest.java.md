# `AccountCartRequestsTest.java`

Source: [`src/test/java/bd/mediwish/cart/AccountCartRequestsTest.java`](../../../../../../../src/test/java/bd/mediwish/cart/AccountCartRequestsTest.java)

Unit tests of `AccountCartRequests` (Ticket 24 U-B13, U-B14). A line command holds exactly one integral `quantity` from 1 to 99. A merge holds only `mergeId` (a UUID in either case) and 1 to 50 quote lines: an empty list, a repeated Product in any case, client prices and user ids are refused. No failure carries the input. The shared line rules are also covered by `PublicCartRequestsTest`; path ids by `AccountCartControllerTest`.
