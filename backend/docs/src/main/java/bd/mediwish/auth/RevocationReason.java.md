# `RevocationReason.java`

Source: [`src/main/java/bd/mediwish/auth/RevocationReason.java`](../../../../../../../src/main/java/bd/mediwish/auth/RevocationReason.java)

Package-private enum of why a session family was revoked. Each constant's `code` is what `user_sessions.revoked_reason` stores.

| Constant | Code | Used by |
| --- | --- | --- |
| `LOGOUT` | `logout` | `AuthenticationService.logout`. |
| `REFRESH_REPLAY` | `refresh-replay` | `SessionService.rotate` when a consumed generation is presented again. |
| `USER_UNAVAILABLE` | `user-unavailable` | `AuthenticationService.refresh` when the User is gone or its verifier is unusable. |
| `STAFF_PROVISIONED` | `staff-provisioned` | `FirstAdminProvisioningService`. |
| `ROLE_CHANGED` | `role-changed` | `RoleAssignmentService`. |
| `EMAIL_CHANGED` | `email-changed` | `ContactChangeSecurity` when a profile save changed the email (with or without the mobile). |
| `MOBILE_CHANGED` | `mobile-changed` | `ContactChangeSecurity` when only the mobile changed. |
| `ACCOUNT_RECOVERY` | `account-recovery` | `AccountRecoveryService.complete` after a support recovery code set a new password. |
| `ACCOUNT_CLOSED` | `account-closed` | `ClosedAccountCredentials.retire` when Account Closure completes (Ticket 47). |

Codes are plain lowercase values without personal data. `SessionServiceTest` and the session and profile integration tests assert the stored codes.
