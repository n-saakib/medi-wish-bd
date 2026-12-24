# `SessionIT.java`

Source: [`src/test/java/bd/mediwish/auth/SessionIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/SessionIT.java)

## Purpose

Sessions through the production filter chain, on the shared context (tags `integration`, `security`).

Refresh and logout:

- refresh rotates both tokens and consumes the presented generation; a missing Origin is accepted with a valid CSRF token;
- an empty, oversized, guessed, altered, truncated or duplicated cookie gets one generic 401 that clears it without consuming the session; no cookie at all is a quiet 204 that sets nothing (A1);
- replaying a consumed generation revokes the family, including the new access and refresh tokens; this also covers a retry after a lost refresh response, which the server cannot tell from a replay;
- an access token past its lifetime is rejected while its session still refreshes (Ticket 71);
- an expired session, and a User who can no longer sign in, are rejected;
- a rotation that fails at commit leaves the presented cookie usable;
- logout revokes every session that duplicated cookies name, once; repeated and without a cookie it still answers 204 and clears the cookie; after a commit failure every session stays active and the retry revokes all;
- a missing or mismatched CSRF token, or neither cookie nor token, is denied on refresh and logout and changes nothing;
- only the configured origin's preflight permits credentials and the CSRF header; another origin gets 403.

Access tokens:

- no, a Basic, a non-token, an empty or an oversized Bearer value, a refresh cookie, or a valid token in the query string or a cookie gets 401 with `WWW-Authenticate: Bearer`;
- a token is rejected once its User is deleted or can no longer sign in, and when it is validly signed but pairs a User with another User's session.

Races that only PostgreSQL row locks serialize:

- two refreshes of one cookie: a separate transaction holds `FOR UPDATE` on the refresh-token row and the test polls `pg_locks` until both wait; exactly one rotates and the other is a replay that revokes the family;
- logout racing a refresh ends with the family revoked, one session row and at most one new generation;
- logouts that name two sessions in opposite orders both succeed;
- a logout with two generations of one family returns while a transaction holds the newer token's row, as a refresh in flight would.

Captured logs are checked for tracked secrets after each test.
