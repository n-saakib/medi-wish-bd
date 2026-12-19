# `AccountClosureTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureTestApiTest.java)

Pure unit tests of `AccountClosureTestApi` (no database, no tag, like `CancellationRequestTestApiTest`): the route, the body shape, the password lengths used by the boundary cases, the view key set, the untruncated request time, the microsecond guard (accepts microseconds, refuses nanoseconds) and the synthetic mobile and password formats. Seven tests.

Ticket 47 adds three tests (ten in total): the closed username form (`closed:` and 32 lowercase hex, plus the `CLOSED` and `!closed` constants), the empty-evidence guard (an empty Order set is refused unless the caller allows it) and the quoted UUID list of the evidence queries.
