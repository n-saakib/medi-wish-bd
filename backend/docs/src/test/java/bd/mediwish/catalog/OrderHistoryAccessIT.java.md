# `OrderHistoryAccessIT.java`

Source: [`src/test/java/bd/mediwish/catalog/OrderHistoryAccessIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/OrderHistoryAccessIT.java)

Ticket 33 IT-3 (R1, tagged `regression`):

- **One `404` (C5).** Another User's, a guest, a random and a malformed (`not-a-uuid`, upper-case) Order id answer identical `404 NOT_FOUND` bodies apart from `requestId`, echoing no id; `?userId=` on the list is `400` and echoes nothing; the guest Order's row and verifier are unchanged by the reads.
- **Contact and role changes (C6, C7).** K holds two sessions; changing email and mobile with `currentPassword` revokes the other session (`401`), keeps the saving session and the history (byte-identical, also after signing in again); a User who registers with K's old mobile and email sees nothing. A role change through `PUT /api/admin/users/{id}/roles` revokes the token (`401`); signed in again as Moderator, K reads the same history.
- **Every role (C8, S6).** Delivery Person, Moderator and Admin each start empty, then see only their own Order and get `404` for a Customer's.
- **Logs (C13).** After list, past-the-end, detail, foreign, malformed and bad-`page` reads, the captured output holds the status log line but no Order id, Tracking Number or delivery value.

`TestApplication` asserts `no-store` and a request id on every answer.
