# `tests/browser/banglaSweep.spec.ts`

Source: [`../../../tests/browser/banglaSweep.spec.ts`](../../../tests/browser/banglaSweep.spec.ts)

Ticket 65 checks on every route and layout in Bangla, on the main site (3115) in contexts that carry the `NEXT_LOCALE=bn` cookie (`banglaContext`). The cases run in one worker but are not `serial`: a failing actor or case does not stop the others (the seed runs again after a failure). `beforeAll` seeds through the real API: a Category and a Product with an active 10 % Discount, an account Order (PLACED), a second account Order made ready for a DeliveryPerson, a guest Order, a User per role, and starts a second server on the outage port (3116) whose API is closed.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-65-02, A-65-03, A-65-04 (one per actor) | Chrome | Text, accessible names and layout of every route of that actor at 1280 px, then layout again at 360 px (`@t65 @t65-T5 @t65-T7 @a11y @regression`). |
| A-65-01 | both | In the store, account, delivery, staff and sign-in layouts at 1280 and 360 px: one switch in the header, reached by Tab, with a visible focus ring, a 44 px target, `html lang="bn"`, no `aria-label` or `aria-pressed`, a name equal to the visible text and the other language in an inner `<span lang>`; Enter switches to English and Tab leaves it. In the sign-in header the switch and the back link do not overlap and the page does not overflow. |
| A-65-02, P-65-02 | Chrome | The Latin Product name and the mono Tracking Number keep their platform fonts in both languages (CDP `CSS.getPlatformFontsForNode`, attached as `platform-fonts.json`), `৳` uses the English font or one on the Bangla stack, the Bengali heading and switch label have a font, `--font` equals the pinned literal, the Bangla stack starts with the Latin one, and there is no `@font-face`. On `/`, a Product, `/checkout` and `/staff/orders`, cold and reloaded, in both languages: only the site and API hosts, no font and no separate messages request. |

## The sweep

One case per actor in [`banglaRoutes.ts`](banglaRoutes.ts.md) signs in once through the Bangla form (guest does not) and visits every row of that actor. A row's `:productId`, `:categoryId`, `:orderId`, `:userId` and `:productName` tokens are replaced from the seed. Special rows: `/cart` and `/checkout` get a stored cart first; `/track/order` is reached through the Bangla lookup form; the store `error.tsx` row is visited as `/categories` on the outage server; the not-found rows visit their unknown path.

Layout is checked on every row except forced states and `/track/order`, plus two further pages: the staff detail of the PLACED Order, and the search page with no match. It fails on horizontal overflow, a `.btn`, label, tab or table header wider than its box, clipped `overflow: hidden` text (`.sr-only` text and zero-size elements are ignored), a body line height under 1.6 or heading under 1.4, and on `/` a clipped conjunct sample.

Per route the test collects the visible text nodes, `aria-label`, `title`, `placeholder`, `alt` and `document.title`, plus the `ariaSnapshot`, and records a problem when:

- a string equals an `en.json` plain value whose `bn.json` value differs (3+ characters), or contains one of 12+ characters (the brand, language names and seeded synthetic values are allowed);
- a string looks like a message key (`^[a-z][A-Za-z]+(\.[A-Za-z0-9]+)+$` and its first segment is a catalog namespace, so usernames such as `journey.9f3a1c` left by other specs are not flagged) or shows `MISSING_MESSAGE`, `NaN`, `undefined` or `[object Object]`, in the page or the console;
- digits break plan section 2.1: after removing Tracking Numbers, passwords, mobiles and their format examples, UUIDs, `YYYY-MM-DD`, seeded names, any Latin-script data value (a Product name with its digits, a username) and the exact stored names of `namesWithBareDigits` (below), any Latin digit or a mix with Bengali digits is reported (placeholders are exempt);
- `html lang` is not `bn`;
- a button, link, field, tab or similar control has no accessible name, or is named by an English catalog value.

Problems are collected per route file and asserted once, so a run reports every leak; text is cut to 60 characters. A hydration error also fails the test.

Dhaka midnight: `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing.

Leftover data: the injection specs leave a Category named `"><svg onload="window.__t17=3">…`, which sorts first in the Category navigation of every store page. It is shown as inert text, but its `3` is not part of a Latin word, so on Edge (after the whole Chrome project) the digit rule reported every store route. The staff Product list (leftover names such as `=1+1`, `00123` and `＝SUM(1) …`) and the staff guest-order list (a leftover recipient named with `<script>` markup) had the same problem, hidden on CI because the serial file stopped at the guest test. `namesWithBareDigits()` now reads the stored Category, Product and Order recipient names once in `beforeAll` and keeps those of 4 or more characters that the digit rule alone would report. Each is exempt from the digit rule only, as its whole stored text; any other digit, beside it or elsewhere, is still reported, and the English-leak and raw-key rules still check these names.

In a CI run each layout problem adds `Bangla layout problem route=… width=… rule=…`, and each route file and rule with a text problem adds one `Bangla sweep problem actor=… route=… rule=… kind=… message=… count=…` line to the diagnostics ([`diagnostics.ts`](diagnostics.ts.md)): the rule is `raw-key`, `placeholder-value`, `english`, `digits`, `lang`, `unnamed-control` or `english-control`, and `message` is the catalog key of leaked English. The page text stays in the local assertion only.
