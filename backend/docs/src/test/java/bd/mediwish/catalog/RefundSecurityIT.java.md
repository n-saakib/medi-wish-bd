# `RefundSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundSecurityIT.java)

Ticket 35 IT-35-05 (tag `security`, written test-first): the denied-path matrix for the account and guest submit, the review and the Refunds tab (401, 403, 404, revoked and regenerated guest access, demoted staff), self-review with the wrong-role body, exact body checks, size limit, media type and path forms, literal markup, customer projections without ids or actors, and clean captured logs.

The three `404` refusals (another owner, unknown id, guest Order) have one body apart from `requestId`. The lone-surrogate review reason is sent as raw JSON text (`\uD800` escape), since a Java string would reach the server as `?`. The log case includes a self-review `403` on the log fixture, with the actor's username, token and the Order's id and tracking number among the secrets.

Implementation fix (2026-12-13): the "ended cookie" step follows Ticket 30 D13: ending access clears the browser's cookie (`Max-Age=0`) and does not revoke the token server-side, so the step asserts the cleared cookie and then a submit without a cookie (`401`), not a replay of the old token.
