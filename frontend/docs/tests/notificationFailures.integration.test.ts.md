# `tests/notificationFailures.integration.test.ts`

Source: [`../../tests/notificationFailures.integration.test.ts`](../../tests/notificationFailures.integration.test.ts)

**N-52-01**, part of the post-merge sanity set. Harness-free: a random Order id without a Bearer is `401` and a fresh Customer `403`, both with the bounded body and `no-store`. Under the harness (`MEDI_WISH_TEST_SCHEMA`): an Order is sent by the worker, its SMS seeded `FAILED`/`REFUSED`; a Moderator reads it (the item's keys include `occurrence`, 1; amended after Ticket 41 on 2026-12-10), finds it in `?messages=FAILED`, a DeliveryPerson gets `403` and the Order stays `PLACED`. Explicit 120 s timeout. Deviation: the Order is an account Order placed through the existing clients.
