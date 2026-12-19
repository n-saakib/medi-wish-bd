# `tests/mostSold.integration.test.ts`

Source: [`tests/mostSold.integration.test.ts`](../../tests/mostSold.integration.test.ts)

## Purpose

N-49 of Ticket 49 against the real API (Vitest `integration` project): E2E-49-30 (401 without a Bearer token, 403 for a Customer, `200` and `400` for `?x=1` through the harness) and E2E-49-31 (the packaged contract read through the real loaders, with a quiet-window retry of five attempts; a window that never goes quiet is an `ENVIRONMENT BLOCK` error, never a pass).

Written test-first on 2026-12-19. Not run: needs the harness API.
