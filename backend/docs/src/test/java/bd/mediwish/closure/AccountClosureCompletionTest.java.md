# `AccountClosureCompletionTest.java`

Source: [`src/test/java/bd/mediwish/closure/AccountClosureCompletionTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/AccountClosureCompletionTest.java)

Mockito tests of `AccountClosureCompletion` (Ticket 47 U-B3). Only a closing Customer with nothing open completes: lock, count, removal, `ClosedAccountCredentials.retire`, one `hadStaffRole` read, then the `users` update with the clock instant truncated to microseconds; a staff history keeps the username. The other outcomes (`NOT_FOUND`, `NOT_REQUESTED`, `WAITING`, `SKIPPED_NOT_CUSTOMER`, `ALREADY_CLOSED`) call neither removal nor credentials and leave every user field as it was. A failure in any step propagates before the user changes. `completeLocked` neither locks nor counts and truncates the given time; `complete` is `@Transactional` and `completeLocked` is not.
