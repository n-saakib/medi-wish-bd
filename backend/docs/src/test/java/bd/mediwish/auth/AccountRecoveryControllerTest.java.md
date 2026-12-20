# `AccountRecoveryControllerTest.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java)

Unit and standalone MockMvc tests of `AccountRecoveryController`: extra, missing, wrong-typed and malformed keys, usernames with control characters (NUL, BEL), bad codes and out-of-range passwords are `InvalidRequestException` before the service; normalized username and code are forwarded; success is `204` with `no-store`; a service failure is the `RECOVERY_CODE_INVALID` envelope with message and `requestId`; `text/plain` is `415`.

## Ticket 65 (Bangla default)

Ticket 65 U-B8 negatives: a recovery code with a Bengali digit is refused before the service, and a username or new password with Bengali digits reaches the service as typed (username only lower-cased); recovery is outside the mapped sites. Passes today.
