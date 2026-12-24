# `RouteAccessIT.java`

Source: [`src/test/java/bd/mediwish/catalog/RouteAccessIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/RouteAccessIT.java)

## Purpose

Ticket 68: the route table. `ROUTES` has one row per mapped route with the lowest role that may call it (none for a public route), and every kind of caller is walked over every row on one running application. Tags `integration`, `security`, `regression`. Roles include the ones below them: Customer, DeliveryPerson, Moderator, Admin.

**A new route needs a row.** `everyMappedRouteHasARow` fails until the row exists. A row holds the method and the handler's exact pattern (with the query the request needs), the minimum role, whether a cookie command needs CSRF, the body kind, whether a JSON body is bounded before or after authorization, the status for the minimum role (a protected JSON route is sent `[]`) and a sample body that passes parsing. Factories: `open` and `cookie` (public), `route` (no body), `command`, `onRecord` (the sample on a random identifier is 404), `typed400` (another media type is 400, not 415) and `upload` (multipart).

| Method | What fails it |
| --- | --- |
| `everyMappedRouteHasARow` | a handler method and pattern (read from the `RequestMappingHandlerMapping` beans) without a row, or a row without a handler; a handler for every method other than `/error`; a handler that consumes `multipart/form-data` without an `upload` row, or an `upload` row whose handler does not; an actuator endpoint other than `health` and `metrics`; a route with `mobile` in its path; a closure, closed-account or sweep route other than `GET` and `POST /api/user/me/closure` (no route completes or reopens a closure, Ticket 47) |
| `callersWithoutAnActiveSessionGet401` | a protected route that answers anything but `401 AUTHENTICATION_REQUIRED` with `WWW-Authenticate: Bearer` and no cookie to: no token, a malformed token, a logged-out Moderator's token, a guest access cookie, a live refresh cookie with its CSRF token. Each also with a query the route does not take and the body `[]` |
| `everyRoleBelowTheMinimumGets403` | a role below the minimum that is not `403 ACCESS_DENIED`, with a valid or invalid request; a token issued to an Admin who is now a Customer not getting `403` on pricing, import, export or the guest-password-email setting |
| `theMinimumRoleAndEveryRoleAboveGetIn` | the minimum role or one above it not getting the row's status. Account closure is the exception: the service admits exactly a Customer, and staff get `403` |
| `publicRoutesNeedNoSessionAndCookieCommandsNeedCsrf` | a public route that rejects a visitor, with or without an invalid token; a cookie command accepted without CSRF; guest placement or its password email accepted without the binding cookie |
| `otherMethodsAndPathShapesAreNotRoutes` | another method, a trailing slash, an extra segment or a tooling path that reaches a handler (reads `401`, writes `403` without and `401` with CSRF, always `403` under the public images, never `405`); a trailing slash in `SLASH_NOT_FOUND` not being `404` for the allowed roles; an encoded or dotted shape that the firewall lets through |
| `bodiesAreBoundedAndTyped` | a JSON body over 16,384 bytes accepted, or refused on the wrong side of authorization; a body of exactly the limit refused; another media type accepted; `text/plain` without a token answering anything but `401`; a multipart route accepting JSON; a `Content-Type` with a repeated `charset`, which the size filter cannot parse, getting past the media type check; an unparsable `Accept` header answering anything but a bounded `406` |

Every method compares one hash per table (`CatalogTestApi.tableHashes`, no table left out) before and after, so a refusal that writes a row fails. Assertions are soft and named by route and caller.

Route level only. Ownership, assignee and self-review rules, forged tokens, other demoted-token cases, response field sets, query-string rules, logs and actuator content stay with their feature's tests.
