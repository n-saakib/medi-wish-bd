# `PasswordVerifierPolicyTest.java`

Source: [`src/test/java/bd/mediwish/auth/PasswordVerifierPolicyTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/PasswordVerifierPolicyTest.java)

## Purpose

Protects the shared persisted-password verifier policy without using real user credentials or a database.

## Verification

`PasswordVerifierPolicy.isUsable` accepts Ticket 02's legacy Argon2id profile (`m=16384`), the `m=19456` profile, and hashes newly encoded by Spring Security's v5.8 Argon2 defaults and by `AuthCoreConfiguration.passwordEncoder()`. It rejects blank, malformed and wrong salt/hash-length values (including an undecodable salt and a short hash after a correct salt), other Argon2 variants (`argon2i`, `argon2d`), another version, and memory, iteration or parallelism costs outside the accepted profiles. Only synthetic verifiers are used and none is printed.


## Ticket 76 stored hashes

`stillMatchesAHashStoredBeforeTheUpgrade` (tag `regression`) holds two literal hashes of a synthetic password, `m=16384` and `m=19456`, written by the libraries in use before the upgrade (Spring Security 7.1.1, Bouncy Castle 1.81). `AuthCoreConfiguration.passwordEncoder()` must match each and refuse a wrong password, so an upgrade that changed Argon2 verification fails here.

`stillMatchesANonAsciiPasswordHashedBeforeTheUpgrade` (tag `regression`) holds one literal `m=19456` hash made with the same old libraries for a synthetic Bangla word, a hyphen and an emoji (a valid surrogate pair), so a change in how the password becomes bytes fails here; a password with a different emoji must not match.

`answersAPasswordThatIsNotValidUtf16AsAMismatch` (tag `regression`): Bouncy Castle 1.87 throws on every unpaired surrogate. 1.81 threw only for a low surrogate with no high surrogate before it, or a high surrogate at the very end, and silently encoded a high surrogate followed by any other character. The production encoder answers all of them as a mismatch, keeps refusing a null password and still matches the right one.
