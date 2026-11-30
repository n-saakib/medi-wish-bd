# `CurrentPasswordConfirmationTest.java`

Source: [`src/test/java/bd/mediwish/auth/CurrentPasswordConfirmationTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/CurrentPasswordConfirmationTest.java)

Unit test of `CurrentPasswordConfirmation` over mocked attempt repository, password hasher and audit log, with a fixed clock.

- A missing, blank or wrong password is counted, audited as `CURRENT_PASSWORD_FAILED` and refused with `CurrentPasswordInvalidException`; blank values are never hashed.
- An exhausted window refuses even the right password with `TooManyAttemptsException`, without hashing, auditing or saving.
- An expired window allows again, and a wrong attempt starts a new count.
- A correct password deletes the counter, so each cycle gets the full allowance; with no counter it writes nothing.

The counter is read through the locking `findByIdForUpdate` used in production.
