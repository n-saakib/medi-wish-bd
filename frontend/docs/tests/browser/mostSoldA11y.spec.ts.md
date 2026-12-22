# `tests/browser/mostSoldA11y.spec.ts`

Source: [`tests/browser/mostSoldA11y.spec.ts`](../../../tests/browser/mostSoldA11y.spec.ts)

## Purpose

Ticket 49 E2E-49-48 ([`ticket-49-e2e.md`](../../ticket-49-e2e.md)). Helpers: [`mostSoldSupport.ts`](mostSoldSupport.ts.md). Tags: `@t49 @t49-T7 @a11y @compat`.


One shared fixture of ten ranked Products whose names are over 60 characters, only read by the tests. The section is labelled by its h2 after the one h1; each rank reads as text ("Rank #n"); Tab reaches each card's name link then its Add button once, in order, with the amber ring; 44 px targets; `expectKeyboardOrder`; no horizontal overflow at 375 (2 columns), 768 (3) and 1280 px (5), nor at 200 % text; the Reports card has `th scope="col"` headers, fits at 375 px and its failure alert takes no focus. The column counts mirror the Offers row (an assumption, see [`ticket-49-e2e.md`](../../ticket-49-e2e.md)).


Written test-first on 2026-12-19. Before the feature each test fails at its first positive control (the Most Sold routes, the homepage row or the Reports card do not exist). Not yet run against the harness.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.

Keyboard walk (2026-12-22): before `expectKeyboardOrder` the test waits for the header's **Sign in** link, which appears when the session check answers. On a slow CI run it appeared during the walk, shifted the later stops by one and failed the test.
