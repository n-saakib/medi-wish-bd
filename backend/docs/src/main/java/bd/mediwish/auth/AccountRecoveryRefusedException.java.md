# `AccountRecoveryRefusedException.java`

Source: [`src/main/java/bd/mediwish/auth/AccountRecoveryRefusedException.java`](../../../../../../../src/main/java/bd/mediwish/auth/AccountRecoveryRefusedException.java)

A recovery command for the Admin's own account or for a non-Customer target (staff, the Super Admin included). Thrown before the Admin password is checked, so nothing is counted or written. `ApiExceptionHandler` maps it to `409 RECOVERY_REFUSED`.
