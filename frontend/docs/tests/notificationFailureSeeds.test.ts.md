# `tests/notificationFailureSeeds.test.ts`

Source: [`../../tests/notificationFailureSeeds.test.ts`](../../tests/notificationFailureSeeds.test.ts)

Unit checks of the seed module: the allowed channel and outcome targets, the default `updated_at` rule, SQL guards, wait and one-row behaviour, refusals (SMS `NO_RECIPIENT`, bad attempts or times), `markDeliverySent`, the fingerprint SQL and `withCaptureUnavailable`. Amended after Ticket 41 (2026-12-10): occurrence checks (1–200, required for a repeated type, the ranked sub-select in the update and the wait, no count query when given), `markDeliverySent` with an occurrence, `seedAllDeliveryOutcomes` (plan refusals, count and bulk SQL, the wait, too many rows, a wrong changed count, the 60 s give-up) and `awaitAllDeliveriesSent`. 46 tests.
