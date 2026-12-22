# `tests/browser/banglaSweep.spec.ts`

Source: [`../../../tests/browser/banglaSweep.spec.ts`](../../../tests/browser/banglaSweep.spec.ts)

Ticket 65 sweep **E2E-65-02** (English leaks, raw keys, digits) and **A-65-04** (accessible names), tagged `@t65 @t65-T5 @a11y @regression`, on the main site (3115) in contexts that carry the `NEXT_LOCALE=bn` cookie (`banglaContext`). The file runs serially. `beforeAll` seeds through the real API: a Category and a Product with an active 10 % percent Discount, an account Order (PLACED), a second account Order made ready for a DeliveryPerson, a guest Order, a User per role, and starts a second server on the outage port (3116) whose API is closed.

One test per actor in [`banglaRoutes.ts`](banglaRoutes.ts.md) signs in once through the Bangla form (guest does not) and visits every row of that actor. A row's `:productId`, `:categoryId`, `:orderId`, `:userId` and `:productName` tokens are replaced from the seed. Special rows: `/cart` and `/checkout` get a stored cart first; `/track/order` is reached through the Bangla lookup form; the store `error.tsx` row is visited as `/categories` on the outage server; the not-found rows visit their unknown path.

Per route the test collects the visible text nodes, `aria-label`, `title`, `placeholder`, `alt` and `document.title`, plus the `ariaSnapshot`, and records a problem when:

- a string equals an `en.json` plain value whose `bn.json` value differs (3+ characters), or contains one of 12+ characters (the brand, language names and seeded synthetic values are allowed);
- a string looks like a message key (`^[a-z][A-Za-z]+(\.[A-Za-z0-9]+)+$` and its first segment is a catalog namespace, so usernames such as `journey.9f3a1c` left by other specs are not flagged) or shows `MISSING_MESSAGE`, `NaN`, `undefined` or `[object Object]`, in the page or the console;
- digits break plan section 2.1: after removing Tracking Numbers, passwords, mobiles and their format examples, UUIDs, `YYYY-MM-DD`, seeded names and any Latin-script data value (a Product name with its digits, a username), any Latin digit or a mix with Bengali digits is reported (placeholders are exempt);
- `html lang` is not `bn`;
- a button, link, field, tab or similar control has no accessible name, or is named by an English catalog value.

Problems are collected per route file and asserted once, so a run reports every leak; text is cut to 60 characters. A hydration error also fails the test. Written test-first: red until Ticket 65 T2 (catalogs) and the later page tasks remove every leak.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
