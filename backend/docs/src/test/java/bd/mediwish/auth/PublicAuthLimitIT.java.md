# `PublicAuthLimitIT.java`

Source: [`src/test/java/bd/mediwish/auth/PublicAuthLimitIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/PublicAuthLimitIT.java)

## Purpose

Ticket 77: the attempt limits of sign-in, registration and recovery completion through HTTP on real PostgreSQL (`integration`, `security`, `regression`; the first case also `sanity`).

It owns its application and schema, not `AuthApi.Shared`, because it lowers limits. Users and two recovery codes are seeded once in `@BeforeAll`, under the raised limits of `TestDatabase`. Each case then restarts the application, which empties the counters, and always sets all four `app.auth.attempt-limits.*` values because a restart keeps earlier changes. Every request comes from `127.0.0.1`; no client address is faked.

- **Sign-in, one identifier and address** (limit 3): successes are not counted and each gives back only its own slot, so failures on either side of one add up. The right password and another spelling of the username are then refused, and an unknown identifier is refused the same way. The refusals write no row, and the log shows the `429` without identifiers or the address. Another User still signs in. Ten parallel wrong passwords for one mobile number, half typed in Bengali digits, give exactly three `401` and seven `429`.
- **Sign-in, one address** (limit 3): failures on different identifiers add up and then refuse every identifier.
- **Registration** (limit 4): a duplicate username counts, exactly three of six parallel registrations succeed, and a taken username is then answered `429`, not `409`.
- **Recovery completion** (limit 4): wrong codes, an unknown username and a success all count. The refused calls, with the right code, change nothing: the code stays live with its two wrong attempts and the old password still signs in.

A refusal is `429 TOO_MANY_ATTEMPTS` in the bounded error envelope, with no `Set-Cookie` and no `Retry-After`. Captured logs omit tracked values. A new window is covered by unit tests only.
