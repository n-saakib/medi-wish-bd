# `tests/testApi.test.ts`

Source: [`tests/testApi.test.ts`](../../tests/testApi.test.ts)

## Purpose

Unit coverage for the browser-test setup in [`tests/browser/testApi.ts`](browser/testApi.ts.md). It lives outside `tests/browser/` so Playwright does not collect it. `psql` and the Java process are mocked (`node:child_process`), the log file is mocked (`node:fs`), and `fetch` is stubbed; socket connection outcomes are controlled with real Socket event objects. No database, API or reserved port is needed.

## Verification

- **`apiEnvironment`:** inherited `SPRING_DATASOURCE_*`, a lower-case `spring_liquibase_url`, a dotted `spring.datasource.password`, `SPRING_APPLICATION_JSON`, `SPRING_CONFIG_ADDITIONAL_LOCATION`, `DB_*`, `APP_*` and the three JVM option variables are dropped; `PATH`, `SystemRoot` and `JAVA_HOME` are kept.
- **`portShift`:** unset, empty, `0`, `100` and `1000` give 0, 0, 0, 100 and 1000; `-1`, `1001`, `1.5`, `1e2`, a leading space, letters and `99999` are refused with the setting's message. A normal start gives the API `SERVER_PORT` from `apiUrl` and the CORS list `frontendUrl,cachedSiteUrl`; the suite passes with the shift unset and with `MEDI_WISH_TEST_PORT_SHIFT=100`.
- **Delivery Fee (Ticket 25):** `illustrativeDeliveryFee` is `17.25` and a normal start passes it to the API as `APP_CHECKOUT_DELIVERY_FEE`.
- **Occupied port:** with a controlled successful socket connection to the configured host/port, setup rejects with "already in use" and never calls `psql` or starts Java.
- **Normal start:** the API gets the run-owned `mw_browser_<12 hex>` role, `medi_wish_test` and the `test` profile; `APP_AUTH_JWT_SECRET` is 32 bytes of Base64; `MEDI_WISH_TEST_SCHEMA` holds the role in the setup's environment but not the API's; the last setup query is the Liquibase check on that role's schema; the teardown drops the role and clears the variable.
- **Failed start:** when the API exits during startup, or is ready but has not migrated the run's schema, setup rejects with the matching message and drops the role.
- **`grantRole`:** sends, in one `BEGIN; … COMMIT;`, a `DELETE` of the named User's `user_roles` row followed by an `INSERT … RETURNING role` of the new role (one role per User); fails when no row is returned; refuses to call `psql` without a run schema, with a non-run schema such as `public`, or with a username that could change the SQL.
- **`checkedTarget`:** returns the run schema with or without a username; refuses, naming the calling helper, a missing schema, `public`, a run-like schema with upper-case hex, and usernames with a quote, upper case or fewer than 3 characters.
- **`removeRole`, `makeSuperAdmin`, `sessionStates`:** each sends exactly its documented SQL (`UPDATE … SET role = 'CUSTOMER' … RETURNING role`; the role replacement plus the `staff_bootstrap` upsert in one transaction; the sessions' `revoked_reason` oldest first) and fails with its message when the expected value is not returned; `sessionStates` splits CRLF or LF lines and returns `[]` for no sessions.
- **`tableFingerprints`:** lists the schema's base tables, leaves out the excluded ones and sends one `json_object_agg` query with a count-and-`md5` select per table; fails with no table left, and refuses a table name that could change the SQL before sending the second query.
- **`rolledBackSql`:** wraps the SQL in `BEGIN; SET LOCAL search_path TO <run schema>; … ROLLBACK;` and returns trimmed output; returns PostgreSQL's error text and earlier output instead of throwing; rethrows a failure with no error text (for example a missing `psql`).
- **Guards:** every helper above refuses an unsafe username or a missing run schema without calling `psql`.
- **`pg_trgm` check (Ticket 19):** the mocked server answers the extension query for normal starts; when the query reports no `pg_trgm` in `public` or its answer is unreadable, setup rejects with the `pg_trgm` message after exactly the version and extension queries, before any role, directory or Java process, and leaves the run-schema variable unset.

Ticket 15 adds storage lifecycle coverage: the API gets `local`, an absolute root and a unique test namespace while only workers receive its directory variable; normal and failed startup teardown removes that namespace. Allocation failures at directory/log/spawn and a failed database teardown still clean owned storage and clear worker variables. Filesystem operations remain mocked in these units.

Database-target safety units stub an explicit loopback cluster for existing setup and SQL cases. Parameterized refusals cover missing host/port, 5432, a remote/LAN/deceptive host, a socket directory and an unapproved port. Each rejection occurs before raw administrator SQL, socket probing, Java spawn, directory or log allocation. Positive SQL cases prove the allowed loopback forms and both approved ports are passed to `psql` together with the fixed `medi_wish_test` database. Environment stubs are restored after every case.

Inherited `PGHOSTADDR` and `PGSERVICE`, including lower-case variants on Windows, are absent from the child environment of both raw and rollback SQL. The units also check that the guarded host, port, database and admin role reach both calls, `PSQL` still chooses the executable, `PGPASSWORD` still reaches the child, and the inherited setting remains in the parent process.

A controlled SQL allocation failure requires one transaction covering the role, CONNECT grant and schema, then rejects before filesystem allocation, Java spawn or worker-variable publication. These mock-based units enforce the fixture boundary; the separate native PostgreSQL 18 probe proves rollback of role/schema/grant allocation on later-statement failure.

Stalled-readiness units use a fake wall clock and timer-backed signals, with fetch pending until its supplied signal actually aborts. They prove repeated requests cannot exceed the 120-second startup deadline, teardown awaits child exit before dropping the exact owned role/schema/grant and removing its namespace, and worker variables are cleared. A second case exits the child while fetch is stalled, then proves the first request aborts and cleanup proceeds without killing an already exited child. A healthy retry after one aborted request succeeds and leaves no abort timer behind. These cases allocate no live database, filesystem, socket or Java resources.

Startup ownership regressions hold a healthy foreign readiness response while the owned child has no startup marker, then exits. No HTTP probe is sent, setup rejects and only the exact owned role and storage namespace are removed. A second regression resolves readiness successfully after child exit and requires rejection, no migration acceptance, cleanup and zero leftover timers. Existing readiness tests mock the owned startup marker so abort deadlines retain their original coverage.
