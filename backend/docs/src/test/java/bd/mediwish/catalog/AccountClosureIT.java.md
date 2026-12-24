# `AccountClosureIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureIT.java)

The account closure request and the waiting account (Tickets 46 and 68), tags `integration` plus `contract`, `security` or `regression` per method. Fresh users only; no test resets an account the route closed. Completion is [`AccountClosureCompletionIT`](AccountClosureCompletionIT.java.md); callers, methods, media types, body size and path shapes are [`RouteAccessIT`](RouteAccessIT.java.md).

| Method | What it proves |
| --- | --- |
| `theRequestAnswersOnceWithOneTimeAndChangesNothingElse` | ACTIVE progress writes nothing; the request sets state and one time, microsecond-precise as sent and equal in the answer, both sessions' reads and the column, and the first read answers byte for byte as the request did; nothing else changes and nothing is removed; three keys and no secret or contact in any answer; another account is untouched; an account closing without a stored time shows `requestedAt: null` |
| `aWrongPasswordIsCountedAndAuditedOnceAndTheRightOneClearsIt` | wrong text, spaces, 128 characters, a control character with half a surrogate pair: each `400 CURRENT_PASSWORD_INVALID`, one more attempt and audit row, still ACTIVE and no account secret in the answer; the right password clears the window |
| `aRepeatIsRefusedWithoutCheckingOrCountingThePassword` | a repeat is `409 ACCOUNT_CLOSING` whatever the password, while a bad body is still `400 INVALID_REQUEST`; time, counter and audit unchanged |
| `badBodiesAreInvalidRequestAndWriteNothing` | on an account with nothing open, one body of each kind (broken JSON, extra or foreign fields, wrong type or length) is `400 INVALID_REQUEST`, not counted and closes nothing, also after a pass; the valid body then closes this account only |
| `theAttemptLimitIsSharedWithProfileConfirmations` | five wrong passwords, on this route and the profile together, give `429` on both |
| `staffAreRefusedWithoutAnyEffect` | Admin, Moderator and DeliveryPerson get `403` on both routes and `400` for a body naming an account, with nothing counted or written for them or a Customer |
| `everyChangeIsRefusedFromEverySession` | the 12 profile, address, cart and checkout commands are `409 ACCOUNT_CLOSING` from the asking session, and one of each service from an older, a refreshed and a new session (also the guest-cart merge); nothing written |
| `allowedReadsAreUnchangedApartFromTheState` | the allowed reads equal the pre-request bodies apart from `accountState`, from all four sessions |
| `existingWorkAndSessionsStillWork` | replay, cancel, refund request, refresh, sign-out and sign-in still work and the open count follows; ordinary cancel and refund rules give the ACTIVE control's answers |
| `staffWorkIsUnchanged` | confirmation, delivery, collection, cancellation request, approval and Refund work as usual and move the count; no step closes the account |
| `openItemsFollowTheClassificationTable` | one Order per cell of the open-work table, built through the real flows, counted once or not at all as `OpenOrderWork.isOpen` says; guest and other Customers' Orders never count |
