# `tests/refundSupport.test.ts`

Source: [source](../../tests/refundSupport.test.ts).

## Purpose

Unit checks of [`browser/refundSupport.ts`](browser/refundSupport.ts.md) for Ticket 35 ([`ticket-35-e2e.md`](../ticket-35-e2e.md)): the contract constants, the request bodies, the request matchers, the API clients, `expectCustomerPayment`, `expectStaffRefunds` with `expectPayment` and `afterRecord`, and the SQL readers with a mocked `execFileSync` and stubbed `TEST_DB_HOST` and `TEST_DB_PORT`. A failure names the field and prints no amount or reason.

Written test-first on 2026-12-13; 24 tests.

## Running

From `frontend/`: `npx vitest run --project unit tests/refundSupport.test.ts`.

Ticket 36 (written test-first on 2026-12-14): pins the record route, `refundRecordBody` and key orders, the new copy, the record request matcher, the Refunds-to-send readers, `moveCollectionBack` and `collectionDhakaDate` SQL, the `REFUNDED` customer and `COMPLETED` staff expectations, and the pure fixtures `refundDateLabel`, `expectedRecord`, `approvedPayment`, `recordedPayment`, `approvedCustomer` and `refundedCustomer`, and `dhakaDay` (Dhaka day, the start guard edges and the "crossed Asia/Dhaka midnight; rerun" crossing). The file holds 52 tests.
