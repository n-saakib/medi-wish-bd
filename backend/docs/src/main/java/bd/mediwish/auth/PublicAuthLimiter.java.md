# `PublicAuthLimiter.java`

Source: [`src/main/java/bd/mediwish/auth/PublicAuthLimiter.java`](../../../../../../../src/main/java/bd/mediwish/auth/PublicAuthLimiter.java)

Ticket 77: the attempt limits of the three public account routes (sign-in, registration and recovery completion), which can run Argon2. Guest checkout also runs Argon2 (`CheckoutService`, `passwords.encode`); since Ticket 78 [`GuestPlacementLimiter`](../order/GuestPlacementLimiter.java.md) limits it. Package-private component over one [`AttemptWindows`](AttemptWindows.java.md); settings are `app.auth.attempt-limits.*` in [`application.yaml`](../../../../resources/application.yaml.md).

| Method | Caller | Limit per window (`PT10M`) |
| --- | --- | --- |
| `signIn(identifierKey, client)` | [`AuthenticationService`](AuthenticationService.java.md), before any lookup | 50 per address, then 5 per identifier and address. Returns the slot. |
| `release(slot)` | `AuthenticationService`, when the attempt was not a failed one | Gives the sign-in slot back. |
| `registration(client)` | [`AuthController`](AuthController.java.md), first thing | 20 per address. Never given back. |
| `recovery(client)` | [`AccountRecoveryController`](AccountRecoveryController.java.md), after the body checks | 20 per address. Never given back. |

A full bucket throws `TooManyAttemptsException` (`429 TOO_MANY_ATTEMPTS`). The answer is the same for known and unknown identifiers, and there is no `Retry-After`. The three routes count separately. The address is `request.getRemoteAddr()` keyed by `AttemptWindows.clientKey`, so behind a proxy the deployment must set `SERVER_FORWARD_HEADERS_STRATEGY=native`, or all visitors share one limit. There is no account-wide lock, so nobody can lock another person out; guessing spread over many addresses is not limited per account. A limit below 1 stops startup.

Covered by `PublicAuthLimiterTest` and `PublicAuthLimitIT`.
