# `PaymentRules.java`

Source: [`src/main/java/bd/mediwish/payment/PaymentRules.java`](../../../../../../../src/main/java/bd/mediwish/payment/PaymentRules.java)

Ticket 27. Pure initiation rules (D6, D9, impl 4.5 rows 6–11).

- `PAYABLE_STATUSES` is an allow-list (`PLACED`, `CONFIRMED`), so a later status is not payable without a change. `CURRENCY` is `BDT`.
- `payableAmount(order)` is `original_total` (no revision exists before Ticket 39). `eligible(order, expected)` is `ONLINE`, a payable status and a numerically equal amount (`117.2` = `117.20`).
- `fingerprint(amount)` is SHA-256 hex of `v1|<amount at scale 2>|BDT`; the key is the identity and not part of it.
- `decide(byKey, live, eligible, fingerprint)` returns `REPLAY`, `CONFLICT`, `CHANGED`, `IN_PROGRESS`, `UNAVAILABLE` or `NEW` in the order of impl 4.5: a known key is judged by fingerprint, then state (`INITIATING`/`UNKNOWN` replay without an eligibility check, `NOT_OPENED` is unavailable, `OPEN` replays only while still eligible); for a new key a live attempt answers `IN_PROGRESS` before eligibility, so a stale amount never hides the "don't pay again" signal.
- `publicState(state)`: `OPEN`, or `VERIFYING` for `INITIATING`/`UNKNOWN`; `NOT_OPENED` has none (it is answered `503`).
