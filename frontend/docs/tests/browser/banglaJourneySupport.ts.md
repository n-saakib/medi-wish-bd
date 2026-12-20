# `tests/browser/banglaJourneySupport.ts`

Source: [`../../../tests/browser/banglaJourneySupport.ts`](../../../tests/browser/banglaJourneySupport.ts)

Ticket 65 helpers shared by the Bangla [sanity](banglaSanity.spec.ts.md), [default](banglaDefault.spec.ts.md), [sweep](banglaSweep.spec.ts.md) and [journey](banglaJourney.spec.ts.md) specs. Not a spec. Every locator is built from `banglaCopy`, never from a Bangla literal.

- **Switch and sign-in:** `languageSwitch(page, shownIn)` finds the one `role=button` named by the other language; `signInBangla` and `signInBanglaAndLand` use the Bangla labels; `expectBanglaPage` checks `lang="bn"`, a title that is the brand or `<page title> · <brand>` (the layout template), and Bengali script in the page text (the brand is the same in both catalogs, so the title alone cannot prove Bangla).
- **Shopping:** `searchBangla`, `openResultBangla`, `addToCartBangla(page, count)` (waits for hydration), `cartLink`, `cartHeading`, `cartLine`, `lookUpGuestOrder`.
- **Amounts and digits:** `shownAmounts` and `amountAfterLabel` read `৳` amounts through the digit map to Latin strings; `digitProblem` reports Latin digits (outside Tracking Numbers, passwords, mobiles, UUIDs, `YYYY-MM-DD`, given literals and Latin-script data values such as `Napa 500` or `journey.9f3a1c`) or a mix; `filled` fills `{name}` arguments; `hasBengali`.
- **Accessibility tree:** `snapshotControls` lists the named roles of an `ariaSnapshot` with their names.
- **Notifications:** `notificationTemplate(key)` turns a `backend/src/main/resources/messages.properties` template into a regular expression; `capturedFor(trackingNumber)` polls the capture directory for messages that mention a Tracking Number.

First focused browser run (2026-12-20): `expectBanglaPage` polls for Bengali script (a staff page shows only the header until its session is restored); `snapshotControls` matches whole role names (`radiogroup` and `table` are not `radio` and `tab`); `digitProblem` also treats a Latin run that starts with a number (`1 piece`, `7b291482 snapshot`) and a staff-list mobile (`+880 1711-000000`) as data that keeps Latin digits.
