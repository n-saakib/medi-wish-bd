# `RecoveryCommandConflictException.java`

Source: [`src/main/java/bd/mediwish/auth/RecoveryCommandConflictException.java`](../../../../../../../src/main/java/bd/mediwish/auth/RecoveryCommandConflictException.java)

A recovery `commandId` already recorded for another actor, target, method or outcome. Nothing is written. `ApiExceptionHandler` maps it to `409 ID_CONFLICT`, like `AddressIdConflictException`.
