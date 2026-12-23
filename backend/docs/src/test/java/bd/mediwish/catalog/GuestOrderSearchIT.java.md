# `GuestOrderSearchIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderSearchIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderSearchIT.java)

The staff guest-Order search (Ticket 44 IT C1 to C5, C7, C8, C10 and C11) on real PostgreSQL over HTTP, with guest and account Orders seeded by SQL (`seedOrder`). `RouteAccessIT` owns the roles, body type and size of the route. Tags `integration`, `contract`, with `performance`, `regression` and `security` on the methods that came from those files. 6 tests.

- **Pages.** Without a filter the list is every guest Order, newest first, with the real total and no account Order; 21 matches give pages of 20 and 1, and past the end is empty with the total.
- **Filters.** A mobile in each typed form and a Tracking Number find guest Orders only; an account Order's own number answers exactly like an unknown one; both filters must match one Order; one malformed body is `400`.
- **Projection.** Exactly the contract keys and no credential in the search or the staff detail; Moderator and Admin read the same body; a rejected guest Order is `CANCELLED` with the same keys and without its reason.
- **Log.** No searched mobile or Tracking Number in the captured output.
- **Statements.** A search costs what a staff queue page costs for 1 and 25 matches and every filter, and one less past the end or without a match.
- **No route by mobile (C11).** A mobile opens no tracking access, and a Customer's history lists only the own Order and takes no `mobile` parameter. The closed list of routes is `RouteAccessIT`'s.
