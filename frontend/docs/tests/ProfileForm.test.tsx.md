# `tests/ProfileForm.test.tsx`

Source: [`tests/ProfileForm.test.tsx`](../../tests/ProfileForm.test.tsx)

## Purpose

Mounted tests exercise the public `ProfileForm` with an injected session source (restoring the shared `restoredCustomer`) and deferred API answers. The profile is `username`, `fullName`, `mobile`, `email`, `dateOfBirth`, `accountState` and `version`; every `PUT` carries the full name, email, mobile, date of birth and version. Real native keyboard and focus behavior is covered by the browser acceptance spec.

## Observable coverage

- Initial GET loading, an unchanged profile's disabled Save, no `Verified` text and no dialog; a normalized save response becomes the next field/version baseline, disables Save and focuses the success notice.
- A held save excludes duplicate saves, disables every editable field and shows the disabled “Saving…” button. A failed GET and a stale save offer Reload, which replaces fields and advances the version used by a later save.
- Invalid full name, mobile (ten digits) and date of birth (before 1900 or in the future) produce linked, focused field errors without sending `PUT`. The first of two invalid fields (an invalid email before the date of birth) is focused only after `aria-describedby` is set, and Full name has `maxLength` 100. With the machine's zone fixed to UTC and the clock just past midnight in Dhaka, Dhaka's date is accepted as a date of birth and the next day is refused.
- A signed-out visitor is sent to `/sign-in`; no profile request is sent and nothing renders.
- An `ACCOUNT_CLOSING` refusal focuses the closing warning and disables every input and Save; a loaded closing account keeps the current mobile visible but read-only, disables every control and does not move focus.
- Session transitions discard old profile/draft data (nothing shows while the logout is in flight) even when the new GET fails, and drop an old save completion even if sign-in reuses the same user object.
- **Current password:** it appears only when the normalized email or the trimmed mobile differs from the saved value (clearing the email counts), disappears when reverted, and is required before any `PUT` (blank input is refused with a linked error). It is sent verbatim; `CURRENT_PASSWORD_INVALID` clears and marks the field and focuses it without an alert or the server's message, keeping the draft; it is also cleared after a save and `DUPLICATE_USER`.
- **Mobile change:** the mobile is a `tel` field; a new mobile, typed in Bengali digits, is shown and sent in Latin ones with the current password in the same `PUT`; `DUPLICATE_USER` keeps the mobile draft and shows a focused bounded alert without the server's message or a Reload button; `INVALID_REQUEST` does the same with its own text.
