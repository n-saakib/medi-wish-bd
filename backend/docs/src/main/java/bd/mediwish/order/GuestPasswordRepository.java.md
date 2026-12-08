# `GuestPasswordRepository.java`

Source: [`src/main/java/bd/mediwish/order/GuestPasswordRepository.java`](../../../../../../../src/main/java/bd/mediwish/order/GuestPasswordRepository.java)

Ticket 45 native SQL through the `EntityManager`, in the caller's transaction.

| Method | Statement |
| --- | --- |
| `lock(orderId)` | `customer_user_id IS NULL` and `guest_credential_version` of the Order under `FOR UPDATE`; empty when no Order has the id. Returns `Lock(guest, credentialVersion)` |
| `findCommand(commandId)` | the recorded command by primary key: Order, actor, outcome, expected version, resulting version (`null` for `NOT_VERIFIED`) and time. Returns `Recorded` |
| `replaceVerifier(orderId, expected, verifier)` | `UPDATE orders SET guest_password_verifier, guest_credential_version = guest_credential_version + 1` for a guest Order at the expected version; any row count but 1 is an `IllegalStateException` |
| `insert(...)` | one `guest_password_regenerations` row; the version and request id are cast so a `null` binds as a typed value |

The only `UPDATE` touches the guest verifier and credential version; the audit row stores no password, verifier or hash. Timestamps are read as `Instant`, `OffsetDateTime` or `Timestamp`.

Covered by `GuestPasswordServiceTest` (mocked) and `GuestPasswordRegenerationIT` (real PostgreSQL).
