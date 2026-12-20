# `tests/HomeMostSold.test.tsx`

Source: [`tests/HomeMostSold.test.tsx`](../../tests/HomeMostSold.test.tsx)

## Purpose

The planned async server component `src/storefront/HomeMostSold.tsx` (node environment, storefront client mocked): `section#most-sold` labelled by an h2 "Most Sold", the muted "Last 30 days", a rank badge that reads "Rank #n", a card with a placeholder image, and no output at all when the ranking is empty, failed or null.

Written test-first on 2026-12-19; passes with `HomeMostSold`.

## Ticket 65

The `next-intl/server` mock gains `getLocale` (`en`) and `getFormatter` (a plain number formatter), since the server components now ask for the locale and a number formatter. Test-first, 2026-12-20; no assertion changed.
