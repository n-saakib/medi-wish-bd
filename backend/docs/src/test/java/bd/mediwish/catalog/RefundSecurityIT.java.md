# `RefundSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RefundSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RefundSecurityIT.java)

Ticket 35 IT-35-05 (tag `security`, written test-first): the denied-path matrix for the account and guest submit, the review and the Refunds tab (401, 403, 404, revoked and regenerated guest access, demoted staff), self-review with the wrong-role body, exact body checks, size limit, media type and path forms, literal markup, customer projections without ids or actors, and clean captured logs.

The three `404` refusals (another owner, unknown id, guest Order) have one body apart from `requestId`. The lone-surrogate review reason is sent as raw JSON text (`\uD800` escape), since a Java string would reach the server as `?`. The log case includes a self-review `403` on the log fixture, with the actor's username, token and the Order's id and tracking number among the secrets.

Review fix (2026-12-13): the guest cases are no cookie and a cookie after regeneration (`401`) and no CSRF pair (`403`). The former "ended cookie" step only repeated the no-cookie request and was removed; ending access is a Ticket 30 D13 boundary (see `code-architecture.md`, Ticket 35 **Guest access boundary**).

Ticket 36 W20: the keys a customer payment must never carry also include `reference`, `note`, `recordedBy` and `recordedAt`.
