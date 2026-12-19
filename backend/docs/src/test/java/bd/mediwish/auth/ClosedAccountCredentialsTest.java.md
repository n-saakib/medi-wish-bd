# `ClosedAccountCredentialsTest.java`

Source: [`src/test/java/bd/mediwish/auth/ClosedAccountCredentialsTest.java`](../../../../../../../src/test/java/bd/mediwish/auth/ClosedAccountCredentialsTest.java)

Mockito tests of `ClosedAccountCredentials` (Ticket 47 U-B5): `retire(userId)` revokes every session with `RevocationReason.ACCOUNT_CLOSED` (`account-closed`), ends live recovery codes, deletes the current-password attempt row and records one `SecurityAuditEvent.Type.ACCOUNT_CLOSED` row with the subject and a null session, in that order and nothing else; it is `@Transactional(propagation = MANDATORY)`; a failing step propagates and later steps do not run. `hadStaffRole` is true exactly when `UserRoleChangeRepository.existsByTargetUserId` is true. 6 tests.
