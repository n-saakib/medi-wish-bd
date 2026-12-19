# `AccountClosureCompletionSecurityIT.java`

Source: [`src/test/java/bd/mediwish/catalog/AccountClosureCompletionSecurityIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/AccountClosureCompletionSecurityIT.java)

Ticket 47 IT-47-06, every row of the e2e plan section 8.1 table (tags `integration`, `security`; `OutputCaptureExtension`; cross tags 03, 07, 08 and 13 with Ticket 47). Completed accounts come from the history fixture closed by E1; the recovery rows use a former staff account because only it keeps a username (C14).

- Old access tokens, refresh cookies, a guest-order cookie and no credential are `401` on E1, E2 and every `/api/user/me` route; nothing is written and the guest cookie still opens its own Order.
- Sign-in by the closed username, mobile or e-mail is the same `401 AUTHENTICATION_FAILED` (same key set, no cookie, no session) as a wrong password or an unknown user; an active control signs in by all three.
- An Admin's recovery overview and check for a closed target are `404 NOT_FOUND` with no check row and no code (`UserNotFoundException`; the plan now says `NOT_FOUND` too).
- A code issued while closing is ended by completion; a former staff account gets `400 RECOVERY_CODE_INVALID`, keeps the `!closed` marker and gets no session. The D10 case re-arms the ended check row by SQL and still gets the same answer, never a `500`. A Customer-only closed account gets the generic invalid-code answer.
- Admin profile search and role search omit a closed account (also by the `closed` pseudonym); its profile, detail and role change are `404` and the stored role is unchanged; the same role change is accepted (`200`) for an active control account.
- Route inventories: only `GET` and `POST /api/user/me/closure` mention closure, the admin user routes are the seven known ones, and staff cannot request or complete someone else's closure.
- Another Customer's token, refresh and state are unaffected (K2 signs in and its row fingerprint is taken before K completes, so a completion that touched other accounts or sessions fails); broken JSON, `text/plain`, no content type and a body over 16 KiB on an active account with nothing open complete nothing.
- The E1 answer (exact key set), every `401`, the staff detail of retained Orders and the completion audit row hold no password, hash, token, name, e-mail or saved-address id; the log holds none of those, no mobile, user id, address line, Tracking Number or guest password, includes the fixed `closure.sweep.failed error=<class>` line from an injected failure and keeps the `HTTP response status=` positive control.

Thirteen tests; every refusal is paired with an accepted control of the same route.
