# `tests/browser/banglaRoutes.ts`

Source: [`tests/browser/banglaRoutes.ts`](../../../tests/browser/banglaRoutes.ts)

The committed route table of the Ticket 65 English-leak and raw-key sweep (E2E-65-02, A-65-03, A-65-04). `banglaRoutes` has one row per route file under `src/app` with the URL to visit (dynamic segments as `:token` placeholders the spec fills from the seeded record), the actor who may see it (`guest`, `customer`, `deliveryPerson`, `moderator`, `admin`), the seed it needs (`none`, `product`, `category`, `order`, `guestOrder`, `staffOrder`, `user`) and, for `error.tsx` and `not-found.tsx` rows, a `forcedState` (`apiFailure` or `notFound`). `routeFileFor(row)` gives the file path; `unknownId` is an id no record has. [`browserGuards.test.ts`](../browserGuards.test.ts.md) keeps the table complete; `banglaSweep.spec.ts` imports it.
