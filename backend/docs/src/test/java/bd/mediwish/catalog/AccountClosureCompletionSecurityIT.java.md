# `AccountClosureCompletionSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureCompletionSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureCompletionSecurityIT.java)

Ticket 47 IT-47-06 (tags `integration` plus the row tags; `OutputCaptureExtension`; cross tags 03, 07, 08 and 13 with Ticket 47). The completed Customer comes from the history fixture with a recovery code issued while it was active; the recovery rows use a former staff account, because only it keeps a username (C14).

| Test | What it proves |
| --- | --- |
| `everyOldCredentialIsRefusedAndRevealsNothing` | Old access tokens and no credential on every `/api/user/me` route, both refresh cookies and a guest cookie are `401`; sign-in by old username, mobile, email and `closed:` pseudonym, with the old password and with `!closed`, gives the same body as an unknown user; recovery is the general refusal; no answer holds a personal text; nothing is written; an active control signs in and reads |
| `aRecoveryCodeNeverReopensAClosedAccount` | A code issued while closing is ended by completion; even a live code row seeded by SQL (D10) gets `RECOVERY_CODE_INVALID`, keeps the `!closed` mark and opens no session; an active control recovers |
| `adminViewsOmitTheClosedAccount` | A closing account is found and shows `CLOSURE_REQUESTED` with no closure key; the Customer's cancel of the last open Order leaves it closing until a pass; a closed one is in no search, and its profile, role, role change and recovery routes are `404` with the body of an unknown ID, with no check row and no code; an active control passes every route |
| `logsHoldNoPersonalData` | Wrong, right and repeated requests, broken JSON and oversized bodies with marker texts, all refused credentials and a failing pass log no password, token, code, name, contact, address, marker or account ID; the failing pass logs exactly one `closure.sweep.failed error=<class>` line; the audit rows name the subject by ID only |

The route inventory (only the two own-account closure routes, no staff route completes a closure) is `RouteAccessIT`; staff refusals are in `AccountClosureIT`.
