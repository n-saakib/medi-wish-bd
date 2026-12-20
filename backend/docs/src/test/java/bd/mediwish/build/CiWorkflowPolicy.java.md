# `CiWorkflowPolicy.java`

Source: [`src/test/java/bd/mediwish/build/CiWorkflowPolicy.java`](../../../../../../../src/test/java/bd/mediwish/build/CiWorkflowPolicy.java)

## Purpose

Test-only policy for Ticket 55's accepted GitHub Actions contract. `Inputs` holds parsed workflow and composite-action maps plus the Maven POM, wrapper properties, frontend Dockerfile and Node engine constraint. `violations(Rule, Inputs)` returns bounded rule descriptions; it never executes a workflow, connects to a database or writes a file.

## Rules and boundaries

The fourteen pipeline rules cover triggers, read permissions (including rejection of job-level scalar write-all), pinned actions, Ubuntu runners, identical digest-pinned PostgreSQL images, required jobs and the exact pull-request migration condition, failure propagation, safe cache/artifact paths, retention, checkout credentials, disposable credential literals, fixed dependency versions, wrapper checksum and aligned Node versions. Five operational/security rules check each exported generated value masked before any reference or export, job timeouts (between 1 and `TIMEOUT_CAP_MINUTES` = 360, GitHub's ceiling), secret references, event-field script injection and local database hosts. The failure-propagation rule also rejects any step `env` key other than `MEDI_WISH_TEST_CLOSURE_SWEEP`, so a bash-only variable prefix or port override cannot hide in a step.

Five rules describe the current runtime contract:

- `DATABASE_PORT`: every PostgreSQL service maps `55432:5432`, job `TEST_DB_PORT` is `55432`, and `test-db` uses `55432` (never the default `5432`) for `psql`, `TEST_DB_PORT` and `DB_PORT`.
- `TEST_DB_ACTION`: `test-db` runs `CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public` as `postgres` unconditionally, declares the `own-role` input (default `'true'`), guards its role, schema and `GITHUB_ENV` steps with `if: inputs.own-role == 'true'` (never step `env`), and is used exactly once by each of `backend`, `api-smoke`, `browser` and `migration-upgrade`, with `own-role: 'false'` for `api-smoke` and `browser` (the harness creates their role) and not for the other two.
- `MIGRATION_START`: `migration-upgrade` sets `APP_ENVIRONMENT: testing`, generates `APP_AUTH_JWT_SECRET` with `openssl rand -base64 32`, makes exactly three jar starts (base, head, head) that are all non-web with `keep-alive=false`, and no string key or value anywhere in the workflow mentions the removed MFA setting (an environment variable name such as `APP_AUTH_MFA_SECRET_KEY` is caught as well as its value).
- `API_SMOKE`: the job has the database admin `env` (`TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_ADMIN`, `PGPASSWORD`, `PSQL`), exactly one harness step whose line is the documented command (`HARNESS_PREFIX` and `HARNESS_SUFFIX`, equal to `frontend/docs/tests/browser/testApi.ts.md`) around an inner list containing the health wait, `npm run test:integration` with the JSON reporter and `test-results/smoke.json`, and `npm run probe`, with no step `env`; a skipped-test guard step after it that checks the `skipped`, `pending` and `todo` statuses, the `*.demo.integration.test.ts` exemption and a nonzero total; and no hand-started jar, key generation or log upload.
- `BROWSER_COMMAND`: the job has the same database `env`; no step calls `playwright test` or `test:browser`; `node tools/browser-test.ts` runs once with no step `env` and once with only `MEDI_WISH_TEST_CLOSURE_SWEEP: PT1S` (no `--grep`, working directory `frontend`); an `if: always()` step copies `playwright-output.log` to `playwright-output-default.log` between them; and a failure-only upload takes `frontend/playwright-output*.log`.

Both workflow steps and composite-action steps are checked. Maven property versions are resolved before inspection; the project's own snapshot version is allowed. Effective Bash shells supply pipeline failure propagation. The PR base SHA is the accepted exception to event interpolation. Diagnostics permit report paths and the packaged jar; dependency caches exclude build outputs and private browser captures. XML parsing disables external resources.

SnakeYAML's YAML 1.1 interpretation of the unquoted `on` key is handled explicitly. These checks validate the accepted policy, not all GitHub expressions, runner behavior or Actions syntax. Only a real GitHub Actions run verifies execution; actionlint remains deferred.

Exact PostgreSQL client package pins require the official historical PGDG archive distribution, which retains older versions after the live repository advances. The workflow keeps its accepted client/libpq versions and signing-key verification.
