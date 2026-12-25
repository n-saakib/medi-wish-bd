# `AccountRecoveryControllerTest.java`

Source: [`src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/AccountRecoveryControllerTest.java)

Unit and standalone MockMvc tests of `AccountRecoveryController`: extra, missing, wrong-typed and malformed keys, usernames with control characters (NUL, BEL), bad codes and out-of-range passwords are `InvalidRequestException` before the service; a recovery code with a Bengali digit is refused (never mapped to Latin); the normalized username and code are forwarded, and Bengali digits in the username and password are kept as typed (username only lower-cased); success is `204` with `no-store`; a service failure is the `RECOVERY_CODE_INVALID` envelope with message and `requestId`; `text/plain` is `415`.

Ticket 77: a malformed body takes no attempt slot, and a refused address never reaches the service.
