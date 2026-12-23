# `SessionServiceTest.java`

Source: [`src/test/java/bd/mediwish/auth/SessionServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/SessionServiceTest.java)

## Purpose

Checks generation-zero creation that locks the User before saving the session and stores only the hash of a 32-byte value; a deleted User, or a password proof that no longer matches the stored verifier, creates no session; one rotation that consumes the old generation and creates the next; replay revocation of the entire family, keeping the first reason of a family already ended; revocation of the families locked for a list of refresh values (without touching refresh-token rows; an empty list queries nothing); revocation of every active family of one User (`user-unavailable`, `account-closed`) and of every other family on an email or mobile change, without deleting refresh history; revocation of one family by its id, recording the time and reason, where an unknown id writes nothing; and rejection when a valid active session belongs to a different User than the token identity. The persisted reason codes are asserted as literals. Real PostgreSQL locking is covered by the integration tests.
