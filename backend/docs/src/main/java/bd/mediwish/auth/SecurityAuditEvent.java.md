# `SecurityAuditEvent.java`

Source: [`src/main/java/bd/mediwish/auth/SecurityAuditEvent.java`](../../../../../../../src/main/java/bd/mediwish/auth/SecurityAuditEvent.java)

JPA mapping for one row of `security_audit_events`: random UUID, `occurred_at`, `event_type`, nullable `subject_user_id`, `session_id` and `request_id`. Every column is non-updatable. There is no free-text column, so no password, username or contact value can be written into an audit row.

| `Type` | Recorded by |
| --- | --- |
| `FIRST_ADMIN_PROVISIONED` | `FirstAdminProvisioningService` (no session, no request ID). |
| `EMAIL_CHANGED` | `ContactChangeSecurity`, with the submitting session, when a profile save changed the email. |
| `MOBILE_CHANGED` | `ContactChangeSecurity`, with the submitting session, when a profile save changed the mobile. |
| `CURRENT_PASSWORD_FAILED` | `CurrentPasswordConfirmation`, for each missing or wrong current password on an email or mobile change, and on an Admin account-recovery command. |
| `ACCOUNT_RECOVERY_CODE_FAILED` | `AccountRecoveryService.complete`, subject the Customer, for each counted wrong recovery code (no session, no code value). |
| `ACCOUNT_RECOVERY_COMPLETED` | `AccountRecoveryService.complete`, subject the Customer, when a recovery code set a new password. |
| `ACCOUNT_CLOSED` | `ClosedAccountCredentials.retire` (Ticket 47), subject the closed account, no session: one row per completion. |

Rows are written only through `SecurityAuditLog`. `FirstAdminProvisioningIT` and the profile integration tests count events. `event_type` stays `VARCHAR(64)`, so adding a type needs no schema change.
