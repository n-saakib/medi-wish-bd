# `tests/environmentIsolation.demo.integration.test.ts`

Source: [source](../../tests/environmentIsolation.demo.integration.test.ts).

## Purpose

Ticket 54 two-jar demo, cases **N-54-01** and **N-54-02** of the Ticket 54 E2E plan (also run for UAT-54-01). Two processes of the same packaged jar prove on real PostgreSQL and the real API that a testing instance cannot reach production's data, storage, messages or sessions: **P** (`APP_ENVIRONMENT=production`) on cluster 55432 and **T** (`testing`) on 55433, both under the `local` Spring profile (profile and identity are orthogonal). It lives in the Vitest `integration` project but is skipped ("jar demo not enabled") unless `MEDI_WISH_T54_DEMO=1`, so `npm run test:integration` does not start jars.

## Setup and prerequisites

- `backend/target/medi-wish.jar`, `java`, `PSQL` (or `psql` on `PATH`) with administrator access (`TEST_DB_ADMIN`, libpq `PGPASSWORD`) to `medi_wish_test` on both clusters, PostgreSQL 18 and `pg_trgm` in schema `public` on both. Ports 18121 (P), 18122 (T) and 18123 (starts that must be refused), all moved by `MEDI_WISH_TEST_PORT_SHIFT`; never 18115/3115. A missing prerequisite or a busy port fails as "Environment block: …", not as a refusal; another session's process is never stopped.
- Each instance gets its own run-owned role and schema (`mw_t54p_<hex>` on 55432, `mw_t54t_<hex>` on 55433, created in one transaction), random DB password and JWT secret, storage root under `backend/target/test-object-storage/t54-<prod|testing>-<hex>` with namespace `demo-prod` (P, not `test-`) or `test-demo` (T), and capture directory under `backend/target/test-notification-capture/t54-<prod|testing>-<hex>`. Every spawn starts from `apiEnvironment` (inherited `APP_*`, `SPRING_*`, `DB_*` and JVM options dropped) and adds its own settings. Each jar logs to `frontend/t54-demo-<label>-<hex>.log` (ignored by `/*.log`), so runs with different port shifts keep separate logs.
- Timeouts: readiness 120 s per jar; the `beforeAll`/`afterAll` hooks and every jar test set explicit timeouts of at least readiness plus 30 s (step 6 adds 60 s for its settle waits). A start that must be refused but is still running at its limit is stopped, waiting at most 30 s for it to exit.

## Cases

- **Steps 1–3:** both instances ready; each schema has `databasechangelog` and an `environment_identity` row naming its own identity. Fixtures per instance: an Admin registered and granted `ADMIN` by operator SQL on that run's schema and signed in through a per-Admin cookie jar (its access token and `MW_REFRESH` cookie join the privacy set), a Category and an active priced Equipment Product, and one guest COD Order (mobile only) opened by lookup for its `MW_GUEST_ORDER` cookie. The [probe](../tools/environment-isolation-probe.ts.md) then registers and signs in a Customer on each and replays Bearer, refresh and guest-order credentials: 12 rows, all pass (foreign `401`, own `200`); the report is printed.
- **Step 4:** a T-config jar with P's datasource (55432, P's role) on port 18123 exits non-zero with `the database belongs to another environment`; P's `databasechangelog`, `outbox_events` and `notification_deliveries` counts (read once P's worker is quiet) and its `environment_identity` row are unchanged, `databasechangeloglock` is not left locked, and neither the misrouted jar's own capture directory nor P's gains a file. The pre-migration proof belongs to IT-54-03.
- **Step 5:** T's jar with namespace `demo-testing-<hex>` and P's jar with `test-demo-prod-<hex>` (each on its own database) exit non-zero with `testing storage namespace must start with test-` and `production storage namespace must not start with test-`; the namespace is not echoed, its directory is not created and the storage root listing is unchanged.
- **Step 6:** T places a guest COD Order: T's capture directory gains exactly one file; P's capture directory and counts are unchanged.
- **N-54-02:** on a fresh run-owned schema (`mw_t54u_<hex>`, 55433), a jar with `APP_ENVIRONMENT` unset, blank or `staging` exits non-zero within 30 s with `app.environment must be production or testing` (`staging` not echoed); the schema has no table and nothing is written to its storage root or capture directory.
- **Step 7 (last):** no jar log and no printed report contains either JWT secret, any DB password, Admin or guest password, Admin access token or refresh cookie, guest-order cookie or synthetic mobile.

The refusal texts are the backend's fixed rules from the Ticket 54 implementation plan (sections 4 and 6.2); the demo reads them from the jar's log.

## Cleanup

`afterAll` stops every jar it started, drops each role on the cluster it was created on (`DROP OWNED BY … CASCADE; REVOKE ALL …; DROP ROLE …`), removes only the directories recorded at creation (each is created fresh, never reused, and must be a direct child of the test storage or capture root), then verifies by those exact names that no role or schema is left, no directory remains and no demo port is still listening; a verification query that fails is reported as a cleanup problem instead of hiding the others. It never matches or drops by pattern; an incomplete cleanup fails the run.

## Running

From `frontend/`, explicit only (clusters 55432 and 55433 up, jar built):

```powershell
$env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
$env:MEDI_WISH_T54_DEMO='1'; npx vitest run --project integration tests/environmentIsolation.demo.integration.test.ts; Remove-Item Env:MEDI_WISH_T54_DEMO
```

Written test-first on 2026-12-09, before the Ticket 54 backend existed; not run yet.
