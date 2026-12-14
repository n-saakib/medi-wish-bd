# `tests/checkout.test.ts`

Source: [`tests/checkout.test.ts`](../../tests/checkout.test.ts)

## Purpose

Unit coverage of the [checkout API boundary](../src/lib/checkout.ts.md) with `apiRoutes` and a recording `authenticatedFetch`:

- U-F1 the Delivery Fee read is anonymous (`credentials: 'omit'`, no Authorization) and a malformed fee is `INVALID_RESPONSE`; the binding and guest placement send `X-XSRF-TOKEN` and `credentials: 'include'`; the guest body is exactly the placement body (no price, name, Discount or seen price); the account placement goes only through `authenticatedFetch` to `/api/user/me/orders` without CSRF or cookie, and its `401` rejects without any global `fetch`; a replay reads as `replayed`; `PLACEMENT_CONFLICT` gives `conflict{trackingNumber}` and a missing or malformed Tracking Number an unknown-outcome `INVALID_RESPONSE`; other refusals keep code and status; `isUnknownOutcome` for network, `0`, `5xx` and invalid answers.
- U-F2 `projectPlacedOrder` accepts a guest `201` with password and account `201`/replays without; rejects a password on a replay or account answer, a missing or lower-case one on a guest `201`, a mismatched `replayed`, a bad Tracking Number (length, excluded letter), status, method, time or money.
- U-F3 `checkoutTotal` exact in paisa (`0.10 + 0.20`, `0.05 + 0.05`, large sums) and refuses non-money strings.

- Ticket 32: a guest body with `email` is sent as given and the placed result carries `passwordEmail`; `projectPlacedOrder` requires a boolean `passwordEmail` exactly beside the guest password; `loadGuestCheckoutOptions` is anonymous and refuses non-boolean answers; `sendGuestPasswordEmail` posts exactly the three keys with CSRF and cookies (an extra key is dropped) and keeps only code and status of a refusal; `projectPasswordEmailResult` refuses extra keys, unknown outcomes, a non-boolean `replayed` and another command id.

## Ticket 38

A placed Order of another known status (Cancelled) now projects; an unknown status is still refused (D18).


## Ticket 39

A placement answer whose summary carries `originalTotal` still projects the four money keys (D18).
