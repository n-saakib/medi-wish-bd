# `tests/browser/banglaA11y.spec.ts`

Source: [`../../../tests/browser/banglaA11y.spec.ts`](../../../tests/browser/banglaA11y.spec.ts)

Ticket 65 accessibility and performance cases for T7, tagged `@t65`, `@t65-T7`; the accessibility ones also `@a11y`. They run in Chrome and Edge on the pinned site in contexts that carry `NEXT_LOCALE`. `beforeAll` seeds a Category, a discounted Product, an account Order and a User per role through the API. Helpers: [`banglaRoutes.ts`](banglaRoutes.ts.md), [`localeSupport.ts`](localeSupport.ts.md), [`cartSupport.ts`](cartSupport.ts.md).

- **A-65-01** — in the store, account, delivery, staff and sign-in layouts at 1280 and 360 px: one switch in the header, reached by Tab, with a visible focus ring, a 44 px target, `html lang="bn"`, no `aria-label` or `aria-pressed`, an accessible name equal to the visible text and the other language in an inner `<span lang>`; Enter switches to English and Tab leaves it. In the sign-in header the switch and the back link do not overlap and the page does not overflow.
- **A-65-02** — in English and in Bangla the Latin Product name and the mono Tracking Number keep the same platform fonts (CDP `CSS.getPlatformFontsForNode`), `৳` uses a font that equals the English one or is on the Bangla stack, the Bengali heading and the switch label have a platform font, the English `--font` equals the pinned literal, the Bangla stack starts with the Latin stack and appends Bengali families, and the built CSS has no `@font-face` and the page no `font` request. Fonts are attached to the test as `platform-fonts.json`.
- **A-65-03** — for every non-forced row of `banglaRoutes`, per actor, at 360 and 1280 px in Bangla: no horizontal overflow, no `.btn`, label, tab or table header wider than its box, no clipped `overflow: hidden` text (visually hidden `.sr-only` text, zero-size elements and anything inside them are ignored), body line height at least 1.6 (the plan's start value; English keeps 1.5) and heading at least 1.4, and a conjunct sample is not clipped in a heading or a `.btn`.
- **P-65-01/02** — on `/`, a Product, `/checkout` and `/staff/orders`, cold and reloaded, in English and Bangla: only the site and API hosts are requested, no font and no separate messages request; document, RSC and script bytes are attached as `page-weight.json` (evidence, not thresholds).

P-65-03 (the `next build` route table before and after) compares two builds and stays a manual T7 step. The `dev`-versus-branch font comparison is also manual. Written test-first on 2026-12-20; not run (no browser run was allowed).

First focused browser run (2026-12-20): A-65-01 measures the back link as `a.btn.btn-ghost` (the switch is the other `.btn-ghost`); A-65-02 compares the `--font` stack with quotes normalised (the built CSS uses double quotes); A-65-03 counts a hidden-overflow element as clipping only when its own text leaves its box (the hero's decorative circle lengthens `scrollHeight`).

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.

Diagnostics (2026-12-22): each A-65-03 problem adds a `Bangla layout problem route=… width=… rule=…` line to the CI diagnostics ([`diagnostics.ts`](diagnostics.ts.md)); the element and page text stay out. The file is no longer serial, so a failing actor does not stop the actors after it.
