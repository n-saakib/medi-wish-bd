# `tests/guestPasswordSupport.test.ts`

Source: [`../../tests/guestPasswordSupport.test.ts`](../../tests/guestPasswordSupport.test.ts)

Unit checks of [`tests/browser/guestPasswordSupport.ts`](browser/guestPasswordSupport.ts.md) (Ticket 45), run in the `unit` project with `node:child_process` mocked. They prove the helpers tell a once-only, six-key, correctly nulled answer from a leak or a drift:

- **Contract.** The route is named by Order id only, the answer keys are sorted, and the UI strings are exact.
- **Body.** `regenerateBody` builds a valid body with a fresh lower-case UUID each time and lets overrides replace any key; `withoutKey` leaves the original untouched.
- **Answer.** `expectRegenerated` accepts a fresh verified answer (returning the password) and a replay or not-verified answer only with a null password, refuses drift in keys, ids, times, versions, flags and the password, and never prints the password.
- **Errors.** `expectRegenerationError` accepts the bounded envelope for each code and refuses a wrong status, code, message, request id, cache header, extra key or echoed value.
- **Detail.** `expectGuestAccess` returns the version or `null` and refuses missing keys, extra keys, bad versions and the wrong kind.
- **Requests and SQL.** The matcher takes only `POST` on the command path of the API origin; `expectSentCommand` checks the five keys; the audit reader returns counts, versions and booleans, never the note, and takes only a lower-case id; the credential fingerprint refuses an empty answer.

17 tests; run with `npx vitest run --project unit tests/guestPasswordSupport.test.ts` with `TEST_DB_HOST` and `TEST_DB_PORT` set as in [`ticket-45-e2e.md`](../ticket-45-e2e.md).
