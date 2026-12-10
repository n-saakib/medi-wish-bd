# `tests/notificationFailureSeeds.test.ts`

Source: [`../../tests/notificationFailureSeeds.test.ts`](../../tests/notificationFailureSeeds.test.ts)

Unit checks of the seed module: the allowed channel and outcome targets, the default `updated_at` rule, SQL guards, wait and one-row behaviour, refusals (SMS `NO_RECIPIENT`, bad attempts or times), `markDeliverySent`, the fingerprint SQL and `withCaptureUnavailable`. 34 tests.
