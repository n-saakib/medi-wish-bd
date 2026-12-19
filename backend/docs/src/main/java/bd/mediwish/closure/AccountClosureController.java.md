# `AccountClosureController.java`

Source: [`src/main/java/bd/mediwish/closure/AccountClosureController.java`](../../../../../../../src/main/java/bd/mediwish/closure/AccountClosureController.java)

The two Account Closure routes (Ticket 46, plan sections 4 and 9). The owner is always the authenticated principal; no body or path carries a user id.

| Route | Answer |
| --- | --- |
| `GET /api/user/me/closure` | `AccountClosureService.status`: the closure view of the signed-in Customer |
| `POST /api/user/me/closure` (JSON only) | `AccountClosureService.request`: the view after the request |

The body must be exactly `{"currentPassword": string}` with 1 to 128 characters. A body that is not an object, has another key set, a non-string value, or an empty or longer password is `400 INVALID_REQUEST` before any transaction, so it is never counted as a password attempt. A whitespace-only password passes this check and is counted by `CurrentPasswordConfirmation` as `400 CURRENT_PASSWORD_INVALID`. A non-JSON or missing content type is `415 INVALID_REQUEST` (`consumes = APPLICATION_JSON_VALUE`). Security (Bearer-only command without CSRF, 16 KiB body limit before authentication, the four roles) is in `SecurityConfiguration`; the service enforces the exact Customer role. `RequestCorrelationFilter` adds `Cache-Control: no-store` and `X-Request-ID`. Verification: `AccountClosureControllerTest` (U-B5), `AccountClosureSecurityTest` and the Ticket 46 ITs.
