# Ticket 65 E2E development contract

Make Bangla the default language across the application, branch `ticket-65-bangla-default` cut from `dev` at `e2cb50d4`. The tests were written first (T1, T2) and the implementation followed (T2–T5); the results below are for revision `9285ec8b`. Release 1 is COD only. Merge, push and deployment are separate.

## Accepted behavior

- **First visit is Bangla** for guests and every role (Customer, DeliveryPerson, Moderator, Admin), whatever `Accept-Language` says. `<html lang>`, `document.title` and the meta description follow the active catalog. One cookie, `NEXT_LOCALE` (`bn` or `en`), stores the choice; there is no locale in the URL, no per-account preference and no schema change.
- **One switch** in the header of every layout (store, account, delivery, staff, admin, sign-in): a single button that shows the other language (`English` while in Bangla, `বাংলা` while in English). The choice survives reload, navigation, sign-in and sign-out.
- **Catalogs.** `messages/bn.json` has exactly the keys and ICU arguments of `en.json`; a missing Bangla key is a test failure and never shows English. Frontend resolution: cookie, then `MEDI_WISH_DEFAULT_LOCALE` (only `en` or `bn`), then `bn`.
- **API errors.** `message` is Bangla by default (`app.i18n.default-locale = bn`) and English for `Accept-Language: en`; `code`, the envelope and `X-Request-ID` do not change. Customer SMS, Order and Refund emails, the guest-password email and operator alerts stay English.
- **Numbers and dates.** Display-only numbers use Bengali digits with lakh grouping, dates read `২৭ সেপ্টেম্বর ২০২৬, ৫:০০ PM`, money `৳১,০৪,০০০.০০`, all in Asia/Dhaka and BDT. Typed numeric fields (mobile, Tracking Number, quantity, money amounts) accept Bengali digits and send Latin ones; passwords, recovery codes, usernames, emails and search text are never altered. Stored values, API contracts, CSV/XLSX headers and file names stay Latin and English.
- **Fonts.** No web font: Bengali-capable system fonts under `:root:lang(bn)`.

The tests pin English everywhere that is not about the language (`MEDI_WISH_DEFAULT_LOCALE=en` for the frontend sites, `MEDI_WISH_TEST_API_LOCALE` and `APP_I18N_DEFAULT_LOCALE=en` for the test API). Bangla is requested explicitly by the `NEXT_LOCALE=bn` cookie or by the unpinned site started by the specs.

## Coverage by acceptance

| Contract | Executable targets |
| --- | --- |
| AC1 first visit Bangla for every actor; one switch; the choice persists | E2E-65-01, 03; U-F1, U-F2, U-F8; S-65-01, 02 |
| AC2 every key translated, no raw key or English leak | U-F3, U-F4, U-F5, U-F9, U-F10; E2E-65-02; A-65-04 |
| AC3 API `message` Bangla by default, English on request; notifications unchanged | N-65-01; backend U-B1–U-B7 and IT-65-01–04 (see the [backend index](../../backend/docs/index.md)) |
| AC4 Bengali digits, dates and money; typed numeric fields | U-F6, U-F12, U-F13; E2E-65-08; A-65-02, A-65-03; R-65-07, R-65-08 |
| AC5 per-string Google Translate cross-check | recorded in the ticket evidence (`65.T3-translation-check*.md`); not an automated test |
| AC6 existing suites pass, with explicit pins | R-65-01, R-65-02 (pin guard), R-65-03 (no cache leak), R-65-04 (exports) |
| AC7 full behavior through the browser and real API | E2E-65-04 (guest COD), 05 (Customer), 06 (staff and delivery), 07 (failure in Bangla) |
| AC8 unit, integration, regression, sanity and nonfunctional checks | this table and the verification below |
| Security and privacy | SEC-65-01 (hostile cookie), SEC-65-03 (switch cannot redirect) |
| Page weight and third parties | P-65-01, P-65-02 |

Files:

- Browser specs: [`banglaDefault.spec.ts`](tests/browser/banglaDefault.spec.ts.md) (E2E-65-01, 03), [`banglaSweep.spec.ts`](tests/browser/banglaSweep.spec.ts.md) (E2E-65-02, A-65-04), [`banglaJourney.spec.ts`](tests/browser/banglaJourney.spec.ts.md) (E2E-65-04–07), [`banglaDigits.spec.ts`](tests/browser/banglaDigits.spec.ts.md) (E2E-65-08), [`banglaRegression.spec.ts`](tests/browser/banglaRegression.spec.ts.md) (R-65-02–04), [`banglaSecurity.spec.ts`](tests/browser/banglaSecurity.spec.ts.md) (SEC-65-01, 03), [`banglaA11y.spec.ts`](tests/browser/banglaA11y.spec.ts.md) (A-65-01–03, P-65-01, 02) and [`banglaSanity.spec.ts`](tests/browser/banglaSanity.spec.ts.md) (S-65-01, 02).
- Browser helpers: [`banglaRoutes.ts`](tests/browser/banglaRoutes.ts.md) (the route table of the sweep), [`banglaJourneySupport.ts`](tests/browser/banglaJourneySupport.ts.md), [`localeSupport.ts`](tests/browser/localeSupport.ts.md), [`bengaliDigitsSupport.ts`](tests/browser/bengaliDigitsSupport.ts.md), [`storefrontServer.ts`](tests/browser/storefrontServer.ts.md) and [`testApi.ts`](tests/browser/testApi.ts.md).
- Unit tests (Vitest): [`locale`](tests/locale.test.ts.md), [`i18nRequest`](tests/i18nRequest.test.ts.md), [`LanguageSwitch`](tests/LanguageSwitch.test.tsx.md), [`digits`](tests/digits.test.ts.md), [`digitInputs`](tests/digitInputs.test.tsx.md), [`dateTime`](tests/dateTime.test.ts.md), [`catalog`](tests/catalog.test.ts.md), [`reports`](tests/reports.test.ts.md), [`localeCallSites`](tests/localeCallSites.test.ts.md), [`localeSupport`](tests/localeSupport.test.ts.md), [`localePins`](tests/localePins.test.ts.md), [`messagesParity`](tests/messagesParity.test.ts.md) with [`messageCatalogs`](tests/messageCatalogs.ts.md) and the [numeric-argument fixture](tests/fixtures/messageNumericArguments.json.md), [`missingMessage`](tests/missingMessage.test.tsx.md), [`metadata`](tests/metadata.test.ts.md), [`sweepRoutes`](tests/sweepRoutes.test.ts.md) and [`testApi`](tests/testApi.test.ts.md).
- Node/API integration: [`locale.integration.test.ts`](tests/locale.integration.test.ts.md) (N-65-01).
- Earlier specs edited in place: the six cases that expected Bengali digits to be refused (`checkoutPages`, `addresses`, `addressesApi`, `profileApi`, `catalogApi`) now expect them accepted and stored Latin; see their pages and the [index](index.md#ticket-65-bangla-default-test-first-tests).

Tags: `@t65` plus one of `@t65-T5`, `@t65-T6`, `@t65-T7`, and `@regression`, `@security`, `@a11y` or `@smoke` where listed; `@t65-sanity` marks the post-merge sanity cases; `@t65-bn-default` marks the cases that start the unpinned (production-default) site. Case ids start every title. Every new test checks something that holds only once the feature exists (Bangla copy, `lang="bn"`, a Bangla `message`), so a missing feature cannot pass.

## Implementation pages

The production code and its mirrors are listed in the [index](index.md): [`locale.ts`](src/i18n/locale.ts.md), [`request.ts`](src/i18n/request.ts.md), [`LanguageSwitch.tsx`](src/shell/LanguageSwitch.tsx.md), [`digits.ts`](src/lib/digits.ts.md), [`dateTime.ts`](src/lib/dateTime.ts.md), [`bn.json`](messages/bn.json.md), [`globals.css`](src/app/globals.css.md) and the pages that moved text into the catalogs. The backend side (`messages_bn.properties`, `ApiErrors`, `I18nProperties`, `BengaliDigits`) is under Ticket 65 in the [backend index](../../backend/docs/index.md).

## Development gates

From the worktree, with tools activated, the 55433 UTF-8 test cluster and ports `18115`/`3115` free (check first; never stop another session's process). `npm run verify` and a browser run both build into `.next`; never run them at the same time.

```powershell
cd frontend
npm run lint; npm run typecheck
npx vitest run --project unit
npx vitest run --project integration --no-file-parallelism
npx playwright test --grep "@t65" --project chrome   # then --project edge
npm run probe
cd ..\backend
.\mvnw.cmd -o test
.\mvnw.cmd -o test "-Duser.language=bn" "-Duser.country=BD" "-Dtest=ApiErrorsTest,I18nPropertiesTest,MessagesBundleParityTest,BengaliDigitsTest,OrderMessagesTest,GuestPasswordEmailServiceTest,AlertMessagesTest"
```

The Node/API case N-65-01 needs `MEDI_WISH_TEST_API_LOCALE=bn` (the packaged `bn` default is covered by the backend unit U-B7). Run the integration project with `--no-file-parallelism`: the files share one database schema.

## Verification

2026-12-20, revision `9285ec8b` (clean tree):

| Check | Result |
| --- | --- |
| Backend `.\mvnw.cmd -o test` | 2,592 tests, 0 failures |
| Backend message tests with `-Duser.language=bn -Duser.country=BD` (R-65-06) | 815 passed |
| Backend integration tests on cluster 55433 | 67 passed |
| `tsc` and lint | clean |
| Vitest `unit` | 161 files, 4,981 tests, 0 failures |
| Vitest `integration` with `--no-file-parallelism` | 89 passed, 6 skipped. A parallel run showed 6 failures from the shared schema, not from the locale |
| Playwright, Chrome: the 54 new Bangla tests | passed |
| Playwright, Edge: the same 54 tests | passed |
| Playwright, Chrome: the intentionally inverted specs and a 91-spec English regression sample (pinned `MEDI_WISH_DEFAULT_LOCALE=en`) | passed |
| N-65-01 with `MEDI_WISH_TEST_API_LOCALE=bn` | 4 of 4 passed |
| `npm run probe` | liveness and readiness up |

Not run: `npm run build`, the full `.\mvnw.cmd verify`, and Edge for the inverted specs and the regression sample. Evidence files are in the ticket folder's `evidence/` (git-ignored); the first focused browser and unit runs are `65.T5-focused-run-browser.md` and `65.T5-focused-run-unit.md`.

## Remaining obligations

- Run the full cumulative suites on the merged revision: `npm run build`, the full `mvnw verify`, the full Playwright suite on Chrome and Edge, and the `@t65-sanity` cases on `dev`.
- The visual walkthrough (A-65-05), the P-65-03 route-table comparison and the T8 demonstration are manual, in the in-app browser, and are recorded in the ticket evidence.
- A native-speaker review of the Bangla copy is listed in the ticket's deferred work (Ticket 60). Bangla SMS and email are a later release. Two native validation bubbles (`SignInForm` empty fields, `DispatchSection` no delivery person) follow the browser's language and are not asserted.
