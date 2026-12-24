# `tests/browser/bangla.spec.ts`

Source: [`../../../tests/browser/bangla.spec.ts`](../../../tests/browser/bangla.spec.ts)

## Purpose

Ticket 65 Bangla browser cases against the real frontend build, test API and test database: the production default, the language switch, the Bangla journeys, Bengali digits in typed fields, the hostile locale cookie and caches per language. All carry `@t65` and `@t65-T5` or `@t65-T6`. Bangla text comes from `messages/bn.json` (`banglaCopy`), English from `messages/en.json`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-65-01, S-65-01 (`@t65-sanity @smoke`) | both | With no cookie, home, search, Product, cart, `/track` and a failed sign-in are Bangla with no hydration error; a Customer signs in through the Bangla form, lands on `/account` and sees its Bangla title and Sign out button. |
| E2E-65-03, SEC-65-03, S-65-02 (`@t65-sanity @smoke`) | both | A guest switches with Enter on `/track`, Space and clicks on `/sign-in` and clicks on `/cart`: `lang`, the `NEXT_LOCALE` cookie (`Path=/`, `Lax`, one year), focus, address, reload and form copy hold. With return-path shaped queries on a Product page the URL is kept, nothing is asked of `evil.test` and only `NEXT_LOCALE` is written. |
| E2E-65-03 signed in | both | A Moderator switches on `/staff/orders` and stays signed in; a Customer's choice on `/sign-in` survives signing in and out, a second tab, and a switch back reaches that tab on its next load. |
| E2E-65-04 | both | The guest Cash on Delivery journey in Bangla: a rejected mobile sends nothing, amounts are in Bengali digits and equal the API quote, the Tracking Number and password are Latin, one `PLACED` COD Order is stored, tracking shows the same total, the captured notifications are English. |
| E2E-65-06 | Chrome | A Moderator confirms and marks ready, a DeliveryPerson picks up and delivers, all through Bangla dialogs; the stored status follows each step and notifications stay English. |
| E2E-65-08 mobiles | Chrome | Checkout, address dialog and profile form: a Bengali-digit mobile is shown, sent (same body as the Latin one) and stored as Latin. |
| E2E-65-08 money | Chrome | Product price, Discount value and refund amount: Bengali digits are shown, sent and stored as Latin. |
| E2E-65-08 passwords | Chrome | Bengali digits in a password are sent unchanged by sign-in, recovery, the profile form and closure; the Latin spelling gets `401`. |
| SEC-65-01 | Chrome | Each hostile `NEXT_LOCALE` value (empty, unknown, `EN`, `bn-BD`, markup, 4,000 characters, `en%00`, `en`, a duplicate), as a raw request and as a page load: never `5xx`, a valid language, not reflected in the HTML, no console error; with no cookie an English `Accept-Language` still gets Bangla. |
| R-65-03 (`@cross-20-65`) | Chrome | A Bangla and an English context on the pinned and the cached site each keep their language before and after a staff rename; nothing is shared-cacheable and `/staff`, `/admin/users`, `/track` stay `no-store`. |

## Data and limits

- One describe block (first visit, both switch cases, SEC-65-01) runs on the production-default site: `bnDefaultSite()` starts a second `next start` on port 3118 with no default-locale pin and stops it in its `afterAll`. The other cases use the pinned English site and opt in with the cookie. R-65-03 stays outside the block because it starts its own cached site on the same port.
- Users, products and Orders are synthetic and made through the API; states are read from the database. A failed hostile-cookie check adds `Hostile locale cookie case=<name> rule=<lang, reflected or console>` to the CI diagnostics ([`diagnostics.ts`](diagnostics.ts.md)); the value stays out. The free-form values carry a random mark no fixture can hold.
- The session restore sets the API's own `XSRF-TOKEN` cookie on the shared `127.0.0.1` host, so the "only `NEXT_LOCALE` is written" check ignores it.
- The refused digit shapes, registration, sign-in by mobile, tracking, quantity, search and export files are covered by lower tests and are not repeated here.
- Helpers: [`banglaJourneySupport.ts`](banglaJourneySupport.ts.md), [`localeSupport.ts`](localeSupport.ts.md), [`bengaliDigitsSupport.ts`](bengaliDigitsSupport.ts.md).
