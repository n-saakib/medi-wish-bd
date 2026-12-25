# `tests/browser/testApi.ts`

Source: [`../../../tests/browser/testApi.ts`](../../../tests/browser/testApi.ts)

## Purpose

This is the Playwright global setup, and the documented way to start the test API in the locked test environment. It also exports `apiEnvironment`, the shared SQL helpers below, `testSchemaVariable` and the shared constants: `apiUrl` (`http://127.0.0.1:18115`), `frontendUrl` (`http://127.0.0.1:3115`), `outageSitePort` (3116, Ticket 17), `homeOffersOutagePort` (3117, Ticket 18), `cachedSitePort` (3118) and `cachedSiteUrl` (`http://127.0.0.1:3118`, Ticket 20's cached second site), `accessTokenLifetimeMs` (10 000), `testStorageVariable` (`MEDI_WISH_TEST_STORAGE_DIR`), `testNotificationCaptureVariable` (`MEDI_WISH_TEST_NOTIFICATION_CAPTURE_DIR`, Ticket 26), `apiLogPath` (`frontend/test-api.log`) and `illustrativeDeliveryFee` (`17.25`, Ticket 25).

The ports above are the defaults. `MEDI_WISH_TEST_PORT_SHIFT` (exported parser `portShift`; a whole number from 0 to 1000, default 0) adds the same amount to all five, so a second checkout can run browser tests while another run holds the defaults: with `100` the API is on 18215, the site on 3215 and the second sites on 3216–3218. Any other value stops the run. Playwright's web server, the frontend build, the API's port and its CORS list all read these constants, so they move together. The shift is set in the shell that starts Playwright.

## Behavior

1. Before probing a port, sending any administrator SQL or allocating resources, it requires explicit `TEST_DB_HOST` (`127.0.0.1`, `localhost` or `::1`) and `TEST_DB_PORT` (`55432` or `55433`). Missing values, the default cluster on 5432 and remote targets are refused. Both raw `psql` and rollback probes enforce the same target guard. Their child environments remove inherited `PGHOSTADDR` and `PGSERVICE` settings, ignoring case, so libpq cannot replace the guarded command-line host with an address or a service-file address. The supported `PSQL`, `TEST_DB_ADMIN` and `PGPASSWORD` overrides remain available. It refuses to start if anything already listens on the API port (`127.0.0.1:18115` unshifted), before touching the database, because that process could answer the readiness check for this run's API. Through `psql` as the cluster administrator on `medi_wish_test`, it then refuses any server other than PostgreSQL 18, and refuses a database without the `pg_trgm` extension installed in schema `public` (Ticket 19 search needs it; a superuser pre-installs it once per cluster, and the default search path already ends in `public`).
2. It creates a run-owned role `mw_browser_<12 hex>` with a random password and no `SUPERUSER`, `CREATEDB` or `CREATEROLE`. It grants `CONNECT` and creates the schema of the same name owned by that role. Role, grant and schema allocation run in one explicit `BEGIN; … COMMIT;` transaction, so a later allocation statement failure rolls back all earlier allocation without leaking a role or grant. The default `"$user"` search path then puts every Liquibase and Hibernate table in that schema.
3. It starts `../backend/target/medi-wish.jar` with the inherited environment filtered by `apiEnvironment`. That drops every `SPRING_*` (or `spring.*`), `DB_*` and `APP_*` variable and `JAVA_TOOL_OPTIONS`, `JDK_JAVA_OPTIONS` and `_JAVA_OPTIONS`, ignoring case, so no inherited datasource, Liquibase, profile or configuration override can redirect the API. On top it sets:
   - for Ticket 54, `APP_ENVIRONMENT=testing`: the API refuses to start without an environment identity, and every test run is the `testing` environment; an inherited `APP_ENVIRONMENT` (for example `production`) is already dropped with the other `APP_*` settings, so it can never reach the API;
   - the `test` profile, on `apiUrl` (`127.0.0.1:18115` unshifted);
   - that role's credentials;
   - a random 32-byte JWT secret;
   - non-Secure cookies, which the `test` profile allows;
   - `APP_AUTH_ACCESS_TOKEN_LIFETIME=PT10S`;
   - for Ticket 30, `APP_GUEST_ORDERS_LOOKUP_PER_CLIENT=1000`, so the many lookups of one run from `127.0.0.1` never reach the per-client bucket; the per-Tracking-Number limit (5) stays at its default;
   - for Ticket 77, `APP_AUTH_SIGN_IN_PER_CLIENT`, `APP_AUTH_REGISTRATION_PER_CLIENT` and `APP_AUTH_RECOVERY_PER_CLIENT`, each `1000`, because every spec signs in and registers from the same address; the sign-in limit per identifier and address (5) stays at its default;
   - for Ticket 78, `APP_CHECKOUT_GUEST_PLACEMENT_PER_CLIENT` and `APP_CHECKOUT_GUEST_PLACEMENT_PER_MOBILE`, each `1000`, because one run places many guest Orders from one address and some specs reuse one mobile; the per-browser limit (3) stays at its default;
   - `APP_CHECKOUT_DELIVERY_FEE` set to `illustrativeDeliveryFee` (17.25), the fixed COD Delivery Fee the Ticket 25 specs expect (a value unlike any default, so a hard-coded fee fails);
   - CORS allowed only for `frontendUrl` (`http://127.0.0.1:3115` unshifted) and, for Ticket 20, the cached second site `cachedSiteUrl` (its pages sign in from that origin); `catalogCacheSupport.ts` imports the port from here, and this file imports no test helper, so there is no import cycle;
   - `APP_STORAGE_PROVIDER=local`, an absolute `backend/target/test-object-storage` root, and a unique `test-browser-<12 hex>` namespace tied to the run role. It creates only that namespace, which is available to worker-side image assertions through `MEDI_WISH_TEST_STORAGE_DIR`. Inherited storage settings are filtered out.
   - for Ticket 26, `APP_NOTIFICATIONS_PROVIDER=capture`, `APP_NOTIFICATIONS_POLL_INTERVAL=PT0.5S` and `APP_NOTIFICATIONS_CAPTURE_DIRECTORY` set to an absolute, run-owned `backend/target/test-notification-capture/test-browser-<12 hex>` directory (same namespace as storage). The directory is created before the API starts, so the capture provider writes one JSON file per send there and no SMS or email leaves the machine.

   It writes the API's ECS log to `test-api.log` (ignored by the frontend `/*.log` rule), then waits up to 120 seconds for `/actuator/health/readiness`. Each HTTP attempt has a timer-backed abort signal capped at five seconds or the remaining startup deadline, whichever is shorter; the timer is cleared after the attempt, and retry pauses are bounded by the remaining deadline. A listener that withholds readiness headers therefore cannot prevent startup failure and owned-resource cleanup; a child exit during a stalled attempt is noticed after that request aborts. HTTP readiness is probed only after the fresh, run-owned Java log contains `Started MediWishApplication in `; a ready response is accepted only while that child has not exited. This prevents a foreign API taking the port after preflight from satisfying startup. It then requires Liquibase's `databasechangelog` table in the run's own schema, which, together with the owned startup log and live child, confirms this run's startup and migration. A failed startup or check, including a missing jar, stops the API and drops the role before rethrowing.
4. After starting the API it sets `MEDI_WISH_TEST_SCHEMA` (`testSchemaVariable`) to the run's schema in its own environment (with `MEDI_WISH_TEST_STORAGE_DIR` set to the storage namespace and `MEDI_WISH_TEST_NOTIFICATION_CAPTURE_DIR` to the capture directory); Playwright workers inherit them, the API does not.
5. The returned teardown clears the worker variables, stops the API, then drops the role, its schema and its grant (`DROP OWNED BY … CASCADE`, `REVOKE ALL ON DATABASE …`, `DROP ROLE …`). A `finally` removes only the run namespace and then the run capture directory (the second removal runs even when the first throws), including when startup, log allocation, spawn or database teardown fails. The shared roots and other namespaces remain intact.

The SQL, including the password, reaches `psql` on standard input, not on its command line.

## `grantRole(username, role)`

Makes `ADMIN`, `MODERATOR` or `DELIVERY_PERSON` (`GrantableRole`) the only role of a registered User, replacing the previous one (a User holds exactly one role), by deleting and re-inserting the User's `<schema>.user_roles` row as the cluster administrator, the way an operator would. Deleting first lets it work both before and after Ticket 08's one-role constraints; both statements run in one `BEGIN; … COMMIT;` transaction, because psql commits each statement read from standard input on its own and Ticket 08's deferred check rejects a User left with no role. It needs the schema from `MEDI_WISH_TEST_SCHEMA` and accepts only `mw_browser_<12 hex>` schemas and synthetic usernames (`[a-z0-9._]{3,50}`), checked before they reach the SQL. It throws if no User has that username. The granted role applies from the User's next sign-in; a role granted this way does not make the User Super Admin.

## Shared SQL helpers

These SQL helpers are shared by Tickets 08, 11 and 14 and retain their existing contracts. Ticket 15 adds storage setup and cleanup to the harness while preserving those SQL helpers' SQL contracts and adding the shared database-target safety guard. They touch only tables that already exist on `dev`. A helper that reads a table a ticket adds lives in that ticket's own support file (for example `storedProfile` and `setAccountState` in `profileSupport.ts`), and it uses `psql` and `checkedTarget` from here.

- **`psql(sql)`** runs SQL as the cluster administrator on `medi_wish_test` and returns the trimmed output. Build SQL only after `checkedTarget` has checked the names in it.
- **`checkedTarget(helper, username?)`** returns this run's schema after checking it is `mw_browser_<12 hex>`, and that `username` (when given) is synthetic (`[a-z0-9._]{3,50}`). `helper` names the caller in the error, so `grantRole`'s messages are unchanged.
- **`removeRole(username, role)`** replaces the staff role `role` with `CUSTOMER` in `<schema>.user_roles` and throws if the User does not hold it. Sessions stay active, so the next API call shows whether the role is re-read on every request.
- **`makeSuperAdmin(username)`** makes ADMIN the User's only role and points the singleton `staff_bootstrap` row at the User, creating the row if needed, in one transaction. The browser run shares one schema in which earlier specs already granted ADMIN, so the real first-Admin provisioning command would refuse; the backend integration tests cover that command. Each call moves the Super Admin, so a spec that needs one makes its own.
- **`sessionStates(username)`** returns each of the User's sessions, oldest first, as its `revoked_reason` (for example `role-changed` or `mobile-changed`), or `active` when not revoked.
- **`tableFingerprints(excluded)`** returns the row count and content hash of every base table in the run's schema except `excluded`, keyed by table name. Equal results before and after a call prove the call rewrote none of those tables. Since Ticket 26 it always leaves out `notification_deliveries` as well, because the background notification worker updates those rows at any moment; a spec that needs them reads them directly.
- **`rolledBackSql(sql)`** runs SQL inside `BEGIN; SET LOCAL search_path TO <schema>; … ROLLBACK;` and returns `{ output, error }`: `error` is `psql`'s standard error when a statement fails (for example a constraint violation) and empty otherwise. Nothing it writes survives.

Every helper throws when no User matches. Unit tests for the new helpers' guards go in `tests/testApi.test.ts` with the first ticket that merges them.

## Settings

| Variable | Default | Use |
| --- | --- | --- |
| `PSQL` | `psql` | Path to `psql` (for example `C:\Program Files\PostgreSQL\18\bin\psql.exe`). |
| `TEST_DB_HOST` / `TEST_DB_PORT` | Required; no fallback | An explicit loopback PostgreSQL 18 test cluster on `55432` or `55433`. |
| `TEST_DB_ADMIN` | `postgres` | A role allowed to create roles and schemas in `medi_wish_test`; libpq's `PGPASSWORD` supplies its password when trust authentication is not used. |

## Running the other live checks

`npm run test:integration` and `npm run probe` use the same environment when this setup starts the API outside Playwright. CI's `api-smoke` job runs this command (see [the CI guide](../../../../backend/docs/ci.md)). From `frontend/`, with the settings above:

```bash
node --input-type=module -e "import { execSync } from 'node:child_process'; const { default: startTestApi, apiUrl } = await import('./tests/browser/testApi.ts'); const stop = await startTestApi(); try { execSync('npm run test:integration && npm run probe', { stdio: 'inherit', env: { ...process.env, MEDI_WISH_API_URL: apiUrl } }); } finally { await stop(); }"
```

This route also gives the API the capture provider and capture directory, which `tests/customerMessages.integration.test.ts` needs to see its SMS sent. An API started by hand for those commands needs the same three `APP_NOTIFICATIONS_*` settings.

Production defaults are unchanged: the lifetime, cookie, CORS and notification overrides exist only in this process's environment.

Ticket 15 verification uses frontend port3115 because concurrent Ticket12 runs occupy3100. API port18115 isolates Ticket15 from concurrent Ticket16 runs using18080. Both origins are test-only; the frontend build and matching CORS configuration use these constants, with all loopback/test-database guards retained.

## Ticket 47: closure sweep

`closureSweepSettings(value)` (exported, with the variable name `closureSweepVariable` = `MEDI_WISH_TEST_CLOSURE_SWEEP`) decides the account-closure sweep of the jar it starts. Unset or empty, the jar runs with `APP_CLOSURE_SWEEP_ENABLED=false`, whatever the shell holds, so a waiting closure stays waiting and the browser suites never race the worker. A positive ISO-8601 duration (for example `PT1S`) enables it with that interval (`APP_CLOSURE_SWEEP_ENABLED=true`, `APP_CLOSURE_SWEEP_INTERVAL`); zero, negative, non-ISO, over-long or trailing-`T` values are refused with a message before any port, `psql` or child process is touched. `playwright.config.ts` then limits that invocation to `@t47-sweep` tests. Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../../ticket-47-e2e.md)).

## Ticket 49: Most Sold

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../../ticket-49-e2e.md). The API now starts with `APP_MOST_SOLD_RUN_AT=00:00` and `APP_MOST_SOLD_CHECK_INTERVAL=PT1S`, so a test forces a run by setting the stored business date back a day (`awaitMostSoldRun` in [`mostSoldSupport.ts`](mostSoldSupport.ts.md)) and waits about a second, not until midnight. E2E-49-42 runs in [`homeSections.spec.ts`](homeSections.spec.ts.md) on `homeOffersOutagePort`. `most_sold_runs` and `most_sold_products` join `notification_deliveries` among the asynchronous tables, which the schema fingerprint leaves out because the job rewrites them at any time. Unit checks: [`testApi.test.ts`](../testApi.test.ts.md).

## Ticket 65: API error language

The private `apiLocaleSettings(value)` (with the variable name `MEDI_WISH_TEST_API_LOCALE`) decides the language of the API error `message` for the jar it starts, as `APP_I18N_DEFAULT_LOCALE` (backend `app.i18n.default-locale`). Unset, empty or `en` gives `en`, so every existing suite keeps reading English API text under the packaged Bangla default; `bn` starts the jar with the packaged default (N-65-01 and S-65-03); anything else (`fr`, `EN`, `both`, `bn `) throws a message naming `MEDI_WISH_TEST_API_LOCALE` before any port, database or process is touched. `apiEnvironment` drops an inherited `APP_*` variable, so this knob is the only source. Specs that need Bangla API text send `Accept-Language: bn` instead.

An API started **by hand** for `npm run test:integration` and `npm run probe` (not through this setup) needs `APP_I18N_DEFAULT_LOCALE=en` beside the three `APP_NOTIFICATIONS_*` settings, because some integration files assert the English API text (for example `refusals.integration.test.ts` expects `Authentication is required.`) and a normally started jar answers Bangla. A missing variable shows up as a plain message mismatch, not a silent pass.
