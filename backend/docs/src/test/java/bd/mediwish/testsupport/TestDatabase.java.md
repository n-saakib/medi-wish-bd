# `TestDatabase.java`

Source: [`src/test/java/bd/mediwish/testsupport/TestDatabase.java`](../../../../../../../src/test/java/bd/mediwish/testsupport/TestDatabase.java)

## Purpose

Owns one disposable schema `mw_it_<32 hex>` in `medi_wish_test`, never a database or another run's schema. Before DDL and cleanup it requires PostgreSQL 18, the exact configured role and a role without `SUPERUSER`, `CREATEDB` or `CREATEROLE`; guard messages name the failed category without role names. Settings come from `TEST_DB_*` process variables, then JVM properties, then the ignored `backend/.env` (literal `NAME=value` lines only).

| Member | Behavior |
| --- | --- |
| `create()` / `close()` | Verifies the target and creates the schema; `close()` revalidates and drops only that schema with `CASCADE`. |
| `connect()` | JDBC connection whose unqualified names resolve in the schema (`currentSchema`), with 2 s connect and 3 s socket limits. |
| `update`, `query`, `single`, `Row` | Parameterized statements in the schema for test setup and assertions; `update` and `query` bind positional parameters through one private `bind`. |
| `applicationProperties()` / `(int port)` | Random server port; datasource, Liquibase and Hibernate schema settings; the JobRunr table prefix, used only when the compatibility profile adds JobRunr, so each application keeps JobRunr's tables in its own schema; and synthetic auth settings. A proxy port switches the host to loopback. The `test` profile is activated by `TestApplication.launch`, not by a property. |
| `syntheticAuthProperties()` | Test-only Base64 JWT secret and non-secure cookies for local HTTP. |
| `tableHashes(skip)` | One MD5 per table of the schema, without the named ones, to prove that nothing else was written (`AuthApi` and `CatalogTestApi` call it). |
| `schema()`, `host()`, `port()` | The generated schema and upstream address for proxies. |

## Verification

`TestDatabaseGuardTest` covers the guards without a database; every `*IT` exercises creation, properties and cleanup.

Verified 2026-09-27 on the working tree over `bef3b76`: `./mvnw.cmd -o test` passed all 238 unit tests. The integration tests that use it passed in the targeted run.

## Ticket 15 image storage

Owns one guarded disposable PostgreSQL18 test schema and a matching test-it- storage namespace under the discovered backend target/test-object-storage root. Application properties include synthetic auth and storage settings. close validates ownership, drops only its schema and deletes only its namespace. Credential values are never printed; development credentials are never fallback inputs.

## Ticket 05 recovery

Synthetic auth properties now include the recovery HMAC key. This unprofiled settings helper intentionally leaves mail transport disabled; profiled TestApplication startup selects memory capture.

## Ticket 19 search extension

Both JDBC URLs use `currentSchema=<run schema>,public`, so the `pg_trgm` functions installed once in `public` resolve while unqualified tables still go to the run schema (Liquibase, Hibernate and JobRunr keep their explicit run-schema settings). `create()` reads the schema of the `pg_trgm` extension after the database guard and `validateSearchExtension` stops with "Integration tests require pg_trgm in schema public; pre-install it once as a superuser" unless it is `public`. A run never installs the extension: a superuser pre-installs it once per cluster with `CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public` on `medi_wish_test`.

## Ticket 25 delivery fee

`applicationProperties()` sets the illustrative `app.checkout.delivery-fee=17.25`, so every integration application starts with the required fee; a test overrides it to prove the startup refusal or a restart with another fee.

## Ticket 26 notification capture

`applicationProperties()` also sets `app.notifications.provider=capture`, `app.notifications.worker-enabled=false` (ITs drive `NotificationWorker.runOnce(now)`; earlier suites stay deterministic) and `app.notifications.capture-directory` to this instance's own `target/test-notification-capture/<storage namespace>`, created with `Files.createDirectories` because the adapter never creates it. `captureDirectory()` returns that absolute path. The backend root lookup is shared by the storage and capture roots (`backendRoot()`); `close()` deletes the capture namespace beside the storage namespace through one `deleteNamespace(root)`, which refuses any path outside or equal to its root.

## Ticket 30 lookup limits

`applicationProperties()` sets `app.guest-orders.lookup-limits.per-client` and `per-tracking-number-and-client` to `1000`, so suites that open many guest Orders from one address are not throttled; `GuestOrderLookupLimitIT` and `ApiLocaleIT` restart with lowered limits.

## Ticket 77 auth attempt limits

`applicationProperties()` also sets `app.auth.attempt-limits.sign-in-per-identifier-and-client`, `sign-in-per-client`, `registration-per-client` and `recovery-per-client` to `1000`: the auth suites share one application and register and sign in many times from `127.0.0.1`. Only `PublicAuthLimitIT` lowers them.

## Ticket 78 guest placement limits

`applicationProperties()` also sets `app.checkout.guest-placement-limits.per-mobile`, `per-browser` and `per-client` to `1000`: every request comes from `127.0.0.1`, and some suites place many guest Orders through one binding. Only `GuestOrderLookupLimitIT` lowers them; the window keeps its default.

## Ticket 53 monitoring off

`applicationProperties()` sets `app.monitoring.enabled=false`, so no scheduled monitor check runs in tests; ITs call `OperationalMonitor.runOnce(now)` with explicit instants (R-53-06 enables it explicitly).

## Ticket 54 environment identity

`applicationProperties()` sets `app.environment=testing`, so every automated start runs under the testing identity. `applicationProperties(DeploymentEnvironment)` returns the same map for `TESTING`; for `PRODUCTION` it sets `app.environment=production` and a non-`test-` storage namespace `it-prod-<run suffix>` (the locally simulated production instance P). That name is recorded, and `close()` deletes it beside the test namespace through the same confined `deleteNamespace(root, name)`, which refuses any path outside or equal to its root. Each delete is attempted even if an earlier one fails (`try`/`finally`).

## Ticket 47 closure sweep

`applicationProperties()` also sets `app.closure.sweep-enabled=false` beside the notification worker switch: integration tests drive `ClosureSweep.runOnce()` explicitly, so closing accounts that older tests set by SQL are never completed behind a test's back. Only `AccountClosureCompletionSweepIT` restarts the application with the sweep on.

## Ticket 49 Most Sold worker off

`applicationProperties()` also sets `app.most-sold.worker-enabled=false`, so the nightly poll never runs in tests; ITs call `MostSoldJob.runIfDue(asOf)` with explicit instants through `MostSoldTestApi`, and the few cases that need the poll restart the application with the worker on.

## Ticket 65 English API text pin

`applicationProperties()` also sets `app.i18n.default-locale=en`, so the ~81 integration classes that read the English `message` keep passing under the packaged Bangla default. `ApiLocaleIT` and `NotificationLanguageIT` restart the application with `bn` explicitly.
