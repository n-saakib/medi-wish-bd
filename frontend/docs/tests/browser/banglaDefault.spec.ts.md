# `tests/browser/banglaDefault.spec.ts`

Source: [`../../../tests/browser/banglaDefault.spec.ts`](../../../tests/browser/banglaDefault.spec.ts)

Ticket 65 default and switch cases **E2E-65-01** and **E2E-65-03**, tagged `@t65 @t65-T5 @t65-bn-default` (plus `@regression` or `@a11y`). The file runs serially on the production-default site (`bnDefaultSite()`, port 3118, `MEDI_WISH_DEFAULT_LOCALE` removed), started in `beforeAll` and stopped in `afterAll`. Every case uses a context from `firstVisitContextOptions` (English browser) with no cookie. Users are made through the `actors` fixture and sign in through the Bangla form.

| Test | What it proves |
| --- | --- |
| E2E-65-01 guest | `lang="bn"`, a title that is the brand or ends with it, and Bengali text on `/`, `/track` and `/sign-in`; the sign-in form and the switch show Bangla copy; no hydration error. |
| E2E-65-01 Customer, DeliveryPerson, Moderator, Admin | Each signs in through Bangla pages and lands on `/account` (Customer, DeliveryPerson) or `/staff` (Moderator, Admin) in Bangla, with the Sign out button from `bn.json`; then opens its own home (`/account`, `/delivery`, `/staff`, `/admin/users`) and sees that page's Bangla document title (`<page title> · <brand>`) and, for `/delivery` and `/admin/users`, its Bangla heading. |
| E2E-65-03 guest | On `/track` the switch writes `NEXT_LOCALE=en` with `Path=/`, `SameSite=Lax`, not `HttpOnly`, not `Secure`, `Max-Age` one year (±5 min); `lang="en"`, the English heading and title, the address unchanged, focus on the switch; English survives a reload and navigation; the switch back writes `bn`, and Bangla survives a reload. No cookie exists before a choice. |
| E2E-65-03 Moderator | The same on `/staff/orders`: the heading changes language, the session stays (no redirect to sign-in) and the choice survives a reload. |
| E2E-65-03 keyboard | With the switch focused, Enter and Space each change the language both ways, write the cookie, and leave the focus on the switch. |
| E2E-65-03 persistence | A guest switches to English on `/sign-in`, signs in (English stays), a second tab opens in English, signing out keeps English in both tabs, and a switch back to Bangla in the first tab reaches the second on its next load (AC1: the choice is the cookie, not the session). |
| E2E-65-03 `/sign-in` | The form's labels and button change language both ways. |

Bangla text comes from `banglaCopy`, English text from `catalogCopy('en', …)`; the switch is `role=button` named by the other language (no test id). Helpers: [`banglaJourneySupport.ts`](banglaJourneySupport.ts.md), [`localeSupport.ts`](localeSupport.ts.md). Written test-first: red until Ticket 65 T2 and the switch.

First focused browser run (2026-12-20): the title check after the switch accepts `<page title> · <brand>`, and the Enter/Space cases wait for hydration before pressing the focused switch.
