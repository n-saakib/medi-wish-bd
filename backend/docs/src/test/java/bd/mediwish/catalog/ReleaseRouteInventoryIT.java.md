# `ReleaseRouteInventoryIT.java`

Source: [`src/test/java/bd/mediwish/catalog/ReleaseRouteInventoryIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ReleaseRouteInventoryIT.java)

Ticket 56 IT-56-02 (AC2, AC3; tags `integration`, `security`, `contract`, `regression`): the table of every route the server maps, kept in the test, is complete and matches the security rules. Each row holds the method, the path pattern, the lowest role (`PUBLIC`, `CUSTOMER`, `DELIVERY_PERSON`, `MODERATOR`, `ADMIN`, or `INTERNAL` for routes no caller may use) and the body-limit position (`BEFORE_AUTH`, `AFTER_AUTH`, `NO_BODY`, or `MULTIPART` for file uploads).

| Test | Checks |
| --- | --- |
| IT-56-02a | The table equals the methods and paths of every `RequestMappingInfoHandlerMapping` read from `HandlerMappingIntrospector` (Actuator included; a mapping with no method is `ANY`): no route without a row, no row without a route, no duplicate row, no limited row on a `GET` or `DELETE`. |
| IT-56-02b | One representative read for each level (`/api/user/me/orders`, `/api/delivery/orders`, `/api/staff/orders`, `/api/admin/settings/cancellation-cutoff`) for the five actor classes: `401 AUTHENTICATION_REQUIRED` anonymous, `403 ACCESS_DENIED` below the level, `200` at or above it. Then every non-public row: anonymous (with a valid CSRF pair) is `401`, and the actor one level below is `403`, so a row cannot name a higher level than the server enforces (a stricter server than the row is checked only by the representative reads at the level). Bounded envelopes only; the table hashes are unchanged. |
| IT-56-02c | A JSON body over 16 KiB (with planted text) on every limited row: `BEFORE_AUTH` rows answer `400 INVALID_REQUEST` even anonymously; `AFTER_AUTH` rows answer `401` anonymously and `400` to the Admin. The planted text is in no answer and not in the log (positive control: the log holds the `HTTP response status=400` refusals), and no table changed. |

Actuator contributes `/actuator/health`, `/actuator/health/**` (only the liveness and readiness probes are public), `/actuator/metrics` and `/actuator/metrics/{requiredMetricName}`; `/error` is `ANY` and `INTERNAL`.

**Deviation from the plan:** the plan asked for one anonymous request per non-public row and one oversized body on one representative command. The class also asks every non-public row as the actor one level below (`403`) and sends the oversized body to every limited row, because the table already holds each row's level and limit position.

A new route fails IT-56-02a until it has a row; the row's level and limit position are then proven by IT-56-02b and IT-56-02c. Unknown-field refusal is not a global rule and is not asserted. Multipart and no-body routes carry no JSON limit; the reason is the `Body` value.

## Broken-rule proof

2026-12-23, `ticket-56-launch-verify` at `9e25c9b8`, cluster 55433, run-owned role dropped afterwards. Temporary test-side mutation: the inventory row `GET /api/staff/me` was given the wrong level (`Level.MODERATOR` -> `Level.ADMIN`). `.\mvnw.cmd -o verify "-Dit.test=ReleaseRouteInventoryIT#accessLevelsAreEnforced" "-Dtest=NONE" ...` failed as intended in IT-56-02b: `ReleaseRouteInventoryIT.accessLevelsAreEnforced:290 expected: 403 but was: 200` (the Moderator, one level below the wrongly named Admin row, was let in). The file was restored with `git checkout`; `git diff` was empty.
