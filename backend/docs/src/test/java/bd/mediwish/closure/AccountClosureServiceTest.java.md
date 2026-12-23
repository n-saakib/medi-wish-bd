# `AccountClosureServiceTest.java`

Source: [`src/test/java/bd/mediwish/closure/AccountClosureServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/AccountClosureServiceTest.java)

Mockito tests of `AccountClosureService` (Ticket 46 U-B3, Ticket 47 U-B4). A request locks, confirms the password, stores the clock instant truncated to microseconds and counts open work; with an open item it stays `CLOSURE_REQUESTED` and `status` answers the same view. A count of 0 completes in the same call and answers `CLOSED`; a failing completion propagates. A closing or closed Customer is a closing conflict and any staff account is refused as forbidden first, each before the password check, the count or the completion. An exhausted window or wrong password leaves the account active; an unknown user is not authenticated. `status` reads the User once without the lock.
