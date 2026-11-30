# `SecurityAuditLog.java`

Source: [`src/main/java/bd/mediwish/auth/SecurityAuditLog.java`](../../../../../../../src/main/java/bd/mediwish/auth/SecurityAuditLog.java)

Package-private component whose one operation is `record(type, subjectUserId, sessionId)`. It is `@Transactional(propagation = MANDATORY)`: it saves the row inside the caller's transaction and fails when there is none, so an audit row commits exactly when the change it records does (a wrong current password's row commits with its counter). The time comes from the injected clock and `request_id` from the `requestId` MDC value that `RequestCorrelationFilter` sets; the provisioning command runs outside a request and records none. Callers are `FirstAdminProvisioningService`, `CurrentPasswordConfirmation` and `ContactChangeSecurity`.
