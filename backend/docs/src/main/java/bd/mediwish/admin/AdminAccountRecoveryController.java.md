# `AdminAccountRecoveryController.java`

Source: [`src/main/java/bd/mediwish/admin/AdminAccountRecoveryController.java`](../../../../../../../src/main/java/bd/mediwish/admin/AdminAccountRecoveryController.java)

Ticket 07 Admin routes, separate from `AdminUserController` so the Ticket 08 and 13 shapes stay untouched. `SecurityConfiguration` requires the current `ADMIN` role first.

- `GET /api/admin/users/{userId}/account-recovery` → `AccountRecoveryService.overview`: `eligibility`, `pendingCodeExpiresAt`, `checks` (newest 20).
- `POST /api/admin/users/{userId}/account-recovery` (JSON only; other media → `400`, the existing `/api/admin/users/` rule) → `AccountRecoveryService.recordCheck`. The body must have exactly `commandId` (UUID text), `method` (`VIDEO_CALL`/`IN_PERSON`), `outcome` (`VERIFIED`/`NOT_VERIFIED`) and `password` (a non-blank string of at most 128 characters, the sign-in bound). Missing, extra or wrong-typed keys → `400 INVALID_REQUEST` before the service, so nothing is counted.

A path id must match the UUID text pattern (`400` otherwise). Both return plain records; `RequestCorrelationFilter` adds `Cache-Control: no-store`. `AdminAccountRecoveryControllerTest` covers the strict body, ids, delegation, `no-store` and the non-JSON `400`.
