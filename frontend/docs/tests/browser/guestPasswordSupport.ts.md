# `tests/browser/guestPasswordSupport.ts`

Source: [`../../../tests/browser/guestPasswordSupport.ts`](../../../tests/browser/guestPasswordSupport.ts)

Shared helpers of the Ticket 45 guest password regeneration specs ([`ticket-45-e2e.md`](../../ticket-45-e2e.md)); not a spec. It is independent of production code, so a contract drift fails here, and builds on `staffOrdersSupport.ts`, `guestTrackingSupport.ts`, `apiSession.ts` and `testApi.ts`.

- **Contract:** `guestPasswordRoutes` (the command by Order UUID, the staff detail page), the sorted answer keys, `guestPasswordCopy` (the dialog, notices and validation strings), `regenerationErrors` and `maxNoteLength` (500).
- **Checks (pure):** `expectRegenerated` (exact keys, lower-case UUID, instant, version, and a password only in a fresh `VERIFIED` answer, compared as a boolean), `expectRegenerationResponse` and `expectRegenerationError` (the bounded envelope; no echoed value), `expectGuestAccess` (`{credentialVersion}` for a guest Order, `null` for an account Order) and `expectSentCommand` (five keys, a lower-case command id).
- **API:** `guestPasswordApi(session)` (`regenerate`, `raw`), `regenerateBody`, `withoutKey`, `commandAs`, `regenerateFresh`, `sendRaw`, `guestLookupStatus` and `syntheticNote`.
- **Database:** `regenerationAudit(orderId, secrets)` (row count, versions, outcome, methods and whether any secret appears in the stored row, as booleans), `auditRowsOfCommand` and `userCredentialFingerprint`. Every reader checks the id shape and the run schema before `psql` and returns counts and booleans, never the note.
- **Requests and pages:** `isRegenerateRequest` and `regenerateResponseWhere` (matchers for `holdNext` and `loseFirstResponse`), `placeRegenerationOrder` (one guest Order on a fresh mobile) and `guestPasswordUi(page)`, the page object of the section and its dialog (open, fill, submit, secret panel, Copy, Done, errors); `regenerateInPage` drives the whole flow. `anyPassword(scope)` finds password-shaped text in a scope; no upper-case letter, digit or hyphen may touch the match, because an element's text joins its children without a space and two adjacent Tracking Numbers would otherwise read as a password.

Unit checks: [`tests/guestPasswordSupport.test.ts`](../guestPasswordSupport.test.ts.md).
