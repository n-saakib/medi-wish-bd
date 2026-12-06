# `AccountRecoveryController.java`

Source: [`src/main/java/bd/mediwish/auth/AccountRecoveryController.java`](../../../../../../../src/main/java/bd/mediwish/auth/AccountRecoveryController.java)

`POST /api/auth/account-recovery/complete` (JSON only; other media → `415 INVALID_REQUEST`, the credential-route convention). Public, CSRF-exempt and limited to 16 KiB through `SecurityConfiguration.CREDENTIAL_ROUTES`; a Bearer header is ignored.

The body must have exactly `username`, `recoveryCode` and `newPassword`, all strings. Before any lookup, so nothing is counted: the username is normalized by `UserIdentifierNormalizer.username` and must be non-blank, at most 50 characters and free of control characters (no format check, so older usernames work; a NUL byte would otherwise reach PostgreSQL, which rejects it, and answer `500`); the code must normalize (`AccountRecoveryRules.normalize`); the new password must pass `UserService.isAcceptablePassword` (6–30). Any failure → `400 INVALID_REQUEST`. A valid body calls `AccountRecoveryService.complete` and answers `204`; every completion failure is `400 RECOVERY_CODE_INVALID`. `AccountRecoveryControllerTest` covers the strict body and the HTTP shape.
