# `tests/browser/profile.spec.ts`

Source: [`../../../tests/browser/profile.spec.ts`](../../../tests/browser/profile.spec.ts)

## Purpose

The Ticket 11 browser acceptance tests, E2E-11-33 to E2E-11-48, E2E-11-52 and E2E-11-53, for the first-release profile page: the mobile is an ordinary `Mobile` field (`type="tel"`) saved with the profile, and a changed email or mobile needs the current password. They run the real frontend build against the real test API on the `chrome` and `msedge` projects.

Each is tagged `@t11` and `@t11-T5`. E2E-11-47 also carries `@smoke`. The shared strings come from `copy` in [`profileSupport.ts`](profileSupport.ts.md), which also provides `expectLayout`, `accentColour` and `expectKeyboardOrder`. Button names are matched with `exact: true`.

`profilePage(page)` names the controls: `Full name`, `Email`, `Mobile` (the textbox, matched exactly), `Current password`, `Date of birth`, `Save changes` and the `Profile saved.` status.

API set-up that signs in, such as the other device in 43 or the other tab in 53, uses Playwright's separate `request` context, never `page.request`. `page.request` shares the browser's cookies, so signing in through it gives the page a session and the sign-in page then skips to `/account`. Registering through `page.request` is safe because it opens no session. E2E-11-48 signs in through `page.request` on purpose, to leave the Admin's session in the browser.

The spec's `holdRequests(page, method, path)` intercepts every request of one method to the profile route. It records each request when the page dispatches it, so a duplicate counts however late it would be answered, and holds it until `release()`; later requests pass straight through and are still recorded. `statuses()` lists one entry per real attempt (`undefined` while unanswered) and leaves out a `401` that the session client refreshes and retries.

## Tests

| ID | Checks |
| --- | --- |
| 33 | The full journey: <br>1. Register, then follow `/account` → `Edit profile` to `/account/profile`, where the heading is `Profile`. <br>2. The username is text, not a field; the `Mobile` field holds the registered number; there is no `Verified`/`Not verified` chip and no `Change`, `Verify` or `Cancel change` button; `Current password` is absent and `Save changes` is disabled. <br>3. Change the email; `Current password` appears; save the normalized values and focus `Profile saved.`. The `PUT` has exactly `fullName`, `email`, `mobile`, `dateOfBirth`, `version` (0) and `currentPassword`; the password field disappears after saving. <br>4. Reload, and the values persist. <br>5. Enter a new mobile and the current password; the save applies at once (version 2) and survives a reload. <br>6. `/account` shows the new email and mobile, and after signing out, the new email signs in. |
| 34 | Two tabs: the outdated tab's save shows and focuses the `staleUpdate` alert. `Reload` shows the newer values and focuses the `Profile` heading, and a save after that succeeds. |
| 35 | The account starts closing while the page is open. The next save shows `Your account is closing.` and the page becomes read-only; it stays read-only after a reload. |
| 36 | A signed-out visitor opening `/account/profile` is sent to `/sign-in`, and no profile request is sent at all: `recordProfileRequests` keeps requests answered `401`, so a premature read fails the test. |
| 37 | Client field errors for a date of birth of tomorrow in Dhaka or before 1900 and a bad email. Each error is announced through `aria-invalid` and the accessible description, the invalid field is focused, and nothing is sent. Full name has `maxlength` 100; its over-length error is covered by the unit tests. Clearing the registered email reveals `Current password`; the valid boundary values save with it. |
| 38 | In an `America/Los_Angeles` browser with a fixed clock, tomorrow in Dhaka is refused and today in Dhaka is saved. |
| 39 | Another User's email in upper case, and then their mobile, each with the correct current password, show the `duplicateUser` alert (`409` twice), and nothing is stored. |
| 40 | The page's `PUT` is rewritten to `1990-02-30`, so the real API refuses it; the page shows `Check your details and try again.` |
| 41 | `Current password` appears only while the mobile differs from the saved one. With no password, `Save changes` shows `Enter your current password to change your email or mobile.` under the field, focuses it and sends nothing. A wrong password is refused by the API (`400`) and shows the same message under the field, keeping the typed mobile. The right password saves the new number. |
| 42 | `Save changes` is disabled until something changes. Every `PUT` is held and counted when dispatched: a double click shows a disabled `Saving…` and dispatches one `PUT`; a double click on a mobile change with the password also dispatches one. The whole test dispatches exactly two `PUT`s (`200`, `200`), and the version is 2. |
| 43 | A mobile change signs the account out of its other sessions: after a sign-in on another device, the save leaves exactly one session active (the page's own) and the other revoked as `mobile-changed`; the page stays signed in after a reload. |
| 44, 45 | At 375 px and 1280 px, before and with a mobile edit (so `Current password` is shown): <br>- the page does not scroll sideways; <br>- every input has a label; <br>- every control is at least 44 px in both dimensions; <br>- `Tab` reaches every control in page order, each with the amber `--accent` focus ring. Before the second walk the test focuses the document body, because a plain blur leaves the browser's Tab starting point on the edited mobile field. |
| 46 | Privacy: the full name, the emails, the date of birth, the password and the mobiles (current, new and another User's) appear in none of the backend log, the console, request and navigation URLs, storage, or history state, whether as typed, percent-encoded or form-encoded (`+` for a space); URLs are scanned raw and decoded. Storage is sampled after entering the password, the date of birth, the duplicate mobile and the new mobile, and after save and reload. The backend log must contain response-status events, which proves it was read. |
| 47 | `@smoke`: a Customer saves a full name, and a future date of birth is refused. |
| 48 | An Admin whose only role is ADMIN (no `CUSTOMER` role; DECISIONS S6), signed in with the password through `page.request`, opens `/account/profile` and saves. |
| 52 | One profile request at a time (plan §4.6). While a held save is open, `Saving…` is disabled, the four fields cannot be edited and `Enter` starts no second save. The next save is answered `200`, not stale, so the page holds the latest version; the database has version 2 and the registered mobile. |
| 53 | The page loads version 0 and another tab saves a name (version 1). A mobile change with the password from the page then sends version 0 and shows the `staleUpdate` alert (`409`); the database keeps the other tab's name and the old mobile at version 1. |

## Running

```bash
npm run test:browser -- --grep @t11-T5
```

Run only one browser suite at a time on a machine, because the ports are fixed.

On 2026-11-30 this spec was rewritten for the first release (no staged mobile change, verification chips or staff MFA). It has not been run since, because the backend was mid-change. Assumption: a missing current password is a client-side check, so no `PUT` is sent.
