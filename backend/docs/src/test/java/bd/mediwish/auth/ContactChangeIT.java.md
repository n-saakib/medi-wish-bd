# `ContactChangeIT.java`

Source: [`src/test/java/bd/mediwish/auth/ContactChangeIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/ContactChangeIT.java)

## Purpose

Password-confirmed email and mobile changes through `PUT /api/user/me/profile` on real PostgreSQL (`integration`, `security`, `regression`), on the shared context (`AuthApi.Shared`).

- **Change** A new email, a new mobile and a cleared email each return `200`, keep the saving session, end the other one with the matching reason, write one audit row naming the field and leave no password, email or mobile in session, audit or attempt rows. A new mobile moves sign-in, and so does a new email (any case), after which the old email is refused.
- **Wrong password** A wrong, a blank and a missing password (the last clearing the email) each count one attempt; a JSON `null` password is `400 INVALID_REQUEST` and is not counted. The session, audit and attempt rows of these refusals hold no password, the attempted one included, and no contact value.
- **Refusals before the password** Invalid and non-text mobiles, a stale version and a closing account get their own refusal, with no attempt counted and no audit, whatever the password.
- **Attempt limit** A correct password followed by `DUPLICATE_USER` keeps two earlier failures until a change commits; five wrong passwords block even the right one (`429 TOO_MANY_ATTEMPTS`) until the hour ends.

Captured logs omit tracked values.
