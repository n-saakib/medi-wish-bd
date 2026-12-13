# `tests/refundSupport.test.ts`

Source: [source](../../tests/refundSupport.test.ts).

## Purpose

Unit checks of [`browser/refundSupport.ts`](browser/refundSupport.ts.md) for Ticket 35 ([`ticket-35-e2e.md`](../ticket-35-e2e.md)): the contract constants, the request bodies, the request matchers, the API clients, `expectCustomerPayment`, `expectStaffRefunds` with `expectPayment` and `afterRecord`, and the SQL readers with a mocked `execFileSync` and stubbed `TEST_DB_HOST` and `TEST_DB_PORT`. A failure names the field and prints no amount or reason.

Written test-first on 2026-12-13; 24 tests.

## Running

From `frontend/`: `npx vitest run --project unit tests/refundSupport.test.ts`.
