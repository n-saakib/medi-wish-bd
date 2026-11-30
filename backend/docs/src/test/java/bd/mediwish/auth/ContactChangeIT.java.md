# `ContactChangeIT.java`

Source: [`src/test/java/bd/mediwish/auth/ContactChangeIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/ContactChangeIT.java)

## Purpose

Real HTTP and a run-owned PostgreSQL schema exercise password-confirmed email and mobile changes through `PUT /api/user/me/profile`.

- **Email:** a wrong password is `400 CURRENT_PASSWORD_INVALID`, counts one attempt, records `CURRENT_PASSWORD_FAILED` and keeps every session; a success records `EMAIL_CHANGED`, clears the attempt row and revokes only the other sessions with `email-changed`, while the saving session still refreshes. Clearing the email also needs the password and is audited.
- **Mobile:** a change with the password returns exactly the seven profile keys at the next version, records `MOBILE_CHANGED`, revokes the other session with `mobile-changed`, keeps the current session, and moves sign-in to the new mobile (the old one gets 401).
- **Refusals:** wrong, blank and missing passwords each count an attempt; a JSON `null` password is `INVALID_REQUEST` and uncounted. A taken mobile is `409 DUPLICATE_USER` with no audit or revocation. Malformed, empty, 12-digit, null and numeric mobiles are `INVALID_REQUEST` before the password is checked. A stale version is `409 STALE_UPDATE` before the password is checked.
- **No change:** an unchanged mobile and email need no password and keep other sessions.
- **Attempt limit:** a correct password followed by `DUPLICATE_USER` keeps two prior failures until a change commits; five durable wrong passwords block even the right one (`429 TOO_MANY_ATTEMPTS`) until `ageAttemptLimits` ends the hour, after which the change succeeds and the row is gone.

Captured output is checked against tracked synthetic values and credentials. Tagged `integration` and `security`.
