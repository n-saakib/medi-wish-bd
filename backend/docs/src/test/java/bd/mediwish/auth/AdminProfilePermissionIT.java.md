# `AdminProfilePermissionIT.java`

Source: [`src/test/java/bd/mediwish/auth/AdminProfilePermissionIT.java`](../../../../../../../src/test/java/bd/mediwish/auth/AdminProfilePermissionIT.java)

## Purpose

Real HTTP actor and guessed-identifier regression matrix. Customer self/other, DeliveryPerson and verified Moderator receive ACCESS_DENIED; both Admin and Moderator enrollment, challenge and Ticket 09 replacement sessions receive MFA_REQUIRED. Anonymous, malformed and revoked credentials receive AUTHENTICATION_REQUIRED.

For each actor, real/random IDs and invalid search bodies yield identical bounded errors apart from request correlation and no audit row. Responses are no-store. A separate positive case pins the accepted decision that a verified Admin whose own account is CLOSURE_REQUESTED keeps both routes, each with its own audit. Integration, security and regression tags retain this boundary in cumulative gates; OutputCaptureExtension checks private fixture values after every test.
