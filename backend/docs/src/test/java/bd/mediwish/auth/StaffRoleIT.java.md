# StaffRoleIT.java

Source: [src/test/java/bd/mediwish/auth/StaffRoleIT.java](../../../../../../../src/test/java/bd/mediwish/auth/StaffRoleIT.java)

Real HTTP and PostgreSQL tests of the role command, the role read and the Admin User list, in an owned schema (`AuthApi.start()`, the super admin provisioned once). Captured logs hold no tracked secret.

| Test | Proves |
| --- | --- |
| `theSessionUserReportsTheRoleLoadedOnEveryRequestAndRefresh` | The role is read on every request and refresh: a direct SQL change, which revokes nothing, shows at once, and `GET /api/staff/me` answers 200 for Moderator and Admin and 403 for the others. |
| `aRoleChangeEndsEverySessionAndAFreshSignInCarriesTheNewRole` | A change revokes every session of the target (access and refresh get 401) and not the actor's; a fresh sign-in carries the new role; an old token stays refused after a second promotion. One history row per change holds old role, new role, actor and the answer's `X-Request-ID`. |
| `onlyTheOwnerChangesAdminAndSelfAndSuperAdminStayProtected` | Only the super admin gives or removes Admin; self and the super admin cannot be changed; an unknown field with a text version gives 400. Nothing changes on a refusal. |
| `literalPrefixExactRoleAndPagesUseByteOrderAndExcludePrivateFields` | The list is in byte order and pages; `_`, `%` and `\` are plain text; the role filter is exact; each item has the exact field set and its `superAdmin` flag, checked on the owner too. |
| `theUserListAndRoleHistoryStayBounded` | A history entry has an exact key set, and a row whose actor is gone is still read, without a name. A page of 21 Users needs no per-User query; the role read and change use a bounded number of statements and return only the 20 latest changes, newest first. |
| `aFailedAuditOrRevocationRollsBackTheRoleChangeAndTheRetryAppliesOnce` | Rows `user_role_changes` insert and `user_sessions` update: a failing write leaves role, version, history and sessions as before, and the retry applies once. |
