# `CiWorkflowPolicy.java`

Source: [`src/test/java/bd/mediwish/build/CiWorkflowPolicy.java`](../../../../../../../src/test/java/bd/mediwish/build/CiWorkflowPolicy.java)

## Purpose

Test-only policy for the accepted GitHub Actions contract and the hosted stack. `Inputs` holds the parsed workflow, composite action and `frontend/package.json` maps, and the parsed `docker/compose.yaml`, the text of `pom.xml`, the wrapper properties, both Dockerfiles, `playwright.config.ts` and `vitest.config.ts`, and the source of the two compatibility classes; for Ticket 57 also the parsed `.github/workflows/release-images.yml` and `docker/compose.hosted.yaml`, and the text of `docker/Caddyfile`, `docker/hosted.env.example` and `docker/hosted.sh`. `violations(Rule, Inputs)` returns bounded rule descriptions; it never executes a workflow, connects to a database or writes a file.

## Pipeline rules

- `TRIGGERS`: exactly `pull_request`, `workflow_dispatch` and `push` to `dev`, `test` and `main`, with no other event or filter.
- `PERMISSIONS`: `contents: read` at the top level and no job `permissions`.
- `ACTION_PINS`: the listed `actions/*` actions by full SHA; `test-db` is the only local action.
- `RUNNERS`, `TIMEOUTS`: `ubuntu-26.04`, and a job limit between 1 and 360 minutes (GitHub's ceiling).
- `IMAGES`: every job but `frontend` has the same digest-pinned PostgreSQL 18 service image, equal to `PG_IMAGE`; the `postgres` service of `docker/compose.yaml` uses that image too; no job `container`.
- `JOBS`: the five jobs, the exact pull-request condition on `migration-upgrade` (also refused when missing, which `CONDITIONS` cannot see), `needs` of exactly `backend` on `api-smoke` and `browser`, and no `needs` on the other three.
- `COMMANDS`: the Maven and `npm run verify` commands of `backend` and `frontend` in order, followed by the upload of the jar the package command built; both classes that the [compatibility command](../../../../../../ci.md#compatibility-step) names, declared in the files at their exact paths, because Maven stays green while one of them exists; the seven `package.json` scripts CI runs; the selection and retry settings of `vitest.config.ts`; no offline Maven, `npm install`, `continue-on-error`, `||` outside the skip guard, unsupplied `pipefail` or shell other than Bash; workflow, job and step `env` keys and the names written to `GITHUB_ENV` with `echo` come from allow-lists, and the message lists the ones that do not.
- `PATHS`, `RETENTION`: no build output or private capture in a cache or artifact, and no cache or artifact path that leaves the checkout (`..`, a leading `/` or `~`, a drive letter); artifacts are failure-only (except the jar, kept one day) and at most seven days; `backend` uploads both report folders and `browser` its output logs on failure.
- `CHECKOUT`, `CREDENTIALS`: no persisted checkout credentials and no password literal other than the disposable `ci-local-only`.
- `VERSIONS`: exact Java 25 release, Temurin, a digest-pinned `eclipse-temurin` image of that release (`+` written `_`) in `docker/backend.Dockerfile` and the shared `JAVA_VERSION`/`NODE_VERSION` in every setup step; each `setup-node` job installs the `packageManager` npm from its registry tarball, checked with `sha512sum`, and asserts that version; exact `package.json` dependencies; no `pom.xml` range or snapshot; the failsafe plugin and the compatibility profile's two libraries; no PostgreSQL client pinned to one build and no PGDG archive ([why](../../../../../../ci.md#postgresql-client)).
- `WRAPPER`, `NODE`: a wrapper SHA-256; one Node version for CI, the Dockerfile and `engines`; and the Dockerfile downloads the `packageManager` npm tarball with a SHA-256.
- `MASKING`: every step that generates a value masks it before any use or export.
- `SECRET_REFERENCES`, `EVENT_INJECTION`, `LOCAL_HOSTS`: no expression naming `secrets`, no `${{` in a run script and only loopback database hosts.

Both workflow steps and composite-action steps are checked, with job and workflow default shells applied. Maven property versions are resolved before inspection; the project's own snapshot version is allowed. XML parsing disables external resources.

## Runtime-contract rules

- `DATABASE_PORT`: every PostgreSQL service maps `55432:5432`, job `TEST_DB_PORT` is `55432`, and `test-db` uses `55432` (never the default `5432`) for `psql`, `TEST_DB_PORT` and `DB_PORT`.
- `TEST_DB_ACTION`: `test-db` runs `CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public` as `postgres` unconditionally, declares the `own-role` input (default `'true'`), guards its role, schema and `GITHUB_ENV` steps with `if: inputs.own-role == 'true'` (never step `env`), and is used exactly once by each of `backend`, `api-smoke`, `browser` and `migration-upgrade`, with `own-role: 'false'` for `api-smoke` and `browser` only (the harness creates their role).
- `MIGRATION_START`: `migration-upgrade` sets `APP_ENVIRONMENT: testing` and `BASE_SHA` to the pull request base, generates `APP_AUTH_JWT_SECRET` with `openssl rand -base64 32`, and its `java -jar` lines are exactly the non-web base jar start and two candidate jar starts, after the base worktree and the matching package builds.
- `CONDITIONS`: no step or job `if` except `github.event_name == 'pull_request'` on `migration-upgrade`, `failure()` on uploads, `always()` on the default-diagnostics copy and `inputs.own-role == 'true'` on the role step.
- `API_SMOKE`: the one harness step is the documented line with no step `env`, the skipped-test guard line follows it unchanged, and the job uploads nothing. [`ci/Test-CiAcceptance.ps1`](../../../../../../ci.md#skipped-test-guard-check) proves what the guard line does.
- `BROWSER_COMMAND`: no step calls Playwright or `test:browser`; `node tools/browser-test.ts` runs once plain and once with only `MEDI_WISH_TEST_CLOSURE_SWEEP: PT1S`; `playwright.config.ts` keeps Chrome and Edge, `./tests/browser`, `forbidOnly`, no retries and no trace, video or screenshot, and selects no specs beyond the sweep and Edge's `@chrome-only` exclusion.

The `vitest.config.ts` and `playwright.config.ts` checks read comments too and refuse an explicit `retries: 0` or a coverage `include`. In a run step, write `cmd || { …; exit 1; }` as `if ! cmd; then …; exit 1; fi`.

## Release and hosted rules (Ticket 57)

- `RELEASE`: the release workflow passes `ACTION_PINS`, `RUNNERS`, `CHECKOUT`, `TIMEOUTS`, `SECRET_REFERENCES`, `EVENT_INJECTION`, `CREDENTIALS` and `VERSIONS`. Its only trigger is `workflow_dispatch`; its permissions are exactly `contents: read`, `actions: read` and `packages: write`, none on a job; no `continue-on-error`; no `if` except `failure()`, and none on the push step. A step that asks `gh run list` for a passed `ci.yml` push run of `$GITHUB_SHA` comes before the first `mvnw` or `docker build`; `docker push` is in one step only, after the step that runs `hosted.sh deploy`, every push line names `:$GITHUB_SHA` and nothing is tagged `latest`.
- `HOSTED`: third-party images carry a digest and PostgreSQL is CI's image; our own images end in `:${MEDI_WISH_SHA:?}`; only Caddy publishes on all addresses (80 and 443), the backend only on `127.0.0.1` and the others nothing; no service has `network_mode`; every service has `mem_limit`; only the two Caddy ports have a default (`:-`); the credential scan finds no literal password (each exact `${NAME:?}` is read as `$NAME` for this scan only). The names the compose file (`${NAME:?}`) and the Caddyfile (`{$NAME}`) require, without the script's own `MEDI_WISH_SHA` and `MEDI_WISH_STATE`, equal the names in `hosted.env.example`, all blank there. `hosted.sh` has the line `set -Eeuo pipefail` and nowhere `set -x`, `curl` or `NODE_TLS_REJECT_UNAUTHORIZED`.

SnakeYAML's YAML 1.1 interpretation of the unquoted `on` key is handled explicitly. These checks validate the accepted policy, not all GitHub expressions, runner behavior or Actions syntax. Only a real GitHub Actions run verifies execution; actionlint remains deferred.
