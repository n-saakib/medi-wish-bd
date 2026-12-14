# `CancellationRequestTestApiTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CancellationRequestTestApiTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CancellationRequestTestApiTest.java)

Ticket 43 U-T1: unit tests of the pure parts of `CancellationRequestTestApi` with no database or server.

- The routes are the staff request and note routes (`theRoutesAreTheStaffRequestAndNoteRoutes`); bodies carry exactly the contract keys in order (`bodiesCarryExactlyTheContractKeysInOrder`).
- The synthetic notes are distinct, bounded and free of control characters.
- The key constants match section 4 of the implementation plan.
- The projection check (`expectRequest`) accepts every outcome and refuses an inconsistent one.
