# `UserProfileIT.java`

Source: [`src/test/java/bd/mediwish/auth/UserProfileIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/UserProfileIT.java)

## Purpose

Real owner-only profile API journeys on a guarded PostgreSQL schema exercise normalization, the stable session projection, old-version identical retries, stale and closing writes, ownership and restart durability.

- Saved fields and a password-confirmed mobile change survive restart; the profile has exactly the seven keys `username`, `fullName`, `mobile`, `email`, `dateOfBirth`, `accountState` and `version`, and `/api/user/me` keeps its three keys.
- Normalized retries are no-ops; different stale values and writes from a closing account (including a mobile change) are refused.
- A User's token reads and changes only that User's profile.
- `RequestMappingHandlerMapping` exposes exactly the me route, the two profile routes, the four address routes and the five Ticket 24 account cart routes the Ticket 25 `POST /api/user/me/orders` and the Ticket 33 `GET /api/user/me/orders` and `GET /api/user/me/orders/{orderId}`; no mobile-change, email-verification or mobile activation route exists.
- A direct `ProfileService` read uses at most two prepared statements; only numeric counts are printed.

Captured logs must omit tracked profile values and credentials. The class owns its restarting application and schema.

Ticket 38 adds `POST /api/user/me/orders/{orderId}/cancel`, the owner's cancel, to the exact `/api/user/me` route inventory.

Ticket 35 (W21): the `/api/user/me` route inventory gains `POST /api/user/me/orders/{orderId}/refund-request`.

Ticket 46: the exact list of `/api/user/me*` handler mappings gains `GET /api/user/me/closure` and `POST /api/user/me/closure` (under a Ticket 46 comment).
