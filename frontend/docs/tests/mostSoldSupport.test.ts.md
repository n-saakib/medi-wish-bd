# `tests/mostSoldSupport.test.ts`

Source: [`tests/mostSoldSupport.test.ts`](../../tests/mostSoldSupport.test.ts)

## Purpose

E2E-49-05 of Ticket 49: unit checks of [`mostSoldSupport.ts`](browser/mostSoldSupport.ts.md) with no server: the contract checks of the public and staff bodies (key order, never calculated, parity), the 30-day window, the freshness line, `soldOnDay`, `paddingFor` (no padding, just enough rounds, an environment block beyond five), the run-row helpers and the adapter modes. 36 tests, passing.

Written test-first on 2026-12-19. Passes without production code.
