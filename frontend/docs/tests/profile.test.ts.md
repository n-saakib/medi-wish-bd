# `tests/profile.test.ts`

Source: [`tests/profile.test.ts`](../../tests/profile.test.ts)

Five cases check the profile client over an injected `authenticatedFetch`. `loadProfile` and `saveProfile` use only `GET` and `PUT /api/user/me/profile`; the save body is exactly full name, email, mobile, date of birth and version, plus a verbatim `currentPassword` when one is supplied (as for a new mobile). `projectProfile` keeps only the documented fields (dropping any extra fields such as old verification flags), rejects an empty mobile, invalid versions, unknown account states and impossible dates while accepting leap day. `STALE_UPDATE`, `DUPLICATE_USER`, `CURRENT_PASSWORD_INVALID` and `TOO_MANY_ATTEMPTS` failures retain only bounded code and status instead of server text.

Ticket 47: a profile with `accountState: 'CLOSED'` is rejected by `projectProfile`, as an unknown state.
