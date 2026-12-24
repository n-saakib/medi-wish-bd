# `tests/browser/support.ts`

Source: [`../../../tests/browser/support.ts`](../../../tests/browser/support.ts)

## Purpose

These are the shared browser-spec helpers; this file is not a spec.

- `syntheticCustomer(username?)` returns a unique synthetic Customer:
  - username `journey.<hex>`, or `username` when a test needs a searchable pattern (it must stay within `[a-z0-9._]{3,50}`);
  - an 11-digit mobile starting `017`;
  - an `example.test` email;
  - a random 26-character password, within the 6–30 rule.
- `register(page, customer)` installs `readAnswerCopies` as `signIn` does, fills and submits `/register` and waits for `/account`; registration signs the Customer in.
- `unauthorizedLine(path)` is the console line Chromium writes for a request the API answered with 401.
- `watchPage(page, apart?)` records two things:
  - console errors, as `path text`;
  - responses, as `status METHOD path`: every API response except CORS preflights, plus any other response with status 400 or higher.

  `expectSeen(expected)` polls until exactly the expected entries were recorded, then clears them. Each step therefore asserts its own complete console and network outcome.

  Responses whose path satisfies `apart` are kept in a separate list and compared with `expected.apart` (none when omitted). Ticket 24 uses it for the account-cart read, which runs beside the profile request, so its position among the other responses is not fixed.
- `signIn(page, identifier, password)` fills and submits `/sign-in`; the caller checks where the session lands. It first installs `readAnswerCopies` ([`bodyReads.ts`](bodyReads.ts.md)), so a recorder that starts after sign-in can read every answer.

## Staff helpers (shared with Ticket 08)

Staff sign in with the password alone; the staff role, catalog, discount and profile specs share these helpers.

- `registerThroughApi(request, customer?)` registers through `POST /api/auth/register` (expects `201`) and returns the Customer; registration through the API opens no session.
- `registeredAdmin(page)` registers through the API and grants ADMIN with [`grantRole`](testApi.ts.md), without signing in.
- `signInStaff(page, member)` signs in with the password and waits for `/staff` and its `Staff access verified` heading.
- `signedInModerator(page)`, `signedInAdmin(page)` and `signedInSuperAdmin(page)` register a User, grant MODERATOR, grant ADMIN, or make them the run's Super Admin with [`makeSuperAdmin`](testApi.ts.md), then `signInStaff`. Each returns the `Customer`, with `page` on `/staff`. `signedInSuperAdmin` moves the run's single Super Admin to the new User.
