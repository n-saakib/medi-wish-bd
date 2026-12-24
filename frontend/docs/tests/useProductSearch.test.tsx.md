# `tests/useProductSearch.test.tsx`

Source: [`tests/useProductSearch.test.tsx`](../../tests/useProductSearch.test.tsx)

## Purpose

jsdom unit coverage for [`useProductSearch`](../src/storefront/useProductSearch.ts.md) with Vitest fake timers and a fake search whose answers are `deferred` promises (Ticket 19): fewer than 2 characters send nothing and give `short`; three quick changes send one request after exactly 250 ms; a change during a request aborts its signal, and the older answer resolved after the newer one does not replace the newer data; previous data stays while loading; a failure gives `error` and `retry()` sends again; spacing-only changes send nothing new and the sent text is normalized; after a short query earlier results do not come back; unmount aborts and sets no state.
