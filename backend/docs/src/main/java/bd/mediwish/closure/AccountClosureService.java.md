# `AccountClosureService.java`

Source: [`src/main/java/bd/mediwish/closure/AccountClosureService.java`](../../../../../../../src/main/java/bd/mediwish/closure/AccountClosureService.java)

Ticket 46 (plan sections 4.3 and 9). Package-private service of the `closure` package, which depends on `user`, `auth` and `order`; nothing depends on it, and Ticket 47 extends it.

- **`request(CurrentUser, password)`**: one transaction that does not roll back for `CurrentPasswordInvalidException`, so a counted wrong attempt commits. Order: lock the `users` row (`findByIdForUpdate`, the same first lock as checkout, profile, address and cart commands, so they see the state at once) -> role (`403 ACCESS_DENIED` unless the locked row is `CUSTOMER`, before any password call) -> state (`409 ACCOUNT_CLOSING` unless `ACTIVE`, nothing counted) -> `CurrentPasswordConfirmation.confirm` (`429` when the window is exhausted, a counted `400 CURRENT_PASSWORD_INVALID`; the attempt window is cleared on success) -> `User.requestClosure(clock.instant()` truncated to microseconds`)` -> `OpenOrderWork.count` -> the view. The time is truncated so the answer equals what the column and the progress read hold.
- **`status(userId)`**: read-only; one `findById` gives the state and the request time together, then the role check and the open count.

No session is revoked and no Order, refund or cart row changes. No `security_audit_events` row is written for the request; a wrong password still writes `CURRENT_PASSWORD_FAILED`. The password is never logged. Verification: `AccountClosureServiceTest` (U-B3) and the Ticket 46 ITs.
