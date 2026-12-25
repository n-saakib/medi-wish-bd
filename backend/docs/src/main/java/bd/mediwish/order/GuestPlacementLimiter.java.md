# `GuestPlacementLimiter.java`

Source: [`src/main/java/bd/mediwish/order/GuestPlacementLimiter.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPlacementLimiter.java)

Ticket 78: the limit on new guest placements, which run Argon2 and insert an Order. Package-private component over one [`AttemptWindows`](../auth/AttemptWindows.java.md); settings are `app.checkout.guest-placement-limits.*` in [`application.yaml`](../../../../resources/application.yaml.md). `acquire(mobile, bindingHash, client)`, called by [`CheckoutService`](CheckoutService.java.md), takes one slot in three buckets or in none:

| Bucket | Limit per window (`PT1H`) |
| --- | --- |
| The order mobile, as `AddressRules` parsed it (11 Latin digits) | 3 |
| The guest binding hash (the browser; never the cookie value) | 3 |
| The client address, `AttemptWindows.clientKey` (IPv6 by `/64`), a backstop against scripts that change both others | 10 |

A full bucket throws `TooManyAttemptsException` (`429 TOO_MANY_ATTEMPTS`, no `Retry-After`); the refused placement is counted nowhere. A slot is never given back, also when the write then fails or loses to a parallel winner, so parallel copies of one new placement can each take one. The one synchronized call means parallel placements cannot pass a limit. Nothing here logs or stores a key; counts are in memory, per instance, and reset on restart. A limit below 1 or a window below 1 second stops startup.

Fixed windows allow up to twice a limit across a boundary. A guest has no identity that cannot be faked, and someone can use up another person's mobile for an hour (both accepted). The address is `request.getRemoteAddr()`: behind a proxy without `SERVER_FORWARD_HEADERS_STRATEGY=native` every guest has the proxy's address and the whole store would stop at 10 guest Orders an hour, so hosting (Ticket 57) must set it.

Covered by `GuestPlacementLimiterTest` and `GuestOrderLookupLimitIT`.
