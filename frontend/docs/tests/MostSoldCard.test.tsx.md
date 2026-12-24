# `tests/MostSoldCard.test.tsx`

Source: [`tests/MostSoldCard.test.tsx`](../../tests/MostSoldCard.test.tsx)

## Purpose

`src/reports/MostSoldCard.tsx` (jsdom, session through `createSessionSource`): loading, the rows in API order with grouped units under `th scope="col"` headers, the never-calculated and empty lines, an in-card failure alert that takes no focus (no `tabindex` attribute, and not the active element) with Retry (which shows the `role="status"` loading line at once, keeps the same focused button, disabled with `aria-busy`, while its read is open, brings the alert back and enables Retry on a second failure, and recovers on the third read), and a 403 message with no Retry.

Written test-first on 2026-12-19; passes with `MostSoldCard`.
