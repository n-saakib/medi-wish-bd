# Frontend documentation

This directory mirrors the checked-in frontend source and build files. Each page documents the corresponding file’s responsibility, exported behavior, design reason, practical use, and verification path. The source remains authoritative; update the matching page in the same change whenever a documented file changes.

[Tickets 12, 15 and 16 integration evidence](integration-12-15-16.md) records gate-specific source revisions, 948 frontend unit tests, 1,062 cumulative browser cases, 14 separate smoke cases, earlier failed attempts and completed resource cleanup.

[Ticket 05 E2E review evidence](ticket-05-e2e-review.md) records sectioned review and validation rounds, including the additional rounds requested on 2026-10-18, corrections to layout, privacy and PostgreSQL fixture routing, rejected findings and the boundary between test-code verification and pending product acceptance.

## Current frontend flow

Next.js loads `src/app/layout.tsx` as the document shell. It mounts the `next-intl` provider and one `SessionProvider` around three route groups that add no URL segment: `(store)` renders the store header (with the search box) above the home page (`/`), the category directory (`/categories`), Category pages (`/categories/[categoryId]`), Product details (`/products/[productId]`), the Ticket 19 search results page (`/search`), the Ticket 23 cart (`/cart`), the Ticket 25 checkout (`/checkout`), the account page (`/account`), the profile editor (`/account/profile`), the saved-address book (`/account/addresses`) the Ticket 33 Order history (`/account/orders`, `/account/orders/[orderId]`) and the Ticket 30 guest Order tracking (`/track`, `/track/order`), `(auth)` renders a reduced header above the sign-in (`/sign-in`), registration (`/register`) and Ticket 07 support-assisted recovery (`/recover-access`) pages, and `(staff)` renders the staff header above `/staff`, `/admin/users`, `/admin/users/[userId]` and the Ticket 14 `/staff/products`, `/staff/products/new`, `/staff/products/[productId]`, `/staff/categories` and `/staff/discounts` pages, and the Ticket 21 `/staff/products/import` page. `src/i18n/request.ts` supplies the English messages. Feature code is grouped by feature: `src/auth/` (session provider, redirect rules, sign-in, registration and recovery forms, sign-out notice), `src/account/` (account summary, profile editor and saved-address book), `src/cart/` (the Ticket 23 guest cart store, the Ticket 24 account cart store, its sync and merge notice, card and Product page controls, header link and `/cart` view), `src/checkout/` (the Ticket 25 checkout view, Order placed view, Delivery Fee hook and placement retry memory), `src/orders/` (the Ticket 33 Order history and Order details, and the Ticket 30 guest tracking form and tracked view), `src/staff/` (staff landing), `src/admin/` (role assignment, read-only Admin profile search/detail, and the Account recovery card and check dialog), `src/catalog/` (Products table, Product editor, image management and pricing, Categories manager and Admin Discounts) and `src/shell/` (headers, logo, icons, alerts, pager focus). `src/lib/api.ts` is the shared HTTP boundary (request defaults, 10-second timeout, bounded `ApiError`) under `src/lib/session.ts`, `src/lib/user.ts`, `src/lib/staff.ts`, `src/lib/adminUsers.ts`, `src/lib/adminProfiles.ts`, `src/lib/profile.ts`, `src/lib/accountRecovery.ts` and `src/lib/catalog.ts`. `src/lib/health.ts` is the small API health boundary used by the unit tests, the real-backend integration test, and `tools/health-probe.ts`; a controlled-fixture integration test exercises the CLI process and exit-code contract.

The public store routes render at request time through `connection()` and anonymous catalog reads; auth and staff entry shells are statically generated, while UUID detail routes are dynamic. User data and authorization still resolve through the API in the browser. The access token stays memory-only in `src/lib/session.ts` and the refresh credential is an HttpOnly cookie on the API origin, so the signed-in state is known only in the browser: the provider restores the session once per page load, and `sessionRedirect` holds every redirect until that restore finishes. A refresh `204` means no session and a `401` an expired one, which the sign-in page announces. `/account` sends signed-out visitors to `/sign-in`, but to `/` right after a sign-out, and stays put while sign-out is pending; `/sign-in` and `/register` send a signed-in user to `/staff` when the session has staff access and to `/account` otherwise. Staff access follows the `role` in each sign-in and restore session (`MODERATOR` or `ADMIN` is staff; `CUSTOMER` or `DELIVERY_PERSON` is not), and a session without a known role fails with `INVALID_RESPONSE`. The staff pages send Customer sessions to `/account` and signed-out visitors to `/sign-in`; `/account` also admits a staff session. The store header shows no account link until the restore finishes, then either `Sign in` or the username.

Sign-in and registration keep credentials out of URLs and show bounded error copy; account and staff pages continue through the shared session provider. The staff catalog pages load only for a staff session and use authenticated requests. Admin and Moderator may manage catalog fields and categories; only Admin sees editable Product pricing. The Products page filters and pages summaries with right-aligned numeric money columns and exports every Product matching the applied filters as one CSV or Excel file (Ticket 22); both list pagers use actual returned rows and provide truthful empty-page states with Previous navigation; the editor separates catalog and pricing commands, disables both forms during either save to protect submitted drafts, keeps existing inactive category assignments, handles stale versions and shows change history. The Categories page manages names and active status inline, guards its editor during saves, and replaces outdated rows and paging with loading while the post-save page reloads. Unset amounts use “Not set”; filter and history copy distinguish price requirements and review-flag direction. Catalog grids shrink around maximum-length category options, and table headings anchor their accessible hidden labels so tables scroll within the card at 375 px. The Admin Discounts page manages Product and Category discounts, while Product lists and editors show the server-selected greatest saving and derived history. Each page's mirror describes its behavior and design details.

The session client keeps the access token in memory, refuses off-origin Bearer requests, refreshes and retries one `401`, and serializes cookie mutations. Every API call has a 10-second bound. Staff sign in with a password only and land on `/staff`. Catalog responses project each field and validate required values by history action before rendering, keeping money as decimal strings; a 256 KiB success-body bound accommodates the largest permitted page while error bodies keep the normal 16 KiB bound. Since Ticket 25 a guest or signed-in User places one Cash on Delivery Order from `/checkout`; Since Ticket 33 a signed-in User reads their own Order history and Order details; guest tracking is outside this slice. The Ticket 23 guest cart lives only in the browser tab and reads its prices from an anonymous quote, and since Ticket 24 a signed-in Customer uses the account cart on the API, into which the tab's guest cart is merged once at sign-in. Emailed codes, password reset, email verification and the staff authenticator are not in the first release.

`/account/profile` uses the same account guard and loads the caller-owned seven-field profile through `src/lib/profile.ts`. It saves Full name, Email, Mobile, Date of birth and the loaded version, plus the current password, which the form asks for only when the normalized email or the trimmed mobile changes; a mobile change applies immediately. Wrong passwords mark the password field, duplicate and rate-limit errors use bounded alerts, stale saves offer Reload, and closure makes every command read-only. A reducer-owned session generation hides old profile data and ignores late answers from earlier sessions. Email and Date of birth labels explicitly show `(optional)`. Registration uses the accepted username 3–20, mobile 11 and email 254-character input bounds; existing profiles remain readable under the wider legacy response bounds.

## Architecture maps

| Map | Documentation |
| --- | --- |
| Frontend code architecture | [`code-architecture.md`](code-architecture.md) |
| Continuous integration and its acceptance checks, shared with the backend | [`backend/docs/ci.md`](../../backend/docs/ci.md) |

## Source mirror

| Project file | Documentation |
| --- | --- |
| [`src/app/globals.css`](../src/app/globals.css) | [`src/app/globals.css.md`](src/app/globals.css.md) — design tokens and components, including saved-address buttons with 44 px targets |
| [`src/app/layout.tsx`](../src/app/layout.tsx) | [`src/app/layout.tsx.md`](src/app/layout.tsx.md) |
| [`src/app/icon.svg`](../src/app/icon.svg) | [`src/app/icon.svg.md`](src/app/icon.svg.md) — site icon (the logo mark) |
| [`src/app/(store)/layout.tsx`](../src/app/(store)/layout.tsx) | [`src/app/(store)/layout.tsx.md`](src/app/(store)/layout.tsx.md) |
| [`src/app/(store)/page.tsx`](../src/app/(store)/page.tsx) | [`src/app/(store)/page.tsx.md`](src/app/(store)/page.tsx.md) |
| [`src/app/(store)/account/page.tsx`](../src/app/(store)/account/page.tsx) | [`src/app/(store)/account/page.tsx.md`](src/app/(store)/account/page.tsx.md) |
| [`src/app/(auth)/layout.tsx`](../src/app/(auth)/layout.tsx) | [`src/app/(auth)/layout.tsx.md`](src/app/(auth)/layout.tsx.md) |
| [`src/app/(auth)/sign-in/page.tsx`](../src/app/(auth)/sign-in/page.tsx) | [`src/app/(auth)/sign-in/page.tsx.md`](src/app/(auth)/sign-in/page.tsx.md) |
| [`src/app/(auth)/register/page.tsx`](../src/app/(auth)/register/page.tsx) | [`src/app/(auth)/register/page.tsx.md`](src/app/(auth)/register/page.tsx.md) |
| [`src/app/(staff)/layout.tsx`](../src/app/(staff)/layout.tsx) | [`src/app/(staff)/layout.tsx.md`](src/app/(staff)/layout.tsx.md) |
| [`src/app/(staff)/staff/page.tsx`](../src/app/(staff)/staff/page.tsx) | [`src/app/(staff)/staff/page.tsx.md`](src/app/(staff)/staff/page.tsx.md) |
| [`src/app/(staff)/staff/products/page.tsx`](../src/app/(staff)/staff/products/page.tsx) | [`src/app/(staff)/staff/products/page.tsx.md`](src/app/(staff)/staff/products/page.tsx.md) |
| [`src/app/(staff)/staff/products/new/page.tsx`](../src/app/(staff)/staff/products/new/page.tsx) | [`src/app/(staff)/staff/products/new/page.tsx.md`](src/app/(staff)/staff/products/new/page.tsx.md) |
| [`src/app/(staff)/staff/products/import/page.tsx`](../src/app/(staff)/staff/products/import/page.tsx) | [`src/app/(staff)/staff/products/import/page.tsx.md`](src/app/(staff)/staff/products/import/page.tsx.md) — Ticket 21 Import page route |
| [`src/app/(staff)/staff/products/[productId]/page.tsx`](../src/app/(staff)/staff/products/[productId]/page.tsx) | [`src/app/(staff)/staff/products/[productId]/page.tsx.md`](src/app/(staff)/staff/products/[productId]/page.tsx.md) |
| [`src/app/(staff)/staff/products/[productId]/layout.tsx`](../src/app/(staff)/staff/products/[productId]/layout.tsx) | [`src/app/(staff)/staff/products/[productId]/layout.tsx.md`](src/app/(staff)/staff/products/[productId]/layout.tsx.md) |
| [`src/app/(staff)/staff/categories/page.tsx`](../src/app/(staff)/staff/categories/page.tsx) | [`src/app/(staff)/staff/categories/page.tsx.md`](src/app/(staff)/staff/categories/page.tsx.md) |
| [`src/catalog/ProductList.tsx`](../src/catalog/ProductList.tsx) | [`src/catalog/ProductList.tsx.md`](src/catalog/ProductList.tsx.md) |
| [`src/catalog/CatalogImport.tsx`](../src/catalog/CatalogImport.tsx) | [`src/catalog/CatalogImport.tsx.md`](src/catalog/CatalogImport.tsx.md) — Ticket 21 Import page: preview, problems, all-or-nothing import, retry with the same import id |
| [`src/catalog/ProductEditor.tsx`](../src/catalog/ProductEditor.tsx) | [`src/catalog/ProductEditor.tsx.md`](src/catalog/ProductEditor.tsx.md) — distinct catalog/pricing forms with validated error recovery and preserved catalog drafts |
| [`src/catalog/CategoryManager.tsx`](../src/catalog/CategoryManager.tsx) | [`src/catalog/CategoryManager.tsx.md`](src/catalog/CategoryManager.tsx.md) |
| [`src/auth/SessionProvider.tsx`](../src/auth/SessionProvider.tsx) | [`src/auth/SessionProvider.tsx.md`](src/auth/SessionProvider.tsx.md) |
| [`src/auth/sessionRedirect.ts`](../src/auth/sessionRedirect.ts) | [`src/auth/sessionRedirect.ts.md`](src/auth/sessionRedirect.ts.md) |
| [`src/auth/SignInForm.tsx`](../src/auth/SignInForm.tsx) | [`src/auth/SignInForm.tsx.md`](src/auth/SignInForm.tsx.md) |
| [`src/auth/RegistrationForm.tsx`](../src/auth/RegistrationForm.tsx) | [`src/auth/RegistrationForm.tsx.md`](src/auth/RegistrationForm.tsx.md) |
| [`src/auth/SignOutNotice.tsx`](../src/auth/SignOutNotice.tsx) | [`src/auth/SignOutNotice.tsx.md`](src/auth/SignOutNotice.tsx.md) |
| [`src/account/AccountSummary.tsx`](../src/account/AccountSummary.tsx) | [`src/account/AccountSummary.tsx.md`](src/account/AccountSummary.tsx.md) |
| [`src/staff/StaffHome.tsx`](../src/staff/StaffHome.tsx) | [`src/staff/StaffHome.tsx.md`](src/staff/StaffHome.tsx.md) |
| [`src/lib/catalog.ts`](../src/lib/catalog.ts) | [`src/lib/catalog.ts.md`](src/lib/catalog.ts.md) |
| [`src/shell/SiteHeader.tsx`](../src/shell/SiteHeader.tsx) | [`src/shell/SiteHeader.tsx.md`](src/shell/SiteHeader.tsx.md) |
| [`src/shell/AuthHeader.tsx`](../src/shell/AuthHeader.tsx) | [`src/shell/AuthHeader.tsx.md`](src/shell/AuthHeader.tsx.md) |
| [`src/shell/StaffHeader.tsx`](../src/shell/StaffHeader.tsx) | [`src/shell/StaffHeader.tsx.md`](src/shell/StaffHeader.tsx.md) |
| [`src/shell/FailedAttemptDialog.tsx`](../src/shell/FailedAttemptDialog.tsx) | [`src/shell/FailedAttemptDialog.tsx.md`](src/shell/FailedAttemptDialog.tsx.md) |
| [`src/lib/noteText.ts`](../src/lib/noteText.ts) | [`src/lib/noteText.ts.md`](src/lib/noteText.ts.md) |
| [`src/lib/orderStatus.ts`](../src/lib/orderStatus.ts) | [`src/lib/orderStatus.ts.md`](src/lib/orderStatus.ts.md) |
| [`src/shell/Logo.tsx`](../src/shell/Logo.tsx) | [`src/shell/Logo.tsx.md`](src/shell/Logo.tsx.md) |
| [`src/shell/Icon.tsx`](../src/shell/Icon.tsx) | [`src/shell/Icon.tsx.md`](src/shell/Icon.tsx.md) |
| [`src/shell/Alert.tsx`](../src/shell/Alert.tsx) | [`src/shell/Alert.tsx.md`](src/shell/Alert.tsx.md) |
| [`src/shell/usePagerFocus.ts`](../src/shell/usePagerFocus.ts) | [`src/shell/usePagerFocus.ts.md`](src/shell/usePagerFocus.ts.md) |
| [`src/i18n/request.ts`](../src/i18n/request.ts) | [`src/i18n/request.ts.md`](src/i18n/request.ts.md) |
| [`src/i18n/locale.ts`](../src/i18n/locale.ts) | [`src/i18n/locale.ts.md`](src/i18n/locale.ts.md) — Ticket 65 locales, cookie name and `resolveLocale` |
| [`src/lib/digits.ts`](../src/lib/digits.ts) | [`src/lib/digits.ts.md`](src/lib/digits.ts.md) — Ticket 65 `latinDigits` and the IME-safe `digitHandlers` |
| [`src/shell/LanguageSwitch.tsx`](../src/shell/LanguageSwitch.tsx) | [`src/shell/LanguageSwitch.tsx.md`](src/shell/LanguageSwitch.tsx.md) — Ticket 65 one-button language switch in the four headers |
| [`src/lib/health.ts`](../src/lib/health.ts) | [`src/lib/health.ts.md`](src/lib/health.ts.md) |
| [`src/lib/api.ts`](../src/lib/api.ts) | [`src/lib/api.ts.md`](src/lib/api.ts.md) |
| [`src/lib/catalogImport.ts`](../src/lib/catalogImport.ts) | [`src/lib/catalogImport.ts.md`](src/lib/catalogImport.ts.md) — Ticket 21 import pre-check, strict report projection and multipart client |
| [`src/lib/session.ts`](../src/lib/session.ts) | [`src/lib/session.ts.md`](src/lib/session.ts.md) |
| [`src/lib/user.ts`](../src/lib/user.ts) | [`src/lib/user.ts.md`](src/lib/user.ts.md) |
| [`src/lib/staff.ts`](../src/lib/staff.ts) | [`src/lib/staff.ts.md`](src/lib/staff.ts.md) |
| [`public/catalog-import-template.csv`](../public/catalog-import-template.csv) | [`public/catalog-import-template.csv.md`](public/catalog-import-template.csv.md) — Ticket 21 import template (header line only) |
| [`messages/en.json`](../messages/en.json) | [`messages/en.json.md`](messages/en.json.md) |
| [`messages/bn.json`](../messages/bn.json) | [`messages/bn.json.md`](messages/bn.json.md) — Ticket 65 Bangla catalog (full translation, T3) |
| [`tests/health.test.ts`](../tests/health.test.ts) | [`tests/health.test.ts.md`](tests/health.test.ts.md) |
| [`tests/health.integration.test.ts`](../tests/health.integration.test.ts) | [`tests/health.integration.test.ts.md`](tests/health.integration.test.ts.md) |
| [`tests/health-probe.integration.test.ts`](../tests/health-probe.integration.test.ts) | [`tests/health-probe.integration.test.ts.md`](tests/health-probe.integration.test.ts.md) |
| [`tests/session.test.ts`](../tests/session.test.ts) | [`tests/session.test.ts.md`](tests/session.test.ts.md) |
| [`tests/user.test.ts`](../tests/user.test.ts) | [`tests/user.test.ts.md`](tests/user.test.ts.md) |
| [`tests/SessionProvider.test.ts`](../tests/SessionProvider.test.ts) | [`tests/SessionProvider.test.ts.md`](tests/SessionProvider.test.ts.md) |
| [`tests/browserDiagnostics.test.ts`](../tests/browserDiagnostics.test.ts) | [`tests/browserDiagnostics.test.ts.md`](tests/browserDiagnostics.test.ts.md) — CI browser-command diagnostic privacy regressions |
| [`tests/testApi.test.ts`](../tests/testApi.test.ts) | [`tests/testApi.test.ts.md`](tests/testApi.test.ts.md) — browser-test API setup, cleanup and inherited PostgreSQL routing regressions |
| [`tests/smoke.integration.test.ts`](../tests/smoke.integration.test.ts) | [`tests/smoke.integration.test.ts.md`](tests/smoke.integration.test.ts.md) |
| [`tests/session.integration.test.ts`](../tests/session.integration.test.ts) | [`tests/session.integration.test.ts.md`](tests/session.integration.test.ts.md) |
| [`tests/SiteHeader.test.ts`](../tests/SiteHeader.test.ts) | [`tests/SiteHeader.test.ts.md`](tests/SiteHeader.test.ts.md) |
| [`tests/SignInForm.test.ts`](../tests/SignInForm.test.ts) | [`tests/SignInForm.test.ts.md`](tests/SignInForm.test.ts.md) |
| [`tests/RegistrationForm.test.ts`](../tests/RegistrationForm.test.ts) | [`tests/RegistrationForm.test.ts.md`](tests/RegistrationForm.test.ts.md) |
| [`tests/AccountSummary.test.ts`](../tests/AccountSummary.test.ts) | [`tests/AccountSummary.test.ts.md`](tests/AccountSummary.test.ts.md) |
| [`tests/StaffHome.test.ts`](../tests/StaffHome.test.ts) | [`tests/StaffHome.test.ts.md`](tests/StaffHome.test.ts.md) |
| [`tests/catalog.test.ts`](../tests/catalog.test.ts) | [`tests/catalog.test.ts.md`](tests/catalog.test.ts.md) |
| [`tests/catalogPages.test.ts`](../tests/catalogPages.test.ts) | [`tests/catalogPages.test.ts.md`](tests/catalogPages.test.ts.md) |
| [`tests/catalogImport.test.ts`](../tests/catalogImport.test.ts) | [`tests/catalogImport.test.ts.md`](tests/catalogImport.test.ts.md) — Ticket 21 import client and report projection |
| [`tests/CatalogImport.test.tsx`](../tests/CatalogImport.test.tsx) | [`tests/CatalogImport.test.tsx.md`](tests/CatalogImport.test.tsx.md) — Ticket 21 mounted Import page states |
| [`tests/dateTime.test.ts`](../tests/dateTime.test.ts) | [`tests/dateTime.test.ts.md`](tests/dateTime.test.ts.md) |
| [`tests/renderWithSession.ts`](../tests/renderWithSession.ts) | [`tests/renderWithSession.ts.md`](tests/renderWithSession.ts.md) — shared mounted-test helper, not a test file |
| [`tests/fakeApi.ts`](../tests/fakeApi.ts) | [`tests/fakeApi.ts.md`](tests/fakeApi.ts.md) — shared API, lock and promise fakes, not a test file |
| [`tests/catalogSupport.test.ts`](../tests/catalogSupport.test.ts) | [`tests/catalogSupport.test.ts.md`](tests/catalogSupport.test.ts.md) — unit checks of the catalog specs' token renewal and staff-context cleanup |
| [`tests/browser/catalogDatabase.spec.ts`](../tests/browser/catalogDatabase.spec.ts) | [`tests/browser/catalogDatabase.spec.ts.md`](tests/browser/catalogDatabase.spec.ts.md) |
| [`tests/browser/catalogApi.spec.ts`](../tests/browser/catalogApi.spec.ts) | [`tests/browser/catalogApi.spec.ts.md`](tests/browser/catalogApi.spec.ts.md) |
| [`tests/browser/catalogUi.spec.ts`](../tests/browser/catalogUi.spec.ts) | [`tests/browser/catalogUi.spec.ts.md`](tests/browser/catalogUi.spec.ts.md) — catalog journeys support empty and populated lists |
| [`tests/browser/catalogSupport.ts`](../tests/browser/catalogSupport.ts) | [`tests/browser/catalogSupport.ts.md`](tests/browser/catalogSupport.ts.md) — shared catalog-spec helpers and contract strings, not a spec |
| [`tests/browser/journey.spec.ts`](../tests/browser/journey.spec.ts) | [`tests/browser/journey.spec.ts.md`](tests/browser/journey.spec.ts.md) |
| [`tests/browser/privacy.spec.ts`](../tests/browser/privacy.spec.ts) | [`tests/browser/privacy.spec.ts.md`](tests/browser/privacy.spec.ts.md) — credential privacy and restored-session navigation |
| [`tests/browser/profileApi.spec.ts`](../tests/browser/profileApi.spec.ts) | [`tests/browser/profileApi.spec.ts.md`](tests/browser/profileApi.spec.ts.md) — Ticket 11 API acceptance tests, including all-role route permissions and proof that the removed mobile-change, verification, reset and authenticator routes run no handler (`@t11-T4`; E2E-11-50 `@t11-T2`) |
| [`tests/browser/profile.spec.ts`](../tests/browser/profile.spec.ts) | [`tests/browser/profile.spec.ts.md`](tests/browser/profile.spec.ts.md) — Ticket 11 browser acceptance tests (`@t11-T5`), including native successful-stage focus, modal focus confinement and filled-field privacy |
| [`tests/browser/profileSupport.ts`](../tests/browser/profileSupport.ts) | [`tests/browser/profileSupport.ts.md`](tests/browser/profileSupport.ts.md) — Ticket 11 spec helpers and contract strings, not a spec |
| [`tests/browser/matrix.spec.ts`](../tests/browser/matrix.spec.ts) | [`tests/browser/matrix.spec.ts.md`](tests/browser/matrix.spec.ts.md) |
| [`tests/browser/staffRoles.spec.ts`](../tests/browser/staffRoles.spec.ts) | [`tests/browser/staffRoles.spec.ts.md`](tests/browser/staffRoles.spec.ts.md) — Ticket 08 Users and roles pages, including keyboard/reload and guarded-document readiness |
| [`tests/browser/staffRolesApi.spec.ts`](../tests/browser/staffRolesApi.spec.ts) | [`tests/browser/staffRolesApi.spec.ts.md`](tests/browser/staffRolesApi.spec.ts.md) — Ticket 08 role API contract (written before the feature) |
| [`tests/browser/staffRolesPricing.spec.ts`](../tests/browser/staffRolesPricing.spec.ts) | [`tests/browser/staffRolesPricing.spec.ts.md`](tests/browser/staffRolesPricing.spec.ts.md) — Tickets 08 and 14 cross-ticket checks: Moderator pricing refusal and role-API demotion revoking the session before pricing is refused |
| [`tests/browser/support.ts`](../tests/browser/support.ts) | [`tests/browser/support.ts.md`](tests/browser/support.ts.md) — shared browser-spec helpers, not a spec |
| [`tests/browser/apiSession.ts`](../tests/browser/apiSession.ts) | [`tests/browser/apiSession.ts.md`](tests/browser/apiSession.ts.md) — test-only API client, role-API, refresh/pinned-token and noncacheable enrollment assertions, not a spec |
| [`tests/browser/testApi.ts`](../tests/browser/testApi.ts) | [`tests/browser/testApi.ts.md`](tests/browser/testApi.ts.md) — Playwright global setup with guarded PostgreSQL routing and run-owned resources |
| [`tools/browser-test.ts`](../tools/browser-test.ts) | [`tools/browser-test.ts.md`](tools/browser-test.ts.md) — the CI browser command: private-output Playwright boundary |
| [`tools/browser-runner.ts`](../tools/browser-runner.ts) | [`tools/browser-runner.ts.md`](tools/browser-runner.ts.md) — the CI browser command's Playwright runner |
| [`tools/browser-reporter.ts`](../tools/browser-reporter.ts) | [`tools/browser-reporter.ts.md`](tools/browser-reporter.ts.md) — the CI browser command's allowlisted diagnostics |
| [`tools/health-probe.ts`](../tools/health-probe.ts) | [`tools/health-probe.ts.md`](tools/health-probe.ts.md) |
| [`package.json`](../package.json) | [`package.json.md`](package.json.md) |
| [`package-lock.json`](../package-lock.json) | [`package-lock.json.md`](package-lock.json.md) |
| [`next.config.ts`](../next.config.ts) | [`next.config.ts.md`](next.config.ts.md) |
| [`tsconfig.json`](../tsconfig.json) | [`tsconfig.json.md`](tsconfig.json.md) |
| [`vitest.config.ts`](../vitest.config.ts) | [`vitest.config.ts.md`](vitest.config.ts.md) |
| [`playwright.config.ts`](../playwright.config.ts) | [`playwright.config.ts.md`](playwright.config.ts.md) |
| [`eslint.config.mjs`](../eslint.config.mjs) | [`eslint.config.mjs.md`](eslint.config.mjs.md) |
| [`public/.gitkeep`](../public/.gitkeep) | [`public/.gitkeep.md`](public/.gitkeep.md) |
| [`.npmrc`](../.npmrc) | [`.npmrc.md`](.npmrc.md) |
| [tests/profile.integration.test.ts](../tests/profile.integration.test.ts) | [profile.integration.test.ts.md](tests/profile.integration.test.ts.md) — real anonymous-profile contract |
| [`.gitignore`](../.gitignore) | [`.gitignore.md`](.gitignore.md) |
| [`src/app/(store)/account/profile/page.tsx`](../src/app/(store)/account/profile/page.tsx) | [`src/app/(store)/account/profile/page.tsx.md`](src/app/(store)/account/profile/page.tsx.md) |
| [`src/account/ProfileForm.tsx`](../src/account/ProfileForm.tsx) | [`src/account/ProfileForm.tsx.md`](src/account/ProfileForm.tsx.md) |
| [`src/lib/profile.ts`](../src/lib/profile.ts) | [`src/lib/profile.ts.md`](src/lib/profile.ts.md) |
| [`src/lib/identifiers.ts`](../src/lib/identifiers.ts) | [`src/lib/identifiers.ts.md`](src/lib/identifiers.ts.md) |
| [`src/lib/dateTime.ts`](../src/lib/dateTime.ts) | [`src/lib/dateTime.ts.md`](src/lib/dateTime.ts.md) |
| [`tests/ProfileForm.test.tsx`](../tests/ProfileForm.test.tsx) | [`tests/ProfileForm.test.tsx.md`](tests/ProfileForm.test.tsx.md) — mounted state, ordering, focus and trimmed-name boundary cases |
| [`tests/profile.test.ts`](../tests/profile.test.ts) | [`tests/profile.test.ts.md`](tests/profile.test.ts.md) |
| [`tests/identifiers.test.ts`](../tests/identifiers.test.ts) | [`tests/identifiers.test.ts.md`](tests/identifiers.test.ts.md) |
| Source | Documentation |
| --- | --- |
| [`tests/browser/imageFixtures.ts`](../tests/browser/imageFixtures.ts) | [`tests/browser/imageFixtures.ts.md`](tests/browser/imageFixtures.ts.md) |
| [`tests/browser/productImageSupport.ts`](../tests/browser/productImageSupport.ts) | [`tests/browser/productImageSupport.ts.md`](tests/browser/productImageSupport.ts.md) |
| [`tests/browser/productImageConcurrencySupport.ts`](../tests/browser/productImageConcurrencySupport.ts) | [`tests/browser/productImageConcurrencySupport.ts.md`](tests/browser/productImageConcurrencySupport.ts.md) |
| [`tests/browser/productImagesApi.spec.ts`](../tests/browser/productImagesApi.spec.ts) | [`tests/browser/productImagesApi.spec.ts.md`](tests/browser/productImagesApi.spec.ts.md) |
| [`tests/browser/productImagesUi.spec.ts`](../tests/browser/productImagesUi.spec.ts) | [`tests/browser/productImagesUi.spec.ts.md`](tests/browser/productImagesUi.spec.ts.md) |
| [`tests/browser/productImagesRecovery.spec.ts`](../tests/browser/productImagesRecovery.spec.ts) | [`tests/browser/productImagesRecovery.spec.ts.md`](tests/browser/productImagesRecovery.spec.ts.md) |
| [`tests/browser/productImagesResources.spec.ts`](../tests/browser/productImagesResources.spec.ts) | [`tests/browser/productImagesResources.spec.ts.md`](tests/browser/productImagesResources.spec.ts.md) |
| [`tests/imageFixtures.test.ts`](../tests/imageFixtures.test.ts) | [`tests/imageFixtures.test.ts.md`](tests/imageFixtures.test.ts.md) |
| [`tests/productImageSupport.test.ts`](../tests/productImageSupport.test.ts) | [`tests/productImageSupport.test.ts.md`](tests/productImageSupport.test.ts.md) |
| [`tests/productImageConcurrencySupport.test.ts`](../tests/productImageConcurrencySupport.test.ts) | [`tests/productImageConcurrencySupport.test.ts.md`](tests/productImageConcurrencySupport.test.ts.md) |
| [`tests/productImages.integration.test.ts`](../tests/productImages.integration.test.ts) | [`tests/productImages.integration.test.ts.md`](tests/productImages.integration.test.ts.md) |
| [`tests/catalogImport.integration.test.ts`](../tests/catalogImport.integration.test.ts) | [`tests/catalogImport.integration.test.ts.md`](tests/catalogImport.integration.test.ts.md) — Ticket 21 anonymous 401 and Customer 403 on the import routes |
| [`tests/browser/addressSupport.ts`](../tests/browser/addressSupport.ts) | [`tests/browser/addressSupport.ts.md`](tests/browser/addressSupport.ts.md) — guarded Ticket 12 fixtures, full-row no-write checks and API contract assertions |
| [`tests/browser/addresses.spec.ts`](../tests/browser/addresses.spec.ts) | [`tests/browser/addresses.spec.ts.md`](tests/browser/addresses.spec.ts.md) — Ticket 12 browser validation, privacy, authentication and malformed-mutation recovery, keyboard and layouts |
| [`tests/browser/addressesApi.spec.ts`](../tests/browser/addressesApi.spec.ts) | [`tests/browser/addressesApi.spec.ts.md`](tests/browser/addressesApi.spec.ts.md) — Ticket 12 submitted-value API contracts, normalization, privacy, unexpired revocation and concurrent outcomes |
| [`tests/browser/addressesDatabase.spec.ts`](../tests/browser/addressesDatabase.spec.ts) | [`tests/browser/addressesDatabase.spec.ts.md`](tests/browser/addressesDatabase.spec.ts.md) — rollback-only PostgreSQL constraints and snapshot boundary |
| [`tests/browser/addressesDemo.spec.ts`](../tests/browser/addressesDemo.spec.ts) | [`tests/browser/addressesDemo.spec.ts.md`](tests/browser/addressesDemo.spec.ts.md) — optional ten-step reviewer demo with isolated per-run artifacts |
| [`tests/addressSupport.test.ts`](../tests/addressSupport.test.ts) | [`tests/addressSupport.test.ts.md`](tests/addressSupport.test.ts.md) — fixture, Java text semantics, complete-row SQL guards and Dhaka boundary units |

## Commands and environment

The package requires Node.js `>=24.15.0 <25` and npm `11.19.0`, and pins Next.js `16.3.6`; the [manifest page](package.json.md) records the security-update rationale. From `frontend/`, use `npm ci` to install the locked dependency graph. `npm run verify` runs linting, strict TypeScript checking, unit tests, and the production build. The full `npm run test:integration` suite and `npm run probe` require a running backend URL in `MEDI_WISH_API_URL`; the focused CLI process test can run without the backend using `npx vitest run --project integration tests/health-probe.integration.test.ts`. The probe otherwise targets `http://127.0.0.1:8080`. Since Ticket 65 the backend packaged default answers Bangla API text, so a backend started by hand for these commands also needs `APP_I18N_DEFAULT_LOCALE=en` beside the three `APP_NOTIFICATIONS_*` settings (the test API of `tests/browser/testApi.ts` sets it; see its [page](tests/browser/testApi.ts.md)).

The integration script uses verbose reporting so the workflow and acceptance harness retain named-suite evidence; see [the package manifest page](package.json.md).

Ticket 17's public storefront reads the API origin per server request from `MEDI_WISH_SERVER_API_URL`; when unset it falls back to `NEXT_PUBLIC_MEDI_WISH_API_URL`, then `http://127.0.0.1:8080`. Set `MEDI_WISH_SITE_URL` to the public site's bare HTTP or HTTPS origin for absolute canonical URLs; it defaults to `http://127.0.0.1:3000` and rejects paths, credentials, queries and fragments.

Unit tests use injected or stubbed fetch functions, the shared `tests/fakeApi.ts` routes and injected session sources, so they do not require a server. They cover the registration and profile calls, the memory-only session lifecycle (restore `204`/`401`/other failures, refreshing before a request without a token, the single retry, sign-out races), the cross-tab lock, the 10-second timeouts and error-code copy. Mounted jsdom tests render the session provider, store and staff headers, sign-in and registration forms, account summary, profile editor and staff landing through `tests/renderWithSession.ts` with a mocked router, several with a real session client over the fake API; they cover restore and redirect rules, the `/account` loading, profile, expiry and error states, the sign-out retry, POST form defaults, busy and password-clearing behavior, bounded alerts, focused notices, and keeping the access token and registration details out of URLs; the redirect tests cover the full guard-by-session table, including staff access derived from the session role. Catalog tests cover strict response projections and decimal-string formatting, mounted catalog/pricing forms and dependent error recovery, preserved unsaved drafts, pending-save and post-save loading behavior, and exact list/history copy. The catalog browser specs exercise real API/database contracts, role journeys, paging, keyboard controls and mobile scrolling; helper units cover token renewal and failed staff-context cleanup. `tests/testApi.test.ts` unit-tests the browser-test setup itself: the filtered environment, the occupied-port refusal, cleanup after a failed start and the `grantRole` guards. `npm run test:browser` builds the frontend for the test API and runs the Playwright journey, privacy, matrix and catalog specs on the installed Chrome and Edge (`--grep @smoke` runs only the smoke paths); the [test API page](tests/browser/testApi.ts.md) lists its database settings and the command that runs `test:integration` and `probe` against the same API. On 2026-09-27, on the working tree over revision `bef3b76` with the staff MFA changes, `npm run verify` passed: lint, typecheck, `npm run test:unit` (14 files, 255 tests) and `npm run build`, which produced static `/`, `/account`, `/register`, `/sign-in`, `/staff`, `/staff/mfa`, `/staff/mfa/enroll` and `/icon.svg`. Against the test API started by `tests/browser/testApi.ts` (PostgreSQL 18 on `127.0.0.1:55432`, backend jar built with `./mvnw.cmd -o -q package -DskipTests`), `npm run test:integration` (3 files, 4 tests) and `npm run probe` (`{"liveness":"up","readiness":"up"}`) passed, and `npm run test:browser` passed 22 tests (11 per channel) on Chrome 154.0.8037.57 and Edge 154.0.4258.37; `npx playwright test --grep @smoke` passed 2. The test API's teardown left no run role and freed ports 18080 and 3100. The integration suite includes a live-backend test that fails with a setup message when its URL is absent and the health-probe CLI test that uses its own controlled local fixture.

**Ticket acceptance tests.** End-to-end tests written ahead of a ticket are named `E2E-<ticket>-<nn> <title>` and tagged `{ tag: ['@t<ticket>', '@t<ticket>-T<n>'] }`, with exactly one sub-ticket tag: the sub-ticket whose completion first makes the test pass. A sub-ticket's gate is `npm run test:browser -- --grep @t<ticket>-T<n>` plus every earlier gate of that ticket, and `--grep @t<ticket>` runs the whole ticket. Run one browser run at a time, because the test API and the frontend use fixed ports 18115 and 3115 in this worktree. A ticket's smoke path also carries `@smoke`. Tests that need two tickets are tagged `@cross-<a>-<b>` and are added by whichever of the two merges second. Each spec's page lists its IDs and whether they have run; the ID tables and gates are in §10 of each ticket's implementation plan. `testApi.ts` and `support.ts` are shared by these tickets: change them identically on every open ticket branch, or after the others merge.

**Ticket acceptance tests.** End-to-end tests written ahead of a ticket are named `E2E-<ticket>-<nn> <title>` and tagged `{ tag: ['@t<ticket>', '@t<ticket>-T<n>'] }`, with exactly one sub-ticket tag: the sub-ticket whose completion first makes the test pass. A sub-ticket's gate is `npm run test:browser -- --grep @t<ticket>-T<n>` plus every earlier gate of that ticket, and `--grep @t<ticket>` runs the whole ticket. Run one browser run at a time, because the test API and the frontend use fixed ports 18115 and 3115 in this worktree. A ticket's smoke path also carries `@smoke`. Tests that need two tickets are tagged `@cross-<a>-<b>` and are added by whichever of the two merges second. Each spec's page lists its IDs and whether they have run; the ID tables and gates are in §10 of each ticket's implementation plan. `testApi.ts` and `support.ts` are shared by these tickets: change them identically on every open ticket branch, or after the others merge. A ticket may add one area tag per test, so a slice runs with `--grep @t<ticket>-<area>` during development; a single test runs with `--grep E2E-<ticket>-<nn>`.

## Documentation maintenance

When a frontend file is added, add its mirrored `.md` page and one row to the table above. When a function, component, configuration export, message key, or test case changes, update its entry in the matching page. Keep explanations tied to observable behavior and current product scope; do not document planned features as implemented behavior. Ticket 14's dated evidence records verification commands, results and candidate identity.

Product and category create retries retain one UUID after an uncertain response. An edited retry conflicts without duplication; generic error copy and explicit Reload recover the attempted Product or current category list while preserving the draft until chosen. Stateful mounted tests cover identical and edited committed-but-lost responses.

E2E-14-44 scopes the access-denied alert to the Product editor's main landmark, excluding the Next.js route announcer. The 2026-10-07 cumulative run passed 122/124 checks; the two failures were this locator ambiguity. The corrected cumulative rerun remains pending.

Final Ticket14 verification on2026-10-07, HEAD `8b6924c` plus working changes:346units across17files, lint, types and production build passed after the E2E-14-44 locator correction. Full cumulative Chrome/Edge browser verification passed124/124 in7.0minutes (`final-full-browser-retry-20261007.log`); live integration passed5/5 and probe reported liveness/readiness up. The first final run's122/124 ambiguous-alert failures remain recorded; the assertion now scopes to the editor's main landmark. Final manual built-in-browser accessibility/demo screenshots remain environment-blocked and are not claimed complete. Main-checkout Ticket14 dated evidence records exact commands, candidate identity and the separate smoke result.

Ticket 14 review correction (2026-10-07): ProductList, ProductEditor and CategoryManager use the static design status/Review chip tones from globals.css. Mounted catalogPages regressions cover all states and catalogUi retains text plus computed-color assertions. Focused catalogPages tests passed 43/43 after recorded red baselines (3 list failures; 5 editor/category failures). Full npm run verify passed lint, types, 354 units across 17 files and the production build with VITEST_MAX_WORKERS=1 and the default API environment; logs: main checkout .scratch/ticket14-verification/review-chip-all-green.log and review-chip-frontend-verify.log. Actual browser execution is recorded separately by the integration owner.

Corrected-candidate cumulative verification, continued2026-10-08: all124 Chrome/Edge browser checks passed in9.2minutes and four separate smoke checks passed in57.8seconds, including computed Active/Needs price/Inactive/Review colour assertions. The same frozen source passed354 units/lint/types/build; current live integration passed5/5 at04:38:16 Asia/Dhaka and probe reported liveness/readiness up. Logs are main .scratch/ticket14-verification/review-fixes-full-browser-20261007.log, review-fixes-smoke-browser-20261007.log, review-fixes-live-integration-20261008.log and review-fixes-live-probe-20261008.log. Matching main Ticket14 evidence/2026-10-08.md records source/jar parity and released disposable resources. Manual accessibility/demo screenshots remain unverified because fresh browser-helper startup attempts still terminate its kernel; automated checks do not close that gate.

Ticket 14 completion corrections restore shared helper documentation parity, exact generic error messages, truthful empty-page ranges and design money alignment; current verification is recorded in the main ticket evidence.

## Ticket 08 staff roles

| Source | Documentation |
| --- | --- |
| `src/admin/UserList.tsx` | [src/admin/UserList.tsx](src/admin/UserList.tsx.md) |
| `src/admin/UserRoleForm.tsx` | [src/admin/UserRoleForm.tsx](src/admin/UserRoleForm.tsx.md) - shared error mapping narrowed to bounded role form messages |
| `src/admin/UserRolePage.tsx` | [src/admin/UserRolePage.tsx](src/admin/UserRolePage.tsx.md) |
| `src/app/(staff)/admin/users/[userId]/page.tsx` | [src/app/(staff)/admin/users/[userId]/page.tsx](src/app/(staff)/admin/users/[userId]/page.tsx.md) |
| `src/app/(staff)/admin/users/page.tsx` | [src/app/(staff)/admin/users/page.tsx](src/app/(staff)/admin/users/page.tsx.md) |
| `src/lib/adminUsers.ts` | [src/lib/adminUsers.ts](src/lib/adminUsers.ts.md) |
| `tests/UserList.test.ts` | [tests/UserList.test.ts](tests/UserList.test.ts.md) |
| `tests/UserRoleForm.test.ts` | [tests/UserRoleForm.test.ts](tests/UserRoleForm.test.ts.md) |
| `tests/adminUsers.test.ts` | [tests/adminUsers.test.ts](tests/adminUsers.test.ts.md) |
| `tests/apiErrors.test.ts` | [tests/apiErrors.test.ts](tests/apiErrors.test.ts.md) |
| `tests/staffRoles.integration.test.ts` | [tests/staffRoles.integration.test.ts](tests/staffRoles.integration.test.ts.md) |

## Ticket 15 image acceptance tests

The public-method contract checks require exact 403 ACCESS_DENIED after proving valid CSRF. Current completion evidence distinguishes final local closure from the superseded startup-collision snapshot. Image mutation recovery hides stale thumbnails, retries only the failed list read after a committed upload or removal, and focuses the recovery alert without claiming that a failed refresh succeeded.

[Current coverage and verification](ticket-15-e2e-current.md) maps the accepted plan and all eight children to executable API/browser checks and current evidence. The image suites cover **107 scenarios per Chrome/Edge project (214 executions)**, including all fixed plan IDs, additional recovery IDs and boundary/UI/privacy/resource cases, without conditional skips. `npm run test:browser -- --grep @t15` runs the ticket; T5/T6/T7 tags retain the plan's first-writing ownership. With 346 earlier-ticket executions, the full cumulative inventory is **560**; the separate smoke inventory is **10**.

The implementation and source mirrors are present in this worktree. Final backend verification passed 877 units and 249 executed default integration cases; the one default profile skip is covered by 250 compatibility integration passes. Focused image journeys passed 84 browser executions, live frontend integration passed ten tests with health up, two native resource cases passed, and the parent manual demonstration passed. The first full browser run passed 554 and failed six; the committed-upload/read-refresh production defect and lost-response fixture defects were corrected, then 20 mounted tests and six focused browser executions passed. Closing standards/spec reviews reported zero actionable findings. Final frontend verification after this correction passed lint, types, 679 units in 32 files and the production build. The final full 560 and separate smoke 10 passed; fresh live integration 10 tests / 6 files and healthy probes passed, and the final-candidate manual demonstration passed. All task resources were cleaned. All acceptance is complete and the user authorized the local commit; final revision and closure are recorded in local Ticket 15 resolutions. Push, merge and deployment remain outside this delivery. The current coverage page links evidence and distinguishes dated authoring/red baselines from executed implementation acceptance.

The setup owns a unique local storage namespace, allocates its role/grant/schema atomically, waits for owned Java startup, bounds readiness HTTP attempts and cleans its exact resources after the child stops. Current mirrors document lossless RGB/RGBA pixels, strict stale-order lists, nullable descriptions, orphan/replay behavior, responsive images/modal focus, retry identity and committed-command read recovery. Broader hosted storage, public catalog pages and load acceptance remain with their designated tickets.
## Ticket 15 source mirrors

| Project file | Documentation |
| --- | --- |
| [`src/catalog/ProductImage.tsx`](../src/catalog/ProductImage.tsx) | [`src/catalog/ProductImage.tsx.md`](src/catalog/ProductImage.tsx.md) |
| [`src/catalog/ProductImages.tsx`](../src/catalog/ProductImages.tsx) | [`src/catalog/ProductImages.tsx.md`](src/catalog/ProductImages.tsx.md) |
| [`src/lib/imageConfig.ts`](../src/lib/imageConfig.ts) | [`src/lib/imageConfig.ts.md`](src/lib/imageConfig.ts.md) |
| [`src/lib/productImages.ts`](../src/lib/productImages.ts) | [`src/lib/productImages.ts.md`](src/lib/productImages.ts.md) |
| [`tests/ProductImage.test.tsx`](../tests/ProductImage.test.tsx) | [`tests/ProductImage.test.tsx.md`](tests/ProductImage.test.tsx.md) |
| [`tests/ProductImages.test.tsx`](../tests/ProductImages.test.tsx) | [`tests/ProductImages.test.tsx.md`](tests/ProductImages.test.tsx.md) |
| [`tests/imageConfig.test.ts`](../tests/imageConfig.test.ts) | [`tests/imageConfig.test.ts.md`](tests/imageConfig.test.ts.md) |
| [`tests/nextConfig.test.ts`](../tests/nextConfig.test.ts) | [`tests/nextConfig.test.ts.md`](tests/nextConfig.test.ts.md) |
| [`tests/productImages.test.ts`](../tests/productImages.test.ts) | [`tests/productImages.test.ts.md`](tests/productImages.test.ts.md) |

## Ticket 16 acceptance tests

Implemented Discount behavior passed final frontend, Chrome/Edge cumulative and opted-in demo verification. See [coverage and verification evidence](ticket-16-e2e.md) for actual results, guarded commands, historical test-first preparation and deferred boundaries. Response privacy, audit/history, real request ordering and browser recovery remain covered.

The integrated Ticket 14/15/16 journey in E2E-16-14 retains listed image identities and serves their bytes while a Discount applies to the same Product. The Product editor keeps the Images card and server-supplied effective pricing together. Combined acceptance is recorded separately after the integration checks; the historical per-ticket results do not establish that result.

| Source | Documentation |
| --- | --- |
| [tests/browser/discountApi.spec.ts](../tests/browser/discountApi.spec.ts) | [tests/browser/discountApi.spec.ts.md](tests/browser/discountApi.spec.ts.md) |
| [tests/browser/discountDatabase.spec.ts](../tests/browser/discountDatabase.spec.ts) | [tests/browser/discountDatabase.spec.ts.md](tests/browser/discountDatabase.spec.ts.md) |
| [tests/browser/discountDemo.spec.ts](../tests/browser/discountDemo.spec.ts) | [tests/browser/discountDemo.spec.ts.md](tests/browser/discountDemo.spec.ts.md) (real list forwarding and settled-manager reload) |
| [tests/browser/discountSupport.ts](../tests/browser/discountSupport.ts) | [tests/browser/discountSupport.ts.md](tests/browser/discountSupport.ts.md) |
| [tests/browser/discountUi.spec.ts](../tests/browser/discountUi.spec.ts) | [tests/browser/discountUi.spec.ts.md](tests/browser/discountUi.spec.ts.md) (real list forwarding, Product-table readiness, focused polite stale warning and padded-cell scrolling with full target visibility) |
| [tests/discountSupport.test.ts](../tests/discountSupport.test.ts) | [tests/discountSupport.test.ts.md](tests/discountSupport.test.ts.md) |

## Ticket 16 discount implementation

| Documentation | Source |
| --- | --- |
| [page.tsx.md](src/app/(staff)/staff/discounts/page.tsx.md) | src/app/(staff)/staff/discounts/page.tsx |
| [DiscountDialog.tsx.md](src/catalog/DiscountDialog.tsx.md) | src/catalog/DiscountDialog.tsx — native-close focus ordering and enabled-control Tab boundary wrapping |
| [DiscountManager.tsx.md](src/catalog/DiscountManager.tsx.md) | src/catalog/DiscountManager.tsx — stable selected-tab focus after saving or ending |
| [discounts.ts.md](src/lib/discounts.ts.md) | src/lib/discounts.ts |
| [DiscountManager.test.ts.md](tests/DiscountManager.test.ts.md) | tests/DiscountManager.test.ts — dialog Tab boundaries, create/edit/end reload focus and exact uncertain-create recovery |
| [discounts.test.ts.md](tests/discounts.test.ts.md) | tests/discounts.test.ts |

Ticket 16 review corrections: [selected-tab, stale-reload and paging focus](src/catalog/DiscountManager.tsx.md), [picker Retry focus](src/catalog/DiscountDialog.tsx.md), [strict response enums](src/lib/discounts.ts.md), [component regressions](tests/DiscountManager.test.ts.md), [catalog response validation](tests/catalog.test.ts.md), [client validation](tests/discounts.test.ts.md), and [real-browser regression coverage](tests/browser/discountUi.spec.ts.md).

Ticket 12 acceptance coverage and actual verification status: [ticket-12-e2e.md](ticket-12-e2e.md). Critical review and corrections: [ticket-12-e2e-review.md](ticket-12-e2e-review.md). Fresh five-round follow-up: [ticket-12-e2e-review-fresh.md](ticket-12-e2e-review-fresh.md). Third five-cycle critical review: [ticket-12-e2e-review-third.md](ticket-12-e2e-review-third.md). These historical reports cover tests originally written before the address implementation existed; discovery and static checks alone do not imply feature acceptance. Current executable results are recorded in ticket-12-e2e-current.md.

Ticket 12 current coverage additions and verification: [ticket-12-e2e-current.md](ticket-12-e2e-current.md). The 2026-10-13 follow-up records one uninterrupted 690-case Chrome/Edge pass, the empty-list catalog locator correction and successful expiry probes, while retaining the blocked in-app recheck and historical verification boundaries.

## Ticket 12 delivery addresses

| Project file | Documentation |
| --- | --- |
| `src/lib/addresses.ts` | [Address API boundary](src/lib/addresses.ts.md) |
| `src/account/AddressBook.tsx` | [Address book](src/account/AddressBook.tsx.md) |
| `src/account/AddressDialog.tsx` | [Add/edit dialog](src/account/AddressDialog.tsx.md) |
| `src/app/(store)/account/addresses/page.tsx` | [Addresses route](<src/app/(store)/account/addresses/page.tsx.md>) |
| `tests/addresses.test.ts` | [Projector and command units](tests/addresses.test.ts.md) |
| `tests/AddressBook.test.tsx` | [Mounted behavior units](tests/AddressBook.test.tsx.md) |
| `tests/addresses.integration.test.ts` | [Real API integration](tests/addresses.integration.test.ts.md) |

Address dialog regressions additionally cover confirmation click default actions, held stale reconciliation and keyboard focus boundaries.

## First-release account scope

OTP, emailed one-time codes, password reset, email verification and the staff authenticator (TOTP MFA and backup codes) are not in the first release; their routes, components, tests and mirrors were removed. Staff sign in with a password only and land on `/staff`. The profile editor changes the mobile number directly and asks for the current password when the mobile or email changes. The [Ticket 05 E2E review](ticket-05-e2e-review.md) remains as historical evidence only.

## Ticket 17 acceptance tests

Written test-first on 2026-10-17 before the storefront pages and public catalog routes existed. The public catalog and storefront are implemented; the current verification record and remaining cumulative ticket gates are in the report. See [coverage and targeting](ticket-17-e2e.md) for the tag scheme and commands.

E2E-17-06 compares each seeded Product's public API image order and first category-card image directly with the same values extracted from JavaScript-disabled server-rendered HTML.

| Source | Documentation |
| --- | --- |
| [tests/browser/storefrontSupport.ts](../tests/browser/storefrontSupport.ts) | [tests/browser/storefrontSupport.ts.md](tests/browser/storefrontSupport.ts.md) |
| [tests/storefrontSupport.test.ts](../tests/storefrontSupport.test.ts) | [tests/storefrontSupport.test.ts.md](tests/storefrontSupport.test.ts.md) |
| [tests/storefront.integration.test.ts](../tests/storefront.integration.test.ts) | [tests/storefront.integration.test.ts.md](tests/storefront.integration.test.ts.md) |
| [tests/browser/storefrontApi.spec.ts](../tests/browser/storefrontApi.spec.ts) | [tests/browser/storefrontApi.spec.ts.md](tests/browser/storefrontApi.spec.ts.md) |
| [tests/browser/storefrontPages.spec.ts](../tests/browser/storefrontPages.spec.ts) | [tests/browser/storefrontPages.spec.ts.md](tests/browser/storefrontPages.spec.ts.md) |
| [tests/browser/storefrontSmoke.spec.ts](../tests/browser/storefrontSmoke.spec.ts) | [tests/browser/storefrontSmoke.spec.ts.md](tests/browser/storefrontSmoke.spec.ts.md) |
| [tests/browser/storefrontRegression.spec.ts](../tests/browser/storefrontRegression.spec.ts) | [tests/browser/storefrontRegression.spec.ts.md](tests/browser/storefrontRegression.spec.ts.md) |
| [tests/browser/storefrontA11y.spec.ts](../tests/browser/storefrontA11y.spec.ts) | [tests/browser/storefrontA11y.spec.ts.md](tests/browser/storefrontA11y.spec.ts.md) |
| [tests/browser/storefrontOutage.spec.ts](../tests/browser/storefrontOutage.spec.ts) | [tests/browser/storefrontOutage.spec.ts.md](tests/browser/storefrontOutage.spec.ts.md) |
| [tests/browser/storefrontServer.ts](../tests/browser/storefrontServer.ts) | [tests/browser/storefrontServer.ts.md](tests/browser/storefrontServer.ts.md) |
| [tests/browser/storefrontDemo.spec.ts](../tests/browser/storefrontDemo.spec.ts) | [tests/browser/storefrontDemo.spec.ts.md](tests/browser/storefrontDemo.spec.ts.md) |

## Ticket 18 acceptance tests

Written test-first on 2026-12-01 before the homepage Offers section and `GET /api/discounted-products` existed. They now pass against the implementation: the 2026-12-01 cumulative run passed all 50 `@t18` tests on Chrome and Edge (see the report's verification section). See [coverage and targeting](ticket-18-e2e.md) for the cases, tags and commands. `tests/browser/matrix.spec.ts` leaves links that are both `aria-hidden="true"` and `tabindex="-1"` out of its Tab walk (the card's decorative image link).

| Source | Documentation |
| --- | --- |
| [tests/browser/homeOffersSupport.ts](../tests/browser/homeOffersSupport.ts) | [tests/browser/homeOffersSupport.ts.md](tests/browser/homeOffersSupport.ts.md) |
| [tests/homeOffersSupport.test.ts](../tests/homeOffersSupport.test.ts) | [tests/homeOffersSupport.test.ts.md](tests/homeOffersSupport.test.ts.md) |
| [tests/browser/homeOffersApi.spec.ts](../tests/browser/homeOffersApi.spec.ts) | [tests/browser/homeOffersApi.spec.ts.md](tests/browser/homeOffersApi.spec.ts.md) |
| [tests/browser/homeOffersPages.spec.ts](../tests/browser/homeOffersPages.spec.ts) | [tests/browser/homeOffersPages.spec.ts.md](tests/browser/homeOffersPages.spec.ts.md) |
| [tests/browser/homeOffersRegression.spec.ts](../tests/browser/homeOffersRegression.spec.ts) | [tests/browser/homeOffersRegression.spec.ts.md](tests/browser/homeOffersRegression.spec.ts.md) |
| [tests/browser/homeOffersA11y.spec.ts](../tests/browser/homeOffersA11y.spec.ts) | [tests/browser/homeOffersA11y.spec.ts.md](tests/browser/homeOffersA11y.spec.ts.md) |
| [tests/browser/homeOffersOutage.spec.ts](../tests/browser/homeOffersOutage.spec.ts) | [tests/browser/homeOffersOutage.spec.ts.md](tests/browser/homeOffersOutage.spec.ts.md) |
| [tests/browser/homeOffersSmoke.spec.ts](../tests/browser/homeOffersSmoke.spec.ts) | [tests/browser/homeOffersSmoke.spec.ts.md](tests/browser/homeOffersSmoke.spec.ts.md) |

## Ticket 18 homepage Offers implementation

The homepage shows an Offers section after Categories, built from the shared Product card, when `GET /api/discounted-products` returns items; it is absent when the list is empty or the server-side read fails. Changed pages: [Home page](src/app/(store)/page.tsx.md), [Request-time loaders](src/storefront/loaders.ts.md), [Public API client and projections](src/lib/storefront.ts.md), [English storefront strings](messages/en.json.md), [Public API and projection units](tests/storefront.test.ts.md) and [architecture](code-architecture.md#ticket-18-homepage-offers).

| Source | Documentation |
| --- | --- |
| [src/storefront/HomeOffers.tsx](../src/storefront/HomeOffers.tsx) | [src/storefront/HomeOffers.tsx.md](src/storefront/HomeOffers.tsx.md) |
| [tests/HomeOffers.test.tsx](../tests/HomeOffers.test.tsx) | [tests/HomeOffers.test.tsx.md](tests/HomeOffers.test.tsx.md) |

## Ticket 19 acceptance tests

Written test-first on 2026-12-01; Ticket 19 is now implemented. See [coverage and targeting](ticket-19-e2e.md) for the tag scheme, commands and results. The browser harness also requires `pg_trgm` in schema `public` (see the [test API page](tests/browser/testApi.ts.md)).

| Source | Documentation |
| --- | --- |
| [tests/browser/searchSupport.ts](../tests/browser/searchSupport.ts) | [tests/browser/searchSupport.ts.md](tests/browser/searchSupport.ts.md) |
| [tests/searchSupport.test.ts](../tests/searchSupport.test.ts) | [tests/searchSupport.test.ts.md](tests/searchSupport.test.ts.md) |
| [tests/browser/searchApi.spec.ts](../tests/browser/searchApi.spec.ts) | [tests/browser/searchApi.spec.ts.md](tests/browser/searchApi.spec.ts.md) |
| [tests/browser/searchPages.spec.ts](../tests/browser/searchPages.spec.ts) | [tests/browser/searchPages.spec.ts.md](tests/browser/searchPages.spec.ts.md) |
| [tests/browser/searchRegression.spec.ts](../tests/browser/searchRegression.spec.ts) | [tests/browser/searchRegression.spec.ts.md](tests/browser/searchRegression.spec.ts.md) |
| [tests/browser/searchSmoke.spec.ts](../tests/browser/searchSmoke.spec.ts) | [tests/browser/searchSmoke.spec.ts.md](tests/browser/searchSmoke.spec.ts.md) |
| [tests/browser/searchA11y.spec.ts](../tests/browser/searchA11y.spec.ts) | [tests/browser/searchA11y.spec.ts.md](tests/browser/searchA11y.spec.ts.md) |
| [tests/browser/searchResources.spec.ts](../tests/browser/searchResources.spec.ts) | [tests/browser/searchResources.spec.ts.md](tests/browser/searchResources.spec.ts.md) |
| [tests/browser/searchDemo.spec.ts](../tests/browser/searchDemo.spec.ts) | [tests/browser/searchDemo.spec.ts.md](tests/browser/searchDemo.spec.ts.md) |

## Ticket 19 Product search

The header search box with live suggestions and the `/search` results page (accepted decisions S1–S4). The search text travels only in the JSON body of an anonymous `POST /api/products/search` and in one `sessionStorage` entry; never in a URL, cookie or `localStorage`. See the [search flow](code-architecture.md#ticket-19-search-flow).

| Source | Documentation |
| --- | --- |
| `src/app/(store)/search/page.tsx` | [Search page](<src/app/(store)/search/page.tsx.md>) |
| `src/storefront/HeaderSearch.tsx` | [Header search box](src/storefront/HeaderSearch.tsx.md) |
| `src/storefront/SearchResults.tsx` | [Search results](src/storefront/SearchResults.tsx.md) |
| `src/storefront/searchState.ts` | [Search state store](src/storefront/searchState.ts.md) |
| `src/storefront/useProductSearch.ts` | [As-you-type search hook](src/storefront/useProductSearch.ts.md) |
| `src/lib/productSearch.ts` | [Search API client](src/lib/productSearch.ts.md) |
| `src/lib/publicCards.ts` | [Browser-safe card projection](src/lib/publicCards.ts.md) |
| `src/lib/api.ts` | [Caller cancellation](src/lib/api.ts.md#ticket-19-caller-cancellation) |
| `src/lib/storefront.ts` | [Card projection move](src/lib/storefront.ts.md#ticket-19-card-projection-move) |
| `src/shell/SiteHeader.tsx` | [Store header](src/shell/SiteHeader.tsx.md) |
| `src/shell/Icon.tsx` | [Shared SVG icons](src/shell/Icon.tsx.md) |
| `src/app/globals.css` | [Search styles](src/app/globals.css.md) |
| `messages/en.json` | [`search` strings](messages/en.json.md) |
| `tests/publicCards.test.ts` | [Card projection units](tests/publicCards.test.ts.md) |
| `tests/productSearch.test.ts` | [Search client units](tests/productSearch.test.ts.md) |
| `tests/productSearch.integration.test.ts` | [Search client against the real API](tests/productSearch.integration.test.ts.md) |
| `tests/cartQuote.integration.test.ts` | [Cart quote client against the real API](tests/cartQuote.integration.test.ts.md) |
| `tests/searchState.test.ts` | [Search store units](tests/searchState.test.ts.md) |
| `tests/useProductSearch.test.tsx` | [Search hook units](tests/useProductSearch.test.tsx.md) |
| `tests/HeaderSearch.test.tsx` | [Header box units](tests/HeaderSearch.test.tsx.md) |
| `tests/SearchResults.test.tsx` | [Results page units](tests/SearchResults.test.tsx.md) |
| `tests/apiErrors.test.ts` | [Cancellation units](tests/apiErrors.test.ts.md#ticket-19-caller-cancellation) |
| `tests/SiteHeader.test.ts` | [Header units](tests/SiteHeader.test.ts.md) |
| `tests/StorefrontComponents.test.tsx` | [Mounted storefront units](tests/StorefrontComponents.test.tsx.md) |

## Ticket 17 storefront implementation

The server-rendered storefront uses the anonymous public catalog API. Category navigation and the home grid share one request-cached list (per request; since [Ticket 20](#ticket-20-catalog-data-cache-implementation) the data also comes from Next's in-memory server data cache under the current catalog version, while store routes stay dynamic) and hide on failure; the category directory, category pages and Product details propagate API failures to the generic retry boundary. It adds no cart controls (Ticket 23 adds them later, see [the guest cart](#ticket-23-guest-cart-implementation) and [the account cart](#ticket-24-account-cart-implementation)), stock claims, related Products or medicine-use guidance; the homepage Offers section is [Ticket 18](#ticket-18-homepage-offers-implementation).

| Source | Documentation |
| --- | --- |
| `src/app/(store)/layout.tsx` | [Store layout](src/app/(store)/layout.tsx.md) |
| `src/app/(store)/page.tsx` | [Home page](src/app/(store)/page.tsx.md) |
| `src/app/(store)/categories/page.tsx` | [Category directory](<src/app/(store)/categories/page.tsx.md>) |
| `src/app/(store)/categories/[categoryId]/page.tsx` | [Category page](<src/app/(store)/categories/[categoryId]/page.tsx.md>) |
| `src/app/(store)/products/[productId]/page.tsx` | [Product details page](<src/app/(store)/products/[productId]/page.tsx.md>) |
| `src/app/(store)/error.tsx` | [Store error boundary](<src/app/(store)/error.tsx.md>) |
| `src/app/(store)/not-found.tsx` | [Store not-found page](<src/app/(store)/not-found.tsx.md>) |
| `src/app/not-found.tsx` | [Root not-found page](src/app/not-found.tsx.md) |
| `src/storefront/loaders.ts` | [Request-time loaders](src/storefront/loaders.ts.md) |
| `src/storefront/CategoryNav.tsx` | [Category bar](src/storefront/CategoryNav.tsx.md) |
| `src/storefront/CategoryNavLinks.tsx` | [Category bar links](src/storefront/CategoryNavLinks.tsx.md) |
| `src/storefront/CategoryTiles.tsx` | [Category tiles](src/storefront/CategoryTiles.tsx.md) |
| `src/storefront/HomeCategories.tsx` | [Home category section](src/storefront/HomeCategories.tsx.md) |
| `src/storefront/ProductCard.tsx` | [Product card](src/storefront/ProductCard.tsx.md) |
| `src/storefront/PriceBlock.tsx` | [Price block](src/storefront/PriceBlock.tsx.md) |
| `src/storefront/Pager.tsx` | [Category pager](src/storefront/Pager.tsx.md) |
| `src/storefront/Breadcrumb.tsx` | [Breadcrumb](src/storefront/Breadcrumb.tsx.md) |
| `src/storefront/EmptyState.tsx` | [Empty state](src/storefront/EmptyState.tsx.md) |
| `src/storefront/ProductGallery.tsx` | [Product gallery](src/storefront/ProductGallery.tsx.md) |
| `src/storefront/ProductAbout.tsx` | [About section](src/storefront/ProductAbout.tsx.md) |
| `src/storefront/ProductDetailsView.tsx` | [Details view](src/storefront/ProductDetailsView.tsx.md) |
| `src/storefront/NotFoundView.tsx` | [Shared not-found view](src/storefront/NotFoundView.tsx.md) |
| `src/storefront/StorefrontError.tsx` | [Generic error view](src/storefront/StorefrontError.tsx.md) |
| `src/lib/storefront.ts` | [Public API client and projections](src/lib/storefront.ts.md) |
| `src/lib/storefrontView.ts` | [Route, price and metadata helpers](src/lib/storefrontView.ts.md) |
| `src/catalog/ProductImage.tsx` | [Shared public image renderer](src/catalog/ProductImage.tsx.md) |
| `src/lib/productImages.ts` | [Shared image helpers](src/lib/productImages.ts.md) |
| `src/shell/Icon.tsx` | [Shared SVG icons](src/shell/Icon.tsx.md) |
| `src/app/globals.css` | [Shared responsive styles](src/app/globals.css.md) |
| `messages/en.json` | [English storefront strings](messages/en.json.md) |
| `playwright.config.ts` | [Browser environment](playwright.config.ts.md) |
| `tests/storefront.test.ts` | [Public API and projection units](tests/storefront.test.ts.md) |
| `tests/storefrontView.test.ts` | [Route and metadata units](tests/storefrontView.test.ts.md) |
| `tests/StorefrontComponents.test.tsx` | [Mounted storefront units](tests/StorefrontComponents.test.tsx.md) |
| `tests/ProductImage.test.tsx` | [Shared image component units](tests/ProductImage.test.tsx.md) |

Ticket 17 critical review: [five-round outcomes and verification](ticket-17-e2e.md#critical-review-2026-10-1718), including strict 404 correlation, complete fixture-log checks, card destinations, visible description line breaks, focus rings, unstruck MRP and ordered gallery thumbnails. See the report for current implementation verification; the linked review records describe their dated test-first boundaries.

Ticket 17 additional review: [rounds 6-8 and verification](ticket-17-e2e.md#additional-critical-review-2026-10-19), including purchase links, indistinguishable error metadata, the home canonical and narrow bar scrolling; current inventory is 112 browser cases, including a production-page regression for a correlated category-list NOT_FOUND response and the 2026-10-22 unmatched-URL 404 and category-bar current-mark cases (passed 2026-10-22). See the report for current implementation verification; the linked review records describe their dated test-first boundaries.

Ticket 17 final local verification (2026-10-21): [current acceptance report](ticket-17-e2e.md) records the clean 2026-10-21 cumulative candidate; the 2026-10-22 review changes passed `npm run verify` and the Ticket 17 Chrome/Edge suites, but the cumulative browser suite, integration and probe have not rerun, and parent closure still requires Tickets 15 and 16 to be done.

[Tickets 05, 09 and 17 integration evidence](integration-05-09-17.md) records completed frontend/live checks, 1,376 cumulative browser passes with 6 intentional skips, 20 smoke passes, all three ticket demonstrations and 12 subsequent in-app browser checks. Final cleanup and evidence inspection passed; the guarded local promotion manifest records the resulting dev revision.

## Ticket 13 Admin profile reads

| Project file | Documentation |
| --- | --- |
| `src/admin/ProfileSearch.tsx` | [src/admin/ProfileSearch.tsx](src/admin/ProfileSearch.tsx.md) |
| `src/admin/UserProfileCards.tsx` | [src/admin/UserProfileCards.tsx](src/admin/UserProfileCards.tsx.md) |
| `src/lib/adminProfiles.ts` | [src/lib/adminProfiles.ts](src/lib/adminProfiles.ts.md) |
| `tests/adminProfiles.test.ts` | [tests/adminProfiles.test.ts](tests/adminProfiles.test.ts.md) |
| `tests/ProfileSearch.test.ts` | [tests/ProfileSearch.test.ts](tests/ProfileSearch.test.ts.md) |
| `tests/UserProfileCards.test.ts` | [tests/UserProfileCards.test.ts](tests/UserProfileCards.test.ts.md) |

Ticket 13 sign-out regressions cover immediate hiding of profile searches/cards during a held logout and suppression of late results. Component cases cover loaded and pending data; browser cases E2E-13-12–13 cover the composed pages in Chrome and Edge.

Ticket 13 keeps Roles as the default Admin user mode, adds explicit body-only profile searches and independently authorized read-only Profile/Addresses cards above the existing role editor. Opening Profiles sends no profile request; denial drops displayed data, late responses are ignored and stale-role Reload refreshes the cards while preserving heading focus.


## Ticket 13 integration and browser contracts

| Project file | Documentation |
| --- | --- |
| `tests/adminProfiles.integration.test.ts` | [tests/adminProfiles.integration.test.ts](tests/adminProfiles.integration.test.ts.md) |
| `tests/adminProfileSupport.test.ts` | [tests/adminProfileSupport.test.ts](tests/adminProfileSupport.test.ts.md) |
| `tests/browser/adminProfiles.spec.ts` | [tests/browser/adminProfiles.spec.ts](tests/browser/adminProfiles.spec.ts.md) |
| `tests/browser/adminProfilesApi.spec.ts` | [tests/browser/adminProfilesApi.spec.ts](tests/browser/adminProfilesApi.spec.ts.md) |
| `tests/browser/adminProfilesDemo.spec.ts` | [tests/browser/adminProfilesDemo.spec.ts](tests/browser/adminProfilesDemo.spec.ts.md) |
| `tests/browser/adminProfileSupport.ts` | [tests/browser/adminProfileSupport.ts](tests/browser/adminProfileSupport.ts.md) |

T5 adds E2E-13-01–07 and E2E-13-11 with `@t13-T5` plus the documented cross-story/regression tags. E2E-13-DEMO is opt-in under `@t13-demo` and runs in T8. The accepted E2E-08-45 amendment retains `@t08`/`@t08-T6` and adds `@cross-08-13`; only the opened target's two displayed contact values are exempted from detail-text privacy checks. T5/T7 and final T8 live gates passed on 2026-10-25/26 at 505299c plus working changes; helper units remain separate evidence.

Ticket 13 original acceptance before the sign-out correction (2026-10-26): frontend lint/typecheck/build and 1,366 units passed; real-client integration 16 passed with probe up/up. Chrome/Edge own gate 22 passed/2 expected demo skips, full cumulative 1,398 passed/8 expected demo skips, smoke 22, regression 274 and explicit demo 2 passed. Both seven-step demo logs and 14 synthetic screenshots are retained in the local ticket evidence. No ordinary test skipped; no commit or merge.

Latest [implementation review](<D:/Web Dev/medi-wish-bd/.scratch/launch-reconciliation/ticket-drafts/13 - View full Customer profiles with Admin-only authorization/evidence/2026-10-26-t13-implementation-review-loops.md>) on 2026-10-26 fixed pending-sign-out privacy in ProfileSearch/UserProfileCards. Lint/typecheck/build and 1,370 frontend units passed, as did 136 affected Chrome/Edge browser checks (two expected opt-in demo skips), 16 real-client integrations and the health probe. The historical 1,398-case browser, full compatibility and explicit demo gates were not repeated for that correction.

## Ticket 21 catalog import

The staff Import page `/staff/products/import` ([route](src/app/(staff)/staff/products/import/page.tsx.md), [`CatalogImport`](src/catalog/CatalogImport.tsx.md)) previews a CSV or XLSX file through [`src/lib/catalogImport.ts`](src/lib/catalogImport.ts.md), lists row problems, and imports every row or nothing; a retried Import re-sends the same import id. The Products heading links to it ([`ProductList`](src/catalog/ProductList.tsx.md)), and the [template](public/catalog-import-template.csv.md) is a static file. Shared changes: four `IMPORT_*` error keys ([`api.ts`](src/lib/api.ts.md), [`en.json`](messages/en.json.md)), the `upload` and `lock` [icons](src/shell/Icon.tsx.md) and the `.page-head`/`.kpi` [styles](src/app/globals.css.md). Not built (accepted deviations): Export, Recent imports, importing only the valid rows.

Unit and mounted tests: [`tests/catalogImport.test.ts`](tests/catalogImport.test.ts.md), [`tests/CatalogImport.test.tsx`](tests/CatalogImport.test.tsx.md), [`tests/apiErrors.test.ts`](tests/apiErrors.test.ts.md), [`tests/catalogPages.test.ts`](tests/catalogPages.test.ts.md) and the fixture checks [`tests/catalogImportFixtures.test.ts`](tests/catalogImportFixtures.test.ts.md). Real-backend probe: [`tests/catalogImport.integration.test.ts`](tests/catalogImport.integration.test.ts.md).

Browser tests and how to run them: [ticket-21-e2e.md](ticket-21-e2e.md).

| Project file | Documentation |
| --- | --- |
| [`tests/catalogImportFixtures.test.ts`](../tests/catalogImportFixtures.test.ts) | [`tests/catalogImportFixtures.test.ts.md`](tests/catalogImportFixtures.test.ts.md) — unit checks of the import file builders |
| [`tests/browser/catalogImportFixtures.ts`](../tests/browser/catalogImportFixtures.ts) | [`tests/browser/catalogImportFixtures.ts.md`](tests/browser/catalogImportFixtures.ts.md) — CSV/XLSX and hazardous-file builders, not a spec |
| [`tests/browser/catalogImportSupport.ts`](../tests/browser/catalogImportSupport.ts) | [`tests/browser/catalogImportSupport.ts.md`](tests/browser/catalogImportSupport.ts.md) — import routes, copy, API/database helpers and page locators, not a spec |
| [`tests/browser/catalogImportDatabase.spec.ts`](../tests/browser/catalogImportDatabase.spec.ts) | [`tests/browser/catalogImportDatabase.spec.ts.md`](tests/browser/catalogImportDatabase.spec.ts.md) — E2E-21-13 table and guards |
| [`tests/browser/catalogImportApi.spec.ts`](../tests/browser/catalogImportApi.spec.ts) | [`tests/browser/catalogImportApi.spec.ts.md`](tests/browser/catalogImportApi.spec.ts.md) — E2E-21-01 … 12 and 24 API contract |
| [`tests/browser/catalogImportUi.spec.ts`](../tests/browser/catalogImportUi.spec.ts) | [`tests/browser/catalogImportUi.spec.ts.md`](tests/browser/catalogImportUi.spec.ts.md) — E2E-21-14 … 23 and 25 Import page |
| [`tests/browser/catalogImportDemo.spec.ts`](../tests/browser/catalogImportDemo.spec.ts) | [`tests/browser/catalogImportDemo.spec.ts.md`](tests/browser/catalogImportDemo.spec.ts.md) — E2E-21-26 opt-in demonstration |

## Ticket 22 catalog export

The Products page **Export** button opens a dialog that downloads every Product matching the applied filters as CSV or Excel (.xlsx). See the [development contract and status](ticket-22-e2e.md).

| Project file | Documentation |
| --- | --- |
| `src/lib/catalogExport.ts` | [src/lib/catalogExport.ts](src/lib/catalogExport.ts.md) — export path, client and file save |
| `src/catalog/ProductExportDialog.tsx` | [src/catalog/ProductExportDialog.tsx](src/catalog/ProductExportDialog.tsx.md) — format choice, busy and failure states |
| `src/catalog/ProductList.tsx` | [src/catalog/ProductList.tsx](src/catalog/ProductList.tsx.md#ticket-22) — Export button and download status |
| `src/shell/Icon.tsx` | [src/shell/Icon.tsx](src/shell/Icon.tsx.md) — `download` icon |
| `messages/en.json` | [messages/en.json](messages/en.json.md) — `catalog.export*` copy |
| `src/app/globals.css` | [src/app/globals.css](src/app/globals.css.md) — dialog fieldset reset |
| `tests/catalogExport.test.ts` | [tests/catalogExport.test.ts](tests/catalogExport.test.ts.md) — F-1–F-7 |
| `tests/catalogPages.test.ts` | [tests/catalogPages.test.ts](tests/catalogPages.test.ts.md#ticket-22) — F-8–F-14 |
| `tests/catalogExportSupport.test.ts` | [tests/catalogExportSupport.test.ts](tests/catalogExportSupport.test.ts.md) — P-1–P-7 |
| `tests/catalogExport.integration.test.ts` | [tests/catalogExport.integration.test.ts](tests/catalogExport.integration.test.ts.md) — anonymous 401 probe |
| `tests/browser/catalogExportSupport.ts` | [tests/browser/catalogExportSupport.ts](tests/browser/catalogExportSupport.ts.md) — helpers, not a spec |
| `tests/browser/catalogExportApi.spec.ts` | [tests/browser/catalogExportApi.spec.ts](tests/browser/catalogExportApi.spec.ts.md) — E2E-22-01–19 |
| `tests/browser/catalogExportUi.spec.ts` | [tests/browser/catalogExportUi.spec.ts](tests/browser/catalogExportUi.spec.ts.md) — E2E-22-20–29 |
| `tests/browser/catalogExchange.spec.ts` | [tests/browser/catalogExchange.spec.ts](tests/browser/catalogExchange.spec.ts.md) — E2E-22-30–32, export then re-import unchanged (with Ticket 21) |

## Ticket 22.01 derived export columns

The export gains five `derived.*` price and Discount columns that the import ignores; the export hint names derived prices and the Import page notes rows with edited derived cells. Browser tests were written first. See the [development contract and status](ticket-22.01-e2e.md).

| Project file | Documentation |
| --- | --- |
| `messages/en.json` | [messages/en.json](messages/en.json.md) — new `catalog.exportHint`, `catalogImport.derivedNotice` |
| `src/lib/catalogImport.ts` | [src/lib/catalogImport.ts](src/lib/catalogImport.ts.md) — `derivedCellsIgnored` in the report projection |
| `src/catalog/CatalogImport.tsx` | [src/catalog/CatalogImport.tsx](src/catalog/CatalogImport.tsx.md) — muted derived note in the preview and with the result |
| `tests/catalogImport.test.ts` | [tests/catalogImport.test.ts](tests/catalogImport.test.ts.md) — U-F1 |
| `tests/CatalogImport.test.tsx` | [tests/CatalogImport.test.tsx](tests/CatalogImport.test.tsx.md) — U-F2 |
| `tests/catalogPages.test.ts` | [tests/catalogPages.test.ts](tests/catalogPages.test.ts.md#ticket-22) — F-9 hint text |
| `tests/browser/catalogExportDerivedSupport.ts` | [tests/browser/catalogExportDerivedSupport.ts](tests/browser/catalogExportDerivedSupport.ts.md) — fixture F4, snapshots, tamper and rebuild helpers, not a spec |
| `tests/browser/catalogExportDerivedApi.spec.ts` | [tests/browser/catalogExportDerivedApi.spec.ts](tests/browser/catalogExportDerivedApi.spec.ts.md) — E2E-2201-01–19 |
| `tests/browser/catalogExportDerivedUi.spec.ts` | [tests/browser/catalogExportDerivedUi.spec.ts](tests/browser/catalogExportDerivedUi.spec.ts.md) — E2E-2201-20–25 |
| `tests/browser/catalogExportSupport.ts` | [tests/browser/catalogExportSupport.ts](tests/browser/catalogExportSupport.ts.md) — 20-name `HEADERS`, `expectedDerived`, `cellOf`, `fileRows` |
| `tests/browser/catalogImportSupport.ts` | [tests/browser/catalogImportSupport.ts](tests/browser/catalogImportSupport.ts.md) — `derivedCellsIgnored` report key and the derived note |
| `tests/catalogExportSupport.test.ts` | [tests/catalogExportSupport.test.ts](tests/catalogExportSupport.test.ts.md) — P-5–P-7 |

## Ticket 20 catalog data cache implementation

The public catalog reads (categories, category pages, Product details, homepage offers and, since Ticket 49, Most Sold) are kept in Next's in-memory server data cache under a key carrying the catalog version and Dhaka business date, read once per document request from `GET /api/catalog/version`; a failed version read renders uncached with one WARN per transition. Store HTML stays dynamic; search, price, version and every private call stay `no-store`. No UI or message change. See [architecture](code-architecture.md#ticket-20-catalog-data-cache).

| Source | Documentation |
| --- | --- |
| `src/lib/api.ts` | [Cache option and per-call timeout](src/lib/api.ts.md#ticket-20-cache-option-and-per-call-timeout) |
| `src/lib/storefront.ts` | [Catalog version and cached reads](src/lib/storefront.ts.md#ticket-20-catalog-version-and-cached-reads) |
| `src/storefront/catalogVersion.ts` | [Per-request catalog key](src/storefront/catalogVersion.ts.md) |
| `src/storefront/loaders.ts` | [Catalog key in the loaders](src/storefront/loaders.ts.md#ticket-20-catalog-key) |
| `next.config.ts` | [Memory-only fetch cache](next.config.ts.md#ticket-20-memory-only-fetch-cache) |
| `tests/storefront.test.ts` | [Cache classification units](tests/storefront.test.ts.md) |
| `tests/catalogVersion.test.ts` | [Catalog key and loader units](tests/catalogVersion.test.ts.md) |

## Ticket 20 acceptance tests

Written test-first on 2026-12-04 and passing against the Ticket 20 implementation since T5. See [contract, commands and results](ticket-20-e2e.md). Changed existing helpers: [test API](tests/browser/testApi.ts.md) (`cachedSitePort`/`cachedSiteUrl` and CORS for the cached site on 3118), [Offers helpers](tests/browser/homeOffersSupport.ts.md) and [search helpers](tests/browser/searchSupport.ts.md) (bump the catalog version after SQL writes), [second site](tests/browser/storefrontServer.ts.md) (`pid`, full output and a per-start log file), [storefront pages](tests/browser/storefrontPages.spec.ts.md) (E2E-17-05 read budget) and [Offers outage](tests/browser/homeOffersOutage.spec.ts.md) (bumps the catalog version on each adapter mode switch).

| Source | Documentation |
| --- | --- |
| `tests/browser/catalogCacheSupport.ts` | [tests/browser/catalogCacheSupport.ts](tests/browser/catalogCacheSupport.ts.md) — helpers, counting adapter and cached site, not a spec |
| `tests/catalogCacheSupport.test.ts` | [tests/catalogCacheSupport.test.ts](tests/catalogCacheSupport.test.ts.md) — helper and adapter units |
| `tests/browser/catalogCacheApi.spec.ts` | [tests/browser/catalogCacheApi.spec.ts](tests/browser/catalogCacheApi.spec.ts.md) — E2E-20-01–06 |
| `tests/browser/catalogCachePages.spec.ts` | [tests/browser/catalogCachePages.spec.ts](tests/browser/catalogCachePages.spec.ts.md) — E2E-20-07–15 |
| `tests/browser/catalogCacheOutage.spec.ts` | [tests/browser/catalogCacheOutage.spec.ts](tests/browser/catalogCacheOutage.spec.ts.md) — E2E-20-16–18, 28–30 |
| `tests/browser/catalogCacheRegression.spec.ts` | [tests/browser/catalogCacheRegression.spec.ts](tests/browser/catalogCacheRegression.spec.ts.md) — E2E-20-19–24 |
| `tests/browser/catalogCacheSmoke.spec.ts` | [tests/browser/catalogCacheSmoke.spec.ts](tests/browser/catalogCacheSmoke.spec.ts.md) — E2E-20-25, 26 |
| `tests/browser/catalogCacheFreshness.spec.ts` | [tests/browser/catalogCacheFreshness.spec.ts](tests/browser/catalogCacheFreshness.spec.ts.md) — E2E-20-27, 31 |

## Ticket 23 guest cart acceptance tests

Browser and helper tests for the anonymous guest cart (`POST /api/cart/quote`, the card and Product page cart actions, the header cart link and `/cart`), written test-first before the feature. The implementation rows are in [Ticket 23 guest cart implementation](#ticket-23-guest-cart-implementation). Coverage, commands and status: [ticket-23-e2e.md](ticket-23-e2e.md).

| Project file | Documentation |
| --- | --- |
| `tests/cartSupport.test.ts` | [tests/cartSupport.test.ts](tests/cartSupport.test.ts.md) — unit checks of `paddedJson`, stored and request lines, header count copy and the Ticket 24 helpers |
| `tests/browser/cartSupport.ts` | [tests/browser/cartSupport.ts](tests/browser/cartSupport.ts.md) — quote and account-cart contracts, storage, barriers and page locators, not a spec |
| `tests/browser/cartPages.spec.ts` | [tests/browser/cartPages.spec.ts](tests/browser/cartPages.spec.ts.md) — E2E-23-01–04, 07–10 |
| `tests/browser/cartApi.spec.ts` | [tests/browser/cartApi.spec.ts](tests/browser/cartApi.spec.ts.md) — E2E-23-05 quote contract |
| `tests/browser/cartOutage.spec.ts` | [tests/browser/cartOutage.spec.ts](tests/browser/cartOutage.spec.ts.md) — E2E-23-06 loading, failure and Try again |
| `tests/browser/cartRegression.spec.ts` | [tests/browser/cartRegression.spec.ts](tests/browser/cartRegression.spec.ts.md) — R-1–R-5 |
| `tests/browser/cartSmoke.spec.ts` | [tests/browser/cartSmoke.spec.ts](tests/browser/cartSmoke.spec.ts.md) — T7 smoke |
| `tests/browser/cartA11y.spec.ts` | [tests/browser/cartA11y.spec.ts](tests/browser/cartA11y.spec.ts.md) — T7 accessibility and blocked storage |

## Ticket 24 account cart acceptance tests

Browser and helper tests for the account cart (`/api/user/me/cart`) and the merge of a guest cart at sign-in, written test-first on 2026-12-05 before the feature. Helpers are in `tests/browser/cartSupport.ts` and their unit checks in `tests/cartSupport.test.ts` (rows above). Coverage, commands and status: [ticket-24-e2e.md](ticket-24-e2e.md).

| Project file | Documentation |
| --- | --- |
| `tests/browser/accountCartPages.spec.ts` | [tests/browser/accountCartPages.spec.ts](tests/browser/accountCartPages.spec.ts.md) — E2E-24-01–06, 08 |
| `tests/browser/accountCartOutage.spec.ts` | [tests/browser/accountCartOutage.spec.ts](tests/browser/accountCartOutage.spec.ts.md) — E2E-24-07 failures, retry and loading |
| `tests/browser/accountCartApi.spec.ts` | [tests/browser/accountCartApi.spec.ts](tests/browser/accountCartApi.spec.ts.md) — E2E-24-09 contract |
| `tests/browser/accountCartRegression.spec.ts` | [tests/browser/accountCartRegression.spec.ts](tests/browser/accountCartRegression.spec.ts.md) — R-1–R-3, S-2, Rec-4, E4, E13 |
| `tests/browser/accountCartSmoke.spec.ts` | [tests/browser/accountCartSmoke.spec.ts](tests/browser/accountCartSmoke.spec.ts.md) — T7 smoke |
| `tests/browser/accountCartA11y.spec.ts` | [tests/browser/accountCartA11y.spec.ts](tests/browser/accountCartA11y.spec.ts.md) — T7 accessibility and blocked storage |
| `docs/ticket-24-e2e.md` | [ticket-24-e2e.md](ticket-24-e2e.md) — coverage map, commands, red-run record and open points |

## Ticket 25 COD checkout acceptance tests

Browser and helper tests for COD checkout (`/checkout`, the `/cart` Delivery, Total and **Checkout** additions, guest and account placement), written test-first on 2026-12-06 before the feature. Existing cart, address and matrix specs gained `@cross-NN-25` checks (rows above, in their own sections). Coverage, commands and status: [ticket-25-e2e.md](ticket-25-e2e.md).

| Project file | Documentation |
| --- | --- |
| `tests/checkoutSupport.test.ts` | [tests/checkoutSupport.test.ts](tests/checkoutSupport.test.ts.md) — unit checks of the patterns, money, placement body, storage, SQL scope and matchers |
| `tests/browser/checkoutSupport.ts` | [tests/browser/checkoutSupport.ts](tests/browser/checkoutSupport.ts.md) — placement contracts, network control, Order readers and page locators, not a spec |
| `tests/browser/checkoutPages.spec.ts` | [tests/browser/checkoutPages.spec.ts](tests/browser/checkoutPages.spec.ts.md) — E2E-25-01–07, 13 |
| `tests/browser/checkoutRecovery.spec.ts` | [tests/browser/checkoutRecovery.spec.ts](tests/browser/checkoutRecovery.spec.ts.md) — E2E-25-08a, 08b, 09 |
| `tests/browser/checkoutRegression.spec.ts` | [tests/browser/checkoutRegression.spec.ts](tests/browser/checkoutRegression.spec.ts.md) — E2E-25-10 password hygiene |
| `tests/browser/checkoutSmoke.spec.ts` | [tests/browser/checkoutSmoke.spec.ts](tests/browser/checkoutSmoke.spec.ts.md) — E2E-25-11 smoke |
| `tests/browser/checkoutA11y.spec.ts` | [tests/browser/checkoutA11y.spec.ts](tests/browser/checkoutA11y.spec.ts.md) — E2E-25-12 accessibility and layout |
| `docs/ticket-25-e2e.md` | [ticket-25-e2e.md](ticket-25-e2e.md) — coverage map, commands and open points |

## Ticket 26 order notification acceptance tests

Frontend tests for durable Order notifications, written test-first on 2026-12-07 and green against the uncommitted Ticket 26 backend (base `ed1deb7`) on 2026-12-08: focused units 132 passed, N-26-01 2 passed with the account journey run, `@t26` 1 passed, `@t25` regression 15 passed. They cover the Moderator's notification status read, the `capture` provider's files, and a guest SMS without the password. The [test API](tests/browser/testApi.ts.md) now starts the jar with the capture provider and a run-owned capture directory, and always leaves `notification_deliveries` out of `tableFingerprints` ([harness units](tests/testApi.test.ts.md)). Coverage, commands and status: [ticket-26-e2e.md](ticket-26-e2e.md). The post-merge sanity run on `dev` at `91f4653` (2026-12-08) passed N-26-01 (2 passed) and `npm run probe`; the partial cumulative results of that day, including a full browser run that did not complete, are recorded there.

| Project file | Documentation |
| --- | --- |
| `tests/browser/notificationStatus.ts` | [tests/browser/notificationStatus.ts](tests/browser/notificationStatus.ts.md) — status route client and projection check, delivery poll, capture-file reader, per-Order row counts; leaf-only, not a spec |
| `tests/notificationStatus.test.ts` | [tests/notificationStatus.test.ts](tests/notificationStatus.test.ts.md) — unit checks of the projection, poll, capture format and SQL guards |
| `tests/orderNotifications.integration.test.ts` | [tests/orderNotifications.integration.test.ts](tests/orderNotifications.integration.test.ts.md) — N-26-01 account SMS and email `SENT` (skipped without the harness's `MEDI_WISH_TEST_SCHEMA`); always-run Customer `403` |
| `tests/browser/orderNotificationsApi.spec.ts` | [tests/browser/orderNotificationsApi.spec.ts](tests/browser/orderNotificationsApi.spec.ts.md) — E2E-26-01 guest SMS through the capture provider, no password anywhere (Chrome only) |
| `docs/ticket-26-e2e.md` | [ticket-26-e2e.md](ticket-26-e2e.md) — contract, coverage map, commands and open points |

## Ticket 33 Order history acceptance tests

Browser, helper and integration tests for the signed-in Order history and Order details (`/account/orders`, `/account/orders/{id}`, `GET /api/user/me/orders[/{id}]`), written test-first on 2026-12-07 before the feature. `tests/browser/checkoutSupport.ts` gained `placeGuestOrderThroughApi` and `orderIdOf` (rows above) and `matrix.spec.ts` the empty `/account/orders` walk. Coverage, commands and status: [ticket-33-e2e.md](ticket-33-e2e.md).

| Project file | Documentation |
| --- | --- |
| `tests/orderHistorySupport.test.ts` | [tests/orderHistorySupport.test.ts](tests/orderHistorySupport.test.ts.md) — unit checks of the page and detail checks, the 404 comparison, the snapshot, the API client and the matchers |
| `tests/browser/orderHistorySupport.ts` | [tests/browser/orderHistorySupport.ts](tests/browser/orderHistorySupport.ts.md) — history contract, checks, API client, fixtures, matchers and page locators, not a spec |
| `tests/browser/accountOrdersPages.spec.ts` | [tests/browser/accountOrdersPages.spec.ts](tests/browser/accountOrdersPages.spec.ts.md) — E2E-33-01–03 |
| `tests/browser/accountOrdersApi.spec.ts` | [tests/browser/accountOrdersApi.spec.ts](tests/browser/accountOrdersApi.spec.ts.md) — E2E-33-04 contract and read-only reads |
| `tests/browser/accountOrdersRegression.spec.ts` | [tests/browser/accountOrdersRegression.spec.ts](tests/browser/accountOrdersRegression.spec.ts.md) — E2E-33-10, 12, 15, 16 |
| `tests/browser/accountOrdersSmoke.spec.ts` | [tests/browser/accountOrdersSmoke.spec.ts](tests/browser/accountOrdersSmoke.spec.ts.md) — E2E-33-20 smoke |
| `tests/browser/accountOrdersA11y.spec.ts` | [tests/browser/accountOrdersA11y.spec.ts](tests/browser/accountOrdersA11y.spec.ts.md) — E2E-33-21 accessibility and layout |
| `tests/browser/accountOrdersDemo.spec.ts` | [tests/browser/accountOrdersDemo.spec.ts](tests/browser/accountOrdersDemo.spec.ts.md) — E2E-33-30 opt-in demonstration |
| `tests/orders.integration.test.ts` | [Order history against the real API](tests/orders.integration.test.ts.md) — anonymous `401`, placed Order listed and read, unknown id `404` |
| `docs/ticket-33-e2e.md` | [ticket-33-e2e.md](ticket-33-e2e.md) — coverage map, commands and verification record |

## Ticket 30 guest Order tracking acceptance tests

Browser, helper and integration tests for viewing one guest Order by Tracking Number and password (`/track`, `/track/order`, `/api/guest-orders/lookup` and `/current`), written test-first on 2026-12-08 before the feature. `checkoutSupport.ts` exports `csrfToken` and returns `placedAt`, `testApi.ts` raises the per-client lookup limit, `matrix.spec.ts` walks `/track`, E2E-25-01 checks the placed view has no tracking link and E2E-33-01 checks the **Track it here** prompt (rows above). Coverage, commands and status: [ticket-30-e2e.md](ticket-30-e2e.md).

| Project file | Documentation |
| --- | --- |
| `tests/guestTrackingSupport.test.ts` | [tests/guestTrackingSupport.test.ts](tests/guestTrackingSupport.test.ts.md) — unit checks of the contract, body, cookie, refusal and token checks, the API client, matchers and SQL helpers |
| `tests/browser/guestTrackingSupport.ts` | [tests/browser/guestTrackingSupport.ts](tests/browser/guestTrackingSupport.ts.md) — tracking contract, checks, API client, SQL helpers, matchers and page helpers, not a spec |
| `tests/browser/guestTrackingPages.spec.ts` | [tests/browser/guestTrackingPages.spec.ts](tests/browser/guestTrackingPages.spec.ts.md) — E2E-30-01, 02, 04 |
| `tests/browser/guestTrackingApi.spec.ts` | [tests/browser/guestTrackingApi.spec.ts](tests/browser/guestTrackingApi.spec.ts.md) — E2E-30-03 API contract |
| `tests/browser/guestTrackingRegression.spec.ts` | [tests/browser/guestTrackingRegression.spec.ts](tests/browser/guestTrackingRegression.spec.ts.md) — E2E-30-10, 15, 16, 17 |
| `tests/browser/guestTrackingSecurity.spec.ts` | [tests/browser/guestTrackingSecurity.spec.ts](tests/browser/guestTrackingSecurity.spec.ts.md) — E2E-30-11–14 |
| `tests/browser/guestTrackingSmoke.spec.ts` | [tests/browser/guestTrackingSmoke.spec.ts](tests/browser/guestTrackingSmoke.spec.ts.md) — E2E-30-20 smoke |
| `tests/browser/guestTrackingA11y.spec.ts` | [tests/browser/guestTrackingA11y.spec.ts](tests/browser/guestTrackingA11y.spec.ts.md) — E2E-30-21 accessibility and layout |
| `tests/browser/guestTrackingDemo.spec.ts` | [tests/browser/guestTrackingDemo.spec.ts](tests/browser/guestTrackingDemo.spec.ts.md) — E2E-30-30 opt-in demonstration |
| `tests/guestTracking.integration.test.ts` | [Guest tracking against the real API](tests/guestTracking.integration.test.ts.md) — mismatch, open, read without `id`, end |
| `docs/ticket-30-e2e.md` | [ticket-30-e2e.md](ticket-30-e2e.md) — contract, coverage map, commands and status |

## Ticket 44 guest Order lookup acceptance tests

E2E test plan for the Admin and Moderator guest-Order list filtered by checkout mobile and Tracking Number, drafted on 2026-12-08 with the implementation plan. Cases E2E-44-01–04, 10–14, 20, 21, 30, N-44-01, cross-story tags with Tickets 08, 25, 30, 33 and 34, and the sanity subset: [ticket-44-e2e.md](ticket-44-e2e.md). The specs, helpers and N-44-01 were written test-first on 2026-12-08, not run against a server; `staffRoles.spec.ts` (E2E-08-29 **Guest orders** link) changed with them.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-44-e2e.md` | [ticket-44-e2e.md](ticket-44-e2e.md) — contract, cases, isolation, cross-story map, commands and verification record |
| `tests/guestOrdersSupport.test.ts` | [tests/guestOrdersSupport.test.ts](tests/guestOrdersSupport.test.ts.md) — unit checks of the search page checks, request body check, API client and matcher |
| `tests/browser/guestOrdersSupport.ts` | [tests/browser/guestOrdersSupport.ts](tests/browser/guestOrdersSupport.ts.md) — guest Order search contract, checks, API client, matchers and page object, not a spec |
| `tests/browser/guestOrdersPages.spec.ts` | [tests/browser/guestOrdersPages.spec.ts](tests/browser/guestOrdersPages.spec.ts.md) — E2E-44-01, 03 (browser), 04 |
| `tests/browser/guestOrdersApi.spec.ts` | [tests/browser/guestOrdersApi.spec.ts](tests/browser/guestOrdersApi.spec.ts.md) — E2E-44-02 contract and projection, API halves of 03, 11, 12 |
| `tests/browser/guestOrdersRegression.spec.ts` | [tests/browser/guestOrdersRegression.spec.ts](tests/browser/guestOrdersRegression.spec.ts.md) — E2E-44-10–14 |
| `tests/browser/guestOrdersSmoke.spec.ts` | [tests/browser/guestOrdersSmoke.spec.ts](tests/browser/guestOrdersSmoke.spec.ts.md) — E2E-44-20 smoke |
| `tests/browser/guestOrdersA11y.spec.ts` | [tests/browser/guestOrdersA11y.spec.ts](tests/browser/guestOrdersA11y.spec.ts.md) — E2E-44-21 accessibility and layout |
| `tests/browser/guestOrdersDemo.spec.ts` | [tests/browser/guestOrdersDemo.spec.ts](tests/browser/guestOrdersDemo.spec.ts.md) — E2E-44-30 opt-in demonstration |
| `tests/staffGuestOrders.integration.test.ts` | [Guest Order search against the real API](tests/staffGuestOrders.integration.test.ts.md) — N-44-01 Customer `403`, find by mobile and Tracking Number, bounded `400` |

## Ticket 45 guest password regeneration acceptance tests

E2E test plan for Admin and Moderator regenerating one guest Order's password after recorded manual verification, with cases E2E-45-01–05, 10–15, 20, 21, 30, N-45-01 and the cross-story tags with Tickets 25, 30, 34 and 44: [ticket-45-e2e.md](ticket-45-e2e.md). The specs, helpers and N-45-01 were written test-first on 2026-12-08.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-45-e2e.md` | [ticket-45-e2e.md](ticket-45-e2e.md) — contract, cases, isolation, cross-story map, commands and verification record |
| `tests/guestPasswordSupport.test.ts` | [tests/guestPasswordSupport.test.ts](tests/guestPasswordSupport.test.ts.md) — unit checks of the answer, error, request and SQL helpers |
| `tests/browser/guestPasswordSupport.ts` | [tests/browser/guestPasswordSupport.ts](tests/browser/guestPasswordSupport.ts.md) — contract, checks, API client, audit readers, matchers and page object, not a spec |
| `tests/browser/guestPasswordPages.spec.ts` | [tests/browser/guestPasswordPages.spec.ts](tests/browser/guestPasswordPages.spec.ts.md) — E2E-45-01, 02, 04, 05 (browser) |
| `tests/browser/guestPasswordApi.spec.ts` | [tests/browser/guestPasswordApi.spec.ts](tests/browser/guestPasswordApi.spec.ts.md) — E2E-45-03, 05 and the API halves of 11, 13, 14 |
| `tests/browser/guestPasswordRegression.spec.ts` | [tests/browser/guestPasswordRegression.spec.ts](tests/browser/guestPasswordRegression.spec.ts.md) — E2E-45-10–15 |
| `tests/browser/guestPasswordSmoke.spec.ts` | [tests/browser/guestPasswordSmoke.spec.ts](tests/browser/guestPasswordSmoke.spec.ts.md) — E2E-45-20 smoke |
| `tests/browser/guestPasswordA11y.spec.ts` | [tests/browser/guestPasswordA11y.spec.ts](tests/browser/guestPasswordA11y.spec.ts.md) — E2E-45-21 accessibility and layout |
| `tests/browser/guestPasswordDemo.spec.ts` | [tests/browser/guestPasswordDemo.spec.ts](tests/browser/guestPasswordDemo.spec.ts.md) — E2E-45-30 opt-in demonstration |
| `tests/staffGuestPassword.integration.test.ts` | [Guest password against the real API](tests/staffGuestPassword.integration.test.ts.md) — N-45-01 Customer `403`, regenerate, replay, not verified, bounded errors |

## Ticket 32 guest password email acceptance tests

E2E test plan for the optional immediate guest password email (Admin option on `/admin/settings`, the checkout **Email (optional)** field, **Email it to me** on the Order placed view): [ticket-32-e2e.md](ticket-32-e2e.md).

| Project file | Documentation |
| --- | --- |
| `docs/ticket-32-e2e.md` | [ticket-32-e2e.md](ticket-32-e2e.md) — contract, cases, isolation, cross-story map, commands and verification record |
| `tests/browser/guestPasswordEmailPages.spec.ts` | [tests/browser/guestPasswordEmailPages.spec.ts](tests/browser/guestPasswordEmailPages.spec.ts.md) — E2E-32-01, 02, 04, 05 |
| `tests/browser/guestPasswordEmailA11y.spec.ts` | [tests/browser/guestPasswordEmailA11y.spec.ts](tests/browser/guestPasswordEmailA11y.spec.ts.md) — E2E-32-21 keyboard, labels and layouts |

## Ticket 34 staff Order review acceptance tests

E2E test plan for the Admin and Moderator Order queue and the `Placed → Confirmed` command, drafted on 2026-12-08 and aligned with the implementation plan (routes, size 20, sort, `409 STALE_UPDATE` for every refused confirm, email-only `ORDER_CONFIRMED`) before any spec. Cases E2E-34-01–06, 10–16, 20, 21 and 30, N-34-01, cross-story tags with Tickets 03, 08, 12, 13, 14, 25, 26 and 33, and the sanity subset: [ticket-34-e2e.md](ticket-34-e2e.md). The specs, helpers and N-34-01 were written test-first on 2026-12-08; `notificationStatus.ts` (`awaitDeliveryState` event filter), `orderHistorySupport.ts` (`CONFIRMED`) and `staffRoles.spec.ts` (E2E-08-29 **Orders** link) changed with them.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-34-e2e.md` | [ticket-34-e2e.md](ticket-34-e2e.md) — cases, isolation, cross-story map, commands and verification record |
| `tests/staffOrdersSupport.test.ts` | [tests/staffOrdersSupport.test.ts](tests/staffOrdersSupport.test.ts.md) — unit checks of the queue and detail checks, error envelope, API client, captures, SQL readers and matchers |
| `tests/browser/staffOrdersSupport.ts` | [tests/browser/staffOrdersSupport.ts](tests/browser/staffOrdersSupport.ts.md) — staff Order contract, checks, API client, SQL readers, matchers and page objects, not a spec |
| `tests/browser/staffOrdersPages.spec.ts` | [tests/browser/staffOrdersPages.spec.ts](tests/browser/staffOrdersPages.spec.ts.md) — E2E-34-01, 02, 03, 05 |
| `tests/browser/staffOrdersApi.spec.ts` | [tests/browser/staffOrdersApi.spec.ts](tests/browser/staffOrdersApi.spec.ts.md) — E2E-34-04 contract and bounds, E2E-34-06 message channels |
| `tests/browser/staffOrdersRegression.spec.ts` | [tests/browser/staffOrdersRegression.spec.ts](tests/browser/staffOrdersRegression.spec.ts.md) — E2E-34-10–16 |
| `tests/browser/staffOrdersSmoke.spec.ts` | [tests/browser/staffOrdersSmoke.spec.ts](tests/browser/staffOrdersSmoke.spec.ts.md) — E2E-34-20 smoke |
| `tests/browser/staffOrdersA11y.spec.ts` | [tests/browser/staffOrdersA11y.spec.ts](tests/browser/staffOrdersA11y.spec.ts.md) — E2E-34-21 accessibility and layout |
| `tests/browser/staffOrdersDemo.spec.ts` | [tests/browser/staffOrdersDemo.spec.ts](tests/browser/staffOrdersDemo.spec.ts.md) — E2E-34-30 opt-in demonstration |
| `tests/staffOrders.integration.test.ts` | [Staff Orders against the real API](tests/staffOrders.integration.test.ts.md) — N-34-01 anonymous `401`, Customer `403`, find, confirm, re-read and stale `409` |

## Ticket 23 guest cart implementation

The browser flow of the guest cart (23.T3): a `sessionStorage` cart store, **Add** on every Product card, the Product page quantity form, the header cart link and `/cart`, priced only by `POST /api/cart/quote` ([flow](code-architecture.md#ticket-23-guest-cart-flow)). Sign-out clears the cart; an expired session keeps it.

| Project file | Documentation |
| --- | --- |
| `src/cart/cartStore.ts` | [Cart store](src/cart/cartStore.ts.md) |
| `src/cart/AddToCartButton.tsx` | [Card Add and stepper](src/cart/AddToCartButton.tsx.md) |
| `src/cart/AddToCartForm.tsx` | [Product page cart form](src/cart/AddToCartForm.tsx.md) |
| `src/cart/CartLink.tsx` | [Header cart link](src/cart/CartLink.tsx.md) |
| `src/cart/CartView.tsx` | [Cart page view](src/cart/CartView.tsx.md) |
| `src/lib/cartQuote.ts` | [Quote client and projection](src/lib/cartQuote.ts.md) |
| `src/app/(store)/cart/page.tsx` | [Cart route](<src/app/(store)/cart/page.tsx.md>) |
| `src/lib/publicCards.ts` | [Browser-safe card projection](src/lib/publicCards.ts.md) — `moneyPattern` exported |
| `src/storefront/ProductCard.tsx` | [Product card](src/storefront/ProductCard.tsx.md) — Add control |
| `src/storefront/ProductDetailsView.tsx` | [Details view](src/storefront/ProductDetailsView.tsx.md) — cart form |
| `src/storefront/HomeOffers.tsx` | [Home offers](src/storefront/HomeOffers.tsx.md) — Add through the card, no source change |
| `src/storefront/SearchResults.tsx` | [Search results](src/storefront/SearchResults.tsx.md) — Add through the card, no source change |
| `src/app/(store)/categories/[categoryId]/page.tsx` | [Category page](<src/app/(store)/categories/[categoryId]/page.tsx.md>) — Add through the card, no source change |
| `src/shell/SiteHeader.tsx` | [Store header](src/shell/SiteHeader.tsx.md) — cart link |
| `src/auth/SessionProvider.tsx` | [Session provider](src/auth/SessionProvider.tsx.md) — `clearCart` at sign-out |
| `src/shell/Icon.tsx` | [Shared SVG icons](src/shell/Icon.tsx.md) — `cart`, `minus`, `trash` |
| `src/app/globals.css` | [Shared styles](src/app/globals.css.md) — cart styles |
| `messages/en.json` | [English strings](messages/en.json.md) — `cart` namespace, `header.accountNav` |
| `tests/cartStore.test.ts` | [Cart store units](tests/cartStore.test.ts.md) — U-F1–U-F16 |
| `tests/cartQuote.test.ts` | [Quote client units](tests/cartQuote.test.ts.md) — U-F17–U-F23 |
| `tests/AddToCartButton.test.tsx` | [Card control units](tests/AddToCartButton.test.tsx.md) — U-F24–U-F29, U-F49 |
| `tests/AddToCartForm.test.tsx` | [Product form units](tests/AddToCartForm.test.tsx.md) — U-F30–U-F33 |
| `tests/CartView.test.tsx` | [Cart page units](tests/CartView.test.tsx.md) — U-F34–U-F46, U-F50–U-F52 |
| `tests/CartLink.test.tsx` | [Header link units](tests/CartLink.test.tsx.md) — U-F47 |
| `tests/SessionProvider.test.ts` | [Session provider units](tests/SessionProvider.test.ts.md) — U-F48 |
| `tests/SiteHeader.test.ts` | [Header units](tests/SiteHeader.test.ts.md) — cart link while restoring |
| `tests/StorefrontComponents.test.tsx` | [Mounted storefront units](tests/StorefrontComponents.test.tsx.md) — the card's Add button |
| `tests/HomeOffers.test.tsx` | [Home offers units](tests/HomeOffers.test.tsx.md) — FU-09 Add buttons |
| `tests/fakeApi.ts` | [Shared fakes](tests/fakeApi.ts.md) — fake cart quote |

## Ticket 24 account cart implementation

The signed-in cart (24.T3): while a Customer is signed in, every cart control, the header count and `/cart` use the account cart on `/api/user/me/cart`; the tab's guest cart is merged into it once per session at sign-in, and the outcome is shown once on `/cart` ([flow](code-architecture.md#ticket-24-account-cart-flow)). Signed out, the Ticket 23 guest cart is unchanged apart from a **Sign in** prompt under the `/cart` summary.

| Source | Documentation |
|---|---|
| `src/cart/accountCartStore.ts` | [Account cart store](src/cart/accountCartStore.ts.md) |
| `src/cart/AccountCartSync.tsx` | [Account cart sync](src/cart/AccountCartSync.tsx.md) |
| `src/cart/useCart.ts` | [Active cart hook](src/cart/useCart.ts.md) |
| `src/cart/mergeNotice.ts` | [Merge notice](src/cart/mergeNotice.ts.md) |
| `src/lib/accountCart.ts` | [Account cart client and projection](src/lib/accountCart.ts.md) |
| `src/cart/cartStore.ts` | [Cart store](src/cart/cartStore.ts.md) — storage version 2 and merge id |
| `src/cart/CartView.tsx` | [Cart page view](src/cart/CartView.tsx.md) — account view, sign-in prompt |
| `src/cart/AddToCartButton.tsx` | [Card Add and stepper](src/cart/AddToCartButton.tsx.md) — active cart, failure note |
| `src/cart/AddToCartForm.tsx` | [Product page cart form](src/cart/AddToCartForm.tsx.md) — active cart, failure reason |
| `src/cart/CartLink.tsx` | [Header cart link](src/cart/CartLink.tsx.md) — active cart count |
| `src/lib/cartQuote.ts` | [Quote client and projection](src/lib/cartQuote.ts.md) — `projectCartLines` |
| `src/auth/SessionProvider.tsx` | [Session provider](src/auth/SessionProvider.tsx.md) — merge notice cleared, `useOptionalSession` |
| `src/app/layout.tsx` | [Root layout](src/app/layout.tsx.md) — `AccountCartSync` |
| `src/app/globals.css` | [Shared styles](src/app/globals.css.md) — sign-in prompt, `aria-disabled` controls |
| `messages/en.json` | [English strings](messages/en.json.md) — account cart strings |
| `tests/accountCart.test.ts` | [Account cart client units](tests/accountCart.test.ts.md) — T24 U-F6–U-F9 |
| `tests/accountCart.integration.test.ts` | [Account cart client against the real API](tests/accountCart.integration.test.ts.md) — T5 anonymous `401` and signed-in empty cart |
| `tests/accountCartStore.test.ts` | [Account cart store units](tests/accountCartStore.test.ts.md) — T24 U-F10–U-F20 |
| `tests/mergeNotice.test.ts` | [Merge notice units](tests/mergeNotice.test.ts.md) — T24 U-F21–U-F23 |
| `tests/useCart.test.tsx` | [Active cart and sync units](tests/useCart.test.tsx.md) — T24 U-F24–U-F28 |
| `tests/accountCartView.test.tsx` | [Signed-in cart UI units](tests/accountCartView.test.tsx.md) — T24 U-F29–U-F40 |
| `tests/cartStore.test.ts` | [Cart store units](tests/cartStore.test.ts.md) — T24 U-F1–U-F5 |
| `tests/CartView.test.tsx` | [Cart page units](tests/CartView.test.tsx.md) — sign-in prompt |
| `tests/SessionProvider.test.ts` | [Session provider units](tests/SessionProvider.test.ts.md) — T24 U-F41 |
| `tests/fakeApi.ts` | [Shared fakes](tests/fakeApi.ts.md) — fake account cart server |

## Ticket 25 checkout implementation

COD checkout (25.T3): `/cart` gains Delivery, Total and **Checkout**; `/checkout` places one Order from the guest or account cart with a retry-safe placement id, and the Order placed view shows the Tracking Number (and, for a new guest Order, the once-only password) ([flow](code-architecture.md#ticket-25-checkout-flow)).

| Source | Documentation |
|---|---|
| `src/app/(store)/checkout/page.tsx` | [`/checkout` route](src/app/(store)/checkout/page.tsx.md) |
| `src/checkout/CheckoutView.tsx` | [Checkout view](src/checkout/CheckoutView.tsx.md) |
| `src/checkout/OrderPlaced.tsx` | [Order placed view](src/checkout/OrderPlaced.tsx.md) |
| `src/checkout/placementAttempt.ts` | [Placement retry memory](src/checkout/placementAttempt.ts.md) |
| `src/checkout/useDeliveryFee.ts` | [Delivery Fee hook](src/checkout/useDeliveryFee.ts.md) |
| `src/lib/checkout.ts` | [Checkout client and projection](src/lib/checkout.ts.md) |
| `src/lib/session.ts` | [Session client](src/lib/session.ts.md) — `csrfToken` |
| `src/cart/CartView.tsx` | [Cart page view](src/cart/CartView.tsx.md) — Delivery, Total, Checkout |
| `src/app/globals.css` | [Shared styles](src/app/globals.css.md) — checkout and Order placed styles |
| `messages/en.json` | [English strings](messages/en.json.md) — `checkout` namespace, cart Delivery and Total |
| `tests/checkout.test.ts` | [Checkout client units](tests/checkout.test.ts.md) — U-F1–U-F3 |
| `tests/placementAttempt.test.ts` | [Retry memory units](tests/placementAttempt.test.ts.md) — U-F4 |
| `tests/CheckoutView.test.tsx` | [Checkout view units](tests/CheckoutView.test.tsx.md) — U-F5–U-F10 |
| `tests/OrderPlaced.test.tsx` | [Order placed units](tests/OrderPlaced.test.tsx.md) — U-F11–U-F12 |
| `tests/CartView.test.tsx` | [Cart page units](tests/CartView.test.tsx.md) — U-F13 |
| `tests/accountCartView.test.tsx` | [Signed-in cart UI units](tests/accountCartView.test.tsx.md) — U-F13 |
| `tests/checkout.integration.test.ts` | [Checkout client against the real API](tests/checkout.integration.test.ts.md) — fee read, `401`/`403` envelopes, account `201` then `200` replay (the placement runs under the test API harness) |

## Ticket 33 Order history implementation

Signed-in Order history (33.T3): `/account` and the account Order placed view link to **My orders** (`/account/orders`), a 20-per-page list of the account's Orders, newest first; each row opens `/account/orders/{id}` with the stored lines, Delivery, Total and a "Delivery and history" disclosure ([flow](code-architecture.md#ticket-33-order-history-flow)). The post-merge sanity run on `dev` at `91f4653` (2026-12-08) passed E2E-33-20 on Chrome and Edge and `npm run probe` ([verification](ticket-33-e2e.md#verification)).

| Source | Documentation |
|---|---|
| `src/app/(store)/account/orders/page.tsx` | [`/account/orders` route](<src/app/(store)/account/orders/page.tsx.md>) |
| `src/app/(store)/account/orders/[orderId]/page.tsx` | [`/account/orders/[orderId]` route](<src/app/(store)/account/orders/[orderId]/page.tsx.md>) |
| `src/orders/OrderHistory.tsx` | [Order history](src/orders/OrderHistory.tsx.md) |
| `src/orders/OrderDetail.tsx` | [Order details](src/orders/OrderDetail.tsx.md) |
| `src/lib/orders.ts` | [Order history client and projections](src/lib/orders.ts.md) |
| `src/lib/checkout.ts` | [Checkout client and projection](src/lib/checkout.ts.md) — `isMoney`, `projectSummary` exported |
| `src/lib/addresses.ts` | [Address API boundary](src/lib/addresses.ts.md) — `safeText` exported |
| `src/account/AccountSummary.tsx` | [Account summary](src/account/AccountSummary.tsx.md) — My orders link |
| `src/checkout/OrderPlaced.tsx` | [Order placed view](src/checkout/OrderPlaced.tsx.md) — account My orders link |
| `src/app/globals.css` | [Shared styles](src/app/globals.css.md) — `.narrow`, `.orders-link`, `.order-more`, `.line-item.no-thumb`, `.table .num` |
| `messages/en.json` | [English strings](messages/en.json.md) — `orders` namespace, `account.orders`, `checkout.myOrders` |
| `tests/orders.test.ts` | [Order history client units](tests/orders.test.ts.md) — U-F1 |
| `tests/OrderHistory.test.tsx` | [Order history units](tests/OrderHistory.test.tsx.md) — U-F2 |
| `tests/OrderDetail.test.tsx` | [Order details units](tests/OrderDetail.test.tsx.md) — U-F3 |
| `tests/AccountSummary.test.ts` | [Account summary units](tests/AccountSummary.test.ts.md) — U-F4 |
| `tests/OrderPlaced.test.tsx` | [Order placed units](tests/OrderPlaced.test.tsx.md) — U-F4 |
| `tests/fakeApi.ts` | [Shared fakes](tests/fakeApi.ts.md) — `orderDetailBody`, `orderRoutes` |

## Ticket 30 guest Order tracking implementation

Guest Order tracking (30.T3): the header **Track order** link and My orders' "Track it here" open `/track`, where the Tracking Number and password open `/track/order` through the HttpOnly access cookie; that view reuses Ticket 33's Order snapshot and offers **Track another order**. Without access, `/track/order` shows the form in place with a notice. The guest Order placed view gets no tracking link (plan 3.3).

| Source | Documentation |
|---|---|
| `src/app/(store)/track/page.tsx` | [`/track` route](<src/app/(store)/track/page.tsx.md>) |
| `src/app/(store)/track/order/page.tsx` | [`/track/order` route](<src/app/(store)/track/order/page.tsx.md>) |
| `src/orders/GuestTracking.tsx` | [Tracking form and tracked view](src/orders/GuestTracking.tsx.md) |
| `src/lib/guestTracking.ts` | [Guest tracking client](src/lib/guestTracking.ts.md) |
| `src/lib/orders.ts` | [Order history client and projections](src/lib/orders.ts.md) — `projectTrackedOrder`, `TrackedOrder`, `maxDetailBytes` |
| `src/orders/OrderDetail.tsx` | [Order details](src/orders/OrderDetail.tsx.md) — exported `OrderSnapshot` |
| `src/orders/OrderProgress.tsx` | [Order progress tracker](src/orders/OrderProgress.tsx.md) — five steps, hidden for Cancelled and Returned (Ticket 41) |
| `src/orders/OrderHistory.tsx` | [Order history](src/orders/OrderHistory.tsx.md) — "Track it here" prompt |
| `src/shell/SiteHeader.tsx` | [Store header](src/shell/SiteHeader.tsx.md) — Track order link |
| `src/shell/Alert.tsx` | [Alert](src/shell/Alert.tsx.md) — `info` tone, `icon`, `urgent` |
| `src/shell/Icon.tsx` | [Shared SVG icons](src/shell/Icon.tsx.md) — `truck`, `clock`, `info` |
| `src/app/globals.css` | [Shared styles](src/app/globals.css.md) — `.alert-info` |
| `messages/en.json` | [English strings](messages/en.json.md) — `tracking` namespace, `header.trackOrder`, `orders.guestPrompt` |
| `next.config.ts` | [Tracking pages no-store](next.config.ts.md#ticket-30-tracking-pages-no-store) |
| `tests/guestTracking.test.ts` | [Guest tracking client tests](tests/guestTracking.test.ts.md) — U-F2 |
| `tests/GuestTracking.test.tsx` | [Tracking form and view tests](tests/GuestTracking.test.tsx.md) — U-F3 |
| `tests/Alert.test.tsx` | [Alert tests](tests/Alert.test.tsx.md) — tones, roles, `icon`, `urgent`, `focusOnShow` |
| `tests/SiteHeader.test.ts`, `tests/CartLink.test.tsx`, `tests/OrderHistory.test.tsx`, `tests/OrderPlaced.test.tsx`, `tests/nextConfig.test.ts`, `tests/orders.test.ts` | [SiteHeader](tests/SiteHeader.test.ts.md), [CartLink](tests/CartLink.test.tsx.md), [OrderHistory](tests/OrderHistory.test.tsx.md), [OrderPlaced](tests/OrderPlaced.test.tsx.md), [nextConfig](tests/nextConfig.test.ts.md), [orders](tests/orders.test.ts.md) — Ticket 30 U-F1 and U-F4 cases |
| `tests/guestTracking.integration.test.ts` | [Guest tracking against the real API](tests/guestTracking.integration.test.ts.md) — static client import |

## Ticket 34 staff Order review implementation

Admin and Moderator Order review (34.T3): **Orders** is the first `/staff` link; `/staff/orders` is a Placed/Confirmed/All queue, 20 per page; `/staff/orders/{id}` shows the Order with Delivery details, Payment and History disclosures and, while Placed, **Confirm order** behind a native dialog with success, stale (`409`) and lost-answer outcomes ([flow](code-architecture.md#ticket-34-staff-order-review-flow)). The Ticket 33 account views accept `CONFIRMED`.

| Source | Documentation |
|---|---|
| `src/app/(staff)/staff/orders/page.tsx` | [`/staff/orders` route](<src/app/(staff)/staff/orders/page.tsx.md>) |
| `src/app/(staff)/staff/orders/[orderId]/page.tsx` | [`/staff/orders/[orderId]` route](<src/app/(staff)/staff/orders/[orderId]/page.tsx.md>) |
| `src/staffOrders/StaffOrderList.tsx` | [Staff Order queue](src/staffOrders/StaffOrderList.tsx.md) |
| `src/staffOrders/StaffOrderDetail.tsx` | [Staff Order details and Confirm order](src/staffOrders/StaffOrderDetail.tsx.md) |
| `src/lib/staffOrders.ts` | [Staff Order client and projections](src/lib/staffOrders.ts.md) |
| `src/app/(staff)/staff/guest-orders/page.tsx` | [`/staff/guest-orders` route](<src/app/(staff)/staff/guest-orders/page.tsx.md>) - Ticket 44 |
| `src/staffOrders/GuestOrderList.tsx` | [Guest order lookup](src/staffOrders/GuestOrderList.tsx.md) - Ticket 44 filter by checkout mobile and Tracking Number |
| `src/lib/staffGuestOrders.ts` | [Guest order search client](src/lib/staffGuestOrders.ts.md) - Ticket 44 mobile normalization, projection, `POST` search |
| `tests/staffGuestOrders.test.ts` | [Guest order client units](tests/staffGuestOrders.test.ts.md) - Ticket 44 U-F1 |
| `tests/GuestOrderList.test.tsx` | [Guest order lookup units](tests/GuestOrderList.test.tsx.md) - Ticket 44 U-F2 |
| `src/staffOrders/GuestPasswordSection.tsx` | [Guest password section and dialog](src/staffOrders/GuestPasswordSection.tsx.md) - Ticket 45 regenerate after verification, shown once |
| `tests/GuestPasswordSection.test.tsx` | [Guest password section units](tests/GuestPasswordSection.test.tsx.md) - Ticket 45 component tests |
| `src/lib/orders.ts` | [Order history client and projections](src/lib/orders.ts.md) — `CONFIRMED`, shared checks exported |
| `src/shell/Alert.tsx` | [Alert](src/shell/Alert.tsx.md) — stale and went-through notices use Ticket 30's `urgent` |
| `src/staff/StaffHome.tsx` | [Staff home](src/staff/StaffHome.tsx.md) — Orders link first, Guest orders link second (Ticket 44) |
| `messages/en.json` | [English strings](messages/en.json.md) — `staffOrders` namespace, `staffHome.orders`, `orders.status.CONFIRMED` |
| `tests/staffOrders.test.ts` | [Staff Order client units](tests/staffOrders.test.ts.md) — U-F1 |
| `tests/StaffOrderList.test.tsx` | [Staff Order queue units](tests/StaffOrderList.test.tsx.md) — U-F2 |
| `tests/StaffOrderDetail.test.tsx` | [Staff Order details units](tests/StaffOrderDetail.test.tsx.md) — U-F3 |
| `tests/orders.test.ts` | [Order history client units](tests/orders.test.ts.md) — U-F4 `CONFIRMED` |
| `tests/OrderHistory.test.tsx` | [Order history units](tests/OrderHistory.test.tsx.md) — U-F4 `CONFIRMED` |
| `tests/OrderDetail.test.tsx` | [Order details units](tests/OrderDetail.test.tsx.md) — U-F4 `CONFIRMED` |
| `tests/StaffHome.test.ts` | [Staff home units](tests/StaffHome.test.ts.md) — U-F5 |
| `tests/fakeApi.ts` | [Shared fakes](tests/fakeApi.ts.md) — `staffOrderBody`, `staffOrderItem` |

## Ticket 37 manual Order review implementation

Admin and Moderator approval or rejection of flagged Orders (37.T3): the **Review** queue tab, the **Manual review** card with Approve and Reject order dialogs, review chips and History entries, and Cancelled on Customer views ([flow](code-architecture.md#ticket-37-manual-review-flow)).

| Source | Documentation |
|---|---|
| `src/staffOrders/ManualReviewSection.tsx` | [Manual review card and dialogs](src/staffOrders/ManualReviewSection.tsx.md) |
| `src/staffOrders/StaffOrderDetail.tsx` | [Staff Order details](src/staffOrders/StaffOrderDetail.tsx.md) — card placement, outcomes, chips, merged History |
| `src/staffOrders/StaffOrderList.tsx` | [Staff Order queue](src/staffOrders/StaffOrderList.tsx.md) — Review tab, chip styles |
| `src/staffOrders/GuestOrderList.tsx` | [Guest order lookup](src/staffOrders/GuestOrderList.tsx.md) — Cancelled chip |
| `src/lib/staffOrders.ts` | [Staff Order client](src/lib/staffOrders.ts.md) — reviews, approve, reject, reason rules, timeline, chip classes |
| `src/lib/orders.ts` | [Order history client](src/lib/orders.ts.md) — `CANCELLED` |
| `src/orders/OrderHistory.tsx`, `src/orders/OrderDetail.tsx`, `src/orders/GuestTracking.tsx` | [OrderHistory](src/orders/OrderHistory.tsx.md), [OrderDetail](src/orders/OrderDetail.tsx.md), [GuestTracking](src/orders/GuestTracking.tsx.md) — Cancelled only |
| `src/app/globals.css` | [Shared styles](src/app/globals.css.md) — `.btn-danger-outline`, `.chip-danger`, `.review-reason` |
| `messages/en.json` | [English strings](messages/en.json.md) — `manualReview` namespace, Review tab, Cancelled/Approved/Rejected |
| `tests/ManualReviewSection.test.tsx` | [Manual review card units](tests/ManualReviewSection.test.tsx.md) — U-F3 |
| `tests/staffOrders.test.ts`, `tests/StaffOrderList.test.tsx`, `tests/StaffOrderDetail.test.tsx` | [staffOrders](tests/staffOrders.test.ts.md), [StaffOrderList](tests/StaffOrderList.test.tsx.md), [StaffOrderDetail](tests/StaffOrderDetail.test.tsx.md) — U-F1, U-F2, U-F5 |
| `tests/orders.test.ts`, `tests/staffGuestOrders.test.ts`, `tests/OrderHistory.test.tsx`, `tests/OrderDetail.test.tsx`, `tests/GuestTracking.test.tsx`, `tests/GuestOrderList.test.tsx` | [orders](tests/orders.test.ts.md), [staffGuestOrders](tests/staffGuestOrders.test.ts.md), [OrderHistory](tests/OrderHistory.test.tsx.md), [OrderDetail](tests/OrderDetail.test.tsx.md), [GuestTracking](tests/GuestTracking.test.tsx.md), [GuestOrderList](tests/GuestOrderList.test.tsx.md) — U-F4 Cancelled |
| `tests/fakeApi.ts` | [Shared fakes](tests/fakeApi.ts.md) — `reviews` |

## Ticket 07 assisted account recovery

The end-to-end test plan for support-assisted Customer recovery: an Admin recovery check with password re-entry on `/admin/users/<id>`, a one-time code, and completion at `/recover-access`. It covers 24 scenarios per browser (23 without the opt-in demo), by sub-ticket T4 to T8, plus the earlier stories to rerun. The specs were written test-first in `b7164d2`; the feature files follow the specs in the table. Contract names and labels come from §0 of the Ticket 07 implementation plan: [ticket-07-e2e.md](ticket-07-e2e.md).

| Project file | Documentation |
| --- | --- |
| `tests/accountRecoverySupport.test.ts` | [tests/accountRecoverySupport.test.ts](tests/accountRecoverySupport.test.ts.md) — unit checks of the code pattern, wrappers, SQL guards, recorder, `holdNext`/`loseFirstResponse` (401 pass-through) and `storedText` |
| `tests/browser/accountRecoverySupport.ts` | [tests/browser/accountRecoverySupport.ts](tests/browser/accountRecoverySupport.ts.md) — §0 copy and key sets, API wrappers, recovery SQL readers, page objects, network control and the page recorder, not a spec |
| `tests/browser/accountRecoveryApi.spec.ts` | [tests/browser/accountRecoveryApi.spec.ts](tests/browser/accountRecoveryApi.spec.ts.md) — E2E-07-20 to 27 recovery API contract (T4) |
| `tests/browser/accountRecoveryPages.spec.ts` | [tests/browser/accountRecoveryPages.spec.ts](tests/browser/accountRecoveryPages.spec.ts.md) — E2E-07-01 to 04 and 06 to 09, integration and page states (T5) |
| `tests/browser/accountRecoveryRegression.spec.ts` | [tests/browser/accountRecoveryRegression.spec.ts](tests/browser/accountRecoveryRegression.spec.ts.md) — T6 regression, secrets, double submit, lost responses |
| `tests/browser/accountRecoverySmoke.spec.ts` | [tests/browser/accountRecoverySmoke.spec.ts](tests/browser/accountRecoverySmoke.spec.ts.md) — T7 smoke |
| `tests/browser/accountRecoveryA11y.spec.ts` | [tests/browser/accountRecoveryA11y.spec.ts](tests/browser/accountRecoveryA11y.spec.ts.md) — T7 accessibility and widths |
| `tests/browser/accountRecoveryDemo.spec.ts` | [tests/browser/accountRecoveryDemo.spec.ts](tests/browser/accountRecoveryDemo.spec.ts.md) — T8 opt-in demonstration |
| [`src/app/(auth)/recover-access/page.tsx`](../src/app/(auth)/recover-access/page.tsx) | [`src/app/(auth)/recover-access/page.tsx.md`](src/app/(auth)/recover-access/page.tsx.md) — the `/recover-access` page |
| `src/admin/AccountRecoveryCard.tsx` | [src/admin/AccountRecoveryCard.tsx](src/admin/AccountRecoveryCard.tsx.md) — eligibility, issued-code chip and check history on the Admin user page |
| `src/admin/AccountRecoveryDialog.tsx` | [src/admin/AccountRecoveryDialog.tsx](src/admin/AccountRecoveryDialog.tsx.md) — recovery check dialog with password re-entry and the one-time code view |
| `src/auth/AccountRecoveryForm.tsx` | [src/auth/AccountRecoveryForm.tsx](src/auth/AccountRecoveryForm.tsx.md) — public code and new-password form |
| `src/lib/accountRecovery.ts` | [src/lib/accountRecovery.ts](src/lib/accountRecovery.ts.md) — recovery API boundary and strict projections |
| `src/shell/trapFocus.ts` | [src/shell/trapFocus.ts](src/shell/trapFocus.ts.md) — shared Tab/Shift+Tab focus trap for modal dialogs (Address and recovery dialogs) |
| `tests/accountRecovery.test.ts` | [tests/accountRecovery.test.ts](tests/accountRecovery.test.ts.md) |
| `tests/AccountRecoveryCard.test.tsx` | [tests/AccountRecoveryCard.test.tsx](tests/AccountRecoveryCard.test.tsx.md) |
| `tests/AccountRecoveryDialog.test.tsx` | [tests/AccountRecoveryDialog.test.tsx](tests/AccountRecoveryDialog.test.tsx.md) |
| `tests/AccountRecoveryForm.test.tsx` | [tests/AccountRecoveryForm.test.tsx](tests/AccountRecoveryForm.test.tsx.md) |
| `tests/accountRecovery.integration.test.ts` | [tests/accountRecovery.integration.test.ts](tests/accountRecovery.integration.test.ts.md) — real-backend recovery overview, check and completion (the Admin journey runs under the test API harness) |

## Ticket 32 guest password email implementation

Optional immediate guest password email (32.T3): an Admin turns the option on at `/admin/settings`; guest checkout then offers **Email (optional)**, and the Order placed view offers **Email it to me**, which sends the Tracking Number and password once to the checkout email ([flow](code-architecture.md#ticket-32-guest-password-email-flow)).

| Project file | Documentation |
| --- | --- |
| `src/app/(staff)/admin/settings/page.tsx` | [`/admin/settings` route](src/app/(staff)/admin/settings/page.tsx.md) |
| `src/admin/StoreSettings.tsx` | [Store settings page](src/admin/StoreSettings.tsx.md) — the guest order password email card |
| `src/lib/storeSettings.ts` | [Store settings client](src/lib/storeSettings.ts.md) |
| `src/lib/checkout.ts` | [Checkout client and projection](src/lib/checkout.ts.md) — options read, `email`, `passwordEmail`, send, `guestCsrfToken` |
| `src/checkout/CheckoutView.tsx` | [Checkout view](src/checkout/CheckoutView.tsx.md) — guest **Email (optional)** field |
| `src/checkout/OrderPlaced.tsx` | [Order placed view](src/checkout/OrderPlaced.tsx.md) — **Email it to me** and its states, `api` prop |
| `src/staff/StaffHome.tsx` | [Staff home](src/staff/StaffHome.tsx.md) — Admin **Store settings** link |
| `src/app/globals.css` | [Shared styles](src/app/globals.css.md) — `.check`, `.store-settings-foot` |
| `messages/en.json` | [English strings](messages/en.json.md) — `checkout` email keys, `staffHome.storeSettings`, `storeSettings` namespace |
| `tests/checkout.test.ts` | [Checkout client units](tests/checkout.test.ts.md) — Ticket 32 requests and projections |
| `tests/storeSettings.test.ts` | [Store settings client units](tests/storeSettings.test.ts.md) |
| `tests/StoreSettings.test.tsx` | [Store settings page units](tests/StoreSettings.test.tsx.md) |
| `tests/CheckoutView.test.tsx` | [Checkout view units](tests/CheckoutView.test.tsx.md) — default options route, guest email field |
| `tests/OrderPlaced.test.tsx` | [Order placed units](tests/OrderPlaced.test.tsx.md) — **Email it to me** states |
| `tests/StaffHome.test.ts` | [Staff home units](tests/StaffHome.test.ts.md) — Store settings link |

## Ticket 53 health signals acceptance tests

Frontend tests for the 53.T3 consumer of the staff diagnostics (Admin and Moderator, owner decision 2026-12-09) (`GET /actuator/health`, `GET /actuator/metrics/{name}`), written test-first on 2026-12-09; T3 adds the consumer `tests/operationalSignals.ts`. `src/lib/health.ts` and `tools/health-probe.ts` stay public-only and unchanged.

| Project file | Documentation |
| --- | --- |
| `tests/operationalSignals.ts` | [Operational signals consumer](tests/operationalSignals.ts.md) — 53.T3 `readOperationalHealth`, `readMetric` |
| `tests/operationalSignals.test.ts` | [Operational signals consumer units](tests/operationalSignals.test.ts.md) — U-53-F1 |
| `tests/operationalSignals.integration.test.ts` | [Operational signals against the real API](tests/operationalSignals.integration.test.ts.md) — N-53-01, S-53-04 with `npm run probe` |

Verification on 2026-12-09, revision `2105b4f` (test cluster 55433): `npm run verify` passed (lint, typecheck, 105 unit files / 2658 tests including U-53-F1, build). Under the test API (`tests/browser/testApi.ts`, ports 18115/3115), `npm run test:integration` passed 25 files / 44 tests including N-53-01 and `npm run probe` reported `{"liveness":"up","readiness":"up"}`; `npx playwright test --grep @smoke --project chrome` passed 29. In-app browser: anonymous `/actuator/health/liveness` and `/readiness` return `{"status":"UP"}` only; `/actuator/health`, `/actuator/metrics` and `/actuator/env` return `401`.

Post-merge sanity on `dev` (2026-12-09, merge `d364ee6`, main checkout, test cluster 55433 with a throwaway role, dropped afterwards): `mvnw.cmd -o verify "-Dit.test=HealthIT,OperationalSignalsIT,DiagnosticsAccessIT"` passed 24 integration tests (S-53-01, S-53-02, S-53-03); with an API started through `startTestApi`, `npx vitest run --project integration tests/operationalSignals.integration.test.ts` passed 1 (N-53-01) and `npm run probe` reported `{"liveness":"up","readiness":"up"}` (S-53-04).

## Ticket 37 manual Order review acceptance tests

E2E test plan for Admin and Moderator approval or reasoned rejection of Orders that contain requireValidation Products (the **Review** tab, `POST /api/staff/orders/{id}/approve` and `/reject`, the `ORDER_REJECTED` SMS and email), drafted and reviewed on 2026-12-09 against the implementation plan and the owner decisions of 2026-12-09. Cases E2E-37-01–04, 11–16, 20, 21 and 30, API-37-01–03, N-37-01, cross-story tags, and the sanity subset: [ticket-37-e2e.md](ticket-37-e2e.md). The specs, helpers and N-37-01 were written test-first on 2026-12-09; `staffOrdersSupport.ts`, `orderHistorySupport.ts`, `guestTrackingSupport.ts` and their unit tests changed with them.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-37-e2e.md` | [ticket-37-e2e.md](ticket-37-e2e.md) — cases, isolation, cross-story map, commands and verification record |
| `tests/manualReviewSupport.test.ts` | [tests/manualReviewSupport.test.ts](tests/manualReviewSupport.test.ts.md) — unit checks of the review contract, reason rules, checks, API client, SQL readers and matchers |
| `tests/browser/manualReviewSupport.ts` | [tests/browser/manualReviewSupport.ts](tests/browser/manualReviewSupport.ts.md) — review contract, checks, API client, fixtures, SQL readers, matchers and page object, not a spec |
| `tests/browser/manualReviewApi.spec.ts` | [tests/browser/manualReviewApi.spec.ts](tests/browser/manualReviewApi.spec.ts.md) — API-37-01–03, Chrome only |
| `tests/browser/manualReviewPages.spec.ts` | [tests/browser/manualReviewPages.spec.ts](tests/browser/manualReviewPages.spec.ts.md) — E2E-37-01–04 |
| `tests/browser/manualReviewRegression.spec.ts` | [tests/browser/manualReviewRegression.spec.ts](tests/browser/manualReviewRegression.spec.ts.md) — E2E-37-11–16 |
| `tests/browser/manualReviewSmoke.spec.ts` | [tests/browser/manualReviewSmoke.spec.ts](tests/browser/manualReviewSmoke.spec.ts.md) — E2E-37-20 smoke |
| `tests/browser/manualReviewA11y.spec.ts` | [tests/browser/manualReviewA11y.spec.ts](tests/browser/manualReviewA11y.spec.ts.md) — E2E-37-21 accessibility and layout |
| `tests/browser/manualReviewDemo.spec.ts` | [tests/browser/manualReviewDemo.spec.ts](tests/browser/manualReviewDemo.spec.ts.md) — E2E-37-30 opt-in demonstration |
| `tests/manualReview.integration.test.ts` | [Manual review against the real API](tests/manualReview.integration.test.ts.md) — N-37-01 anonymous `401`, Customer `403`, blank reason `400`, approve and stale `409` |
| `tests/browser/staffOrdersSupport.ts` | [tests/browser/staffOrdersSupport.ts](tests/browser/staffOrdersSupport.ts.md) — Ticket 37: Review filter, `CANCELLED`, `reviews`, approve and reject routes, expected review and version |
| `tests/staffOrdersSupport.test.ts` | [tests/staffOrdersSupport.test.ts](tests/staffOrdersSupport.test.ts.md) — Ticket 37 unit rows; negatives use `SHIPPED`/`ON_HOLD` |
| `tests/browser/orderHistorySupport.ts` | [tests/browser/orderHistorySupport.ts](tests/browser/orderHistorySupport.ts.md) — Ticket 37: `CANCELLED` status and `customerStatusText` |
| `tests/orderHistorySupport.test.ts` | [tests/orderHistorySupport.test.ts](tests/orderHistorySupport.test.ts.md) — Ticket 37: Cancelled Orders in the Customer projection |
| `tests/browser/guestTrackingSupport.ts` | [tests/browser/guestTrackingSupport.ts](tests/browser/guestTrackingSupport.ts.md) — Ticket 37: the tracked chip follows the stored status |
| `tests/guestOrdersSupport.test.ts` | [tests/guestOrdersSupport.test.ts](tests/guestOrdersSupport.test.ts.md) — Ticket 37: bad-item status `SHIPPED` |

## Ticket 54 environment isolation tests

Frontend side of the Ticket 54 E2E plan (testing cannot affect production data or integrations), written test-first on 2026-12-09. The browser-test API now starts as the `testing` environment (`APP_ENVIRONMENT=testing`, an inherited value dropped); the 54.T3 consumer replays each environment's credentials on the other; the two-jar demo runs P (`production`, cluster 55432) and T (`testing`, 55433) and is skipped unless `MEDI_WISH_T54_DEMO=1`. No product UI changes.

| Project file | Documentation |
| --- | --- |
| `tools/environment-isolation-probe.ts` | [Environment isolation probe](tools/environment-isolation-probe.ts.md) — 54.T3 consumer: Bearer, refresh and guest-order replays, names, statuses and pass/fail only |
| `tests/environmentIsolationProbe.test.ts` | [Probe units](tests/environmentIsolationProbe.test.ts.md) — U-54-04 |
| `tests/environmentIsolation.demo.integration.test.ts` | [Two-jar demo](tests/environmentIsolation.demo.integration.test.ts.md) — N-54-01, N-54-02 (UAT-54-01), explicit only |
| `tests/browser/testApi.ts` | [Test API](tests/browser/testApi.ts.md) — Ticket 54: `APP_ENVIRONMENT=testing` |
| `tests/testApi.test.ts` | [Harness units](tests/testApi.test.ts.md) — U-54-04 row: an inherited `production` identity is replaced by `testing` |

Verification on 2026-12-10, revision `639c9ce` (test clusters 55432 and 55433; jar rebuilt from the same sources; the later `9ccad5d` change is backend-only): `npx vitest run --project unit tests/testApi.test.ts tests/environmentIsolationProbe.test.ts` passed 107; with `MEDI_WISH_T54_DEMO=1`, `npx vitest run --project integration tests/environmentIsolation.demo.integration.test.ts` passed 6 (N-54-01, N-54-02) in 83.7 s; `npx playwright test --project=chrome --grep "@t26"` passed 1 and `catalogCacheSmoke` passed 2 with `MEDI_WISH_TEST_PORT_SHIFT=100` (earlier attempts were environment blocks: the Ticket 16 date-fixture guard around 18:00 UTC and port 3115 held by another session); `health-probe.integration.test.ts` passed 2 and `npm run probe` reported `{"liveness":"up","readiness":"up"}`. Not run: `npm run verify`, the full integration and smoke sets, Edge, and the demo on the `9ccad5d` jar.

Post-merge sanity on `dev` (2026-12-10, merge `e951d9c`, main checkout, rebuilt jar): with an API started through `startTestApi`, `npx vitest run --project integration tests/health-probe.integration.test.ts` passed 2 and `npm run probe` reported `{"liveness":"up","readiness":"up"}` (S-54-03); the first attempt was an environment block (port 18115 held by another session) and passed on rerun with `MEDI_WISH_TEST_PORT_SHIFT=100`.

## Ticket 42 cash collection frontend

| Source | Page |
| --- | --- |
| `src/staffOrders/CollectionSection.tsx` | [Record cash collected, Payment disclosure and void dialogs](src/staffOrders/CollectionSection.tsx.md) |
| `src/staffOrders/StaffOrderDetail.tsx`, `src/staffOrders/StaffOrderList.tsx` | [detail](src/staffOrders/StaffOrderDetail.tsx.md), [list](src/staffOrders/StaffOrderList.tsx.md) — header action, payment slot, notices, Cash to record tab |
| `src/lib/staffOrders.ts`, `src/lib/dateTime.ts` | [Staff Order client](src/lib/staffOrders.ts.md) — payment projection, record and void commands, amount and note rules; [dateTime](src/lib/dateTime.ts.md) — Dhaka input helpers |
| `messages/en.json` | [English strings](messages/en.json.md) — `collection` namespace, Cash to record tab |
| `tests/CollectionSection.test.tsx` | [Collection component units](tests/CollectionSection.test.tsx.md) — U-F3 |
| `tests/staffOrders.test.ts`, `tests/StaffOrderList.test.tsx`, `tests/StaffOrderDetail.test.tsx`, `tests/DispatchSection.test.tsx`, `tests/dateTime.test.ts`, `tests/fakeApi.ts`, `tests/deliveryOutcomeContract.test.ts` | [staffOrders](tests/staffOrders.test.ts.md), [StaffOrderList](tests/StaffOrderList.test.tsx.md), [StaffOrderDetail](tests/StaffOrderDetail.test.tsx.md), [DispatchSection](tests/DispatchSection.test.tsx.md), [dateTime](tests/dateTime.test.ts.md), [fakeApi](tests/fakeApi.ts.md), [deliveryOutcomeContract](tests/deliveryOutcomeContract.test.ts.md) — U-F1, U-F2, U-F4 and widened payment fixtures |
| `tests/fixtures/deliveryOutcomeContract.json` | [Contract examples](tests/fixtures/deliveryOutcomeContract.json.md) — widened payment |
| `tests/fixtures/codCollectionContract.json` | [COD collection contract examples](tests/fixtures/codCollectionContract.json.md) — C2, C3 and C4 (W1) |
| `tests/codCollectionContract.test.ts` | [COD collection contract shape units](tests/codCollectionContract.test.ts.md) — C4 payments accepted, malformed variants refused (W1) |

## Ticket 42 cash collection acceptance tests

E2E test plan for staff recording the actual cash collected on a Delivered COD Order, voiding a mistaken record and re-recording (`POST /api/staff/orders/{id}/collection` and `/collection/void`, the Cash to record tab `?collection=DUE`, the widened staff `payment`). Cases E2E-42-01-06, 11, 13-15, 20, 21 and 30, API-42-01-03, N-42-01, cross-story tags and the sanity subset: [ticket-42-e2e.md](ticket-42-e2e.md). Written test-first on 2026-12-10; `staffOrdersSupport.ts` and its unit test changed with it (the Cash to record tab, `collection=DUE` and `expectPayment`).

| Project file | Documentation |
| --- | --- |
| `docs/ticket-42-e2e.md` | [ticket-42-e2e.md](ticket-42-e2e.md) — cases, isolation rules, commands, deviations and verification record (pending) |
| `tests/codCollectionSupport.test.ts` | [tests/codCollectionSupport.test.ts](tests/codCollectionSupport.test.ts.md) — unit checks of the collection contract, request-body checkers, money and clock helpers, API client, SQL readers and matchers |
| `tests/browser/codCollectionSupport.ts` | [tests/browser/codCollectionSupport.ts](tests/browser/codCollectionSupport.ts.md) — collection contract, checks, API client, fixtures, SQL readers, matchers and page objects, not a spec |
| `tests/browser/codCollectionApi.spec.ts` | [tests/browser/codCollectionApi.spec.ts](tests/browser/codCollectionApi.spec.ts.md) — API-42-01-03, Chrome only |
| `tests/browser/codCollectionPages.spec.ts` | [tests/browser/codCollectionPages.spec.ts](tests/browser/codCollectionPages.spec.ts.md) — E2E-42-01-06 |
| `tests/browser/codCollectionRegression.spec.ts` | [tests/browser/codCollectionRegression.spec.ts](tests/browser/codCollectionRegression.spec.ts.md) — E2E-42-11, 13, 14, 15 |
| `tests/browser/codCollectionSmoke.spec.ts` | [tests/browser/codCollectionSmoke.spec.ts](tests/browser/codCollectionSmoke.spec.ts.md) — E2E-42-20 smoke |
| `tests/browser/codCollectionA11y.spec.ts` | [tests/browser/codCollectionA11y.spec.ts](tests/browser/codCollectionA11y.spec.ts.md) — E2E-42-21 accessibility and layout |
| `tests/browser/codCollectionDemo.spec.ts` | [tests/browser/codCollectionDemo.spec.ts](tests/browser/codCollectionDemo.spec.ts.md) — E2E-42-30 opt-in demonstration |
| `tests/codCollection.integration.test.ts` | [Cash collection against the real API](tests/codCollection.integration.test.ts.md) — N-42-01 anonymous `401`, Customer `403`, staff-only record `403`/`200`/replay `409` |
| `tests/browser/staffOrdersSupport.ts` | [tests/browser/staffOrdersSupport.ts](tests/browser/staffOrdersSupport.ts.md) — Ticket 42: Cash to record tab, `collection=DUE`, `expectPayment` |
| `tests/staffOrdersSupport.test.ts` | [tests/staffOrdersSupport.test.ts](tests/staffOrdersSupport.test.ts.md) — Ticket 42 unit rows |

## Ticket 35 refund request acceptance tests

E2E test plan for a Customer or guest asking for a refund on a collected Order and staff approving or rejecting it without sending money (`POST /api/user/me/orders/{id}/refund-request`, `POST /api/guest-orders/current/refund-request`, `POST /api/staff/orders/{id}/refund/review`, the Refunds tab `?refund=PENDING`, the widened customer and staff `payment`). Cases E2E-35-01-05, 10-16, 20, 21 and 30 and N-35-01, cross-story tags and the sanity subset: [ticket-35-e2e.md](ticket-35-e2e.md). Written test-first on 2026-12-13; `staffOrdersSupport.ts`, `codCollectionSupport.ts` and the `staffOrdersSupport` unit test changed with it.

| File | Purpose |
| --- | --- |
| `docs/ticket-35-e2e.md` | [ticket-35-e2e.md](ticket-35-e2e.md) — cases, isolation rules, commands, deviations and verification record |
| `tests/refundSupport.test.ts` | [tests/refundSupport.test.ts](tests/refundSupport.test.ts.md) — unit checks of the refund contract, bodies, matchers, API clients, expectations and SQL readers |
| `tests/browser/refundSupport.ts` | [tests/browser/refundSupport.ts](tests/browser/refundSupport.ts.md) — refund contract, checks, API clients, fixtures, SQL readers, matchers and page objects, not a spec |
| `tests/browser/refundsApi.spec.ts` | [tests/browser/refundsApi.spec.ts](tests/browser/refundsApi.spec.ts.md) — API-35-01-03 contract, guest and refusal matrix |
| `tests/browser/refundsPages.spec.ts` | [tests/browser/refundsPages.spec.ts](tests/browser/refundsPages.spec.ts.md) — E2E-35-01-05, 16 |
| `tests/browser/refundsRegression.spec.ts` | [tests/browser/refundsRegression.spec.ts](tests/browser/refundsRegression.spec.ts.md) — E2E-35-10-15 |
| `tests/browser/refundsSmoke.spec.ts` | [tests/browser/refundsSmoke.spec.ts](tests/browser/refundsSmoke.spec.ts.md) — E2E-35-20 smoke |
| `tests/browser/refundsA11y.spec.ts` | [tests/browser/refundsA11y.spec.ts](tests/browser/refundsA11y.spec.ts.md) — E2E-35-21 accessibility and layout |
| `tests/browser/staffOrdersSupport.ts` | [tests/browser/staffOrdersSupport.ts](tests/browser/staffOrdersSupport.ts.md) — Ticket 35: `reviewChip` scoped beside the h1 |
| `tests/browser/refundsDemo.spec.ts` | [tests/browser/refundsDemo.spec.ts](tests/browser/refundsDemo.spec.ts.md) — E2E-35-30 opt-in demonstration |
| `docs/ticket-36-e2e.md` | [ticket-36-e2e.md](ticket-36-e2e.md) — in-app browser walk-through record of the manual Refund record (Ticket 36) |
| `tests/browser/refundRecordApi.spec.ts` | [tests/browser/refundRecordApi.spec.ts](tests/browser/refundRecordApi.spec.ts.md) — API-36-01-03 record contract, guest and refusal matrix |
| `tests/browser/refundRecordPages.spec.ts` | [tests/browser/refundRecordPages.spec.ts](tests/browser/refundRecordPages.spec.ts.md) — E2E-36-01-03 |
| `tests/browser/refundRecordRegression.spec.ts` | [tests/browser/refundRecordRegression.spec.ts](tests/browser/refundRecordRegression.spec.ts.md) — E2E-36-04, 10-13 |
| `tests/browser/refundRecordSmoke.spec.ts` | [tests/browser/refundRecordSmoke.spec.ts](tests/browser/refundRecordSmoke.spec.ts.md) — E2E-36-20 smoke |
| `tests/browser/refundRecordA11y.spec.ts` | [tests/browser/refundRecordA11y.spec.ts](tests/browser/refundRecordA11y.spec.ts.md) — E2E-36-21 accessibility and layout |
| `tests/browser/refundRecordDemo.spec.ts` | [tests/browser/refundRecordDemo.spec.ts](tests/browser/refundRecordDemo.spec.ts.md) — E2E-36-30 opt-in demonstration |
| `tests/refund.integration.test.ts` | [Refund requests against the real API](tests/refund.integration.test.ts.md) — N-35-01 anonymous `401`, Customer `404`/`403`, account request and approval, guest CSRF, excess request and withdrawal |
| `src/orders/RefundPanel.tsx` | [Customer refund block and request dialog](src/orders/RefundPanel.tsx.md) — Ticket 35 A6, A9 |
| `src/staffOrders/RefundSection.tsx` | [Staff Refund section, review and record dialogs](src/staffOrders/RefundSection.tsx.md) — Ticket 35 A3, A7, A9; Ticket 36 A2, A5, A8 |
| `tests/RefundPanel.test.tsx` | [Refund panel units](tests/RefundPanel.test.tsx.md) — U-F2 |
| `tests/RefundSection.test.tsx` | [Refund section units](tests/RefundSection.test.tsx.md) — U-F4 |
| `tests/browser/orderHistorySupport.ts` | [tests/browser/orderHistorySupport.ts](tests/browser/orderHistorySupport.ts.md) — Ticket 35: `payment` key and the status chip scoped beside the h1 |
| `tests/browser/codCollectionDemo.spec.ts` | [tests/browser/codCollectionDemo.spec.ts](tests/browser/codCollectionDemo.spec.ts.md) — Ticket 35: refund expectations and the guest's excess request chip |
| `tests/fixtures/refundContract.json` | [Refund contract examples](tests/fixtures/refundContract.json.md) — A2 to A7 (W1) |
| `tests/refundContract.test.ts` | [Refund contract units](tests/refundContract.test.ts.md) — A2 to A7 read and sent as written (W1) |


## Ticket 41 delivery outcomes acceptance tests

E2E test plan for the assignee recording Delivered or a failed attempt with a note, staff arranging a retry or recording the return, and the customer progress tracker (`/delivery`, `POST /api/delivery/orders/{id}/delivered` and `/failed`, `POST /api/staff/orders/{id}/retry`, `/returned` and `/failed`, the Failed delivery tab). Cases E2E-41-01–06, 11, 13–15, 20, 21 and 30, API-41-01–03, N-41-01, cross-story tags and the sanity subset: [ticket-41-e2e.md](ticket-41-e2e.md). Written test-first on 2026-12-10; `dispatchSupport.ts`, `staffOrdersSupport.ts`, `orderHistorySupport.ts`, their unit tests and the Ticket 40 specs changed with them (the new **To deliver** default tab).

| Project file | Documentation |
| --- | --- |
| `docs/ticket-41-e2e.md` | [ticket-41-e2e.md](ticket-41-e2e.md) — cases, isolation rules, commands, deviations and verification record (pending) |
| `tests/deliveryOutcomeSupport.test.ts` | [tests/deliveryOutcomeSupport.test.ts](tests/deliveryOutcomeSupport.test.ts.md) — unit checks of the outcome contract, tracker states, checks, API client, SQL readers and matchers |
| `tests/browser/deliveryOutcomeSupport.ts` | [tests/browser/deliveryOutcomeSupport.ts](tests/browser/deliveryOutcomeSupport.ts.md) — outcome contract, checks, API client, fixtures, SQL readers, matchers and page objects, not a spec |
| `tests/browser/deliveryOutcomeApi.spec.ts` | [tests/browser/deliveryOutcomeApi.spec.ts](tests/browser/deliveryOutcomeApi.spec.ts.md) — API-41-01–03, Chrome only |
| `tests/browser/deliveryOutcomePages.spec.ts` | [tests/browser/deliveryOutcomePages.spec.ts](tests/browser/deliveryOutcomePages.spec.ts.md) — E2E-41-01–06 |
| `tests/browser/deliveryOutcomeRegression.spec.ts` | [tests/browser/deliveryOutcomeRegression.spec.ts](tests/browser/deliveryOutcomeRegression.spec.ts.md) — E2E-41-11, 13, 14, 15 |
| `tests/browser/deliveryOutcomeSmoke.spec.ts` | [tests/browser/deliveryOutcomeSmoke.spec.ts](tests/browser/deliveryOutcomeSmoke.spec.ts.md) — E2E-41-20 smoke |
| `tests/browser/deliveryOutcomeA11y.spec.ts` | [tests/browser/deliveryOutcomeA11y.spec.ts](tests/browser/deliveryOutcomeA11y.spec.ts.md) — E2E-41-21 accessibility and layout |
| `tests/browser/deliveryOutcomeDemo.spec.ts` | [tests/browser/deliveryOutcomeDemo.spec.ts](tests/browser/deliveryOutcomeDemo.spec.ts.md) — E2E-41-30 opt-in demonstration |
| `tests/deliveryOutcomes.integration.test.ts` | [Delivery outcomes against the real API](tests/deliveryOutcomes.integration.test.ts.md) — N-41-01 anonymous `401`, Customer `403`, assignee-only Delivered `404`/`200`/replay `409` |
| `tests/browser/dispatchSupport.ts` | [tests/browser/dispatchSupport.ts](tests/browser/dispatchSupport.ts.md) — Ticket 41: outcome statuses, `previousAttempt`, To deliver copy, `settle`, extra command kinds |
| `tests/dispatchSupport.test.ts` | [tests/dispatchSupport.test.ts](tests/dispatchSupport.test.ts.md) — Ticket 41 unit rows |
| `tests/browser/staffOrdersSupport.ts` | [tests/browser/staffOrdersSupport.ts](tests/browser/staffOrdersSupport.ts.md) — Ticket 41: Failed delivery, Delivered and Returned statuses, History notes |
| `tests/staffOrdersSupport.test.ts` | [tests/staffOrdersSupport.test.ts](tests/staffOrdersSupport.test.ts.md) — Ticket 41 unit rows |
| `tests/browser/orderHistorySupport.ts` | [tests/browser/orderHistorySupport.ts](tests/browser/orderHistorySupport.ts.md) — Ticket 41: Delivered, Delivery attempt failed and Returned |
| `tests/orderHistorySupport.test.ts` | [tests/orderHistorySupport.test.ts](tests/orderHistorySupport.test.ts.md) — Ticket 41: eight customer statuses |
| `tests/browser/dispatchPages.spec.ts`, `dispatchRegression.spec.ts`, `dispatchSmoke.spec.ts`, `dispatchA11y.spec.ts`, `dispatchDemo.spec.ts` | [dispatchPages](tests/browser/dispatchPages.spec.ts.md), [dispatchRegression](tests/browser/dispatchRegression.spec.ts.md), [dispatchSmoke](tests/browser/dispatchSmoke.spec.ts.md), [dispatchA11y](tests/browser/dispatchA11y.spec.ts.md), [dispatchDemo](tests/browser/dispatchDemo.spec.ts.md) — Ticket 41: select the Ready tab explicitly (default is To deliver) |
| `tests/browser/accountOrdersPages.spec.ts`, `tests/browser/guestTrackingPages.spec.ts` | [accountOrdersPages](tests/browser/accountOrdersPages.spec.ts.md), [guestTrackingPages](tests/browser/guestTrackingPages.spec.ts.md) — Ticket 41: the "no progress tracker" assertion no longer matches `.progress` |

## Ticket 41 delivery outcomes frontend

| Project file | Documentation |
| --- | --- |
| `src/lib/noteText.ts` | [Note rule](src/lib/noteText.ts.md) — `javaStrip`, `noteProblem`, `noteMaxLength` |
| `src/shell/FailedAttemptDialog.tsx` | [Failed-attempt note dialog](src/shell/FailedAttemptDialog.tsx.md) — shared by delivery and staff |
| `src/lib/deliveryOrders.ts` | [Delivery client](src/lib/deliveryOrders.ts.md) — `previousAttempt`, `recordDelivered`, `recordFailedAttempt` |
| `src/lib/staffOrders.ts` | [Staff Order client](src/lib/staffOrders.ts.md) — Failed filter, History `note`, retry, return and failed commands |
| `src/delivery/DeliveryOrderList.tsx` | [My deliveries](src/delivery/DeliveryOrderList.tsx.md) — To deliver tab, Delivered and Couldn't deliver |
| `src/staffOrders/DispatchSection.tsx` | [Dispatch section](src/staffOrders/DispatchSection.tsx.md) — Arrange retry, Record return, Record failed attempt |
| `src/staffOrders/StaffOrderDetail.tsx`, `src/staffOrders/StaffOrderList.tsx`, `src/staffOrders/ManualReviewSection.tsx` | [detail](src/staffOrders/StaffOrderDetail.tsx.md), [list](src/staffOrders/StaffOrderList.tsx.md), [review](src/staffOrders/ManualReviewSection.tsx.md) — outcome notices and History notes, Failed delivery tab, shared note rule |
| `messages/en.json` | [Messages](messages/en.json.md) — `outcome.*`, delivery and staff copy |
| `tests/fixtures/deliveryOutcomeContract.json` | [Contract examples](tests/fixtures/deliveryOutcomeContract.json.md) — plan section 4 |
| `tests/deliveryOutcomeContract.test.ts` | [Contract shape units](tests/deliveryOutcomeContract.test.ts.md) — C1 |
| `tests/noteText.test.ts` | [Note rule units](tests/noteText.test.ts.md) |
| `tests/deliveryOrders.test.ts`, `tests/DeliveryOrderList.test.tsx`, `tests/staffOrders.test.ts`, `tests/DispatchSection.test.tsx`, `tests/StaffOrderList.test.tsx`, `tests/StaffOrderDetail.test.tsx`, `tests/ManualReviewSection.test.tsx`, `tests/fakeApi.ts` | [deliveryOrders](tests/deliveryOrders.test.ts.md), [DeliveryOrderList](tests/DeliveryOrderList.test.tsx.md), [staffOrders](tests/staffOrders.test.ts.md), [DispatchSection](tests/DispatchSection.test.tsx.md), [StaffOrderList](tests/StaffOrderList.test.tsx.md), [StaffOrderDetail](tests/StaffOrderDetail.test.tsx.md), [ManualReviewSection](tests/ManualReviewSection.test.tsx.md), [fakeApi](tests/fakeApi.ts.md) — U-F3, U-F4 |

## Ticket 40 dispatch acceptance tests

E2E test plan for staff marking a Confirmed Order ready for an eligible DeliveryPerson, changing the delivery person, and the assignee's pickup gated by the current review (`/delivery`, `GET /api/staff/delivery-people`, `POST /api/staff/orders/{id}/ready` and `/assignment`, `GET /api/delivery/orders`, `POST /api/delivery/orders/{id}/pickup`). Cases E2E-40-01–04, 11–15, 20, 21 and 30, API-40-01–03, N-40-01, cross-story tags and the sanity subset: [ticket-40-e2e.md](ticket-40-e2e.md). Written test-first on 2026-12-09; `staffOrdersSupport.ts`, `orderHistorySupport.ts`, their unit tests and E2E-34-05 changed with them.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-40-e2e.md` | [ticket-40-e2e.md](ticket-40-e2e.md) — cases, isolation rules, commands, deviations and verification record |
| `tests/dispatchSupport.test.ts` | [tests/dispatchSupport.test.ts](tests/dispatchSupport.test.ts.md) — unit checks of the dispatch contract, checks, API client, SQL readers and matchers |
| `tests/browser/dispatchSupport.ts` | [tests/browser/dispatchSupport.ts](tests/browser/dispatchSupport.ts.md) — dispatch contract, checks, API client, fixtures, SQL readers, matchers and page objects, not a spec |
| `tests/browser/dispatchApi.spec.ts` | [tests/browser/dispatchApi.spec.ts](tests/browser/dispatchApi.spec.ts.md) — API-40-01–03, Chrome only |
| `tests/browser/dispatchPages.spec.ts` | [tests/browser/dispatchPages.spec.ts](tests/browser/dispatchPages.spec.ts.md) — E2E-40-01–04 |
| `tests/browser/dispatchRegression.spec.ts` | [tests/browser/dispatchRegression.spec.ts](tests/browser/dispatchRegression.spec.ts.md) — E2E-40-11–15 |
| `tests/browser/dispatchSmoke.spec.ts` | [tests/browser/dispatchSmoke.spec.ts](tests/browser/dispatchSmoke.spec.ts.md) — E2E-40-20 smoke |
| `tests/browser/dispatchA11y.spec.ts` | [tests/browser/dispatchA11y.spec.ts](tests/browser/dispatchA11y.spec.ts.md) — E2E-40-21 accessibility and layout |
| `tests/browser/dispatchDemo.spec.ts` | [tests/browser/dispatchDemo.spec.ts](tests/browser/dispatchDemo.spec.ts.md) — E2E-40-30 opt-in demonstration |
| `tests/deliveryOrders.integration.test.ts` | [Dispatch against the real API](tests/deliveryOrders.integration.test.ts.md) — N-40-01 anonymous `401`, Customer `403`, gated pickup `404`/`409`/`200`/replay `409` |
| `tests/browser/staffOrdersSupport.ts` | [tests/browser/staffOrdersSupport.ts](tests/browser/staffOrdersSupport.ts.md) — Ticket 40: Ready and Out statuses, Ready tab, `deliveryPerson`, `assignments`, derived version |
| `tests/staffOrdersSupport.test.ts` | [tests/staffOrdersSupport.test.ts](tests/staffOrdersSupport.test.ts.md) — Ticket 40 unit rows for the Ready tab and dispatch details |
| `tests/browser/orderHistorySupport.ts` | [tests/browser/orderHistorySupport.ts](tests/browser/orderHistorySupport.ts.md) — Ticket 40: Ready for delivery and Out for delivery |
| `tests/orderHistorySupport.test.ts` | [tests/orderHistorySupport.test.ts](tests/orderHistorySupport.test.ts.md) — Ticket 40: five customer statuses |
| `tests/browser/staffOrdersPages.spec.ts` | [tests/browser/staffOrdersPages.spec.ts](tests/browser/staffOrdersPages.spec.ts.md) — Ticket 40: E2E-34-05 allows the dispatch controls |

### Ticket 40 dispatch frontend

Staff Mark ready with the delivery-person picker, the Delivery person card and change dialog, the Ready tab, the `/delivery` page with pickup, the My deliveries account link and the delivery session guard. Flow: [code-architecture.md](code-architecture.md#ticket-40-dispatch-and-delivery-area).

| Project file | Documentation |
| --- | --- |
| `src/lib/deliveryOrders.ts` | [Delivery client and projections](src/lib/deliveryOrders.ts.md) — list, item and pickup |
| `src/lib/staffOrders.ts` | [Staff Order client](src/lib/staffOrders.ts.md) — Ready filter, `deliveryPerson`, `assignments`, picker list, ready and assignment commands, timeline, brand chips |
| `src/lib/orders.ts` | [Order client](src/lib/orders.ts.md) — Ready for delivery and Out for delivery statuses |
| `src/lib/session.ts` | [Session client](src/lib/session.ts.md) — `isDeliveryRole` |
| `src/auth/sessionRedirect.ts` | [Session redirects](src/auth/sessionRedirect.ts.md) — `delivery` guard |
| `src/account/AccountSummary.tsx` | [Account summary](src/account/AccountSummary.tsx.md) — My deliveries for a DeliveryPerson |
| `src/staffOrders/DispatchSection.tsx` | [Mark ready, Delivery person card and dialogs](src/staffOrders/DispatchSection.tsx.md) |
| `src/staffOrders/StaffOrderDetail.tsx` | [Staff Order details](src/staffOrders/StaffOrderDetail.tsx.md) — primary action by status, card placement, dispatch notices, History lines |
| `src/staffOrders/StaffOrderList.tsx` | [Staff Order queue](src/staffOrders/StaffOrderList.tsx.md) — Ready tab |
| `src/staffOrders/ManualReviewSection.tsx` | [Manual review card](src/staffOrders/ManualReviewSection.tsx.md) — shown on a pending Ready Order |
| `src/delivery/DeliveryOrderList.tsx` | [My deliveries](src/delivery/DeliveryOrderList.tsx.md) — tabs, cards, pickup and outcomes |
| `src/shell/DeliveryHeader.tsx` | [Delivery header](src/shell/DeliveryHeader.tsx.md) |
| `src/app/(delivery)/layout.tsx` | [`(delivery)` layout](src/app/(delivery)/layout.tsx.md) |
| `src/app/(delivery)/delivery/page.tsx` | [`/delivery` route](src/app/(delivery)/delivery/page.tsx.md) |
| `src/shell/Icon.tsx`, `src/shell/trapFocus.ts` | [Icon](src/shell/Icon.tsx.md) — `phone`, `pin`; [trapFocus](src/shell/trapFocus.ts.md) — `select` and `textarea` stops |
| `src/app/globals.css` | [Global styles](src/app/globals.css.md) — delivery header, column, card and cash panel |
| `messages/en.json` | [English strings](messages/en.json.md) — `dispatch`, `delivery`, Ready tab, new statuses, `account.myDeliveries` |
| `tests/deliveryOrders.test.ts` | [Delivery client units](tests/deliveryOrders.test.ts.md) — U-F1 |
| `tests/DispatchSection.test.tsx` | [Dispatch component units](tests/DispatchSection.test.tsx.md) — U-F3 |
| `tests/DeliveryOrderList.test.tsx` | [My deliveries units](tests/DeliveryOrderList.test.tsx.md) — U-F5 |
| `tests/staffOrders.test.ts`, `tests/orders.test.ts`, `tests/fakeApi.ts` | [staffOrders](tests/staffOrders.test.ts.md), [orders](tests/orders.test.ts.md), [fakeApi](tests/fakeApi.ts.md) — Ticket 40 rows and fixtures |
| `tests/SessionProvider.test.ts`, `tests/AccountSummary.test.ts` | [SessionProvider](tests/SessionProvider.test.ts.md), [AccountSummary](tests/AccountSummary.test.ts.md) — U-F4 guard and link |
| `tests/StaffOrderDetail.test.tsx`, `tests/StaffOrderList.test.tsx`, `tests/ManualReviewSection.test.tsx` | [StaffOrderDetail](tests/StaffOrderDetail.test.tsx.md), [StaffOrderList](tests/StaffOrderList.test.tsx.md), [ManualReviewSection](tests/ManualReviewSection.test.tsx.md) — Mark ready, Ready tab, primary rule |

## Ticket 52 failed customer message acceptance tests

Test-first browser, API and Node tests for staff seeing failed customer notifications (the **Failed messages** tab, the alert, the **Customer messages** section and **Mark followed up**). Written on 2026-12-10 before the production code; `staffOrdersSupport.ts` and its unit tests changed with them. The UI and API they exercise landed in the same ticket.

| Project file | Documentation |
| --- | --- |
| `tests/browser/notificationFailureSeeds.ts` | [tests/browser/notificationFailureSeeds.ts](tests/browser/notificationFailureSeeds.ts.md) — Seed helpers standing in for provider failures, per occurrence and in bulk |
| `tests/notificationFailureSeeds.test.ts` | [tests/notificationFailureSeeds.test.ts](tests/notificationFailureSeeds.test.ts.md) — Seed units |
| `tests/browser/notificationFailuresSupport.ts` | [tests/browser/notificationFailuresSupport.ts](tests/browser/notificationFailuresSupport.ts.md) — Ticket 52 contract, API client, matchers, page object and fixtures, not a spec |
| `tests/notificationFailuresSupport.test.ts` | [tests/notificationFailuresSupport.test.ts](tests/notificationFailuresSupport.test.ts.md) — Contract helper units |
| `tests/browser/notificationFailuresApi.spec.ts` | [tests/browser/notificationFailuresApi.spec.ts](tests/browser/notificationFailuresApi.spec.ts.md) — API-52-01–05, Chrome only |
| `tests/browser/notificationFailuresPages.spec.ts` | [tests/browser/notificationFailuresPages.spec.ts](tests/browser/notificationFailuresPages.spec.ts.md) — E2E-52-01–09 |
| `tests/browser/notificationFailuresRegression.spec.ts` | [tests/browser/notificationFailuresRegression.spec.ts](tests/browser/notificationFailuresRegression.spec.ts.md) — E2E-52-11–14 |
| `tests/browser/notificationFailuresSmoke.spec.ts` | [tests/browser/notificationFailuresSmoke.spec.ts](tests/browser/notificationFailuresSmoke.spec.ts.md) — E2E-52-20 smoke |
| `tests/browser/notificationFailuresA11y.spec.ts` | [tests/browser/notificationFailuresA11y.spec.ts](tests/browser/notificationFailuresA11y.spec.ts.md) — E2E-52-21 accessibility and layout |
| `tests/browser/notificationFailuresDemo.spec.ts` | [tests/browser/notificationFailuresDemo.spec.ts](tests/browser/notificationFailuresDemo.spec.ts.md) — E2E-52-30 opt-in demonstration |
| `tests/notificationFailures.integration.test.ts` | [tests/notificationFailures.integration.test.ts](tests/notificationFailures.integration.test.ts.md) — N-52-01 failure path (sanity) |
| `docs/ticket-52-e2e.md` | [ticket-52-e2e.md](ticket-52-e2e.md) — cases, commands, environment notes and the verification record |

## Ticket 52 frontend implementation

Staff see failed customer notifications: the **Failed messages** tab, the follow-up alert with **Mark followed up** and the collapsed **Customer messages** section on the Order page.

| Project file | Documentation |
| --- | --- |
| `src/lib/customerMessages.ts` | [src/lib/customerMessages.ts](src/lib/customerMessages.ts.md) — customer-messages projection, read and follow-up client |
| `src/staffOrders/CustomerMessages.tsx` | [src/staffOrders/CustomerMessages.tsx](src/staffOrders/CustomerMessages.tsx.md) — read hook, follow-up alert, Customer messages section |
| `src/lib/staffOrders.ts`, `src/staffOrders/StaffOrderList.tsx`, `src/staffOrders/StaffOrderDetail.tsx` | [staffOrders](src/lib/staffOrders.ts.md), [StaffOrderList](src/staffOrders/StaffOrderList.tsx.md), [StaffOrderDetail](src/staffOrders/StaffOrderDetail.tsx.md) — `MESSAGES` filter and tab, alert and section placement |
| `messages/en.json`, `src/app/globals.css` | [en.json](messages/en.json.md), [globals.css](src/app/globals.css.md) — `customerMessages` namespace, Failed messages tab, message list styles |
| `tests/customerMessages.test.ts`, `tests/CustomerMessages.test.tsx` | [customerMessages](tests/customerMessages.test.ts.md), [CustomerMessages](tests/CustomerMessages.test.tsx.md) — client and component units |
| `tests/fixtures/customerMessagesContract.json` | [Contract examples](tests/fixtures/customerMessagesContract.json.md) — events, bounds, read and follow-up examples after Ticket 41 |
| `tests/staffOrders.test.ts`, `tests/StaffOrderList.test.tsx`, `tests/StaffOrderDetail.test.tsx` | [staffOrders](tests/staffOrders.test.ts.md), [StaffOrderList](tests/StaffOrderList.test.tsx.md), [StaffOrderDetail](tests/StaffOrderDetail.test.tsx.md) — tab, query and page checks, messages in the detail |

## Ticket 38 cancellation acceptance tests

E2E test plan for customer, guest and staff cancellation under the Admin cutoff (`POST /api/user/me/orders/{id}/cancel`, `POST /api/guest-orders/current/cancel`, `POST /api/staff/orders/{id}/cancel`, `GET`/`PUT /api/admin/settings/cancellation-cutoff`, the Store settings cutoff card). Cases API-38-01–03, E2E-38-01–07, 11–15, 20, 21 and 30, and N-38-01: [ticket-38-e2e.md](ticket-38-e2e.md). Written test-first on 2026-12-13; `orderHistorySupport.ts`, `guestTrackingSupport.ts`, `staffOrdersSupport.ts`, their unit tests and E2E-32-04 changed with them.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-38-e2e.md` | [ticket-38-e2e.md](ticket-38-e2e.md) — cases, isolation, deviations and verification |
| `tests/browser/cancellationSupport.ts` | [tests/browser/cancellationSupport.ts](tests/browser/cancellationSupport.ts.md) — contract, copy keys, checks, API client, SQL readers, matchers and page objects, not a spec |
| `tests/cancellationSupport.test.ts` | [tests/cancellationSupport.test.ts](tests/cancellationSupport.test.ts.md) — helper units (U-T1) |
| `tests/browser/cancellationApi.spec.ts` | [tests/browser/cancellationApi.spec.ts](tests/browser/cancellationApi.spec.ts.md) — API-38-01–03, Chrome only |
| `tests/browser/cancellationPages.spec.ts` | [tests/browser/cancellationPages.spec.ts](tests/browser/cancellationPages.spec.ts.md) — E2E-38-01–07 |
| `tests/browser/cancellationRegression.spec.ts` | [tests/browser/cancellationRegression.spec.ts](tests/browser/cancellationRegression.spec.ts.md) — E2E-38-11–15 |
| `tests/browser/cancellationSmoke.spec.ts` | [tests/browser/cancellationSmoke.spec.ts](tests/browser/cancellationSmoke.spec.ts.md) — E2E-38-20 smoke |
| `tests/browser/cancellationA11y.spec.ts` | [tests/browser/cancellationA11y.spec.ts](tests/browser/cancellationA11y.spec.ts.md) — E2E-38-21 accessibility and layout |
| `tests/browser/cancellationDemo.spec.ts` | [tests/browser/cancellationDemo.spec.ts](tests/browser/cancellationDemo.spec.ts.md) — E2E-38-30 opt-in demonstration |
| `tests/cancellation.integration.test.ts` | [tests/cancellation.integration.test.ts](tests/cancellation.integration.test.ts.md) — N-38-01 anonymous `401`, Customer `403`, owner-only cancel `404`/`200`/replay `409` |
| `tests/browser/orderHistorySupport.ts`, `guestTrackingSupport.ts`, `staffOrdersSupport.ts`, `guestPasswordEmailPages.spec.ts` | [orderHistorySupport](tests/browser/orderHistorySupport.ts.md), [guestTrackingSupport](tests/browser/guestTrackingSupport.ts.md), [staffOrdersSupport](tests/browser/staffOrdersSupport.ts.md), [guestPasswordEmailPages](tests/browser/guestPasswordEmailPages.spec.ts.md) — `cancellation`, `byCustomer` and the two-card settings page |
| `tests/orderHistorySupport.test.ts`, `guestTrackingSupport.test.ts`, `staffOrdersSupport.test.ts` | [orderHistorySupport](tests/orderHistorySupport.test.ts.md), [guestTrackingSupport](tests/guestTrackingSupport.test.ts.md), [staffOrdersSupport](tests/staffOrdersSupport.test.ts.md) — Ticket 38 cases |

## Ticket 46 account closure

Implementation (the `/account/closure` page and client) and the E2E test plan for requesting account closure while existing transactions finish (`POST` and `GET /api/user/me/closure`, the Close account link and `/account/closure` page, the closing warning, the read-only profile, address book, cart and checkout, and the guest, staff and recovery paths that stay unchanged), written test-first on 2026-12-16 and implemented; results of 2026-12-19 at `1b4f6c41`/`e20ff05d` (backend 2200 unit and 209 IT checks, frontend 4146 units, Playwright chrome 458 passed and msedge 444 passed with no open failures, N-46-01 2 passed, demo not run) and the post-merge sanity on `dev` `49df1453` (passed) are in [ticket-46-e2e.md](ticket-46-e2e.md#verification).

| Project file | Documentation |
| --- | --- |
| `docs/ticket-46-e2e.md` | [ticket-46-e2e.md](ticket-46-e2e.md) - cases, assumptions, implementation state and verification results |
| `tests/browser/accountClosureSupport.ts` | [tests/browser/accountClosureSupport.ts](tests/browser/accountClosureSupport.ts.md) - contract, copy keys, API client, SQL readers, R1 fingerprint, fixtures, matchers and page objects, not a spec |
| `tests/accountClosureSupport.test.ts` | [tests/accountClosureSupport.test.ts](tests/accountClosureSupport.test.ts.md) - helper units (U-T1) |
| `tests/browser/accountClosureApi.spec.ts` | [tests/browser/accountClosureApi.spec.ts](tests/browser/accountClosureApi.spec.ts.md) - API-46-01-03, Chrome only |
| `tests/browser/accountClosurePages.spec.ts` | [tests/browser/accountClosurePages.spec.ts](tests/browser/accountClosurePages.spec.ts.md) - E2E-46-01-06 |
| `tests/browser/accountClosureRegression.spec.ts` | [tests/browser/accountClosureRegression.spec.ts](tests/browser/accountClosureRegression.spec.ts.md) - E2E-46-10-13 |
| `tests/browser/accountClosureSmoke.spec.ts` | [tests/browser/accountClosureSmoke.spec.ts](tests/browser/accountClosureSmoke.spec.ts.md) - E2E-46-20 smoke |
| `tests/browser/accountClosureA11y.spec.ts` | [tests/browser/accountClosureA11y.spec.ts](tests/browser/accountClosureA11y.spec.ts.md) - E2E-46-21 accessibility and layout |
| `tests/browser/accountClosureDemo.spec.ts` | [tests/browser/accountClosureDemo.spec.ts](tests/browser/accountClosureDemo.spec.ts.md) - E2E-46-30 demonstration |
| `tests/accountClosure.integration.test.ts` | [tests/accountClosure.integration.test.ts](tests/accountClosure.integration.test.ts.md) - N-46-01 |
| `src/lib/accountClosure.ts` | [src/lib/accountClosure.ts](src/lib/accountClosure.ts.md) - closure view projection, `loadClosure`, `requestClosure` |
| `src/account/AccountClosure.tsx` | [src/account/AccountClosure.tsx](src/account/AccountClosure.tsx.md) - the closure form and closing warning |
| `src/app/(store)/account/closure/page.tsx` | [src/app/(store)/account/closure/page.tsx](src/app/(store)/account/closure/page.tsx.md) - the `/account/closure` route |
| `src/account/AccountSummary.tsx`, `messages/en.json`, `src/app/globals.css`, `tests/fakeApi.ts` | [AccountSummary](src/account/AccountSummary.tsx.md), [en.json](messages/en.json.md), [globals.css](src/app/globals.css.md), [fakeApi](tests/fakeApi.ts.md) - Close account link, `closure` copy, `.closure-points`, `closureBody` |
| `tests/accountClosure.test.ts` | [tests/accountClosure.test.ts](tests/accountClosure.test.ts.md) - U-F1 |
| `tests/AccountClosure.test.tsx` | [tests/AccountClosure.test.tsx](tests/AccountClosure.test.tsx.md) - U-F2 |
| `tests/AccountSummary.test.ts` | [tests/AccountSummary.test.ts](tests/AccountSummary.test.ts.md) - U-F3 |

## Ticket 47 account closure completion

Frontend tests, written test-first on 2026-12-19, for completing account closure (an account with nothing open closes at once, a waiting one when its last item finishes; the `CLOSED` view, the `closure.deletion` bullet, the `accountClosed` sign-out notice, retained transaction evidence). The cases, the sweep opt-in `MEDI_WISH_TEST_CLOSURE_SWEEP` and the verification are in [ticket-47-e2e.md](ticket-47-e2e.md).

| Project file | Documentation |
| --- | --- |
| `docs/ticket-47-e2e.md` | [ticket-47-e2e.md](ticket-47-e2e.md) - cases, assumptions, sweep opt-in and verification |
| `tests/browser/accountClosureCompletionApi.spec.ts` | [tests/browser/accountClosureCompletionApi.spec.ts](tests/browser/accountClosureCompletionApi.spec.ts.md) - API-47-01-03, Chrome only |
| `tests/browser/accountClosureCompletionPages.spec.ts` | [tests/browser/accountClosureCompletionPages.spec.ts](tests/browser/accountClosureCompletionPages.spec.ts.md) - E2E-47-01-05 |
| `tests/browser/accountClosureCompletionRegression.spec.ts` | [tests/browser/accountClosureCompletionRegression.spec.ts](tests/browser/accountClosureCompletionRegression.spec.ts.md) - E2E-47-10-13 |
| `tests/browser/accountClosureCompletionSmoke.spec.ts` | [tests/browser/accountClosureCompletionSmoke.spec.ts](tests/browser/accountClosureCompletionSmoke.spec.ts.md) - E2E-47-20 smoke |
| `tests/browser/accountClosureCompletionA11y.spec.ts` | [tests/browser/accountClosureCompletionA11y.spec.ts](tests/browser/accountClosureCompletionA11y.spec.ts.md) - E2E-47-21 accessibility and layout |
| `tests/browser/accountClosureCompletionDemo.spec.ts` | [tests/browser/accountClosureCompletionDemo.spec.ts](tests/browser/accountClosureCompletionDemo.spec.ts.md) - E2E-47-30 demonstration |
| `tests/accountClosureCompletion.integration.test.ts` | [tests/accountClosureCompletion.integration.test.ts](tests/accountClosureCompletion.integration.test.ts.md) - N-47-01 |
| `tests/sessionRedirect.test.ts`, `tests/SignOutNotice.test.tsx` | [sessionRedirect](tests/sessionRedirect.test.ts.md), [SignOutNotice](tests/SignOutNotice.test.tsx.md) - U-F3 |
| `tests/browser/testApi.ts`, `playwright.config.ts`, `tests/testApi.test.ts` | [testApi](tests/browser/testApi.ts.md), [playwright.config](playwright.config.ts.md), [testApi units](tests/testApi.test.ts.md) - sweep opt-in `closureSweepSettings` |
| `tests/browser/accountClosureSupport.ts`, `tests/accountClosureSupport.test.ts` | [support](tests/browser/accountClosureSupport.ts.md), [support units](tests/accountClosureSupport.test.ts.md) - id-keyed readers, `retainedEvidence`, completion fixtures |
| `tests/accountClosure.test.ts`, `tests/AccountClosure.test.tsx`, `tests/SessionProvider.test.ts` | [U-F1](tests/accountClosure.test.ts.md), [U-F2](tests/AccountClosure.test.tsx.md), [U-F3](tests/SessionProvider.test.ts.md) - Ticket 47 sections |
| `src/lib/accountClosure.ts`, `src/account/AccountClosure.tsx`, `src/auth/SessionProvider.tsx`, `src/auth/sessionRedirect.ts`, `src/auth/SignOutNotice.tsx`, `messages/en.json` | [accountClosure](src/lib/accountClosure.ts.md), [AccountClosure](src/account/AccountClosure.tsx.md), [SessionProvider](src/auth/SessionProvider.tsx.md), [sessionRedirect](src/auth/sessionRedirect.ts.md), [SignOutNotice](src/auth/SignOutNotice.tsx.md), [en.json](messages/en.json.md) - Ticket 47 production code: the `CLOSED` state, `closure.deletion`, `signOut({ notice: 'accountClosed' })` and the `home.accountClosed` notice |
| `tests/browser/accountClosurePages.spec.ts`, `accountClosureApi.spec.ts`, `accountClosureRegression.spec.ts`, `tests/addresses.test.ts`, `tests/profile.test.ts`, `tests/fakeApi.ts` | Ticket 46 tests adjusted: a Customer with nothing open now closes at once, and `CLOSED` is refused by the profile and address projections |

## Ticket 43 cancellation request acceptance tests

E2E test plan for coordinating cancellation after dispatch and recording the real outcome (`POST /api/staff/orders/{id}/cancellation-request` and `/cancellation-request/notes`, the Record cancellation request dialog and card, the queue chip, the DeliveryPerson card warning, the customer and guest information line, Returned from Out). Cases API-43-01-03, E2E-43-01-06, 12-14, 20, 21 and 30, and N-43-01: [ticket-43-e2e.md](ticket-43-e2e.md). Written test-first on 2026-12-14; `staffOrdersSupport.ts`, `dispatchSupport.ts`, `orderHistorySupport.ts` and their unit tests changed with it.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-43-e2e.md` | [ticket-43-e2e.md](ticket-43-e2e.md) - cases, assumptions, expected red and verification |
| `src/staffOrders/CancellationRequestAction.tsx` | [CancellationRequestAction](src/staffOrders/CancellationRequestAction.tsx.md) - Record cancellation request action and dialog, the Cancellation request card, coordination notes and outcomes |
| `src/staffOrders/StaffOrderDetail.tsx`, `DispatchSection.tsx`, `StaffOrderList.tsx` | [StaffOrderDetail](src/staffOrders/StaffOrderDetail.tsx.md), [DispatchSection](src/staffOrders/DispatchSection.tsx.md), [StaffOrderList](src/staffOrders/StaffOrderList.tsx.md) - header row at Out and Failed, `RecordReturnAction`, queue chip |
| `src/delivery/DeliveryOrderList.tsx`, `src/lib/deliveryOrders.ts` | [DeliveryOrderList](src/delivery/DeliveryOrderList.tsx.md), [deliveryOrders](src/lib/deliveryOrders.ts.md) - Cancel requested chip and warning, `cancellationRequested` |
| `src/orders/CancelOrder.tsx`, `src/lib/orders.ts`, `src/lib/staffOrders.ts` | [CancelOrder](src/orders/CancelOrder.tsx.md), [orders](src/lib/orders.ts.md), [staffOrders](src/lib/staffOrders.ts.md) - `REQUESTED` option, `cancellationRequest`, `recordCancellationRequest`, `addCoordinationNote` |
| `messages/en.json`, `src/app/globals.css` | [en.json](messages/en.json.md), [globals.css](src/app/globals.css.md) - Ticket 43 copy keys, `.request-card` |
| `tests/CancellationRequestAction.test.tsx` | [tests/CancellationRequestAction.test.tsx](tests/CancellationRequestAction.test.tsx.md) - U-F2, U-F3 |
| `tests/cancellationRequestContract.test.ts` | [tests/cancellationRequestContract.test.ts](tests/cancellationRequestContract.test.ts.md) - U-F7 |
| `tests/fakeApi.ts`, `tests/fixtures/codCollectionContract.json`, `tests/fixtures/deliveryOutcomeContract.json` | [fakeApi](tests/fakeApi.ts.md), [codCollectionContract](tests/fixtures/codCollectionContract.json.md), [deliveryOutcomeContract](tests/fixtures/deliveryOutcomeContract.json.md) - widened pins |
| `tests/staffOrders.test.ts`, `tests/orders.test.ts`, `tests/guestTracking.test.ts`, `tests/deliveryOrders.test.ts`, `tests/deliveryOutcomeContract.test.ts` | [staffOrders](tests/staffOrders.test.ts.md), [orders](tests/orders.test.ts.md), [guestTracking](tests/guestTracking.test.ts.md), [deliveryOrders](tests/deliveryOrders.test.ts.md), [deliveryOutcomeContract](tests/deliveryOutcomeContract.test.ts.md) - U-F1, U-F4, U-F5 |
| `tests/StaffOrderList.test.tsx`, `tests/DeliveryOrderList.test.tsx`, `tests/CancelOrder.test.tsx`, `tests/DispatchSection.test.tsx`, `tests/CollectionSection.test.tsx` | [StaffOrderList](tests/StaffOrderList.test.tsx.md), [DeliveryOrderList](tests/DeliveryOrderList.test.tsx.md), [CancelOrder](tests/CancelOrder.test.tsx.md), [DispatchSection](tests/DispatchSection.test.tsx.md), [CollectionSection](tests/CollectionSection.test.tsx.md) - U-F3 to U-F5 and widened page-button pins |
| `tests/browser/cancellationRequestSupport.ts` | [tests/browser/cancellationRequestSupport.ts](tests/browser/cancellationRequestSupport.ts.md) - contract, copy keys, API client, SQL reader, R1 fingerprint, builders, matchers and page objects, not a spec |
| `tests/cancellationRequestSupport.test.ts` | [tests/cancellationRequestSupport.test.ts](tests/cancellationRequestSupport.test.ts.md) - helper units (U-T1) |
| `tests/fixtures/cancellationRequestContract.json` | [tests/fixtures/cancellationRequestContract.json](tests/fixtures/cancellationRequestContract.json.md) - the C1 examples |
| `tests/browser/cancellationRequestApi.spec.ts` | [tests/browser/cancellationRequestApi.spec.ts](tests/browser/cancellationRequestApi.spec.ts.md) - API-43-01-03, Chrome only |
| `tests/browser/cancellationRequestPages.spec.ts` | [tests/browser/cancellationRequestPages.spec.ts](tests/browser/cancellationRequestPages.spec.ts.md) - E2E-43-01-06 |
| `tests/browser/cancellationRequestRegression.spec.ts` | [tests/browser/cancellationRequestRegression.spec.ts](tests/browser/cancellationRequestRegression.spec.ts.md) - E2E-43-12-14 |
| `tests/browser/cancellationRequestSmoke.spec.ts` | [tests/browser/cancellationRequestSmoke.spec.ts](tests/browser/cancellationRequestSmoke.spec.ts.md) - E2E-43-20 smoke |
| `tests/browser/cancellationRequestA11y.spec.ts` | [tests/browser/cancellationRequestA11y.spec.ts](tests/browser/cancellationRequestA11y.spec.ts.md) - E2E-43-21 accessibility and layout |
| `tests/browser/cancellationRequestDemo.spec.ts` | [tests/browser/cancellationRequestDemo.spec.ts](tests/browser/cancellationRequestDemo.spec.ts.md) - E2E-43-30 demonstration |
| `tests/cancellationRequest.integration.test.ts` | [tests/cancellationRequest.integration.test.ts](tests/cancellationRequest.integration.test.ts.md) - N-43-01 |

## Ticket 39 revision acceptance tests

E2E test plan for support-agreed Product removals and quantity reductions (`POST /api/staff/orders/{id}/revise`, the Reduce or remove dialog, Current and Original contents, revision History, customer and guest revised views). Cases API-39-01-03, E2E-39-01-07, 11-15, 20, 21 and 30, and N-39-01: [ticket-39-e2e.md](ticket-39-e2e.md). Written test-first on 2026-12-13; `staffOrdersSupport.ts`, `orderHistorySupport.ts`, `dispatchSupport.ts`, `guestTrackingSupport.ts`, `cancellationSupport.ts`, `fakeApi.ts`, the two contract fixtures and their unit tests changed with them.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-39-e2e.md` | [ticket-39-e2e.md](ticket-39-e2e.md) - cases, assumptions, expected red and verification |
| `tests/browser/revisionSupport.ts` | [tests/browser/revisionSupport.ts](tests/browser/revisionSupport.ts.md) - contract, copy keys, fixtures, checks, API client, SQL readers, matchers and page objects, not a spec |
| `tests/revisionSupport.test.ts` | [tests/revisionSupport.test.ts](tests/revisionSupport.test.ts.md) - helper units (U-T1) |
| `tests/browser/revisionApi.spec.ts` | [tests/browser/revisionApi.spec.ts](tests/browser/revisionApi.spec.ts.md) - API-39-01-03, Chrome only |
| `tests/browser/revisionPages.spec.ts` | [tests/browser/revisionPages.spec.ts](tests/browser/revisionPages.spec.ts.md) - E2E-39-01-07 |
| `tests/browser/revisionRegression.spec.ts` | [tests/browser/revisionRegression.spec.ts](tests/browser/revisionRegression.spec.ts.md) - E2E-39-11-15 |
| `tests/browser/revisionSmoke.spec.ts` | [tests/browser/revisionSmoke.spec.ts](tests/browser/revisionSmoke.spec.ts.md) - E2E-39-20 smoke |
| `tests/browser/revisionA11y.spec.ts` | [tests/browser/revisionA11y.spec.ts](tests/browser/revisionA11y.spec.ts.md) - E2E-39-21 accessibility and layout |
| `tests/browser/revisionDemo.spec.ts` | [tests/browser/revisionDemo.spec.ts](tests/browser/revisionDemo.spec.ts.md) - E2E-39-30 opt-in demonstration |
| `tests/revision.integration.test.ts` | [tests/revision.integration.test.ts](tests/revision.integration.test.ts.md) - N-39-01 anonymous `401`, Customer `403`, Moderator `200` |
| `tests/browser/staffOrdersSupport.ts`, `orderHistorySupport.ts`, `dispatchSupport.ts`, `guestTrackingSupport.ts`, `cancellationSupport.ts` | [staffOrdersSupport](tests/browser/staffOrdersSupport.ts.md), [orderHistorySupport](tests/browser/orderHistorySupport.ts.md), [dispatchSupport](tests/browser/dispatchSupport.ts.md), [guestTrackingSupport](tests/browser/guestTrackingSupport.ts.md), [cancellationSupport](tests/browser/cancellationSupport.ts.md) - revision keys and `quantities` options |
| `tests/fakeApi.ts`, `tests/fixtures/codCollectionContract.json`, `tests/fixtures/deliveryOutcomeContract.json` | [fakeApi](tests/fakeApi.ts.md), [codCollectionContract](tests/fixtures/codCollectionContract.json.md), [deliveryOutcomeContract](tests/fixtures/deliveryOutcomeContract.json.md) - revision fields |
| `tests/staffOrdersSupport.test.ts`, `orderHistorySupport.test.ts`, `dispatchSupport.test.ts`, `guestTrackingSupport.test.ts` | [staffOrdersSupport](tests/staffOrdersSupport.test.ts.md), [orderHistorySupport](tests/orderHistorySupport.test.ts.md), [dispatchSupport](tests/dispatchSupport.test.ts.md), [guestTrackingSupport](tests/guestTrackingSupport.test.ts.md) - Ticket 39 cases |

## Ticket 38 cancellation implementation

Customer, guest and staff cancellation and the Admin cutoff card (frontend side of plan sections 4 and 10).

| Project file | Documentation |
| --- | --- |
| `src/orders/CancelOrder.tsx` | [CancelOrder](src/orders/CancelOrder.tsx.md) — customer and guest cancel control, dialog and outcomes |
| `src/staffOrders/CancelOrderAction.tsx` | [CancelOrderAction](src/staffOrders/CancelOrderAction.tsx.md) — staff cancel action, reason dialog and outcomes |
| `src/orders/OrderDetail.tsx`, `src/orders/GuestTracking.tsx` | [OrderDetail](src/orders/OrderDetail.tsx.md), [GuestTracking](src/orders/GuestTracking.tsx.md) — the cancel control in both views |
| `src/staffOrders/StaffOrderDetail.tsx`, `src/staffOrders/StaffOrderList.tsx` | [StaffOrderDetail](src/staffOrders/StaffOrderDetail.tsx.md), [StaffOrderList](src/staffOrders/StaffOrderList.tsx.md) — Cancel order, History lines, Review chip hidden when Cancelled |
| `src/admin/StoreSettings.tsx` | [StoreSettings](src/admin/StoreSettings.tsx.md) — Self-service cancellation cutoff card and Change history |
| `src/lib/orderStatus.ts` | [orderStatus](src/lib/orderStatus.ts.md) — `OrderStatus` and `isOrderStatus`, moved out of `orders.ts` to break the `checkout.ts` import cycle |
| `src/lib/orders.ts`, `src/lib/guestTracking.ts`, `src/lib/staffOrders.ts`, `src/lib/storeSettings.ts`, `src/lib/checkout.ts`, `src/lib/customerMessages.ts` | [orders](src/lib/orders.ts.md), [guestTracking](src/lib/guestTracking.ts.md), [staffOrders](src/lib/staffOrders.ts.md), [storeSettings](src/lib/storeSettings.ts.md), [checkout](src/lib/checkout.ts.md), [customerMessages](src/lib/customerMessages.ts.md) — API clients and projections |
| `messages/en.json`, `src/app/globals.css` | [en.json](messages/en.json.md), [globals.css](src/app/globals.css.md) — `orders.cancel`, `staffOrders.cancelOrder`, `storeSettings.cutoff`, `.choice-hint` |
| `tests/CancelOrder.test.tsx` | [CancelOrder](tests/CancelOrder.test.tsx.md) — customer and guest cancel units |
| `tests/orders.test.ts`, `tests/guestTracking.test.ts`, `tests/staffOrders.test.ts`, `tests/storeSettings.test.ts`, `tests/checkout.test.ts` | [orders](tests/orders.test.ts.md), [guestTracking](tests/guestTracking.test.ts.md), [staffOrders](tests/staffOrders.test.ts.md), [storeSettings](tests/storeSettings.test.ts.md), [checkout](tests/checkout.test.ts.md) — client units |
| `tests/StoreSettings.test.tsx`, `tests/StaffOrderDetail.test.tsx`, `tests/StaffOrderList.test.tsx`, `tests/OrderDetail.test.tsx`, `tests/GuestTracking.test.tsx`, `tests/DispatchSection.test.tsx`, `tests/ManualReviewSection.test.tsx` | [StoreSettings](tests/StoreSettings.test.tsx.md), [StaffOrderDetail](tests/StaffOrderDetail.test.tsx.md), [StaffOrderList](tests/StaffOrderList.test.tsx.md), [OrderDetail](tests/OrderDetail.test.tsx.md), [GuestTracking](tests/GuestTracking.test.tsx.md), [DispatchSection](tests/DispatchSection.test.tsx.md), [ManualReviewSection](tests/ManualReviewSection.test.tsx.md) — component units |
| `tests/customerMessages.test.ts`, `tests/notificationFailuresSupport.test.ts`, `tests/browser/notificationFailuresSupport.ts`, `tests/fakeApi.ts`, `tests/fixtures/customerMessagesContract.json`, `tests/fixtures/deliveryOutcomeContract.json` | [customerMessages](tests/customerMessages.test.ts.md), [notificationFailuresSupport.test](tests/notificationFailuresSupport.test.ts.md), [notificationFailuresSupport](tests/browser/notificationFailuresSupport.ts.md), [fakeApi](tests/fakeApi.ts.md), [customerMessagesContract](tests/fixtures/customerMessagesContract.json.md), [deliveryOutcomeContract](tests/fixtures/deliveryOutcomeContract.json.md) — `ORDER_CANCELLED` and `byCustomer` fixtures |

## Ticket 39 revision implementation

Staff **Reduce or remove**, Current and Original contents, revision History, and the customer and guest revised lines (frontend side of plan sections 4 and 10).

| Project file | Documentation |
| --- | --- |
| `src/staffOrders/ReviseOrderAction.tsx` | [ReviseOrderAction](src/staffOrders/ReviseOrderAction.tsx.md) - staff revise action, dialog and outcomes |
| `src/staffOrders/StaffOrderDetail.tsx`, `src/staffOrders/ManualReviewSection.tsx` | [StaffOrderDetail](src/staffOrders/StaffOrderDetail.tsx.md), [ManualReviewSection](src/staffOrders/ManualReviewSection.tsx.md) - contents tabs, revision History, Approve contents |
| `src/orders/OrderDetail.tsx` | [OrderDetail](src/orders/OrderDetail.tsx.md) - removed and reduced lines, Total to pay, Originally |
| `src/lib/orders.ts`, `src/lib/staffOrders.ts`, `src/lib/customerMessages.ts` | [orders](src/lib/orders.ts.md), [staffOrders](src/lib/staffOrders.ts.md), [customerMessages](src/lib/customerMessages.ts.md) - revised projections, `reviseStaffOrder`, `ORDER_REVISED` and the 437-item bound |
| `messages/en.json`, `src/app/globals.css` | [en.json](messages/en.json.md), [globals.css](src/app/globals.css.md) - `staffOrders.revise`, `contents`, `orders.lines`, `.tabs`, `.is-removed` |
| `tests/ReviseOrderAction.test.tsx` | [ReviseOrderAction](tests/ReviseOrderAction.test.tsx.md) - U-F2 |
| `tests/orders.test.ts`, `tests/staffOrders.test.ts`, `tests/checkout.test.ts`, `tests/customerMessages.test.ts`, `tests/notificationFailuresSupport.test.ts` | [orders](tests/orders.test.ts.md), [staffOrders](tests/staffOrders.test.ts.md), [checkout](tests/checkout.test.ts.md), [customerMessages](tests/customerMessages.test.ts.md), [notificationFailuresSupport.test](tests/notificationFailuresSupport.test.ts.md) - U-F1, U-F2, U-F5 |
| `tests/OrderDetail.test.tsx`, `tests/StaffOrderDetail.test.tsx`, `tests/DispatchSection.test.tsx`, `tests/ManualReviewSection.test.tsx` | [OrderDetail](tests/OrderDetail.test.tsx.md), [StaffOrderDetail](tests/StaffOrderDetail.test.tsx.md), [DispatchSection](tests/DispatchSection.test.tsx.md), [ManualReviewSection](tests/ManualReviewSection.test.tsx.md) - component units |
| `tests/browser/notificationFailuresSupport.ts`, `tests/fixtures/customerMessagesContract.json` | [notificationFailuresSupport](tests/browser/notificationFailuresSupport.ts.md), [customerMessagesContract](tests/fixtures/customerMessagesContract.json.md) - nine events, 437 items |

## Merge of Ticket 38 into the Ticket 35 branch

Merge of `dev` (`70146779`, Ticket 38 cancellation) into the Ticket 35 branch, 2026-12-13. Customer and guest Orders carry `cancellation` after `status` and `payment` last; the account and guest views combine the cancel control with the refund panel; the staff detail keeps both notice sets and one primary action; event lists hold eleven types (`ORDER_CANCELLED`, then the three refund types).

| File | Purpose |
| --- | --- |
| `src/lib/orders.ts`, `src/lib/staffOrders.ts` | [orders](src/lib/orders.ts.md), [staffOrders](src/lib/staffOrders.ts.md) — both tickets' fields and commands |
| `src/orders/OrderDetail.tsx`, `src/orders/GuestTracking.tsx`, `src/staffOrders/StaffOrderDetail.tsx` | [OrderDetail](src/orders/OrderDetail.tsx.md), [GuestTracking](src/orders/GuestTracking.tsx.md), [StaffOrderDetail](src/staffOrders/StaffOrderDetail.tsx.md) — cancel and refund on one page |
| `tests/RefundPanel.test.tsx`, `tests/RefundSection.test.tsx`, `tests/staffOrders.test.ts` | [RefundPanel](tests/RefundPanel.test.tsx.md), [RefundSection](tests/RefundSection.test.tsx.md), [staffOrders](tests/staffOrders.test.ts.md) — fixtures follow the merged contract |

## Merge of Ticket 35 (dev) into the Ticket 39 branch

Merge of local `dev` (`2cd9cac3`, Ticket 35 refund requests) into `ticket-39-order-revisions`, 2026-12-14. The customer and guest Order carries Ticket 39's `originalQuantity`/`originalTotal` and Ticket 35's `payment`; the staff detail keeps both the **Reduce or remove** action and the refund section with both notice sets; event lists hold twelve types (`ORDER_REVISED` before the three refund types, `maxCustomerMessages` 437).

| File | Purpose |
| --- | --- |
| `src/lib/orders.ts`, `src/lib/staffOrders.ts`, `src/lib/customerMessages.ts` | [orders](src/lib/orders.ts.md), [staffOrders](src/lib/staffOrders.ts.md), [customerMessages](src/lib/customerMessages.ts.md) - both tickets' fields, commands and events |
| `src/orders/OrderDetail.tsx`, `src/staffOrders/StaffOrderDetail.tsx` | [OrderDetail](src/orders/OrderDetail.tsx.md), [StaffOrderDetail](src/staffOrders/StaffOrderDetail.tsx.md) - revised total with the paid line; revise and refund on one page |
| `tests/fakeApi.ts`, `tests/refundContract.test.ts`, `tests/orders.test.ts`, `tests/guestTracking.test.ts` | [refundContract](tests/refundContract.test.ts.md), [orders](tests/orders.test.ts.md), [guestTracking](tests/guestTracking.test.ts.md) - fixtures carry `originalQuantity` and `originalTotal` |

Verified (2026-12-14): `npm run typecheck`, `npm run lint` clean; `npx vitest run --project unit` with `TEST_DB_HOST=127.0.0.1 TEST_DB_PORT=55433` (the DB-reader helper tests need them): 128 files, 3669 tests, 0 failures. Playwright was not run.

## Ticket 50 dated report acceptance tests

Test-first cases for the read-only staff report page `/staff/reports` and `GET /api/staff/reports/summary` (Orders placed, original value, collected, refunded and net by Asia/Dhaka dates): [ticket-50-e2e.md](ticket-50-e2e.md). Written test-first on 2026-12-16.

Verified 2026-12-16 at `ef139c4f` plus the browser spec fixes: the Ticket 50 specs on Chrome and Edge 38 passed, 2 skipped (opt-in demo); `reports.integration.test.ts` 6 passed; lint and typecheck clean. Recorded by the ticket session at `ef139c4f`: unit 4087 of 4087, Node 13 of 13, affected browser tags 52 passed and 10 skipped.

Merged into `dev` as `e856719c` after the date-input layout fix `0b5dc15d`; post-merge sanity on 2026-12-16 passed (E2E-50-20 2 passed, N-50-01 2 passed, probe up). Walk-through and not-run suites are recorded in [ticket-50-e2e.md](ticket-50-e2e.md).

| Project file | Documentation |
| --- | --- |
| `docs/ticket-50-e2e.md` | [ticket-50-e2e.md](ticket-50-e2e.md) — cases, assumed interface, isolation rules, commands, deviations and verification record |
| `tests/reports.test.ts` | [tests/reports.test.ts](tests/reports.test.ts.md) — client, date checks, refresh delay and signed money units, and the CSV download client |
| `tests/ReportsView.test.tsx` | [tests/ReportsView.test.tsx](tests/ReportsView.test.tsx.md) — Reports view units, including Download CSV |
| `tests/reportsContract.test.ts` | [tests/reportsContract.test.ts](tests/reportsContract.test.ts.md) — contract example checks, including the CSV example |
| `tests/fixtures/reportsContract.json` | [tests/fixtures/reportsContract.json](tests/fixtures/reportsContract.json.md) — contract examples |
| `tests/reportsSupport.test.ts` | [tests/reportsSupport.test.ts](tests/reportsSupport.test.ts.md) — helper unit checks |
| `tests/reports.integration.test.ts` | [tests/reports.integration.test.ts](tests/reports.integration.test.ts.md) — N-50-01 to 03 against the real API |
| `tests/browser/reportsSupport.ts` | [tests/browser/reportsSupport.ts](tests/browser/reportsSupport.ts.md) — browser helpers, not a spec |
| `tests/browser/reportsPages.spec.ts` | [tests/browser/reportsPages.spec.ts](tests/browser/reportsPages.spec.ts.md) — E2E-50-01 to 06 |
| `tests/browser/reportsRegression.spec.ts` | [tests/browser/reportsRegression.spec.ts](tests/browser/reportsRegression.spec.ts.md) — E2E-50-10 to 16 |
| `tests/browser/reportsSmoke.spec.ts` | [tests/browser/reportsSmoke.spec.ts](tests/browser/reportsSmoke.spec.ts.md) — E2E-50-20 smoke |
| `tests/browser/reportsA11y.spec.ts` | [tests/browser/reportsA11y.spec.ts](tests/browser/reportsA11y.spec.ts.md) — E2E-50-21 and 22 accessibility and layout |
| `tests/browser/reportsDemo.spec.ts` | [tests/browser/reportsDemo.spec.ts](tests/browser/reportsDemo.spec.ts.md) — E2E-50-30 opt-in demonstration |
| `tests/StaffHome.test.ts` | [tests/StaffHome.test.ts](tests/StaffHome.test.ts.md) — Ticket 50: the Reports link |
| `tests/catalog.test.ts` | [tests/catalog.test.ts](tests/catalog.test.ts.md) — Ticket 50: an 11-digit amount |

Frontend implementation (Ticket 50):

| Project file | Documentation |
| --- | --- |
| `src/app/(staff)/staff/reports/page.tsx` | [`/staff/reports` route](<src/app/(staff)/staff/reports/page.tsx.md>) |
| `src/reports/ReportsView.tsx` | [Reports view](src/reports/ReportsView.tsx.md) — periods, refresh and visibility rules, and Ticket 51 Download CSV |
| `src/lib/reports.ts` | [Report client](src/lib/reports.ts.md) — projection, range check, signed money, and the Ticket 51 CSV download |
| `src/staff/StaffHome.tsx`, `src/shell/Icon.tsx` | [StaffHome](src/staff/StaffHome.tsx.md), [Icon](src/shell/Icon.tsx.md) — Reports link and `refresh` glyph |
| `src/app/globals.css`, `messages/en.json` | [styles](src/app/globals.css.md), [`staffReports` strings](messages/en.json.md) |

## Ticket 51 report CSV export acceptance tests

Test-first cases for **Download CSV** on `/staff/reports` and `GET /api/staff/reports/summary/export` (the shown range as a one-row UTF-8 CSV): [ticket-51-e2e.md](ticket-51-e2e.md). Written test-first on 2026-12-20; the route and the button are implemented, the acceptance runs are recorded in the ticket.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-51-e2e.md` | [ticket-51-e2e.md](ticket-51-e2e.md) — cases, assumed interface, isolation rules, commands and status |
| `tests/fixtures/reportsContract.json` | [tests/fixtures/reportsContract.json](tests/fixtures/reportsContract.json.md) — the `export` and `errors.internal` examples |
| `tests/reportsSupport.test.ts` | [tests/reportsSupport.test.ts](tests/reportsSupport.test.ts.md) — U-51-F5 export helper checks |
| `tests/reports.integration.test.ts` | [tests/reports.integration.test.ts](tests/reports.integration.test.ts.md) — N-51-01 and N-51-02 against the real API |
| `tests/browser/reportsSupport.ts` | [tests/browser/reportsSupport.ts](tests/browser/reportsSupport.ts.md) — export helpers |
| `tests/browser/reportsCsv.spec.ts` | [tests/browser/reportsCsv.spec.ts](tests/browser/reportsCsv.spec.ts.md) — E2E-51-01, 03, 05, 10, 11, 12, 14 |
| `tests/browser/reportsPages.spec.ts` | [tests/browser/reportsPages.spec.ts](tests/browser/reportsPages.spec.ts.md) — E2E-50-04 allows the new control |
| `tests/browser/reportsSmoke.spec.ts` | [tests/browser/reportsSmoke.spec.ts](tests/browser/reportsSmoke.spec.ts.md) — E2E-51-20 smoke |
| `tests/browser/reportsA11y.spec.ts` | [tests/browser/reportsA11y.spec.ts](tests/browser/reportsA11y.spec.ts.md) — E2E-51-21 accessibility and layout |
| `tests/browser/reportsDemo.spec.ts` | [tests/browser/reportsDemo.spec.ts](tests/browser/reportsDemo.spec.ts.md) — E2E-51-30 opt-in demonstration |

## Ticket 48 work-queue dashboard tests

Test-first cases for the staff `/staff/dashboard` page and `GET /api/staff/work-queues` (ten queue counts, ages and Delivery load): [ticket-48-e2e.md](ticket-48-e2e.md). Written test-first on 2026-12-19; the frontend production code below makes the unit tests pass.

| Project file | Documentation |
| --- | --- |
| `docs/ticket-48-e2e.md` | [ticket-48-e2e.md](ticket-48-e2e.md) — cases, assumed interface, isolation rules and commands |
| `tests/workQueues.test.ts` | [tests/workQueues.test.ts](tests/workQueues.test.ts.md) — U-F1 client |
| `tests/workQueuesContract.test.ts` | [tests/workQueuesContract.test.ts](tests/workQueuesContract.test.ts.md) — contract example checks |
| `tests/fixtures/workQueuesContract.json` | [tests/fixtures/workQueuesContract.json](tests/fixtures/workQueuesContract.json.md) — contract examples |
| `tests/DashboardView.test.tsx` | [tests/DashboardView.test.tsx](tests/DashboardView.test.tsx.md) — U-F2 view |
| `tests/dashboardSupport.test.ts` | [tests/dashboardSupport.test.ts](tests/dashboardSupport.test.ts.md) — helper unit checks |
| `tests/workQueues.integration.test.ts` | [tests/workQueues.integration.test.ts](tests/workQueues.integration.test.ts.md) — N-48-01 to 03 against the real API |
| `tests/browser/diagnostics.ts` | [tests/browser/diagnostics.ts](tests/browser/diagnostics.ts.md) — safe one-line CI diagnostics for specs and helpers, not a spec |
| `tests/diagnostics.test.ts` | [tests/diagnostics.test.ts](tests/diagnostics.test.ts.md) — unit checks of the CI diagnostics helper |
| `tests/browser/dhakaMidnight.ts` | [tests/browser/dhakaMidnight.ts](tests/browser/dhakaMidnight.ts.md) — the 17:55–18:05 UTC Dhaka-midnight window and the wait that clears it, not a spec |
| `tests/browser/dashboardSupport.ts` | [tests/browser/dashboardSupport.ts](tests/browser/dashboardSupport.ts.md) — browser helpers, not a spec |
| `tests/browser/dashboardPages.spec.ts` | [tests/browser/dashboardPages.spec.ts](tests/browser/dashboardPages.spec.ts.md) — E2E-48-01 to 06 |
| `tests/browser/dashboardRegression.spec.ts` | [tests/browser/dashboardRegression.spec.ts](tests/browser/dashboardRegression.spec.ts.md) — E2E-48-10 to 16 |
| `tests/browser/dashboardSmoke.spec.ts` | [tests/browser/dashboardSmoke.spec.ts](tests/browser/dashboardSmoke.spec.ts.md) — E2E-48-20 smoke |
| `tests/browser/dashboardA11y.spec.ts` | [tests/browser/dashboardA11y.spec.ts](tests/browser/dashboardA11y.spec.ts.md) — E2E-48-21 and 22 |
| `tests/browser/dashboardDemo.spec.ts` | [tests/browser/dashboardDemo.spec.ts](tests/browser/dashboardDemo.spec.ts.md) — E2E-48-30 opt-in demonstration |
| `tests/StaffHome.test.ts`, `tests/staffOrders.test.ts`, `tests/StaffOrderList.test.tsx`, `tests/browser/staffRoles.spec.ts` | Ticket 48 sections of their pages: Dashboard link, `staffOrderFilterParam`, `initialFilter` |

Frontend implementation (Ticket 48):

| Project file | Documentation |
| --- | --- |
| `src/app/(staff)/staff/dashboard/page.tsx` | [`/staff/dashboard` route](<src/app/(staff)/staff/dashboard/page.tsx.md>) |
| `src/dashboard/DashboardView.tsx` | [Dashboard view](src/dashboard/DashboardView.tsx.md) — tiles, Waiting time, Delivery load, 30 s refresh and visibility rules |
| `src/lib/workQueues.ts` | [Work-queue client](src/lib/workQueues.ts.md) — projection, drill-down links, age parts |
| `src/lib/staffOrders.ts`, `src/staffOrders/StaffOrderList.tsx`, `src/app/(staff)/staff/orders/page.tsx` | [staff Order client](src/lib/staffOrders.ts.md), [queue](src/staffOrders/StaffOrderList.tsx.md), [route](<src/app/(staff)/staff/orders/page.tsx.md>) — `?tab=` drill-down |
| `src/lib/reports.ts` | [Report client](src/lib/reports.ts.md) — `asOfPattern` exported |
| `src/staff/StaffHome.tsx`, `src/shell/StaffHeader.tsx` | [StaffHome](src/staff/StaffHome.tsx.md), [StaffHeader](src/shell/StaffHeader.tsx.md) — Dashboard link first |
| `src/app/globals.css`, `messages/en.json` | [styles](src/app/globals.css.md), [`staffDashboard` strings](messages/en.json.md) |


## Ticket 49 Most Sold

The homepage `section#most-sold` and the staff Most Sold card on `/staff/reports` (the nightly ranking, `GET /api/most-sold-products` and `GET /api/staff/most-sold`), with their tests ([ticket-49-e2e.md](ticket-49-e2e.md)). Tests were written first on 2026-12-19; the production code followed the same day.

| Project file | Documentation |
| --- | --- |
| `src/storefront/HomeMostSold.tsx` | [Home Most Sold](src/storefront/HomeMostSold.tsx.md) — ranked section, nothing when empty or failed |
| `src/reports/MostSoldCard.tsx` | [Most Sold card](src/reports/MostSoldCard.tsx.md) — staff table, states, Retry, no focus |
| `src/lib/mostSold.ts` | [Staff Most Sold client](src/lib/mostSold.ts.md) — strict projection, one GET |
| `src/lib/storefront.ts`, `src/storefront/loaders.ts`, `src/storefront/ProductCard.tsx`, `src/app/(store)/page.tsx`, `src/reports/ReportsView.tsx`, `src/app/globals.css`, `messages/en.json` | Ticket 49 sections of [storefront.ts](src/lib/storefront.ts.md), [loaders.ts](src/storefront/loaders.ts.md), [ProductCard](src/storefront/ProductCard.tsx.md), [page](src/app/(store)/page.tsx.md), [ReportsView](src/reports/ReportsView.tsx.md), [styles](src/app/globals.css.md), [messages](messages/en.json.md) |
| `docs/ticket-49-e2e.md` | [ticket-49-e2e.md](ticket-49-e2e.md) — cases, assumed interface, isolation rules and commands |
| `tests/mostSold.test.ts` | [tests/mostSold.test.ts](tests/mostSold.test.ts.md) — U-F2 staff client |
| `tests/mostSoldContract.test.ts` | [tests/mostSoldContract.test.ts](tests/mostSoldContract.test.ts.md) — contract example checks |
| `tests/fixtures/mostSoldContract.json` | [tests/fixtures/mostSoldContract.json](tests/fixtures/mostSoldContract.json.md) — contract examples |
| `tests/HomeMostSold.test.tsx` | [tests/HomeMostSold.test.tsx](tests/HomeMostSold.test.tsx.md) — homepage row |
| `tests/MostSoldCard.test.tsx` | [tests/MostSoldCard.test.tsx](tests/MostSoldCard.test.tsx.md) — Reports card |
| `tests/mostSold.integration.test.ts` | [tests/mostSold.integration.test.ts](tests/mostSold.integration.test.ts.md) — E2E-49-30, 31 |
| `tests/mostSoldSupport.test.ts` | [tests/mostSoldSupport.test.ts](tests/mostSoldSupport.test.ts.md) — helper checks |
| `tests/browser/mostSoldSupport.ts` | [tests/browser/mostSoldSupport.ts](tests/browser/mostSoldSupport.ts.md) — helpers, run control, sales desk, page objects, adapter |
| `tests/browser/mostSoldPages.spec.ts` | [tests/browser/mostSoldPages.spec.ts](tests/browser/mostSoldPages.spec.ts.md) — E2E-49-40, 41, 44, 49, 50 |
| `tests/browser/mostSoldRegression.spec.ts` | [tests/browser/mostSoldRegression.spec.ts](tests/browser/mostSoldRegression.spec.ts.md) — E2E-49-43, 45, 46 |
| `tests/browser/mostSoldOutage.spec.ts` | [tests/browser/mostSoldOutage.spec.ts](tests/browser/mostSoldOutage.spec.ts.md) — E2E-49-42 |
| `tests/browser/mostSoldSmoke.spec.ts` | [tests/browser/mostSoldSmoke.spec.ts](tests/browser/mostSoldSmoke.spec.ts.md) — E2E-49-47 |
| `tests/browser/mostSoldA11y.spec.ts` | [tests/browser/mostSoldA11y.spec.ts](tests/browser/mostSoldA11y.spec.ts.md) — E2E-49-48 |
| `tests/browser/mostSoldDemo.spec.ts` | [tests/browser/mostSoldDemo.spec.ts](tests/browser/mostSoldDemo.spec.ts.md) — E2E-49-60 |
| `tests/storefront.test.ts`, `tests/catalogVersion.test.ts`, `tests/catalogCacheSupport.test.ts`, `tests/ReportsView.test.tsx`, `tests/StorefrontComponents.test.tsx`, `tests/testApi.test.ts` | Ticket 49 sections of their pages: public projection and fifth cached read, Reports card, rank badge, the two API settings |
| `tests/browser/testApi.ts`, `storefrontSupport.ts`, `reportsSupport.ts`, `catalogCacheSupport.ts`, `homeOffersPages.spec.ts`, `homeOffersA11y.spec.ts`, `catalogCacheRegression.spec.ts`, `catalogCacheApi.spec.ts`, `catalogCachePages.spec.ts` | Ticket 49 sections of their pages: run settings and outage port, card lists, the Reports "absent" list, the `mostSold` request kind |

## Ticket 65: Bangla default (test-first tests)

Tests written before the implementation. T2 (locale, switch, digits, formatters, header switch, `storefrontEnvironment`) has landed; the full `bn.json` has landed (T3) and the API cases went green with T4 (API locale and digits). Coverage, commands and results: [ticket-65-e2e.md](ticket-65-e2e.md).

| Project file | Documentation |
| --- | --- |
| `tests/locale.test.ts` | [locale](tests/locale.test.ts.md) — U-F1, supported locales, cookie name and `resolveLocale` fallbacks (T2) |
| `tests/digits.test.ts` | [digits](tests/digits.test.ts.md) — U-F12, `latinDigits` mapping and the IME-safe `digitHandlers` |
| `tests/i18nRequest.test.ts` | [i18nRequest](tests/i18nRequest.test.ts.md) — U-F2, cookie and default-locale matrix, exact catalog served, `Accept-Language` ignored |
| `tests/LanguageSwitch.test.tsx` | [LanguageSwitch](tests/LanguageSwitch.test.tsx.md) — U-F8, the one-button switch in the four headers and its cookie write |
| `tests/localePins.test.ts` | [localePins](tests/localePins.test.ts.md) — U-F14, the English pins in `playwright.config.ts` and `storefrontEnvironment` |
| `tests/digitInputs.test.tsx` | [digitInputs](tests/digitInputs.test.tsx.md) — U-F13, typed numeric fields show and send Latin digits; passwords, usernames, emails and search text stay as typed |
| `tests/localeCallSites.test.ts` | [localeCallSites](tests/localeCallSites.test.ts.md) — U-F15, every formatter call under `src/` passes a locale |
| `tests/localeSupport.test.ts` | [localeSupport](tests/localeSupport.test.ts.md) — U-F7, unit checks of the browser locale helpers |
| `tests/browser/localeSupport.ts` | [browser/localeSupport](tests/browser/localeSupport.ts.md) — locale cookie, digit-class and catalog helpers of the Ticket 65 specs, not a spec |
| `tests/fixtures/messageNumericArguments.json` | [Catalog parity fixture](tests/fixtures/messageNumericArguments.json.md) — numeric-argument inventory and the format-example and identical-in-both allowlists (T3) |
| `tests/messageCatalogs.ts` | [tests/messageCatalogs.ts](tests/messageCatalogs.ts.md) — pure catalog comparison, fixture-integrity and format checks, not a test |
| `tests/messagesParity.test.ts` | [messagesParity](tests/messagesParity.test.ts.md) — U-F3 and U-F4, `en.json` and `bn.json` parity and the comparer's mutation cases |
| `tests/missingMessage.test.tsx` | [missingMessage](tests/missingMessage.test.tsx.md) — U-F5, a missing Bangla key shows no English and reports `MISSING_MESSAGE` |
| `tests/metadata.test.ts` | [metadata](tests/metadata.test.ts.md) — U-F10, page title and description follow the active catalog |
| `tests/sweepRoutes.test.ts` | [sweepRoutes](tests/sweepRoutes.test.ts.md) — U-F9, every route file has a sweep row |
| `tests/browser/banglaRoutes.ts` | [tests/browser/banglaRoutes.ts](tests/browser/banglaRoutes.ts.md) — the committed route table of the Bangla English-leak sweep, not a spec |
| `tests/locale.integration.test.ts` | [tests/locale.integration.test.ts](tests/locale.integration.test.ts.md) — N-65-01, API error language on the packaged jar |
| `tests/browser/banglaDefault.spec.ts` | [tests/browser/banglaDefault.spec.ts](tests/browser/banglaDefault.spec.ts.md) — E2E-65-01, 03 |
| `tests/browser/banglaSweep.spec.ts` | [tests/browser/banglaSweep.spec.ts](tests/browser/banglaSweep.spec.ts.md) — E2E-65-02, A-65-04 |
| `tests/browser/banglaJourney.spec.ts` | [tests/browser/banglaJourney.spec.ts](tests/browser/banglaJourney.spec.ts.md) — E2E-65-04..07 |
| `tests/browser/banglaSanity.spec.ts` | [tests/browser/banglaSanity.spec.ts](tests/browser/banglaSanity.spec.ts.md) — S-65-01, 02 (`@t65-sanity`) |
| `tests/browser/banglaJourneySupport.ts` | [tests/browser/banglaJourneySupport.ts](tests/browser/banglaJourneySupport.ts.md) — helpers of the journey, sweep and default specs |
| `tests/browser/banglaDigits.spec.ts` | [tests/browser/banglaDigits.spec.ts](tests/browser/banglaDigits.spec.ts.md) — E2E-65-08, Bengali digits in typed numeric fields (`@t65-T6`) |
| `tests/browser/bengaliDigitsSupport.ts` | [tests/browser/bengaliDigitsSupport.ts](tests/browser/bengaliDigitsSupport.ts.md) — helpers `bengaliOf` and `freshMobile` |
| `tests/browser/banglaRegression.spec.ts` | [tests/browser/banglaRegression.spec.ts](tests/browser/banglaRegression.spec.ts.md) — R-65-02, 03, 04 |
| `tests/browser/banglaSecurity.spec.ts` | [tests/browser/banglaSecurity.spec.ts](tests/browser/banglaSecurity.spec.ts.md) — SEC-65-01, 03 |
| `tests/browser/banglaA11y.spec.ts` | [tests/browser/banglaA11y.spec.ts](tests/browser/banglaA11y.spec.ts.md) — A-65-01..03, P-65-01, 02 |
| `tests/dateTime.test.ts`, `tests/catalog.test.ts`, `tests/reports.test.ts`, `tests/testApi.test.ts`, `tests/renderWithSession.ts`, `tests/HomeOffers.test.tsx`, `tests/HomeMostSold.test.tsx`, `tests/StorefrontComponents.test.tsx` | Ticket 65 sections of their pages: `bn` formatting cases, the API locale knob, the optional `{ locale }` render option, `getLocale`/`getFormatter` mock stubs |
| `tests/browser/checkoutPages.spec.ts`, `addresses.spec.ts`, `addressesApi.spec.ts`, `profileApi.spec.ts`, `catalogApi.spec.ts` | Ticket 65 sections of their pages: the six cases that expected Bengali digits to be refused now expect them accepted and stored Latin |

## Ticket 56 — launch verification

Launch journeys, the release-baseline list and one accessibility check; the plan and the verification record are in [ticket-56-e2e.md](ticket-56-e2e.md).

| Source | Page |
| --- | --- |
| `docs/ticket-56-e2e.md` | [ticket-56-e2e.md](ticket-56-e2e.md) — cases, commands, deviations and the verification record |
| `tests/releaseBaseline.test.ts` | [tests/releaseBaseline.test.ts](tests/releaseBaseline.test.ts.md) — U-56-01, the frozen spec-story baseline |
| `tests/fixtures/releaseBaseline.json` | [tests/fixtures/releaseBaseline.json](tests/fixtures/releaseBaseline.json.md) — the baseline rows |
| `tests/browser/launchJourney.spec.ts` | [tests/browser/launchJourney.spec.ts](tests/browser/launchJourney.spec.ts.md) — E2E-56-01, 56-02 and 56-04 with the X-56-01 secret and log gate (`@t56-T2`) |
| `tests/browser/launchA11y.spec.ts` | [tests/browser/launchA11y.spec.ts](tests/browser/launchA11y.spec.ts.md) — A-56-01, launched Order pages at 360 and 1280 px in `en` and `bn` (`@t56-T7`) |
