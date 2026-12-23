# `RouteSecurityTest.java`

Source: [RouteSecurityTest.java](../../../../../../../src/test/java/bd/mediwish/web/RouteSecurityTest.java)

## Purpose

Sends requests through the real `SecurityConfiguration` filter chain, behind `RequestCorrelationFilter`, to a probe controller that answers every path. `CurrentUserAuthentication` is mocked and no database is used. One table lists every route with its access level, CSRF rule and body bound. A new or changed route changes a row of that table.

## Verification

Every response checked against an expected status is `no-store` and carries `X-Request-ID`; a refusal has its bounded code and the same request id in the body, only a `401` has the Bearer challenge, and only a `200` reaches the probe.

- Each protected route admits exactly its roles for anonymous, invalid-Bearer and all four roles, each actor holding only its own authority so that the role hierarchy does the rest. No CSRF pair is needed and no cookie is set.
- Public routes never read the Bearer. The cookie-authenticated commands need the CSRF pair, with or without a Bearer.
- Bodies of exactly 16 KiB pass and one byte more is `400`: before authentication and CSRF on the early-bounded routes, only after authorization on the late-bounded ones. Every command without a JSON bound (guest access end, refresh, logout, image upload and delete, both imports) takes an over-limit JSON body, and the three upload routes take a multipart body over 16 KiB.
- Deny by default, even for an Admin: unlisted methods on listed paths, trailing-slash and deeper neighbours, and removed or unexposed paths.
- The firewall refuses encoded path shapes with `400`; refusals under the public image path are `403` without a challenge; the frontend preflight needs no credential; a query string never changes the decision.
