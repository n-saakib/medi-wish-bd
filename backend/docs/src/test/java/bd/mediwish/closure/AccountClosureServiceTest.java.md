# `AccountClosureServiceTest.java`

Source: [`src/test/java/bd/mediwish/closure/AccountClosureServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/AccountClosureServiceTest.java)

Mockito tests of `AccountClosureService` (Ticket 46 U-B3): success locks, confirms the password, stores the clock instant truncated to microseconds (a nanosecond clock proves the truncation) and returns the open count, and the next `status` returns the same view; a staff role is refused before any password call; a closing account is refused before `confirm` (nothing counted); an exhausted window and a wrong password leave the account `ACTIVE` with no time and no count; an unknown user is not authenticated; `status` reads state and time from one `findById`, answers a null time for an active user and for a closing user with no recorded time (an older SQL fixture), and refuses staff before counting. 7 tests.
