# `tests/ProfileForm.test.tsx`

Source: [`tests/ProfileForm.test.tsx`](../../tests/ProfileForm.test.tsx)

## Purpose

Mounted tests exercise the public `ProfileForm` with an injected session source (restoring the shared `restoredCustomer`) and deferred API answers. The profile is `username`, `fullName`, `mobile`, `email`, `dateOfBirth`, `accountState` and `version`; every `PUT` carries the full name, email, mobile, date of birth and version. Real native keyboard and focus behavior is covered by the browser acceptance spec.

## Observable coverage

- Initial GET loading, an unchanged profile's disabled Save, no `Verified` text and no dialog; a normalized save response becomes the next field/version baseline, disables Save and focuses the success notice.
- A held save excludes duplicate saves and disables the editable fields, mobile included. Duplicate-user and `INVALID_REQUEST` save failures show bounded translated copy while retaining the draft; failed GET and stale save offer Reload, which replaces fields and advances the version used by a later save.
- Invalid full name (including a 102-unit name that would collapse to `A B`), email, mobile (ten digits or empty) and date of birth produce linked, focused field errors without sending `PUT`. The first of two invalid fields (email before date of birth) is focused only after `aria-describedby` is set, and Full name has `maxLength` 100.
- An `ACCOUNT_CLOSING` refusal focuses the closing warning and disables every input and Save; a loaded closing account keeps the current mobile visible but read-only, disables every control and does not move focus.
- Session transitions discard old profile/draft data even when the new GET fails, and drop an old save completion even if sign-in reuses the same user object.
- **Current password:** it appears only when the normalized email or the trimmed mobile differs from the saved value (clearing the email counts), disappears when reverted, and is required before any `PUT` (blank input is refused with a linked error). It is sent verbatim; `CURRENT_PASSWORD_INVALID` clears and marks the field and focuses it without an alert; it is also cleared after a save, `STALE_UPDATE`, `DUPLICATE_USER` and `TOO_MANY_ATTEMPTS`.
- **Mobile change:** the mobile is a `tel` field; a new mobile is saved with the current password in the same `PUT` and shown at once; a wrong password keeps the new mobile; `DUPLICATE_USER`, `STALE_UPDATE` (with Reload) and `TOO_MANY_ATTEMPTS` keep the mobile draft and show a focused bounded alert.

The suite has 20 test declarations (some parameterized with `it.each`).
