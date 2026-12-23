# `RoleAssignmentServiceTest.java`

Source: [RoleAssignmentServiceTest.java](../../../../../../../src/test/java/bd/mediwish/auth/RoleAssignmentServiceTest.java)

Command/read boundary tests: an applied role is replaced and versioned and the target's sessions are revoked, for an active and a closing target (Ticket 47 U-B7); a same-role stale retry writes nothing; stale and refused commands throw their own error and preserve state; the locked current actor role and session are rechecked; a self no-op locks one ID. `detail` and `changeRole` answer `UserNotFoundException` for a `CLOSED` target whatever the requested role or version, with no role-change row, session revocation or flush; an unknown user id answers the same on both. A valid page beyond the JPA integer offset range returns no items with the filtered total. Real integration tests prove atomicity and actual database locks.
