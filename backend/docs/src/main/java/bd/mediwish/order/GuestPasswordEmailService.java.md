# `GuestPasswordEmailService.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordEmailService.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordEmailService.java)

Ticket 32 immediate send of a just-shown guest password to the checkout email stored on the Order. Servlet-only (its `EmailTransport` bean is), so first-Admin provisioning still starts without a web server. Order of checks: the shared Ticket 30 `GuestLookupLimiter` slot (`429`); the credential under the binding hash in a read-only transaction (`401` when absent, no Argon2 call); the Argon2 match outside any transaction (`401`); then one `READ COMMITTED` transaction that locks the Order, answers a replay of a known command (a `SENDING` row reads as `UNKNOWN`; another Order's command is `409 ID_CONFLICT`), refuses a moved credential version (`401`), a missing email or the option off (`409 PASSWORD_EMAIL_UNAVAILABLE`) and the per-Order cap of 3 (`429`), and inserts a `SENDING` row with the request id.

The provider call runs outside transactions: `Accepted` is `SENT`; `Rejected`, `Unavailable` or a render failure before the call is `FAILED`; `Unknown`, null or any exception is `UNKNOWN`. A failed finish leaves the row `SENDING` and the answer `UNKNOWN`. Nothing retries, and no code reads `SENDING` rows to resend. The recipient comes only from the Order; the password is never logged or stored.

Covered by `GuestPasswordEmailServiceTest`, `GuestPasswordEmailIT` and `GuestPasswordEmailRegressionIT`.
