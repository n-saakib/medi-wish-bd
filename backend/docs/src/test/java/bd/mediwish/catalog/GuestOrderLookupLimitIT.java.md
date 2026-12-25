# `GuestOrderLookupLimitIT.java`

Source: [`src/test/java/bd/mediwish/catalog/GuestOrderLookupLimitIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/GuestOrderLookupLimitIT.java)

The guest lookup and guest placement limits through HTTP and PostgreSQL. Each case restarts the application (empty counters) and sets all five limits (two lookup, three placement), because a restart keeps earlier changes. A refusal is `429 TOO_MANY_ATTEMPTS` with no cookie and no `Retry-After`. 5 tests.

- **Ticket 30 IT-3 (lookups):** the third lookup of one Tracking Number from one address is refused even with the right password, and the fourth lookup from one address is refused on any Tracking Number.
- **Ticket 78 G1 (`sanity`, `security`; mobile and browser limits of 3):** refused carts, replays, a placement conflict and an account Order take no slot. The fourth new guest Order from the browser, or for the mobile, is refused and writes nothing, the Order still replays, and the refusals took no slot from the other browser or mobile. The captured output holds the `429` status but no mobile, binding value or client address.
- **Ticket 78 G2 (address limit of 4):** the fifth guest Order from one address is refused; an account Order is still placed.
- **Ticket 78 G3:** of ten parallel placements for one mobile, each from its own browser, exactly three are placed.

A new window is covered by the limiter unit tests only.
