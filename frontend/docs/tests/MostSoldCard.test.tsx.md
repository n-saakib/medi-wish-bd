# `tests/MostSoldCard.test.tsx`

Source: [`tests/MostSoldCard.test.tsx`](../../tests/MostSoldCard.test.tsx)

## Purpose

The planned `src/reports/MostSoldCard.tsx` (jsdom, session through `createSessionSource`): loading, rows with `th scope="col"` headers, the never-calculated and empty lines, an in-card failure alert that takes no focus (no `tabindex` attribute, and not the active element) with Retry (which shows the `role="status"` loading line at once, keeps the same focused button, disabled with `aria-busy`, while its read is open, brings the alert back and enables Retry on a second failure, and recovers on the third read), a 403 message, an answer ignored after unmount, and no links, buttons or inputs once loaded.

Written test-first on 2026-12-19; passes with `MostSoldCard`.
