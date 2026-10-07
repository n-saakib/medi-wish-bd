# `tests/testApi.test.ts`

Source: [`tests/testApi.test.ts`](../../tests/testApi.test.ts)

## Purpose

Unit coverage for the browser-test setup in [`tests/browser/testApi.ts`](browser/testApi.ts.md). It lives outside `tests/browser/` so Playwright does not collect it. `psql` and the Java process are mocked (`node:child_process`), the log file is mocked (`node:fs`), the `node:net` connection adapter uses a controlled EventEmitter socket, and `fetch` is stubbed; no database, API or fixed-port listener is needed.

## Verification

- **`apiEnvironment`:** inherited `SPRING_DATASOURCE_*`, a lower-case `spring_liquibase_url`, a dotted `spring.datasource.password`, `SPRING_APPLICATION_JSON`, `SPRING_CONFIG_ADDITIONAL_LOCATION`, `DB_*`, `APP_*` and the three JVM option variables are dropped; `PATH`, `SystemRoot` and `JAVA_HOME` are kept.
- **Port probe:** the socket emits a connection-refused error by default and a connect event for the occupied-port case. Both paths assert the adapter receives the API host/port and the socket is destroyed. The occupied-port case rejects with "already in use" before `psql` or Java starts; the production browser setup retains its real fixed-port probe.
- **Normal start:** the API gets the run-owned `mw_browser_<12 hex>` role, `medi_wish_test` and the `test` profile; `APP_AUTH_MFA_SECRET_KEY` is 32 bytes of Base64 and differs from the JWT secret; `MEDI_WISH_TEST_SCHEMA` holds the role in the setup's environment but not the API's; the last setup query is the Liquibase check on that role's schema; the teardown drops the role and clears the variable. An inherited MFA key is replaced by a fresh one.
- **Failed start:** when the API exits during startup, or is ready but has not migrated the run's schema, setup rejects with the matching message and drops the role.
- **`grantRole`:** sends one `INSERT … RETURNING role` into the run schema's `user_roles` for the named User; fails when no row is returned; refuses to call `psql` without a run schema, with a non-run schema such as `public`, or with a username that could change the SQL.

Verification on 2026-10-06, working tree over `8b6924c`, using Node `24.21.0`: `node node_modules/vitest/vitest.mjs run --project unit tests/testApi.test.ts` passed one file / 11 tests, exit 0. After confirming no listeners held port 18080 across all local addresses, a task-owned listener on `127.0.0.1:18080` stayed active throughout a second focused run: 11 tests passed, exit 0, and the listener closed in `finally`. `npm run verify` then passed lint, typecheck, all 14 unit files / 270 tests, and the production build, exit 0. Logs: `%TEMP%/mw-ci-acceptance/20261006-192331-df472ee04c8b/unit-port18080-coexistence.log` and `frontend-verify-socket-fixture.log` in that same run directory. Each test gets a fresh socket in `beforeEach`; `afterEach` resets adapter implementations and call history along with the existing mocks.

- **Cancellation before readiness:** the controlled readiness response stays pending while the browser cancellation hook runs; API/schema resources are released before setup returns. Resolving readiness afterward rejects setup as cancelled, a second cleanup does not drop twice, and no hook remains. On 2026-10-07 with Node 24.21.0, the added test failed before implementation (no cleanup hook) and all 12 cases passed after the fix.

- **Early cancellation:** a persisted runner cancellation before setup entry and cancellation while the controlled initial port probe is pending both reject before any SQL or Java spawn and leave no cleanup hook. On 2026-10-08, both added regressions failed before the guard repair; the complete controlled API suite then passed 14 cases.
