# `tests/testApi.test.ts`

Source: [`tests/testApi.test.ts`](../../tests/testApi.test.ts)

## Purpose

Unit coverage for the browser-test setup in [`tests/browser/testApi.ts`](browser/testApi.ts.md). It lives outside `tests/browser/` so Playwright does not collect it. `psql` and the Java process are mocked (`node:child_process`), the log file is mocked (`node:fs`), and `fetch` is stubbed; socket connection outcomes are controlled with real Socket event objects. No database, API or reserved port is needed.

## Verification

- **`apiEnvironment`:** inherited `SPRING_DATASOURCE_*`, a lower-case `spring_liquibase_url`, a dotted `spring.datasource.password`, `SPRING_APPLICATION_JSON`, `SPRING_CONFIG_ADDITIONAL_LOCATION`, `DB_*`, `APP_*` (including `APP_ENVIRONMENT=production`) and the three JVM option variables are dropped; `PATH`, `SystemRoot` and `JAVA_HOME` are kept.
- **`portShift`:** unset, empty, `0`, `100` and `1000` give 0, 0, 0, 100 and 1000; `-1`, `1001`, `1.5`, `1e2`, a leading space, letters and `99999` are refused with the setting's message. A normal start gives the API `SERVER_PORT` from `apiUrl` and the CORS list `frontendUrl,cachedSiteUrl`; the suite passes with the shift unset and with `MEDI_WISH_TEST_PORT_SHIFT=100`.
- **Environment identity (Ticket 54, U-54-04):** with `APP_ENVIRONMENT=production` inherited, a normal start passes exactly one `APP_ENVIRONMENT` key to the API, set to `testing`, and leaves the parent's value unchanged. Written test-first on 2026-12-09 (failed before `testApi.ts` set the key).
- **Guest lookup limit (Ticket 30):** a normal start passes `APP_GUEST_ORDERS_LOOKUP_PER_CLIENT=1000` to the API.
- **Delivery Fee (Ticket 25):** `illustrativeDeliveryFee` is `17.25` and a normal start passes it to the API as `APP_CHECKOUT_DELIVERY_FEE`.
- **Notification capture (Ticket 26):** a normal start passes `APP_NOTIFICATIONS_PROVIDER=capture`, `APP_NOTIFICATIONS_POLL_INTERVAL=PT0.5S` and an absolute `APP_NOTIFICATIONS_CAPTURE_DIRECTORY` equal to `test-notification-capture/<run namespace>` beside the storage root; the directory is created before the Java process starts; `MEDI_WISH_TEST_NOTIFICATION_CAPTURE_DIR` reaches workers but not the API; teardown clears it and removes the directory. Every teardown case expects the storage namespace and then the capture directory to be removed, and the capture directory is still removed when removing the namespace throws.
- **Occupied port:** with a controlled successful socket connection to the configured host/port, setup rejects with "already in use" and never calls `psql` or starts Java.
- **Normal start:** the API gets the run-owned `mw_browser_<12 hex>` role, `medi_wish_test` and the `test` profile; `APP_AUTH_JWT_SECRET` is 32 bytes of Base64; `MEDI_WISH_TEST_SCHEMA` holds the role in the setup's environment but not the API's; the last setup query is the Liquibase check on that role's schema; the teardown drops the role and clears the variable.
- **Failed start:** when the API exits during startup, or is ready but has not migrated the run's schema, setup rejects with the matching message and drops the role.
- **`grantRole`:** sends, in one `BEGIN; … COMMIT;`, a `DELETE` of the named User's `user_roles` row followed by an `INSERT … RETURNING role` of the new role (one role per User); fails when no row is returned; refuses to call `psql` without a run schema, with a non-run schema such as `public`, or with a username that could change the SQL.
- **`checkedTarget`:** returns the run schema with or without a username; refuses, naming the calling helper, a missing schema, `public`, a run-like schema with upper-case hex, and usernames with a quote, upper case or fewer than 3 characters.
- **`removeRole`, `makeSuperAdmin`, `sessionStates`:** each sends exactly its documented SQL (`UPDATE … SET role = 'CUSTOMER' … RETURNING role`; the role replacement plus the `staff_bootstrap` upsert in one transaction; the sessions' `revoked_reason` oldest first) and fails with its message when the expected value is not returned; `sessionStates` splits CRLF or LF lines and returns `[]` for no sessions.
- **`tableFingerprints`:** lists the schema's base tables, leaves out the excluded ones and sends one `json_object_agg` query with a count-and-`md5` select per table; fails with no table left, and refuses a table name that could change the SQL before sending the second query; always leaves out `notification_deliveries` (Ticket 26) even when it is not in the excluded list.
- **`rolledBackSql`:** wraps the SQL in `BEGIN; SET LOCAL search_path TO <run schema>; … ROLLBACK;` and returns trimmed output; returns PostgreSQL's error text and earlier output instead of throwing; rethrows a failure with no error text (for example a missing `psql`).
- **Guards:** every helper above refuses an unsafe username or a missing run schema without calling `psql`.
- **`pg_trgm` check (Ticket 19):** the mocked server answers the extension query for normal starts; when the query reports no `pg_trgm` in `public` or its answer is unreadable, setup rejects with the `pg_trgm` message after exactly the version and extension queries, before any role, directory or Java process, and leaves the run-schema variable unset.

Ticket 15 adds storage lifecycle coverage: the API gets `local`, an absolute root and a unique test namespace while only workers receive its directory variable; normal and failed startup teardown removes that namespace. Allocation failures at the storage directory, the capture directory (Ticket 26: the second `mkdirSync` throws, so the log is never opened, Java is never spawned, both owned directories are removed and the role is dropped), the log or the spawn, and a failed database teardown, still clean owned storage and clear worker variables. Filesystem operations remain mocked in these units.

Database-target safety units stub an explicit loopback cluster for existing setup and SQL cases. Parameterized refusals cover missing host/port, 5432, a remote/LAN/deceptive host, a socket directory and an unapproved port. Each rejection occurs before raw administrator SQL, socket probing, Java spawn, directory or log allocation. Positive SQL cases prove the allowed loopback forms and both approved ports are passed to `psql` together with the fixed `medi_wish_test` database. Environment stubs are restored after every case.

Inherited `PGHOSTADDR` and `PGSERVICE`, including lower-case variants on Windows, are absent from the child environment of both raw and rollback SQL. The units also check that the guarded host, port, database and admin role reach both calls, `PSQL` still chooses the executable, `PGPASSWORD` still reaches the child, and the inherited setting remains in the parent process.

A controlled SQL allocation failure requires one transaction covering the role, CONNECT grant and schema, then rejects before filesystem allocation, Java spawn or worker-variable publication. These mock-based units enforce the fixture boundary; the separate native PostgreSQL 18 probe proves rollback of role/schema/grant allocation on later-statement failure.

Stalled-readiness units use a fake wall clock and timer-backed signals, with fetch pending until its supplied signal actually aborts. They prove repeated requests cannot exceed the 120-second startup deadline, teardown awaits child exit before dropping the exact owned role/schema/grant and removing its namespace, and worker variables are cleared. A second case exits the child while fetch is stalled, then proves the first request aborts and cleanup proceeds without killing an already exited child. A healthy retry after one aborted request succeeds and leaves no abort timer behind. These cases allocate no live database, filesystem, socket or Java resources.

Startup ownership regressions hold a healthy foreign readiness response while the owned child has no startup marker, then exits. No HTTP probe is sent, setup rejects and only the exact owned role and storage namespace are removed. A second regression resolves readiness successfully after child exit and requires rejection, no migration acceptance, cleanup and zero leftover timers. Existing readiness tests mock the owned startup marker so abort deadlines retain their original coverage.

## Ticket 47: closure sweep units

`closureSweepSettings` is unit-checked for the unset and empty values (sweep off), valid positive ISO durations, and about twenty refused values; three start tests show the jar's environment has the sweep off by default even when the shell sets `APP_CLOSURE_SWEEP_*` (the test also clears `MEDI_WISH_TEST_CLOSURE_SWEEP`, so it does not depend on the developer's shell), on with the interval when the opt-in is `PT1S`, and that an invalid value is refused before `connect`, `psql`, `mkdirSync` or `spawn`. Result on 2026-12-19: 123 passed. Written test-first on 2026-12-19 ([`ticket-47-e2e.md`](../ticket-47-e2e.md)).

## Ticket 49: Most Sold units

Ticket 49 (Most Sold), written test-first on 2026-12-19. See [`ticket-49-e2e.md`](../ticket-49-e2e.md). Asserts the two Most Sold environment variables and that the schema fingerprint leaves out `most_sold_runs` and `most_sold_products`.

## Ticket 65: API locale knob

Test-first, 2026-12-20; red until T4. `MEDI_WISH_TEST_API_LOCALE` sets `APP_I18N_DEFAULT_LOCALE` in the spawned API's environment: unset, empty and `en` give `en`; `bn` gives `bn`; an inherited `APP_I18N_DEFAULT_LOCALE` is ignored; `fr`, `EN`, `both` and `bn ` are refused with a message naming `MEDI_WISH_TEST_API_LOCALE` before any connection, `psql` call or spawn.

A refusal case that wrongly resolves stops the API it started, so the run-owned schema and capture variables cannot leak into the neighbouring cases (before this, the existing capture-directory case failed beside them while the knob was unimplemented). Checked 2026-12-20: only the eight new knob cases fail; the other 124 pass.

Ticket 65 T4: the knob is implemented (`apiLocaleSettings`, `apiLocaleVariable` in `tests/browser/testApi.ts`); the eight knob cases and the 124 others pass (132 tests, 2026-12-20).
