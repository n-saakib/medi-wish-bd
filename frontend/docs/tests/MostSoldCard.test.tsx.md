# `tests/MostSoldCard.test.tsx`

Source: [`tests/MostSoldCard.test.tsx`](../../tests/MostSoldCard.test.tsx)

## Purpose

The planned `src/reports/MostSoldCard.tsx` (jsdom, session through `createSessionSource`): loading, rows with `th scope="col"` headers, the never-calculated and empty lines, an in-card failure alert that takes no focus (no `tabindex` attribute, and not the active element) with Retry, a 403 message, an answer ignored after unmount, and no links, buttons or inputs once loaded.

Written test-first on 2026-12-19. Fails until the component exists.
