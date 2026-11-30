# `ContactChangeSecurityTest.java`

Source: [`src/test/java/bd/mediwish/auth/ContactChangeSecurityTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/ContactChangeSecurityTest.java)

Unit test of `ContactChangeSecurity` over a mocked audit log and session service. An email change records `EMAIL_CHANGED` and a mobile change `MOBILE_CHANGED`, each ending only the other sessions with the matching reason. Changing both records both events and revokes once with `EMAIL_CHANGED`. A name or date-of-birth-only save audits and revokes nothing.
