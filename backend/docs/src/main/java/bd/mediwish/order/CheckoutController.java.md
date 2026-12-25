# `CheckoutController.java`

Source: [`src/main/java/bd/mediwish/order/CheckoutController.java`](../../../../../../../src/main/java/bd/mediwish/order/CheckoutController.java)

The four Ticket 25 routes (contract 4.1 to 4.4), registered only in a servlet web application:

| Route | Access | Answer |
| --- | --- | --- |
| `GET /api/checkout/delivery-fee` | public | `200 {"deliveryFee":"17.25"}` |
| `POST /api/checkout/guest-binding` | anonymous, CSRF | `204`, sets `MW_GUEST_CHECKOUT` |
| `POST /api/checkout/guest-orders` | anonymous, CSRF, binding cookie | `201` new / `200` replay |
| `POST /api/user/me/orders` | Bearer, any role | `201` new / `200` replay |

The guest route takes its body as raw bytes and reads the JSON only after the binding cookie check, so a missing or duplicated binding answers `403` even for an empty or unparseable body (an unreadable body with a valid binding is `400 INVALID_REQUEST`, as on the account route). It parses those bytes with the application's injected `ObjectMapper`, the same mapper Spring uses for the account route's `@RequestBody`, so both routes accept and refuse the same JSON; the account route takes the owner only from the principal. Since Ticket 78 the guest route also passes `request.getRemoteAddr()` to [`CheckoutService`](CheckoutService.java.md), and a new placement over a [`GuestPlacementLimiter`](GuestPlacementLimiter.java.md) limit answers `429 TOO_MANY_ATTEMPTS`; the account route is not limited. A placement answers `{order: {trackingNumber, status: PLACED, paymentMethod: COD, placedAt, summary: {items, saving, deliveryFee, total}}, replayed}`, plus `guestPassword` for a new guest Order only. Money is a 2-decimal string.

## Ticket 32 guest password email

`GET /api/checkout/options` (public, no CSRF) answers `200 {"passwordEmail": boolean}`, the Admin option from [`StoreSettingsService`](../settings/StoreSettingsService.java.md). `POST /api/checkout/guest-orders/password-email` (anonymous, CSRF, binding cookie, JSON only) checks the binding before reading the body, parses it with [`GuestPasswordEmailRequests`](GuestPasswordEmailRequests.java.md) (no address key) and answers [`GuestPasswordEmailService`](GuestPasswordEmailService.java.md)'s `200 {"commandId", "outcome": SENT|FAILED|UNKNOWN, "replayed"}`; errors `400`, `401 AUTHENTICATION_FAILED`, `403`, `409 ID_CONFLICT`, `409 PASSWORD_EMAIL_UNAVAILABLE`, `415`, `429`. A new guest placement answers `passwordEmail` beside `guestPassword`: true only when a checkout email was given and the option is on.

Ticket 38 (D18): `answer` returns the summary's `status` and `paymentMethod` instead of the constants, so a replay after a cancellation answers `CANCELLED`. The answer keys are unchanged.
