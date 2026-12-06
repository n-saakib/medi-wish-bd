# `RecoveryCodeInvalidException.java`

Source: [`src/main/java/bd/mediwish/auth/RecoveryCodeInvalidException.java`](../../../../../../../src/main/java/bd/mediwish/auth/RecoveryCodeInvalidException.java)

The one uniform completion failure: unknown username, non-Customer, no live code, expired, voided, used or wrong code. Thrown after the completion transaction has committed its outcome (a counted wrong code or an ended code). `ApiExceptionHandler` maps it to `400 RECOVERY_CODE_INVALID`.
