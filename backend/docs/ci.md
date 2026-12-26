# Continuous integration

The Ticket 55 workflow `.github/workflows/ci.yml` defines five checks on pull requests, pushes to `dev`, `test` and `main`, and manual dispatch. Current candidates and actual verification are recorded in Ticket 55. A hosted GitHub Actions run passed at `c7d1ad53`; it does not cover later changes. Policy tests parse YAML and enforce the contract; they do not prove GitHub accepted or executed it.

## Jobs and local commands

| Job | Commands | Boundary |
| --- | --- | --- |
| backend | `./mvnw -B -ntp verify`; `./mvnw -B -ntp -Pcompatibility verify -Dtest=NoUnitTests -Dsurefire.failIfNoSpecifiedTests=false -Dit.test=DependencyCompatibilityIT,OperationalSignalsIT`; `./mvnw -B -ntp -DskipTests package` | Every unit and PostgreSQL integration suite; then [two integration classes](#compatibility-step) with JobRunr and springdoc on the class path. Windows uses `.\mvnw.cmd`. |
| frontend | `npm ci`; `npm run verify` | Locked install, lint, types, units and production build. Job env sets `TEST_DB_HOST` and `TEST_DB_PORT` (validated by some units, never connected to). |
| api-smoke | The test-API harness line from [`frontend/docs/tests/browser/testApi.ts.md`](../../frontend/docs/tests/browser/testApi.ts.md), whose inner command is `node tools/health-probe.ts --wait 90 && npm run test:integration -- --reporter=json --outputFile=test-results/smoke.json && npm run probe`; then a skipped-test guard | The harness starts the downloaded jar itself on a run-owned role and schema with every required setting (environment, storage, delivery fee, capture notifications, ports), so the workflow sets none of them. Real HTTP health, the authenticated journey and denied paths. |
| browser | `npx playwright install --with-deps chrome msedge`; `node tools/browser-test.ts`; a copy of its log; the same command with `MEDI_WISH_TEST_CLOSURE_SWEEP=PT1S` | The same harness-created role and jar, stable Chrome and Edge. The first run is the default selection, the second the `@t47-sweep` selection. Protected source-location/status reporter, no screenshots, video or traces. |
| migration-upgrade | Base `sh ./mvnw -B -ntp -DskipTests package`; head package; base, head and head jar with `--spring.main.web-application-type=none --spring.main.keep-alive=false` | Pull requests only; immutable base SHA, same role and schema across starts, `APP_ENVIRONMENT=testing`. Applied changeset edits reject upgrades. Ticket 55 adds no changeset, so base to head proves compatibility and idempotence; existing-data fixtures belong to the ticket that changes data. |

Every job starts at `timeout-minutes: 360`, GitHub's ceiling (the policy cap), until a measured run sets `clamp(ceil(2 × measured minutes), 10, 360)`; a job that measures above 180 minutes stays at 360 and sharding is the owner's decision.

### Local and CI commands

CI runs the same commands as a local Windows run, with these differences:

| Job | CI | Local | Why |
| --- | --- | --- | --- |
| backend, migration-upgrade | `./mvnw` | `.\mvnw.cmd` (offline `-o` allowed; never `clean`, which deletes the test clusters) | The wrapper script versus the Windows launcher. The base build keeps `sh ./mvnw` because a pull request base can store `mvnw` without the executable bit. |
| api-smoke | The harness line, `test:integration` with `--reporter=json --outputFile=test-results/smoke.json` added | The same line, with or without the JSON arguments | The JSON file feeds the CI-only guard. |
| browser | `node tools/browser-test.ts`, twice | `npm run test:browser` (plain Playwright, list reporter) | The wrapper's private output keeps raw failure text, locators and attachments out of the job log and the uploaded artifact. A policy rule rejects a `browser` step that calls Playwright or the plain script, so CI cannot fall back to raw output. |

### Compatibility step

The `compatibility` profile adds two libraries that the shipped jar does not contain: JobRunr and springdoc. The step runs only the two test classes that depend on them, and no unit tests; it does not repeat the suite.

| | |
| --- | --- |
| Proves with the libraries present | `DependencyCompatibilityIT`: the application starts and restarts on real PostgreSQL, migrations run once, no worker or dashboard starts and `/v3/api-docs` stays closed. `OperationalSignalsIT`: the health body and the operational signals keep their contract (the one product defect the former full repeat found). |
| No longer proves with them | Everything else: sign-in, cart, Orders, stock, roles and notifications, the closed `/jobrunr` and `/dashboard` routes, and the other recovery and concurrency tests. The `verify` step still runs all of these on the class path that ships. |

An effect that only another test would see is therefore found when the libraries are adopted: before that, or after changing how they start, run the whole suite with `.\mvnw.cmd -Pcompatibility verify`. Accepted by the owner on 2026-12-23.

Failsafe fails only when none of the named classes exists, so `CiWorkflowPolicyTest` pins the command and requires each file to be at its path and to declare its class; rename or move one only together with the policy. It does not check the tests inside, and `DependencyCompatibilityIT` skips itself when a library class it looks for is missing, so read the skip count after a version change. In PowerShell, quote each `-D` argument.

## Inputs and fixture isolation

External actions use full commit SHAs and release comments. Inputs pin Temurin `25.0.5.1+2` (setup-java 6.3.0 reads this four-part release form), Node `26.15.1` (also the image, on Debian trixie by digest), PostgreSQL `18.7` by multi-platform digest, and Maven's `distributionSha256Sum`. The PostgreSQL client is deliberately [not pinned](#postgresql-client). The newest npm is not the one Node bundles, so the `frontend`, `api-smoke` and `browser` jobs and the frontend image replace it with the registry tarball, checked by SHA-512 (image: SHA-256); npm must then equal `packageManager` (`12.2.3`). npm 12 runs no dependency install script unless `package.json` allows it. Runner images and stable browser channels can change; their resolved versions are logged. Workflow YAML uses LF endings.

Every job's PostgreSQL service maps `55432:5432`, because the browser-test setup and `TestDatabase` accept a loopback cluster on `55432` or `55433` only; all `TEST_DB_PORT`, `DB_PORT` and `psql -p` values use `55432`. The `test-db` composite installs psql 18 and runs `CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public` as `postgres` (the search changeset and the test setup need it in `public`, which a plain role cannot create). Its `own-role` input (default `'true'`) decides who owns the database role. With `'true'` (`backend`, `migration-upgrade`) the action creates a random unprivileged role and same-name schema on `medi_wish_test` and exports `TEST_DB_*` for tests and `DB_*` for the jar; PostgreSQL's `$user` search path isolates runtime migrations. With `'false'` (`api-smoke`, `browser`) the harness creates and removes its own `mw_browser_*` role and schema, and the job-level `env` supplies its admin settings: `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55432`, `TEST_DB_ADMIN=postgres`, `PGPASSWORD=ci-local-only` and `PSQL=/usr/lib/postgresql/18/bin/psql`. The input is applied through step `if:` conditions, never step `env`. The service container disappears with the job, including incomplete fixtures. `ci-local-only` is not a secret: it is a public credential exclusive to this disposable container. No production data or repository secrets enter CI. Fork PRs use `pull_request`, read-only contents permission and checkout without persisted credentials.

Every start of the application, including the non-web migration start, needs `APP_ENVIRONMENT` set to `production` or `testing`; the first start claims the schema for that identity. `migration-upgrade` therefore sets `APP_ENVIRONMENT=testing` for the base and head starts. Its start set is the database variables from `test-db`, `APP_ENVIRONMENT` and a generated `APP_AUTH_JWT_SECRET` (`openssl rand -base64 32`); a migration-only start needs no profile, server, storage or notification variable. The web start settings are not built in the workflow: the harness sets them for `api-smoke` and `browser`.

The JWT secret and the role password each receive their own `::add-mask::` before use or export; the policy validates this order per value. Masking hides job output, not artifact bytes. The harness generates its own JWT secret and role password in process memory and never prints them. Never upload `.env`, dumps or browser captures.

### PostgreSQL client

`test-db` needs a psql of major 18 for the 18.7 server and asks apt for `postgresql-client-18` without a version. The runner image already carries PostgreSQL 18 from the live PGDG repository, whose source it then removes, so the step normally keeps that client (its `libpq5` may be major 19, which psql 18 supports). If the image has no client or an older one, the package comes from Ubuntu 26.04's own repositories, which stay on major 18 (18.7 on 2026-12-25). Neither case needs a third-party repository or a build number that can disappear. The step tries update and install up to four times; each failed try prints `apt-cache policy postgresql-client-18 libpq5`, which names the versions and repositories apt can see.

Do not return to exact pins on the PGDG archive (`resolute-pgdg-archive`). CI run 13 failed there although both pinned packages are in its `amd64` index: its release file has no `Architectures` line, so the apt of Ubuntu 26.04 takes `amd64v3` as supported and skips the `amd64` index in favour of an `amd64v3` one that the archive does not have. No package of the archive is then visible. The sign is the warning about `main/binary-amd64v3/Packages`; retrying cannot help.

### Skipped-test guard

A frontend integration file without the harness's `MEDI_WISH_TEST_SCHEMA` skips its main cases silently, so after the harness line a `node -e` step reads `frontend/test-results/smoke.json` (relative, git-ignored, never uploaded) and fails `api-smoke` when the run had no tests or any test has status `skipped`, `pending` or `todo`, in any file. There is no literal skip count, so a new story's tests join automatically.

### Privacy basis for `api-smoke` output

`api-smoke` prints Vitest's verbose output to the job log. It contains only synthetic fixture data (the test names and the bounded error codes the tests assert); the harness keeps its generated JWT secret and role password in process environment and prints neither. No `api-smoke` log is uploaded or scanned: on failure the verbose output in the job log is the diagnostic. Accepted limitation: if the jar fails to start there, the harness reports only "see test-api.log", which is not uploaded; `migration-upgrade` starts the same jar and prints its output in the job log.

## Caches, diagnostics and recovery

Only Maven dependency downloads and npm's download cache are cached; keys include the POM/wrapper properties or lockfile. No `target`, `.next` or `node_modules` build outputs are cached. Every cached run still compiles, tests and migrates. The Maven naming convention discovers `*Test`/`*IT`; Vitest and Playwright discover new test files automatically.

The jar is a successful job handoff with a retention of one day; its absence fails upload. Failure-only Surefire/Failsafe reports and the protected Playwright output (`playwright-output*.log`, one file per browser run, since the wrapper truncates its log at each start) are retained seven days. Browser diagnostics identify failing source locations and project/status counts while withholding error bodies, locators, code frames, arbitrary stdout/stderr and attachments. Read failed test locations and safe startup diagnostics; artifact presence does not prove success. After failure/cancellation, rerun all jobs on the same revision with fresh services and fixtures. A cache hit never skips tests.

## Suite sizes and timeouts

The suites no longer fit 30 minutes: the backend job runs its whole suite and then the two compatibility classes (it has not been measured on GitHub since the compatibility step was shortened), and the browser job runs the whole spec suite on one worker in two invocations. The per-job `job-minutes:` are recorded in the Ticket 55 evidence; the `timeout-minutes` values in `ci.yml` follow that measurement.

## Release workflow

`.github/workflows/release-images.yml` (Ticket 57) stores the images that the [testing server](hosted-testing.md) runs. It starts only by hand, with one input, the testing hostname. It is not one of the five checks.

1. It stops unless the ref is `dev`, the hostname is a plain lower-case DNS name that does not end in `.localhost`, and a push run of `ci.yml` has passed for this commit.
2. It builds the jar and both images, tagged with the full commit SHA; the frontend is built for the hostname.
3. It starts those images with [`docker/hosted.sh`](../../docker/hosted.sh) under `mediwish.localhost` on the runner, as a rehearsal of a deployment.
4. Only then does it push them to the private registry. A published SHA is never replaced, so another hostname needs a newer commit.

It cannot run on `dev` before the file is on the default branch. No image is pushed by `ci.yml`, and the workflow reaches no server.

## Owner setup and deferred work

After authorized red/green runs, the owner configures protection on `dev`, `test` and `main`: require PRs, up-to-date branches and checks `backend`, `frontend`, `api-smoke`, `browser`, `migration-upgrade`. The agent never changes settings. Final local verification must use the exact checked-out PR merge SHA and immutable base.

Production releases/deployment, providers/hosting and the manual production migration gate remain deferred. actionlint is explicitly deferred; parser/policy success is not a hosted workflow result. Pushing requires separate named authorization. `browser` stays one job; sharding is recorded as deferred work.

## What keeps CI honest

`CiWorkflowPolicyTest`, part of the `backend` job, applies every [policy rule](src/test/java/bd/mediwish/build/CiWorkflowPolicy.java.md) to the committed files. Besides the boundaries above it pins:

- two workflow files, `ci.yml` and `release-images.yml`; in `ci.yml` exactly the three triggers and no filters, and no job permissions, job `container` or local action other than `test-db`;
- the five jobs, with `needs` of `backend` on `api-smoke` and `browser` only;
- the Maven and `verify` commands of `backend` and `frontend` in order, with the jar uploaded after the package build; the two classes the compatibility command names; the `package.json` scripts CI runs; the two `.npmrc` lines; vitest and Playwright test selection, retries and browser recording;
- no `continue-on-error`, `||` outside the skipped-test guard or custom shell; `env` keys and names written to `GITHUB_ENV` with `echo` from allow-lists; no `${{` in a run script and no `secrets` expression;
- exact Java, Node, npm and dependency versions; the failsafe plugin and the compatibility libraries in `pom.xml`; the failure uploads; the three migration start lines, the harness line and the skipped-test guard line.

Two rules cover Ticket 57:

- `RELEASE`: the release workflow passes the same checks as `ci.yml` for action pins, runners, checkout, timeouts, secrets, event injection, credentials and versions. It has only `workflow_dispatch`; the permissions `contents: read`, `actions: read` and `packages: write`, none on a job; no `continue-on-error` and no `if` other than `failure()`, none at all on the publishing step; the CI check before the first build; and one publishing step, after the `hosted.sh deploy` step, tagged with the commit SHA, never `latest`.
- `HOSTED`: in the hosted stack, third-party images have a digest and PostgreSQL is CI's; own images are chosen by commit SHA; only Caddy is published on all addresses (80 and 443) and the backend only on `127.0.0.1`; no service uses the host network; every service has a memory limit; no password and no default value is written in the files; the required setting names equal those of `hosted.env.example`, all blank; `hosted.sh` has strict mode and no `set -x`, `curl` or switched-off certificate check.

The same test fails on a switched-off test in the backend or frontend test sources (disabled, skipped outright, focused, expected to fail or retried). [`frontend/tests/backendTestsStayOn.test.ts`](../../frontend/docs/tests/backendTestsStayOn.test.ts.md) runs in the `frontend` job, outside Maven, and fails on a setting that would stop Maven from running the backend tests or from failing the build.

## Skipped-test guard check

[`ci/Test-CiAcceptance.ps1`](../../ci/Test-CiAcceptance.ps1) (check `E2E-55-41`) proves how the guard line of `ci.yml` behaves; the policy only compares its text, so run it again whenever that line changes. It runs the line with `bash -e` against fixture reports: it must pass a clean run, and fail a skipped, pending or todo test (also in a `*.demo.integration.test.ts` file), a report without tests and a missing report. It needs Windows PowerShell 5.1, Git for Windows and Node.js, and no build, network, database or port. CI does not run it.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1
```

Exit codes: `0` passed, `1` failed (the failing cases are named), `3` Git Bash or Node.js is missing.
