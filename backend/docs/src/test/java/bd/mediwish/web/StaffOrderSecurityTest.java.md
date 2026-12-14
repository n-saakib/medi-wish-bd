# `StaffOrderSecurityTest.java`

Source: [`src/test/java/bd/mediwish/web/StaffOrderSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/web/StaffOrderSecurityTest.java)

Ticket 34 U-B6: the three staff Order routes through the production [`SecurityConfiguration`](../../../../../main/java/bd/mediwish/web/SecurityConfiguration.java.md) chain with a probe controller. The routes sit in their matchers, `PROTECTED_ROUTES` and (confirm only) `BEARER_COMMAND_ROUTES`; anonymous and an invalid token are `401`, Customer and Delivery Person `403`, Moderator and Admin `200` and the confirm needs no CSRF token; the 16 KiB body limit runs after authorization (oversized: Customer `403`, Moderator `400`; exactly 16 KiB passes); V1 trailing-slash, `HEAD` and other-method forms stay denied (`GET` `401`, unsafe methods `403`) and `..`, `%2E%2E`, `%2F`, `%00` are `400` from the firewall. 4 tests.

Ticket 45: `STAFF_GUEST_PASSWORD` is its own matcher (in `PROTECTED_ROUTES` and `BEARER_COMMAND_ROUTES`, not matching the queue, detail or confirm paths), and `GET`/`POST` shape variants of `…/guest-password` stay denied where they are not the one route.

Ticket 37 (U-B7): the approve and reject matchers; the actor matrix over five routes; the body limit after authorization (anonymous oversized `401`); path shapes (`GET` `401`, trailing slash, `PUT` and `DELETE` `403`, `%2F`, `..` and `%00` `400`).

Ticket 42 U-B6: `POST …/collection` and `…/collection/void` sit in `STAFF_ORDER_COLLECTION` (protected, Bearer, outside the dispatch and delivery-outcome matchers); the actor matrix (anonymous and invalid `401`, Customer and DeliveryPerson `403`, Moderator and Admin `200`) without CSRF; an oversized body is `403` for a DeliveryPerson and `400` only after authorization; other methods, trailing slashes and encoded or traversal paths are refused. The probe controller maps both routes.
Ticket 38 U-B8: the staff cancel sits in its own matcher, only Moderator and Admin pass without CSRF, and its body is limited after authorization.

Ticket 39 (U-B8): the revise route sits in its own matcher and in the protected and Bearer-command sets; other methods and path shapes do not match; the actor matrix (401, 401, 403, 403, 200, 200) and the body bound after authorization apply to it as to the other staff commands.

Ticket 43 U-B6: the two cancellation routes sit in their own matchers, `PROTECTED_ROUTES` and `BEARER_COMMAND_ROUTES`; the actor matrix (401 anonymous or invalid, 403 Customer and Delivery Person, 200 Moderator and Admin), the body bound after authorization and the denied methods and path shapes cover them.
