# `TooManyAttemptsException.java`

Source: [`src/main/java/bd/mediwish/auth/TooManyAttemptsException.java`](../../../../../../../src/main/java/bd/mediwish/auth/TooManyAttemptsException.java)

Public runtime exception: the User has used all wrong current-password attempts of the open window. `CurrentPasswordConfirmation` throws it before checking the password; `ApiExceptionHandler` maps it to `429 TOO_MANY_ATTEMPTS`.

Ticket 30 reuses it for a refused guest Order lookup: `GuestOrderService` throws it when `GuestLookupLimiter` refuses, before any read or password check (same `429 TOO_MANY_ATTEMPTS`, no new code or message).

Ticket 77: [`PublicAuthLimiter`](PublicAuthLimiter.java.md) throws it for a refused sign-in, registration or recovery completion (same code and message).

Ticket 78: [`GuestPlacementLimiter`](../order/GuestPlacementLimiter.java.md) throws it for a refused new guest placement, before password hashing (same code and message).
