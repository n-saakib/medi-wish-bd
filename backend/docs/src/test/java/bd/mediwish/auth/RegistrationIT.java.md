# `RegistrationIT.java`

Source: [`src/test/java/bd/mediwish/auth/RegistrationIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/RegistrationIT.java)

## Purpose

`POST /api/auth/register` on the shared context (tags `integration`, `contract`, `security`, `regression`):

- the normalized User is stored with an argon2id verifier and only the `CUSTOMER` role, also when the body names other roles; two Users without an email register, sign in and read a null email;
- a mobile of ten digits and malformed JSON get `400 INVALID_REQUEST` and create nothing. The other input rules are unit tests (`UserServiceTest`, `IdentifierFormatsTest`);
- for username, mobile and email in turn: a second registration that shares only that identifier, in another letter case, gets `409 DUPLICATE_USER`; of two racing registrations of a new value one gets `201` and one `409`, leaving one User. For the email the database itself also refuses the value in another case (`23505`).

Captured logs are checked for tracked secrets after each test.
