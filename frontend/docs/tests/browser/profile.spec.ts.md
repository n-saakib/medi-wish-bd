# `tests/browser/profile.spec.ts`

Source: [`../../../tests/browser/profile.spec.ts`](../../../tests/browser/profile.spec.ts)

## Purpose

Ticket 11's browser acceptance of the profile page (`/account/profile`), against the real frontend build and test API. Tagged `@t11` and `@t11-T5`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-11-33 (also 46, 47), `@smoke` | both | Edit profile link; registered values, no status chips, no password field; a future date of birth refused with nothing sent; normalized values saved (exact `PUT` keys) and kept after reload; a taken mobile refused then a free one saved with the password; `/account` shows them and the new email signs in. The tracked values stay out of the API log, console, storage, URLs and history. |
| E2E-11-41 (also 37, 39) | Chrome | Tomorrow's date, a missing password, a wrong password and a taken mobile are each refused on the form and save nothing; the password field follows the mobile edit; the right password then saves. |
| E2E-11-44, 45 | both | 375 px (44) and 1280 px (45): layout, keyboard order, labels and focus rings, also with the password field shown. |

## Data and limits

- Users are synthetic and made through the page or `page.request`, which opens no session when registering.
- Helpers and fixed strings are in [`profileSupport.ts`](profileSupport.ts.md). Cases using dates wait out Dhaka midnight.
- Dhaka date-of-birth acceptance when the local date is earlier is a component test in `tests/ProfileForm.test.tsx`.
