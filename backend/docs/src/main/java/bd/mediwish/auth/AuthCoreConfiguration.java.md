# `AuthCoreConfiguration.java`

Source: [`src/main/java/bd/mediwish/auth/AuthCoreConfiguration.java`](../../../../../../../src/main/java/bd/mediwish/auth/AuthCoreConfiguration.java)

## Purpose

Auth-owned Spring configuration. It enables binding of `AuthProperties` and provides the infrastructure beans the auth and user features share.

| Bean | Behavior |
| --- | --- |
| `passwordEncoder()` | Argon2id with a 16-byte salt, 32-byte hash, parallelism 1, 19,456 KiB memory and 2 iterations (ADR-0019). A password with half a surrogate pair (not valid UTF-16) is answered as a mismatch before Argon2, because Bouncy Castle throws on it. `UserService` uses it for new hashes; `AuthenticationService` uses it for matching and for its startup dummy verifier. Legacy `m=16384` hashes still verify because the encoder reads the parameters from the stored value. |
| `authClock()` | UTC `Clock` for token, session and cookie expiry, injectable for deterministic tests. |
| `authSecureRandom()` | `SecureRandom` for refresh-value generation. |

The web package does not own password hashing.

Limitation (Ticket 76): Bouncy Castle 1.81 silently encoded a high surrogate followed by a character that is not a low surrogate. A hash that the earlier build stored for such a password (in practice only a hand-made request sends one) no longer verifies: current-password confirmation answers as for a wrong password, sign-in refuses the request as `INVALID_REQUEST` when the typed password holds half a surrogate pair (Ticket 77), and account recovery replaces the password. Guest Order Passwords are generated ASCII, so their verifiers are not affected.

## Verification

`AuthenticationServiceTest` checks that the dummy verifier is produced with the production encoder profile; `UserServiceTest` and the PostgreSQL journeys exercise hashing and matching.
