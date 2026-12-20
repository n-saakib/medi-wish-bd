# `src/account/ProfileForm.tsx`

Source: [`src/account/ProfileForm.tsx`](../../../src/account/ProfileForm.tsx)

## Purpose and behavior

`ProfileForm()` renders the guarded `/account/profile` card from the account profile design. It loads the caller's profile through the session client, shows Username as text, and edits Full name, Mobile (`#profile-mobile`), Email and Date of birth; the Email and Date of birth labels explicitly include `(optional)`. The form validates its editable fields before sending a save with the loaded version: full name of at most 100 characters, a valid mobile (`mobileInvalid`), a valid email when given and a date of birth between 1900-01-01 and today in Asia/Dhaka. A successful response becomes the new baseline, and a mobile change applies immediately. Save focuses the success status.

**Current password.** When the trimmed mobile or the trimmed, lower-cased email differs from the saved value, a Current password field appears. A blank value is refused locally with `errors.currentPasswordInvalid`; the password is sent verbatim only for such changes and cleared whenever the save settles. `CURRENT_PASSWORD_INVALID` from the API becomes a focused field error on it.

**Errors.** Other failures show one focused danger alert with the `errors` copy that [`errorMessageKey`](../lib/api.ts.md) picks, for example `TOO_MANY_ATTEMPTS`, `DUPLICATE_USER` and `INVALID_REQUEST`. `STALE_UPDATE` also offers Reload, which moves focus to the Profile heading because the button disappears. An `ACCOUNT_CLOSING` refusal marks the profile as closing and disables edits.

Only one profile request runs at a time. Save disables the editable fields and the save button. Each answer is applied only while this form is mounted and the same session generation is current. The generation changes on authentication transitions but stays stable across access-token refresh.

## Verification and design deviations

[`tests/ProfileForm.test.tsx`](../../tests/ProfileForm.test.tsx.md) checks draft preservation, the current-password field for mobile and email changes, stale recovery, one in-flight save, closure disabling every editable input and dropping an answer after a session change. Ticket 11 browser tests cover the journey and accessibility. The accepted flow adds Date of birth and omits the design's password link and fixed `+880` prefix.

The exported ProfileForm guards the session and mounts a ProfileEditor keyed by generation. Changing or ending a session destroys every profile, draft and request marker; a failed new-session read cannot reveal retained fields from the previous User.

Focus and announcements: Full name has `maxLength` 100, the same `fullNameMaxLength` limit the validation uses. A refused save focuses the first invalid field, in page order, from an effect that runs after its error is linked and once the field is enabled. A save or load error alert (including the stale-update message) takes focus when shown. A save refused because the account is closing focuses the “Your account is closing.” warning; a page that loads an already-closing account does not move focus.

## Ticket 65

The mobile is a typed numeric field (`digitHandlers`); validation, the changed-contact check and the saved request read `latinDigits(mobile)`. The current password is never altered.
