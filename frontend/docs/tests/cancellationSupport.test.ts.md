# `tests/cancellationSupport.test.ts`

Source: [`../../tests/cancellationSupport.test.ts`](../../tests/cancellationSupport.test.ts)

Unit checks (U-T1) of [`browser/cancellationSupport.ts`](browser/cancellationSupport.ts.md): every copy key the specs read exists in `messages/en.json` (fails until the implementation adds them), the §5 matrix of `expectedOption` and `staffMayCancel`, `expectSetting` accepting and refusing shapes, the request matchers, and the SQL readers (bad Tracking Numbers and a missing schema are refused; rows are read through a mocked `psql`). Written test-first on 2026-12-13; needs `TEST_DB_HOST` and `TEST_DB_PORT` like the other `*Support` units.
