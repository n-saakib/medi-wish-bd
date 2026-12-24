# `SignInIT.java`

Source: [`src/test/java/bd/mediwish/auth/SignInIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/SignInIT.java)

## Purpose

`POST /api/auth/login` and the first read after it, on the shared context (tags `integration`, `security`):

- sign-in by username, mobile or email in any case. With one of those tokens, `GET /api/user/me` returns the User's own profile without echoing the token, and the token payload holds only identity and session claims: no password, contact value or role;
- a wrong password, an unknown username and a Tracking Number as identifier fail the same way, with no cookie and no session row;
- an identifier that is one User's username and another's mobile signs in neither, each trying their own password; one User matched by two fields signs in;
- a blank identifier and malformed JSON get `400`, `text/plain` gets `415`, and a body of 16,385 bytes on the percent-encoded `/api/auth/%6Cogin` gets `400` (a fixed defect: it once skipped the body limit). The other input refusals are in `AuthControllerTest`.

Captured logs are checked for tracked secrets after each test.
