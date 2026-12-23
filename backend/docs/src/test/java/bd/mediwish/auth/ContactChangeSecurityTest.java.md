# `ContactChangeSecurityTest.java`

Source: [`src/test/java/bd/mediwish/auth/ContactChangeSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/ContactChangeSecurityTest.java)

Unit test of `ContactChangeSecurity` over a mocked audit log and session service. One table: an email change records `EMAIL_CHANGED`, a mobile change `MOBILE_CHANGED` and both record both; the audit rows come first and the other sessions are revoked once, with `EMAIL_CHANGED` when the email changed. A name or date-of-birth-only save audits and revokes nothing.
