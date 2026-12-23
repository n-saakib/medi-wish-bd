# `AccountCartRegressionIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountCartRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountCartRegressionIT.java)

Ticket 24 T6 guards of `/api/user/me/cart` over real HTTP and PostgreSQL (tags `integration`, `regression`; `security` on the ownership, closure and log cases, `contract` on ownership and closure, `recovery` on the outage). Its own file only because [`AccountCartIT`](AccountCartIT.java.md) would pass 700 lines. One application and schema serve the class; every case registers its own Users and Products through the API ([`AccountCartApi`](AccountCartApi.java.md), `DiscountTestApi`). 4 tests.

| Test | What it proves |
| --- | --- |
| `twoCustomersInterleavingEveryCommandOnlyEverSeeTheirOwnLines` (S-1, IT-2) | A Customer and a Moderator interleave PUT, merge, DELETE, seen-prices and GET on shared Products; after every command both carts are read and equal their own model, and seen prices belong only to the cart's own lines. The same `mergeId` used by both is a first application for each. A `userId` key in a PUT body, a merge body or a merge line is `400` without echo; a `userId` in the bodiless seen-prices route or in a `GET` query is ignored (plan 4.1). A new sign-in of the first User reads an equal cart. |
| `aClosingAccountCanReadButNotChangeItsCart` (IT-8, S-4) | With a token older than the closure request, the read answers the same cart with `accountState: CLOSURE_REQUESTED` and every write is `409 ACCOUNT_CLOSING`: cart rows, merge count and the `users` row are unchanged. Once the row is `ACTIVE` again the same token writes, so the state comes from the row. |
| `cartRequestsLeaveNoProductIdNameMergeIdOrRejectedValueInTheLogs` (S-3, Ticket 23 S-2) | Under `OutputCaptureExtension`, round trip, merge and replay, a 51st line, refused bodies with a unique word, and three guest quotes (listed, unknown id, refused value) leave no Product id, Product name, merge id (either case) or the word in the captured output, which does contain the positive control `"message":"HTTP response status=`. |
| `aDatabaseOutageIsABoundedInternalErrorAndTheSameMergeAppliesOnceAfterReconnect` (Rec-3) | A second application reaches the schema through `health.DisconnectableTcpProxy`. While cut, GET, merge and the guest quote answer the bounded `500 INTERNAL_ERROR` (no cookie, no Product or merge id) and no merge is recorded; after reconnect the same merge id is retried until `200`, applies once and then replays, and the quote equals the one before. The one lost connection of the cart and the quote. |

`quantities(...)` is used by `AccountCartIT` and `ConcurrentAccountCartIT`. Tokens after sign-out and role change are refused in `RouteAccessIT`, `StaffRoleIT` and `SessionIT`.
