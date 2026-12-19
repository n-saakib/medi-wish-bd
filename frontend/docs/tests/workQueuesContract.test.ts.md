# `tests/workQueuesContract.test.ts`

Source: [`tests/workQueuesContract.test.ts`](../../tests/workQueuesContract.test.ts)

## Purpose

W4 of Ticket 48: runs [`workQueuesContract.json`](fixtures/workQueuesContract.json.md) through the planned client and the browser helper `expectWorkQueues`, so the contract examples (populated, empty, custom boundaries, truncated load, the `400`, `401` and `403` envelopes) are accepted or refused the same way by both.

Written test-first on 2026-12-19; fails until the client exists.
