# `ContactChangeRegressionIT.java`

Source: [`src/test/java/bd/mediwish/auth/ContactChangeRegressionIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/ContactChangeRegressionIT.java)

## Purpose

Regression and privacy coverage for email-less accounts and contact changes on the run-owned PostgreSQL schema.

- Email stays optional at registration: an account without an email signs in and its profile reports `email: null`.
- A `CLOSURE_REQUESTED` account cannot change its email or mobile even with the right password (`409 ACCOUNT_CLOSING`), and no attempt or audit row is written.
- Audit, session and attempt rows never contain the password or the old or new contact values.

Captured output is checked after each test against the tracked values. Tagged `integration` and `regression`.
