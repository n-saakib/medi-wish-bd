# `tests/browser/catalogCacheApi.spec.ts`

Source: [`../../../tests/browser/catalogCacheApi.spec.ts`](../../../tests/browser/catalogCacheApi.spec.ts)

Ticket 20 T5 API cases against the run's API (no page).

- **E2E-20-01**: the version read is anonymous, `no-store`, has exactly `generation`, `version` and `businessDate`, and its generation identifies the database.
- **E2E-20-02**: each Product and Category command (create, edit, price, activate, deactivate, category change) increases the version by exactly one.
- **E2E-20-03**: each Discount (create, change, end), image (upload, alt text, reorder, replace, remove) and applied import increases it by exactly one.
- **E2E-20-04**: replays, no-ops and refused commands (stale version, validation error, forbidden role, import preview) leave it unchanged.
- **E2E-20-05**: the four cached reads return the same body and headers with or without `cv`, including malformed values.
- **E2E-20-06**: concurrent commands each bump once; a refused or no-op twin bumps nothing; reads racing an edit see the version before or after it, and reads issued after the edit's 200 see it.

Tags: `@t20 @t20-T5 @t20-api` plus cross-story tags. Before Ticket 20 every case fails on the version read (`401 AUTHENTICATION_REQUIRED`).

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../../ticket-49-e2e.md). E2E-20-05 now covers five reads; `paths` gains `/api/most-sold-products`.
